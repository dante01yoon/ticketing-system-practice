import { expect, test, type Page } from "@playwright/test";
import { CONCERT_TITLE, enterSeatMap, isBookingPost, isHoldPost, uniqueUser } from "./helpers";

const pathOf = (r: { url(): string }) => new URL(r.url()).pathname;
const isSeatsGet = (r: { method(): string; url(): string }) =>
  r.method() === "GET" && /\/concerts\/[^/]+\/seats$/.test(pathOf(r));

function trackBookingKeys(page: Page) {
  const keys: (string | undefined)[] = [];
  page.on("request", (r) => {
    if (isBookingPost(r)) keys.push(r.headers()["idempotency-key"]);
  });
  return keys;
}

test("1. 확정 뒤 같은 화면에서 다른 좌석 예매: 새 Idempotency-Key로 다시 확정", async ({ page }) => {
  await enterSeatMap(page, uniqueUser("rebook"));
  const keys = trackBookingKeys(page);

  await page.getByTestId("seat-F1").click();
  await expect(page.getByTestId("seat-F1")).toHaveAttribute("data-status", "MINE");
  await page.getByRole("button", { name: "결제하기" }).click();
  await page.getByRole("button", { name: "결제 성공" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");

  // 같은 화면에서 다른 AVAILABLE 좌석
  const next = page.getByTestId("seat-F2");
  await expect(next).toHaveAttribute("data-status", "AVAILABLE");
  await next.click();
  await expect(next).toHaveAttribute("data-status", "MINE");
  await page.getByRole("button", { name: "결제하기" }).click();
  await page.getByRole("button", { name: "결제 성공" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");

  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBeTruthy();
  expect(keys[1]).not.toBe(keys[0]);
});

test("2. 409 응답 직후 정기 폴링(3초)을 기다리지 않고 좌석맵을 다시 받는다", async ({ page }) => {
  await enterSeatMap(page, uniqueUser("r409"));

  let t409 = 0;
  await page.route(/\/seats\/[^/]+\/hold$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ code: "SEAT_ALREADY_HELD", message: "already held" }),
    });
    t409 = Date.now();
  });
  const seatsAt: number[] = [];
  page.on("request", (r) => {
    if (isSeatsGet(r)) seatsAt.push(Date.now());
  });

  // 폴링 위상에 우연히 걸려 통과하지 않도록 3번 반복 (매번 1.5초 안에 재조회)
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(700 * (i + 1)); // 폴링 위상을 흩뜨린다
    t409 = 0;
    await page.getByTestId("seat-B3").click();
    await expect(page.getByRole("alert").filter({ hasText: "방금 다른 분이 선택했어요" })).toBeVisible();
    await expect.poll(() => t409).toBeGreaterThan(0);
    const base = t409;
    await page.waitForTimeout(1600);
    const quick = seatsAt.filter((t) => t >= base && t - base <= 1500);
    expect(quick.length, `409 후 1.5초 안 좌석맵 재조회 (round ${i})`).toBeGreaterThan(0);
  }
});

test("3. 결제 실패 뒤 다시 결제하면 새 키, 이후 결제 성공으로 확정", async ({ page }) => {
  await enterSeatMap(page, uniqueUser("failretry"));
  const keys = trackBookingKeys(page);

  await page.getByTestId("seat-H4").click();
  await expect(page.getByTestId("seat-H4")).toHaveAttribute("data-status", "MINE");
  await page.getByRole("button", { name: "결제하기" }).click();
  await page.getByRole("button", { name: "결제 실패" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("결제에 실패했어요");

  await page.getByRole("button", { name: "결제하기" }).click();
  await page.getByRole("button", { name: "결제 성공" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");

  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).not.toBe(keys[0]);
});

test("4. 홀드 응답이 늦어도 연타하면 hold POST는 정확히 1건", async ({ page }) => {
  await enterSeatMap(page, uniqueUser("slowhold"));
  const holds: string[] = [];
  page.on("request", (r) => {
    if (isHoldPost(r)) holds.push(r.url());
  });
  await page.route(/\/seats\/[^/]+\/hold$/, async (route) => {
    await new Promise((res) => setTimeout(res, 1500));
    await route.continue();
  });

  const seat = page.getByTestId("seat-I6");
  await seat.click({ clickCount: 6, force: true, delay: 50 });
  // 진행 중에 다른 좌석을 눌러도 요청은 나가지 않는다
  await page.getByTestId("seat-I7").click({ force: true });
  await expect(seat).toHaveAttribute("data-status", "MINE", { timeout: 15_000 });
  await page.waitForTimeout(500);
  expect(holds).toHaveLength(1);
});

test("5. 좌석맵 조회가 계속 실패하면 오류 안내, 복구되면 좌석이 보이고 안내가 사라진다", async ({ page }) => {
  const user = uniqueUser("seatserr");
  let failing = true;
  await page.route(/\/concerts\/[^/]+\/seats$/, async (route) => {
    if (failing && route.request().method() === "GET") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "UNAVAILABLE", message: "down" }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(`/?user=${encodeURIComponent(user)}`);
  await page
    .getByRole("link", { name: new RegExp(CONCERT_TITLE) })
    .or(page.getByRole("button", { name: new RegExp(CONCERT_TITLE) }))
    .first()
    .click();
  const alert = page.getByRole("alert").filter({ hasText: "좌석 정보를 불러오지 못했어요" });
  await expect(alert).toBeVisible({ timeout: 45_000 });

  failing = false;
  await expect(page.getByTestId("seat-A1")).toBeVisible({ timeout: 15_000 });
  await expect(alert).toHaveCount(0);
});

test("6. GET /concerts와 POST /payments/callback에도 X-User-Id가 붙는다", async ({ page }) => {
  const user = uniqueUser("hdr");
  const concertsHdr: (string | undefined)[] = [];
  const callbackHdr: (string | undefined)[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && pathOf(r).endsWith("/concerts")) concertsHdr.push(r.headers()["x-user-id"]);
    if (r.method() === "POST" && pathOf(r).endsWith("/payments/callback")) callbackHdr.push(r.headers()["x-user-id"]);
  });

  await enterSeatMap(page, user);
  await page.getByTestId("seat-J8").click();
  await expect(page.getByTestId("seat-J8")).toHaveAttribute("data-status", "MINE");
  await page.getByRole("button", { name: "결제하기" }).click();
  await page.getByRole("button", { name: "결제 성공" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");

  expect(concertsHdr.length).toBeGreaterThan(0);
  expect(concertsHdr.every((h) => h === user)).toBe(true);
  expect(callbackHdr.length).toBeGreaterThan(0);
  expect(callbackHdr.every((h) => h === user)).toBe(true);
});
