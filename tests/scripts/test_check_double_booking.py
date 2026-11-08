"""② scripts/check_double_booking.py (docs/demo.md)."""
import importlib.util
import uuid

import pytest
from sqlalchemy import text

from conftest import SCRIPTS, insert_booking, run_script, seat_rows

INDEX = "uq_bookings_seat_confirmed"


def load_module():
    path = SCRIPTS / "check_double_booking.py"
    assert path.exists(), "scripts/check_double_booking.py 미구현 (파일 없음)"
    spec = importlib.util.spec_from_file_location("check_double_booking", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def index_exists(engine) -> bool:
    with engine.connect() as c:
        return c.execute(text("SELECT 1 FROM pg_indexes WHERE indexname = :n"), {"n": INDEX}).first() is not None


def seed_duplicates(conn, seats):
    """B1: CONFIRMED 2건, C1: CONFIRMED 3건, D1: CONFIRMED 1 + FAILED·PENDING 여러 건(걸리면 안 됨)."""
    b1, c1, d1 = seats["B1"], seats["C1"], seats["D1"]
    for _ in range(2):
        insert_booking(conn, b1[0], b1[1], "CONFIRMED")
    for _ in range(3):
        insert_booking(conn, c1[0], c1[1], "CONFIRMED")
    insert_booking(conn, d1[0], d1[1], "CONFIRMED")
    for st in ("FAILED", "FAILED", "PENDING", "PENDING", "PENDING"):
        insert_booking(conn, d1[0], d1[1], st)


def test_cli_ok_on_clean_db(engine):
    with engine.begin() as conn:
        seats = seat_rows(conn)
        for n in ("A1", "A2", "A3"):  # 정상 예매: 좌석당 CONFIRMED 하나
            insert_booking(conn, seats[n][0], seats[n][1], "CONFIRMED")
        insert_booking(conn, seats["A4"][0], seats["A4"][1], "FAILED")
        insert_booking(conn, seats["A5"][0], seats["A5"][1], "PENDING")
    r = run_script("check_double_booking.py")
    assert r.returncode == 0, r.stdout + r.stderr
    assert r.stdout.splitlines()[0].startswith("OK"), r.stdout


def test_cli_ok_on_empty_bookings(engine):
    r = run_script("check_double_booking.py")
    assert r.returncode == 0, r.stdout + r.stderr
    assert r.stdout.splitlines()[0].startswith("OK"), r.stdout


def test_find_double_booked_in_rolled_back_transaction(engine):
    mod = load_module()
    assert callable(getattr(mod, "find_double_booked", None)), "find_double_booked 미구현"
    assert index_exists(engine), "사전 조건: 인덱스가 있어야 한다"
    with engine.connect() as conn:
        trans = conn.begin()
        try:
            seats = seat_rows(conn)
            conn.execute(text(f"DROP INDEX {INDEX}"))
            seed_duplicates(conn, seats)
            found = mod.find_double_booked(conn)
        finally:
            trans.rollback()
    expected = [
        (seats["B1"][0], "B1", 2),
        (seats["C1"][0], "C1", 3),
    ]
    assert [tuple(r) for r in found] == expected  # 정확히 두 좌석, 건수 일치, 좌석 번호 순
    assert index_exists(engine), "rollback 뒤 인덱스가 복구돼야 한다"
    with engine.connect() as c:
        assert c.execute(text("SELECT count(*) FROM bookings")).scalar() == 0


def test_find_double_booked_empty_when_clean(engine):
    mod = load_module()
    with engine.connect() as conn:
        seats = seat_rows(conn)
    with engine.begin() as conn:
        insert_booking(conn, seats["A1"][0], seats["A1"][1], "CONFIRMED")
    with engine.connect() as conn:
        assert list(mod.find_double_booked(conn)) == []


def test_cli_fail_when_duplicate_committed(engine):
    """중복이 커밋된 상태의 CLI: FAIL·종료 코드 1.

    공유 DB(public)의 인덱스는 건드리지 않는다. 임시 스키마(dup_<uuid>)에 유니크 인덱스 없는
    seats·bookings 를 만들어 중복을 커밋하고, DATABASE_URL 의 search_path 로 CLI 가 그 스키마를 읽게 한다.
    """
    schema = f"dup_{uuid.uuid4().hex[:12]}"
    try:
        with engine.begin() as conn:
            conn.execute(text(f"CREATE SCHEMA {schema}"))
            conn.execute(text(f"CREATE TABLE {schema}.seats (id text PRIMARY KEY, number text NOT NULL)"))
            conn.execute(
                text(
                    f"CREATE TABLE {schema}.bookings (id text PRIMARY KEY, seat_id text NOT NULL, status text NOT NULL)"
                )  # 유니크 인덱스 없음
            )
            for sid, num in (("sid-b1", "B1"), ("sid-c1", "C1"), ("sid-d1", "D1")):
                conn.execute(text(f"INSERT INTO {schema}.seats VALUES (:i, :n)"), {"i": sid, "n": num})
            rows = (
                [("sid-b1", "CONFIRMED")] * 2
                + [("sid-c1", "CONFIRMED")] * 3
                + [("sid-d1", "CONFIRMED")]
                + [("sid-d1", st) for st in ("FAILED", "FAILED", "PENDING", "PENDING", "PENDING")]
            )
            for sid, st in rows:
                conn.execute(
                    text(f"INSERT INTO {schema}.bookings VALUES (:i, :s, :st)"),
                    {"i": str(uuid.uuid4()), "s": sid, "st": st},
                )
        url = engine.url.set(query={"options": f"-csearch_path={schema}"})
        r = run_script(
            "check_double_booking.py",
            env={"DATABASE_URL": url.render_as_string(hide_password=False)},
        )
        assert r.returncode == 1, r.stdout + r.stderr
        lines = [l for l in r.stdout.splitlines() if l.strip()]
        assert lines[0].startswith("FAIL"), r.stdout
        body = "\n".join(lines[1:])
        assert "B1" in body and "sid-b1" in body
        assert "C1" in body and "sid-c1" in body
        assert "D1" not in body
        assert len(lines) == 3  # FAIL 줄 + 좌석마다 한 줄
    finally:
        with engine.begin() as conn:
            conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
    assert index_exists(engine), "공유 DB 인덱스는 처음부터 끝까지 그대로여야 한다"
    with engine.connect() as c:
        assert c.execute(text("SELECT 1 FROM pg_namespace WHERE nspname = :n"), {"n": schema}).first() is None
