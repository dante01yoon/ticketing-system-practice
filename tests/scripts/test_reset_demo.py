"""③ scripts/reset_demo.py (docs/demo.md)."""
import json
import uuid

from sqlalchemy import text

from conftest import insert_booking, run_script, seat_rows


def _prepare(engine, redis_client):
    with engine.begin() as conn:
        seats = seat_rows(conn)
        concert_id = seats["A1"][1]
        # HELD 3석
        for n in ("A1", "A2", "A3"):
            conn.execute(
                text("UPDATE seats SET status='HELD', held_by='u1', held_at=now() WHERE id=:i"), {"i": seats[n][0]}
            )
        # SOLD 2석 + CONFIRMED 예매
        booking_ids = []
        for n in ("B1", "B2"):
            conn.execute(text("UPDATE seats SET status='SOLD' WHERE id=:i"), {"i": seats[n][0]})
            booking_ids.append(insert_booking(conn, seats[n][0], concert_id, "CONFIRMED", "u2"))
        # PENDING · FAILED 예매
        booking_ids.append(insert_booking(conn, seats["C1"][0], concert_id, "PENDING", "u3"))
        booking_ids.append(insert_booking(conn, seats["C2"][0], concert_id, "FAILED", "u4"))
        conn.execute(
            text(
                "INSERT INTO idempotency_keys (user_id, key, seat_id, response_status, response_body) "
                "VALUES ('u2', 'k1', :s, 201, CAST(:b AS jsonb))"
            ),
            {"s": seats["B1"][0], "b": json.dumps({"ok": True})},
        )
        conn.execute(
            text(
                "INSERT INTO outbox (event_id, event_type, booking_id, payload) "
                "VALUES (:e, 'BookingConfirmed', :b, CAST('{}' AS jsonb))"
            ),
            {"e": str(uuid.uuid4()), "b": booking_ids[0]},
        )
        conn.execute(
            text("INSERT INTO notifications (user_id, event_id, booking_id, message) VALUES ('u2', :e, :b, 'm')"),
            {"e": str(uuid.uuid4()), "b": booking_ids[0]},
        )
        snapshot = sorted(
            (i, n, c) for i, n, c in conn.execute(text("SELECT id, number, concert_id FROM seats"))
        )
        concerts = sorted(r[0] for r in conn.execute(text("SELECT id FROM concerts")))

    # Redis: 지울 키 (hold:*, seatmap:*) 와 지우면 안 되는 대기열 키 (backend/app/queue.py: q:<concert>, qu:<concert>)
    redis_client.set(f"hold:{seats['A1'][0]}", "H|1|u1")
    redis_client.set(f"hold:{seats['A2'][0]}", "H|1|u1")
    redis_client.set(f"hold:{seats['B1'][0]}", "S")
    redis_client.set(f"seatmap:{concert_id}", "{}")
    redis_client.hset(f"q:{concert_id}", mapping={"serving": "5", "anchor": "1", "issued": "9"})
    redis_client.hset(f"qu:{concert_id}", "u1", "3|99")
    return snapshot, concerts, concert_id


def _assert_reset(engine, redis_client, snapshot, concerts, concert_id):
    with engine.connect() as conn:
        for table in ("bookings", "idempotency_keys", "outbox", "notifications"):
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar() == 0, table
        rows = conn.execute(text("SELECT status, held_by, held_at FROM seats")).all()
        assert len(rows) == 100
        assert all(s == "AVAILABLE" and hb is None and ha is None for s, hb, ha in rows)
        # 공연·좌석 ID와 개수 그대로
        after = sorted((i, n, c) for i, n, c in conn.execute(text("SELECT id, number, concert_id FROM seats")))
        assert after == snapshot
        assert sorted(r[0] for r in conn.execute(text("SELECT id FROM concerts"))) == concerts
    assert list(redis_client.scan_iter("hold:*")) == []
    assert list(redis_client.scan_iter("seatmap:*")) == []
    # 대기열 키는 남는다 (FLUSHDB 금지)
    assert redis_client.hgetall(f"q:{concert_id}") == {"serving": "5", "anchor": "1", "issued": "9"}
    assert redis_client.hget(f"qu:{concert_id}", "u1") == "3|99"


def test_reset_demo_clears_bookings_holds_and_redis_gates(engine, redis_client):
    snapshot, concerts, concert_id = _prepare(engine, redis_client)
    r = run_script("reset_demo.py")
    assert r.returncode == 0, r.stdout + r.stderr
    _assert_reset(engine, redis_client, snapshot, concerts, concert_id)
    out = r.stdout + r.stderr
    # 첫 줄은 지우기 전에 대상 DB(결과 건수가 아직 없다), 결과 줄은 그 뒤 (지우기 전 출력 자체는 순서로만 증명)
    lines = [l for l in r.stdout.splitlines() if l.strip()]
    assert len(lines) >= 2, f"대상 줄과 결과 줄이 따로 있어야 한다: {r.stdout!r}"
    assert "localhost" in lines[0] and "ticketing" in lines[0], lines[0]
    assert "://" not in lines[0] and "ticketing:ticketing" not in lines[0] and "@" not in lines[0], lines[0]
    assert not any(ch.isdigit() for ch in lines[0].replace("5432", "")), f"첫 줄에 결과 건수가 섞이면 안 됨: {lines[0]}"
    assert any(ch.isdigit() for ch in "".join(lines[1:])), "결과(건수) 줄이 대상 줄 뒤에 있어야 한다"
    # 비밀번호(접속 URL의 user:password@)는 출력하지 않는다. 호스트는 보인다.
    assert "ticketing:ticketing" not in out
    assert "://" not in out
    assert "localhost" in out


def test_reset_demo_is_idempotent(engine, redis_client):
    snapshot, concerts, concert_id = _prepare(engine, redis_client)
    first = run_script("reset_demo.py")
    assert first.returncode == 0, first.stdout + first.stderr
    second = run_script("reset_demo.py")
    assert second.returncode == 0, second.stdout + second.stderr
    _assert_reset(engine, redis_client, snapshot, concerts, concert_id)
