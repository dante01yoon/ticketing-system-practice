import { execSync } from "node:child_process";
import path from "node:path";

// 저장소 루트: tests/e2e/../..
const ROOT = path.resolve(__dirname, "../..");

export default async function globalSetup() {
  // 스택(nginx :8080 + app1~3)을 띄우고 healthy가 될 때까지 기다린다.
  execSync("docker compose up -d --build --wait", { cwd: ROOT, stdio: "inherit" });
  // DB·Redis 초기화 + 시드(공연 "Practice Live 2030", 좌석 A1~J10)
  execSync("uv run python -m backend.app.seed", { cwd: ROOT, stdio: "inherit" });
}
