import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = 5199;
const FRONTEND = path.resolve(__dirname, "../../frontend");

export default defineConfig({
  testDir: "./specs",
  // 공유 DB·좌석을 쓰므로 직렬 실행
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    cwd: FRONTEND,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
