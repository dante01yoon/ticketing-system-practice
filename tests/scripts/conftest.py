"""시연 도구(scripts/check_double_booking.py, scripts/reset_demo.py) 테스트 픽스처.

실제 PostgreSQL·Redis 사용 (docker compose up -d --wait). 테스트마다 reset_db() 로 초기화한다.
backend 는 픽스처 안에서 import 한다 (없으면 이 디렉터리 테스트만 ERROR).
"""
import os
import subprocess
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"


@pytest.fixture
def engine():
    from backend.app.db import engine as eng
    from backend.app.seed import reset_db

    reset_db(seed=True)
    return eng


@pytest.fixture
def redis_client():
    from backend.app.cache import _client

    return _client()


def run_script(name: str, env: dict | None = None) -> subprocess.CompletedProcess:
    """저장소 루트에서 `uv run python scripts/<name>` 을 실행한다. 스크립트가 없으면 미구현으로 실패."""
    path = SCRIPTS / name
    assert path.exists(), f"scripts/{name} 미구현 (파일 없음)"
    return subprocess.run(
        ["uv", "run", "python", f"scripts/{name}"],
        cwd=ROOT, capture_output=True, text=True, timeout=120,
        env={**os.environ, **(env or {})},
    )


def seat_rows(conn):
    """{좌석 번호: (id, concert_id)}"""
    from sqlalchemy import text

    return {n: (i, c) for i, n, c in conn.execute(text("SELECT id, number, concert_id FROM seats"))}


def insert_booking(conn, seat_id: str, concert_id: str, status: str, user: str = "u") -> str:
    from sqlalchemy import text

    bid = str(uuid.uuid4())
    conn.execute(
        text(
            "INSERT INTO bookings (id, seat_id, concert_id, user_id, created_at, status, expires_at) "
            "VALUES (:id, :s, :c, :u, now(), :st, now() + interval '5 minutes')"
        ),
        {"id": bid, "s": seat_id, "c": concert_id, "u": user, "st": status},
    )
    return bid
