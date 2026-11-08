import { expect, test } from "@playwright/test";
import { enterSeatMap, isBookingPost, isHoldPost, newUserPage, uniqueUser } from "./helpers";

test("예매 한 바퀴: 대기열 → 좌석맵 → 홀드 → 결제 → 확정 → SOLD", async ({ page, browser }) => {
  const user = uniqueUser("flow");
  const seat = "E5";

  // 브라우저 시계를 2시간 앞으로 크게 어긋나게 한다(시간은 계속 흐른다).
  await page.clock.install({ time: new Date(Date.now() + 2 * 60 * 60 * 1000) });

  const holdPosts: string[] = [];
  const bookingKeys: (string | undefined)[] = [];
  page.on("request", (r) => {
    if (isHoldPost(r)) holdPosts.push(r.url());
    if (isBookingPost(r)) bookingKeys.push(r.headers()["idempotency-key"]);
  });

  // 첫 POST /bookings만 5xx로 가로챈다.
  let intercepted = false;
  await page.route(/\/bookings$/, async (route) => {
    if (route.request().method() === "POST" && !intercepted) {
      intercepted = true;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ code: "UNAVAILABLE", message: "temporarily unavailable" }),
      });
      return;
    }
    await route.continue();
  });

  await enterSeatMap(page, user);
  await expect(page.getByTestId("queue-number")).toHaveText(/^\d+$/);
  await expect(page.getByTestId("stage")).toBeVisible();

  const seatBtn = page.getByTestId(`seat-${seat}`);
  await expect(seatBtn).toHaveAttribute("data-status", "AVAILABLE");

  // 연타: 홀드 요청은 정확히 1건
  await seatBtn.click({ clickCount: 5, force: true, delay: 10 });
  await expect(seatBtn).toHaveAttribute("data-status", "MINE");
  await page.waitForTimeout(500);
  expect(holdPosts).toHaveLength(1);

  // 남은 시간은 서버 기준(브라우저 시계가 2시간 어긋나 있어도 4:5x)
  await expect(page.getByTestId("hold-remaining")).toHaveText(/^4:5\d$/);

  // 결제하기 → 첫 요청은 503 → 안내 → 다시 결제하기
  await page.getByRole("button", { name: "결제하기" }).click();
  // 결제 오류 안내는 map-notice가 아니라 selection-panel 안 alert (문구는 계약에 없음)
  await expect(page.getByTestId("selection-panel").getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "결제하기" }).click();
  await expect(page.getByRole("button", { name: "결제 성공" })).toBeVisible();
  expect(bookingKeys).toHaveLength(2);
  expect(bookingKeys[0]).toBeTruthy();
  expect(bookingKeys[1]).toBe(bookingKeys[0]);

  await page.getByRole("button", { name: "결제 성공" }).click();
  await expect(page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");

  // 다른 사용자 화면에서 그 좌석은 SOLD
  const other = await newUserPage(browser, uniqueUser("viewer"));
  await expect(other.page.getByTestId(`seat-${seat}`)).toHaveAttribute("data-status", "SOLD");
  await other.context.close();
});
