"""③ 시연 전에 예매·홀드를 지우고 좌석을 모두 비운다 (docs/demo.md).

    uv run python scripts/reset_demo.py

공연과 좌석(ID 포함)은 남긴다. Redis는 hold:* 와 seatmap:* 만 SCAN으로 지운다(FLUSHDB 아님, 대기열 키는 그대로).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # backend import

from sqlalchemy import text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

REDIS_PATTERNS = ("hold:*", "seatmap:*")


def reset_db(conn) -> tuple[int, int, int]:
    """한 트랜잭션 안에서 호출한다. (지운 예매 수, 풀린 홀드 수, 빈 좌석 수)."""
    bookings = conn.execute(text("SELECT count(*) FROM bookings")).scalar()
    held = conn.execute(text("SELECT count(*) FROM seats WHERE status = 'HELD'")).scalar()
    # notifications·outbox 는 bookings 를 가리키므로 먼저 지운다
    for table in ("notifications", "outbox", "idempotency_keys", "bookings"):
        conn.execute(text(f"DELETE FROM {table}"))
    conn.execute(text("UPDATE seats SET status = 'AVAILABLE', held_by = NULL, held_at = NULL"))
    free = conn.execute(text("SELECT count(*) FROM seats WHERE status = 'AVAILABLE'")).scalar()
    return bookings, held, free


def clear_redis() -> int | None:
    """지운 키 수. Redis에 닿지 않으면 None."""
    try:
        from backend.app.cache import _client

        r = _client()
        r.ping()
        n = 0
        for pattern in REDIS_PATTERNS:
            for key in r.scan_iter(match=pattern, count=500):
                n += r.delete(key)
        return n
    except Exception:
        return None


def main() -> int:
    from backend.app.db import database_url, engine

    url = make_url(database_url())  # 비밀번호·사용자·URL은 출력하지 않는다
    target = f"{url.host}:{url.port or ''}/{url.database}"
    # 지우기 전에 대상부터 보여 준다(엉뚱한 DB면 바로 알아차리고 중단할 수 있게). 결과 줄은 그 뒤.
    print(f"대상 DB: {target} — 예매·홀드를 지웁니다", flush=True)
    with engine.begin() as conn:
        bookings, held, free = reset_db(conn)
    redis_keys = clear_redis()
    if redis_keys is None:
        print("경고: Redis에 연결하지 못해 DB만 되돌렸습니다 (홀드 관문·좌석맵 캐시는 그대로).", file=sys.stderr)
        redis_note = "Redis 건너뜀"
    else:
        redis_note = f"Redis 키 {redis_keys}개 삭제"
    print(
        f"초기화 완료: 예매 {bookings}건 삭제, 홀드 {held}석 풀림, 빈 좌석 {free}석, {redis_note}", flush=True
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
