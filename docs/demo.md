# 시연 도구 계약: 화면을 켜 둔 채 부하 걸기

목표: 화면(12장 `frontend/`)을 켜 둔 상태에서 사용자 300명이 동시에 표를 사게 하고, 끝난 뒤 좌석이 두 번 팔리지 않았음을 확인한다.
시연 전에는 데이터를 깨끗하게 되돌린다. API·DB 스키마는 바꾸지 않는다.

## 파일과 소유

| 파일 | 소유 |
|---|---|
| `loadtest/buyers.py`, `scripts/check_double_booking.py`, `scripts/reset_demo.py` | server (`scripts/`의 나머지는 lead) |
| `tests/scripts/` (두 스크립트 테스트) | test |
| `docs/demo.md` | lead |

## 시연 순서

```bash
docker compose up -d                                  # nginx :8080 뒤 app1~3
uv run python scripts/reset_demo.py                   # ③ 예매·홀드 지우기
(cd frontend && npm run dev)                          # 화면: http://localhost:5173/?user=u1
uvx locust -f loadtest/buyers.py --headless -u 300 -r 50 -t 3m --host http://localhost:8080   # ①
uv run python scripts/check_double_booking.py         # ② OK 확인
```

## ① `loadtest/buyers.py` (Locust)

- 사용자 하나 = 서로 다른 `X-User-Id`(실행마다 겹치지 않게). 300명은 실행 옵션 `-u 300`으로 정한다. 대상은 nginx(`:8080`).
- 흐름(사용자마다 한 번):
  1. `GET /concerts`로 첫 공연. `POST /concerts/{id}/queue`로 번호표. `WAITING`이면 `retry_after`초 쉬고 `GET .../queue/me`를 되풀이해 `ADMITTED`가 되면 `entry_token`을 받는다.
  2. `GET /concerts/{id}/seats`에서 `AVAILABLE` 좌석 하나를 **무작위로** 고른다. 남은 좌석이 없으면 그 사용자는 끝(구매 실패로 센다).
  3. `POST /seats/{id}/hold`. **409(`SEAT_ALREADY_HELD`·`SEAT_ALREADY_SOLD`)는 실패가 아니라 정상 응답**으로 센다(Locust 실패 통계에 넣지 않는다).
     409면 좌석맵을 다시 받아 다른 좌석으로 최대 5번까지 다시 시도한다.
  4. 홀드 성공(200/201)이면 모의 결제: `POST /bookings`(`Idempotency-Key` 새 UUID) → `POST /payments/callback`(`result: SUCCEEDED`). 끝나면 그 사용자는 끝.
  - 입장권 403(`ENTRY_TOKEN_*`)이면 대기열부터 다시. 429는 `Retry-After`만큼 쉬고 같은 요청을 다시(429는 실패로 센다).
  - 그 밖의 4xx·5xx는 Locust 실패로 센다.
- 요청 이름은 ID 없이 묶는다(`/concerts/[id]/queue`, `/seats/[id]/hold` 등).
- 끝날 때(Locust `test_stop`) 한 줄 요약을 출력한다: 확정 예매 수, 홀드 409 수, 좌석이 없어 못 산 사용자 수.
- **단일 프로세스 실행만 지원한다**(사용자 수 집계·조기 종료가 프로세스 안 카운터라서). `--master`·`--worker`·`--processes`로 실행하면 시작할 때 이유를 출력하고 끝낸다.
- 정상 종료(재충원된 사용자 끝내기 등)가 오류 traceback으로 찍히지 않아야 한다.
- 기존 `loadtest/locustfile.py`(11장)는 그대로 둔다.

## ② `scripts/check_double_booking.py`

- DB(`DATABASE_URL`, 기본은 `backend/app/db.py`와 같음)에서 **좌석 하나에 `CONFIRMED` 예매가 2건 이상**인 좌석을 센다.
- 0건 → 표준 출력 첫 줄 `OK`로 시작(예: `OK: 확정 예매가 두 건 이상인 좌석 0석 (확정 예매 100건)`), 종료 코드 0.
- 1건 이상 → `FAIL`로 시작하는 줄과 좌석마다 `좌석 번호, 좌석 ID, 확정 건수` 한 줄씩, 종료 코드 1.
- 테스트용 함수: `find_double_booked(conn) -> list[tuple[str, str, int]]` — SQLAlchemy `Connection`을 받아 `(seat_id, seat_number, count)` 목록(좌석 번호 순).
  CLI(`main() -> int`)도 이 함수를 쓴다. 읽기만 한다.
- 참고: DB에는 이미 부분 유니크 인덱스 `uq_bookings_seat_confirmed`(좌석당 CONFIRMED 하나)가 있다. 이 스크립트는 그와 별개로 결과를 직접 세는 확인이다.
  그래서 테스트는 같은 트랜잭션 안에서 그 인덱스를 지우고 중복을 넣은 뒤 `find_double_booked`를 부르고 되돌린다(rollback).
  - **공유 DB(`public` 스키마)의 인덱스를 지운 채 커밋하는 테스트는 금지**(리뷰 차단: 프로세스가 중간에 죽으면 실제 방어선이 사라진 채 남는다).
    커밋된 중복이 필요한 CLI FAIL 확인은 임시 스키마(또는 임시 DB)에 테이블을 만들고 `DATABASE_URL`의 `options=-csearch_path=<임시 스키마>`로
    스크립트를 그쪽에 붙여 확인한 뒤 스키마를 지운다. 남아도 실제 테이블·인덱스에는 영향이 없어야 한다.
- 저장소 루트에서 `uv run python scripts/check_double_booking.py`로 실행된다(`backend` import가 되도록 스크립트가 루트를 경로에 넣는다).

## ③ `scripts/reset_demo.py`

- **공연과 좌석은 남긴다(좌석 ID가 그대로라 켜 둔 화면이 계속 동작).** 한 트랜잭션에서:
  - `notifications`, `outbox`, `idempotency_keys`, `bookings` 행을 모두 지운다.
  - 모든 좌석을 `status='AVAILABLE'`, `held_by=NULL`, `held_at=NULL`로.
- Redis: 홀드 관문 키 `hold:*`와 좌석맵 캐시 `seatmap:*`를 지운다(`SCAN`으로, `FLUSHDB` 금지). 대기열 키는 건드리지 않는다.
  Redis가 없으면 DB만 되돌리고 경고를 출력한 뒤 종료 코드 0.
- 출력: **첫 줄은 지우기 전에** 대상 DB(호스트:포트/DB 이름, 사용자·비밀번호 제외)를 출력하고 바로 flush한다. 그다음 지운 예매 수·풀린 홀드 수·빈 좌석 수 한 줄. 종료 코드 0.
- **주의: `DATABASE_URL`이 가리키는 DB의 예매를 모두 지운다.** 시연용 로컬 DB(기본 `localhost:5432/ticketing`)에만 쓴다. 다른 환경 값이 남은 터미널에서 실행하지 말 것.
- 실행: 저장소 루트에서 `uv run python scripts/reset_demo.py`. `main() -> int`.

## 끝의 기준

- `tests/scripts/` GREEN, 기존 `uv run pytest` 회귀 없음, `scripts/verify_tests.py check` 통과.
- lead가 실제로: 화면을 켠 채 `reset_demo` → 300명 `buyers.py` → `check_double_booking` OK, 확정 예매 수 = SOLD 좌석 수 ≤ 100.
- review: 409 정상 집계, 무작위 선택·재시도·종료 처리, 두 스크립트의 SQL(경계·트랜잭션·Redis 키 범위), 공유 DB에 대한 안전성.
