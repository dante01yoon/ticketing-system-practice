"""② 같은 좌석에 CONFIRMED 예매가 둘 이상인지 직접 세어 본다 (docs/demo.md).

    uv run python scripts/check_double_booking.py

0건이면 `OK ...` 한 줄과 종료 코드 0, 있으면 `FAIL ...` + 좌석마다 한 줄과 종료 코드 1. DB는 읽기만 한다.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # backend import

from sqlalchemy import text  # noqa: E402


def find_double_booked(conn) -> list[tuple[str, str, int]]:
    """CONFIRMED 예매가 2건 이상인 좌석: (seat_id, seat_number, 건수), 좌석 번호 순."""
    rows = conn.execute(
        text(
            "SELECT s.id, s.number, count(*) AS n "
            "FROM bookings b JOIN seats s ON s.id = b.seat_id "
            "WHERE b.status = 'CONFIRMED' "
            "GROUP BY s.id, s.number HAVING count(*) >= 2 "
            "ORDER BY s.number, s.id"
        )
    )
    return [(r[0], r[1], r[2]) for r in rows]


def main() -> int:
    from backend.app.db import engine

    with engine.connect() as conn:
        dup = find_double_booked(conn)
        confirmed = conn.execute(text("SELECT count(*) FROM bookings WHERE status = 'CONFIRMED'")).scalar()
    if not dup:
        print(f"OK: 확정 예매가 두 건 이상인 좌석 0석 (확정 예매 {confirmed}건)")
        return 0
    print(f"FAIL: 확정 예매가 두 건 이상인 좌석 {len(dup)}석 (확정 예매 {confirmed}건)")
    for seat_id, number, n in dup:
        print(f"{number}, {seat_id}, {n}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
