// 계약(../docs/openapi.yaml)에서 임시 위치로 다시 생성해 커밋된 schema.d.ts와 비교한다. 파일을 덮어쓰지 않는다.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "check-api-"));
const out = join(dir, "schema.d.ts");
try {
  execFileSync("npx", ["openapi-typescript", "../docs/openapi.yaml", "-o", out], { stdio: "ignore" });
  const r = spawnSync("diff", ["-u", "src/api/schema.d.ts", out], { encoding: "utf8" });
  if (r.status === 0) {
    console.log("check:api OK — schema.d.ts가 계약과 같습니다.");
  } else {
    console.error(r.stdout || r.stderr);
    console.error("check:api 실패 — 계약이 바뀌었습니다. npm run gen:api 로 다시 만드세요.");
    process.exitCode = 1;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
