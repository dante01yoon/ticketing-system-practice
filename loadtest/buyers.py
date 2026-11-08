"""시연용 구매자 부하: 사용자 한 명 = 대기열 → 무작위 빈 좌석 홀드 → 모의 결제 → 예매 확정, 한 번 하고 끝.

    uvx locust -f loadtest/buyers.py --headless -u 300 -r 50 -t 3m --host http://localhost:8080

계약: docs/demo.md ①. 기존 loadtest/locustfile.py(11장)와는 별개다.
"""
import random
import sys
import time
import uuid

from locust import HttpUser, events
from locust.exception import StopUser

RUN_ID = uuid.uuid4().hex[:6]  # 실행마다 사용자 ID가 겹치지 않게
MAX_HOLD_RETRIES = 5  # 409 뒤 다른 좌석으로 다시 시도하는 최대 횟수
MAX_429_RETRIES = 30
ENTRY_TOKEN_CODES = {"ENTRY_TOKEN_REQUIRED", "ENTRY_TOKEN_INVALID", "ENTRY_TOKEN_EXPIRED"}

stats = {"confirmed": 0, "hold_409": 0, "no_seat": 0, "gave_up": 0}
# Locust는 끝난 사용자를 -u 수만큼 다시 채우므로, 사용자는 -u 명만 한 번씩 돌리고 모두 끝나면 실행을 마친다.
run = {"started": 0, "finished": 0}


class _Requeue(Exception):
    """입장권이 거절됨 → 대기열부터 다시."""


def _error_code(resp):
    try:
        return resp.json().get("code")
    except Exception:
        return None


class Buyer(HttpUser):
    def on_start(self):
        run["started"] += 1
        self.counted = run["started"] <= (self.environment.parsed_options.num_users or 1)
        self.user_id = f"buyer-{RUN_ID}-{uuid.uuid4().hex[:10]}"
        self.headers = {"X-User-Id": self.user_id}
        self.concert_id = None
        self.token = None

    # ---- 요청 한 번. 정상으로 칠 상태를 넘기고, 429는 Retry-After만큼 쉬고 같은 요청을 다시 보낸다(429는 실패로 센다).
    def send(self, method, path, name, *, normal=(200, 201), json=None, extra_headers=None):
        headers = {**self.headers, **(extra_headers or {})}
        for _ in range(MAX_429_RETRIES + 1):
            with self.client.request(method, path, name=name, headers=headers, json=json, catch_response=True) as resp:
                if resp.status_code == 429:
                    resp.failure("429 RATE_LIMITED")
                    wait = float(resp.headers.get("Retry-After") or 1)
                elif resp.status_code in normal:
                    resp.success()
                    wait = None
                elif resp.status_code == 403 and _error_code(resp) in ENTRY_TOKEN_CODES:
                    resp.success()  # 입장권 만료는 대기열 재진입으로 처리하는 정상 경로
                    raise _Requeue()
                else:
                    resp.failure(f"{resp.status_code} {_error_code(resp) or ''}".strip())
                    wait = None
            if wait is None:
                return resp
            time.sleep(wait)
        return resp

    def entry_headers(self):
        return {"X-Entry-Token": self.token}

    # ---- 1. 대기열
    def enter_queue(self):
        if self.concert_id is None:
            r = self.send("GET", "/concerts", "/concerts")
            items = r.json().get("items", []) if r.status_code == 200 else []
            if not items:
                raise StopUser()
            self.concert_id = items[0]["id"]
        cid = self.concert_id
        r = self.send("POST", f"/concerts/{cid}/queue", "/concerts/[id]/queue")
        while True:
            if r.status_code not in (200, 201):
                raise StopUser()
            q = r.json()
            if q["status"] == "ADMITTED" and q.get("entry_token"):
                self.token = q["entry_token"]
                return
            if q["status"] == "EXPIRED":
                r = self.send("POST", f"/concerts/{cid}/queue", "/concerts/[id]/queue")
                continue
            time.sleep(max(1, q.get("retry_after") or 1))
            r = self.send("GET", f"/concerts/{cid}/queue/me", "/concerts/[id]/queue/me")

    # ---- 2~3. 무작위 빈 좌석 홀드 (409면 좌석맵을 다시 받아 다른 좌석)
    def hold_random_seat(self):
        for attempt in range(MAX_HOLD_RETRIES + 1):
            r = self.send(
                "GET", f"/concerts/{self.concert_id}/seats", "/concerts/[id]/seats", extra_headers=self.entry_headers()
            )
            if r.status_code != 200:
                return None
            free = [s for s in r.json()["seats"] if s["status"] == "AVAILABLE"]
            if not free:
                stats["no_seat"] += 1
                return None
            seat = random.choice(free)
            h = self.send(
                "POST", f"/seats/{seat['id']}/hold", "/seats/[id]/hold", normal=(200, 201, 409),
                extra_headers=self.entry_headers(),
            )
            if h.status_code in (200, 201):
                return seat
            if h.status_code == 409:
                stats["hold_409"] += 1
                continue
            return None
        stats["gave_up"] += 1
        return None

    # ---- 4. 모의 결제
    def pay(self, seat):
        b = self.send(
            "POST", "/bookings", "/bookings", json={"seat_id": seat["id"]},
            extra_headers={"Idempotency-Key": str(uuid.uuid4())},
        )
        if b.status_code not in (200, 201):
            return
        cb = self.send(
            "POST", "/payments/callback", "/payments/callback", normal=(200,),
            json={"booking_id": b.json()["id"], "result": "SUCCEEDED"},
        )
        if cb.status_code == 200 and cb.json().get("status") == "CONFIRMED":
            stats["confirmed"] += 1

    def buy(self):
        if not self.counted:
            raise StopUser()  # 다시 채워진 사용자는 요청 없이 정상 종료한다
        for _ in range(5):  # 입장권 거절 뒤 대기열부터 다시(무한 반복 방지)
            try:
                self.enter_queue()
                seat = self.hold_random_seat()
                if seat:
                    self.pay(seat)
                raise StopUser()  # 사용자마다 한 번만
            except _Requeue:
                self.token = None
        raise StopUser()

    tasks = [buy]

    def on_stop(self):
        if getattr(self, "counted", False):
            run["finished"] += 1
            if run["finished"] >= self.environment.parsed_options.num_users:
                self.environment.runner.quit()  # -u 명이 모두 끝나면 -t를 기다리지 않는다


@events.init.add_listener
def _single_process_only(environment, **_):
    opts = environment.parsed_options
    if opts.master or opts.worker or opts.processes:
        print(
            "buyers.py는 단일 프로세스 실행만 지원합니다(--master/--worker/--processes 불가): "
            "사용자 수·요약·종료를 프로세스끼리 공유하지 않기 때문입니다. 옵션 없이 다시 실행하세요.",
            file=sys.stderr,
        )
        sys.exit(1)


@events.test_start.add_listener
def _reset(environment, **_):
    for k in stats:
        stats[k] = 0
    run["started"] = run["finished"] = 0


@events.test_stop.add_listener
def _summary(environment, **_):
    print(
        f"[buyers] 확정 예매 {stats['confirmed']}건, 홀드 409 {stats['hold_409']}번, "
        f"좌석이 없어 못 산 사용자 {stats['no_seat']}명, 재시도 {MAX_HOLD_RETRIES}번을 다 써서 못 산 사용자 {stats['gave_up']}명"
    )
