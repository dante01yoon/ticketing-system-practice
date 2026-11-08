import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export const CONCERT_TITLE = "Practice Live 2030";

let counter = 0;
const RUN = Date.now().toString(36);

/** 실행마다 겹치지 않는 사용자 ID (nginx 사용자별 초당 5건 제한 회피). */
export function uniqueUser(tag: string): string {
  counter += 1;
  return `e2e-${tag}-${RUN}-${counter}`;
}

/** 공연을 눌러 좌석맵까지 들어간다 (대기열 통과 포함). */
export async function enterSeatMap(page: Page, user: string) {
  await page.goto(`/?user=${encodeURIComponent(user)}`);
  await page
    .getByRole("link", { name: new RegExp(CONCERT_TITLE) })
    .or(page.getByRole("button", { name: new RegExp(CONCERT_TITLE) }))
    .first()
    .click();
  await expect(page.getByTestId("queue-number")).toBeVisible();
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("seat-A1")).toBeVisible();
  await expect(page.getByTestId("queue-number")).toBeVisible();
}

export async function newUserPage(browser: Browser, user: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await enterSeatMap(page, user);
  return { context, page };
}

export const isHoldPost = (r: { method(): string; url(): string }) =>
  r.method() === "POST" && /\/seats\/[^/]+\/hold$/.test(new URL(r.url()).pathname);
export const isBookingPost = (r: { method(): string; url(): string }) =>
  r.method() === "POST" && /\/bookings$/.test(new URL(r.url()).pathname);
