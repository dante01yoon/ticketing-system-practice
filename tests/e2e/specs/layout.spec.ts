import { expect, test, type Browser, type Page } from "@playwright/test";
import { CONCERT_TITLE, enterSeatMap, newUserPage, uniqueUser } from "./helpers";

const box = async (page: Page, testid: string) => {
  await expect(page.getByTestId(testid), `${testid} 표지`).toBeVisible({ timeout: 5_000 });
  const b = await page.getByTestId(testid).boundingBox();
  expect(b, `${testid} boundingBox`).not.toBeNull();
  return b!;
};

test.describe("배치", () => {
  test("1280×800: 패널이 좌석맵 오른쪽, 홀드 뒤 J10·패널·남은 시간·결제하기가 스크롤 없이 화면 안", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await enterSeatMap(page, uniqueUser("lay1280"));
    await page.getByTestId("seat-D4").click();
    await expect(page.getByTestId("seat-D4")).toHaveAttribute("data-status", "MINE");
    await expect(page.getByTestId("hold-remaining")).toBeVisible();

    const map = await box(page, "seat-map");
    const panel = await box(page, "selection-panel");
    expect(panel.x, "패널은 좌석맵 오른쪽(가로로 겹치지 않음)").toBeGreaterThanOrEqual(map.x + map.width - 1);

    const lastSeat = await box(page, "seat-A10");
    const gapToPanel = panel.x - (lastSeat.x + lastSeat.width);
    expect(gapToPanel, `마지막 좌석 오른쪽 끝 ~ 패널 왼쪽 간격 ${gapToPanel}px (≤48)`).toBeLessThanOrEqual(48);
    expect(gapToPanel).toBeGreaterThanOrEqual(0);

    const pay = page.getByRole("button", { name: "결제하기" });
    await expect(pay).toBeVisible();
    for (const [name, b] of [
      ["seat-J10", await box(page, "seat-J10")],
      ["selection-panel", panel],
      ["hold-remaining", await box(page, "hold-remaining")],
      ["결제하기", (await pay.boundingBox())!],
    ] as const) {
      expect(b.y, `${name} 위쪽이 뷰포트 안`).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, `${name} 아래쪽이 뷰포트(800) 안`).toBeLessThanOrEqual(800);
      expect(b.x + b.width, `${name} 오른쪽이 뷰포트(1280) 안`).toBeLessThanOrEqual(1280);
    }
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  for (const width of [800, 375]) {
    test(`${width}px: 패널이 좌석맵 아래${width === 375 ? ", 가로 스크롤 없음, 좌석 28px 이상" : ""}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await enterSeatMap(page, uniqueUser(`lay${width}`));
      const map = await box(page, "seat-map");
      const panel = await box(page, "selection-panel");
      expect(panel.y, "패널은 좌석맵 아래").toBeGreaterThanOrEqual(map.y + map.height - 1);

      if (width === 375) {
        const dims = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        }));
        expect(dims.sw, "document 가로 스크롤 없음").toBeLessThanOrEqual(dims.cw);
        for (const id of ["seat-A1", "seat-A10", "seat-J10"]) {
          const b = await box(page, id);
          expect(b.width, `${id} 너비`).toBeGreaterThanOrEqual(28);
          expect(b.height, `${id} 높이`).toBeGreaterThanOrEqual(28);
        }
      }
    });
  }
});

test.describe("좌석맵 모양", () => {
  test("'구역' 글자 없음, 열 가운데(5·6번 사이) 통로가 이웃 간격보다 넓음", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await enterSeatMap(page, uniqueUser("aisle"));
    await expect(page.locator("body")).not.toContainText("구역");

    const b = [] as { x: number; width: number }[];
    for (let n = 1; n <= 10; n++) b.push(await box(page, `seat-A${n}`));
    const gap = (i: number) => b[i].x - (b[i - 1].x + b[i - 1].width); // i번(1-base) 앞 간격 = (i)번과 (i+1)번 사이는 gap(i)
    const g12 = gap(1);
    const g56 = gap(5);
    expect(g56, `5·6번 사이(${g56}) > 1·2번 사이(${g12})`).toBeGreaterThan(g12 + 2);
    expect(g56).toBeGreaterThan(gap(2) + 2);
    expect(g56).toBeGreaterThan(gap(9) + 2);
  });

  test("좌석 칸 글자: 빈 좌석은 번호만, HELD·SOLD·MINE은 선택중·판매·내 좌석", async ({ browser }) => {
    const a = await newUserPage(browser, uniqueUser("txt-a"));
    const b = await newUserPage(browser, uniqueUser("txt-b"));
    const A = (id: string) => a.page.getByTestId(`seat-${id}`);
    const B = (id: string) => b.page.getByTestId(`seat-${id}`);

    await expect(A("A2")).toHaveAttribute("data-status", "AVAILABLE");
    await expect(A("A2")).toHaveText("2");
    await expect(A("A10")).toHaveText("10");

    // a: D1 홀드 → 결제 → 판매, 이어서 D2 홀드(MINE)
    await A("D1").click();
    await expect(A("D1")).toHaveAttribute("data-status", "MINE");
    await a.page.getByRole("button", { name: "결제하기" }).click();
    await a.page.getByRole("button", { name: "결제 성공" }).click();
    await expect(a.page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");
    await A("D2").click();
    await expect(A("D2")).toHaveAttribute("data-status", "MINE");
    await expect(A("D2")).toContainText("내 좌석");

    // b 화면: 폴링으로 D1 SOLD, D2 HELD
    await expect(B("D1")).toHaveAttribute("data-status", "SOLD", { timeout: 10_000 });
    await expect(B("D1")).toContainText("판매");
    await expect(B("D2")).toHaveAttribute("data-status", "HELD", { timeout: 10_000 });
    await expect(B("D2")).toContainText("선택중");

    // 상태 글자를 담은 요소의 계산 글자 크기 ≥ 12px
    const labelFont = (loc: ReturnType<Page["getByTestId"]>, label: string) =>
      loc.evaluate((el, lab) => {
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          if ((n.textContent ?? "").includes(lab)) return parseFloat(getComputedStyle(n.parentElement!).fontSize);
        }
        return -1;
      }, label);
    expect(await labelFont(B("D2"), "선택중"), "선택중 글자 크기").toBeGreaterThanOrEqual(12);
    expect(await labelFont(B("D1"), "판매"), "판매 글자 크기").toBeGreaterThanOrEqual(12);
    expect(await labelFont(A("D2"), "내 좌석"), "내 좌석 글자 크기").toBeGreaterThanOrEqual(12);

    await a.context.close();
    await b.context.close();
  });

  test("범례: 좌석맵 격자 위, 1280에서 한 줄, 네 글자 포함", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await enterSeatMap(page, uniqueUser("legend"));
    const legend = page.getByTestId("legend");
    for (const t of ["빈 좌석", "선택 중", "판매됨", "내 좌석"]) await expect(legend).toContainText(t);
    const lb = await box(page, "legend");
    const first = await box(page, "seat-A1");
    expect(lb.y + lb.height, "범례가 첫 좌석 줄보다 위").toBeLessThanOrEqual(first.y + 1);
    expect(lb.height, "범례는 한 줄(높이 40px 미만)").toBeLessThan(40);
  });

  test("body 글자 16px, 좌석 칸 글자 12px 이상", async ({ page }) => {
    await enterSeatMap(page, uniqueUser("font"));
    expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toBe("16px");
    const seatFont = await page
      .getByTestId("seat-A2")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(seatFont).toBeGreaterThanOrEqual(12);
  });
});

test("409 안내: map-notice에 뜨고 첫 좌석 줄보다 위, 약 4초 뒤(10초 안) 사라진다", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterSeatMap(page, uniqueUser("notice"));
  await page.route(/\/seats\/[^/]+\/hold$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ code: "SEAT_ALREADY_HELD", message: "already held" }),
    });
  });

  const MSG = "방금 다른 분이 선택했어요";
  await page.getByTestId("seat-B3").click();
  const notice = page.getByTestId("map-notice");
  await expect(notice).toContainText(MSG);
  await expect(notice).toHaveAttribute("role", "alert");
  const t0 = Date.now();

  const nb = await box(page, "map-notice");
  const first = await box(page, "seat-A1");
  expect(nb.y + nb.height, "안내가 첫 좌석 줄보다 위").toBeLessThanOrEqual(first.y + 1);

  await expect(notice.filter({ hasText: MSG })).toHaveCount(0, { timeout: 10_000 });
  const elapsed = Date.now() - t0;
  expect(elapsed, `안내 유지 시간 ${elapsed}ms (3~6초)`).toBeGreaterThanOrEqual(3000);
  expect(elapsed).toBeLessThanOrEqual(6000);
});

test("409 재발: 두 번째 409 기준으로 다시 3초 이상 유지된다", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterSeatMap(page, uniqueUser("notice2"));
  await page.route(/\/seats\/[^/]+\/hold$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ code: "SEAT_ALREADY_HELD", message: "already held" }),
    });
  });
  const MSG = "방금 다른 분이 선택했어요";
  const notice = page.getByTestId("map-notice").filter({ hasText: MSG });

  await page.getByTestId("seat-B3").click();
  await expect(notice).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(notice).toBeVisible(); // 첫 안내가 아직 남아 있는 시점
  await page.getByTestId("seat-B4").click(); // 두 번째 409
  const t2 = Date.now();
  await page.waitForTimeout(2800);
  // 첫 409 기준 타이머라면 (~4.8초) 이미 사라졌을 시점 — 두 번째 기준이면 아직 보여야 한다
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCount(0, { timeout: 8_000 });
  const elapsed2 = Date.now() - t2;
  expect(elapsed2, `두 번째 409 뒤 유지 ${elapsed2}ms (3~6초)`).toBeGreaterThanOrEqual(3000);
  expect(elapsed2).toBeLessThanOrEqual(6500);
});

test("375px: 상태가 섞인 열의 좌석 높이가 빈 좌석과 같다(±1px)", async ({ browser }) => {
  const other = await newUserPage(browser, uniqueUser("mixo"));
  const viewerCtx = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const viewer = await viewerCtx.newPage();
  await enterSeatMap(viewer, uniqueUser("mixv"));
  const O = (id: string) => other.page.getByTestId(`seat-${id}`);
  const V = (id: string) => viewer.getByTestId(`seat-${id}`);

  // other: G1 결제해 SOLD, 이어서 G2 홀드(HELD). viewer: G3 홀드(MINE)
  await O("G1").click();
  await expect(O("G1")).toHaveAttribute("data-status", "MINE");
  await other.page.getByRole("button", { name: "결제하기" }).click();
  await other.page.getByRole("button", { name: "결제 성공" }).click();
  await expect(other.page.getByTestId("booking-status")).toContainText("예매가 확정되었습니다");
  await O("G2").click();
  await expect(O("G2")).toHaveAttribute("data-status", "MINE");
  await V("G3").click();
  await expect(V("G3")).toHaveAttribute("data-status", "MINE");
  await expect(V("G1")).toHaveAttribute("data-status", "SOLD", { timeout: 10_000 });
  await expect(V("G2")).toHaveAttribute("data-status", "HELD", { timeout: 10_000 });

  const h = async (id: string) => (await V(id).boundingBox())!.height;
  const ref = await h("B8"); // 빈 좌석만 있는 열의 좌석 높이
  for (const id of ["G1", "G2", "G3", "G5"]) {
    const hh = await h(id);
    expect(Math.abs(hh - ref), `${id} 높이 ${hh} vs 빈 열 좌석 ${ref}`).toBeLessThanOrEqual(1);
  }
  await other.context.close();
  await viewerCtx.close();
});

test("시간대가 America/New_York여도 공연 일시는 한국 시간 '6월 2일(일) 오전 3:00' (목록·좌석맵 머리)", async ({
  browser,
}: {
  browser: Browser;
}) => {
  const context = await browser.newContext({ timezoneId: "America/New_York", locale: "en-US" });
  const page = await context.newPage();
  const EXPECTED = "6월 2일(일) 오전 3:00";

  await page.goto(`/?user=${encodeURIComponent(uniqueUser("tz"))}`);
  const item = page
    .getByRole("link", { name: new RegExp(CONCERT_TITLE) })
    .or(page.getByRole("button", { name: new RegExp(CONCERT_TITLE) }))
    .first();
  await expect(item).toBeVisible();
  await expect(page.getByTestId("concert-datetime").first()).toContainText(EXPECTED);

  await item.click();
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("concert-datetime").first()).toContainText(EXPECTED);
  await context.close();
});
