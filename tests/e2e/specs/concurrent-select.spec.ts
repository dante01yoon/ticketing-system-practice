import { expect, test } from "@playwright/test";
import { newUserPage, uniqueUser } from "./helpers";

const CLASH_MSG = "방금 다른 분이 선택했어요";

test("동시 선택: 같은 좌석을 동시에 누르면 정확히 한쪽만 MINE", async ({ browser }) => {
  const a = await newUserPage(browser, uniqueUser("clash-a"));
  const b = await newUserPage(browser, uniqueUser("clash-b"));
  const seat = "A1";
  const sa = a.page.getByTestId(`seat-${seat}`);
  const sb = b.page.getByTestId(`seat-${seat}`);
  await expect(sa).toHaveAttribute("data-status", "AVAILABLE");
  await expect(sb).toHaveAttribute("data-status", "AVAILABLE");

  await Promise.all([sa.click(), sb.click()]);

  // 결과가 정해질 때까지 기다린 뒤 정확히 한쪽만 MINE
  await expect
    .poll(async () => {
      const sts = [await sa.getAttribute("data-status"), await sb.getAttribute("data-status")];
      return sts.filter((s) => s === "MINE").length;
    })
    .toBe(1);

  const aWon = (await sa.getAttribute("data-status")) === "MINE";
  const loser = aWon ? b : a;
  const loserSeat = aWon ? sb : sa;

  await expect(loser.page.getByRole("alert").filter({ hasText: CLASH_MSG })).toBeVisible();
  await expect(loserSeat).toHaveAttribute("data-status", "HELD");

  await a.context.close();
  await b.context.close();
});

test("폴링: 한쪽이 잡은 다른 좌석이 새로고침 없이 상대 화면에서 HELD로 바뀐다", async ({ browser }) => {
  const a = await newUserPage(browser, uniqueUser("poll-a"));
  const b = await newUserPage(browser, uniqueUser("poll-b"));
  const seat = "C3";
  await expect(b.page.getByTestId(`seat-${seat}`)).toHaveAttribute("data-status", "AVAILABLE");

  await a.page.getByTestId(`seat-${seat}`).click();
  await expect(a.page.getByTestId(`seat-${seat}`)).toHaveAttribute("data-status", "MINE");

  // 좌석맵 3초 폴링, 10초 이내 (b는 새로고침·클릭 없음)
  await expect(b.page.getByTestId(`seat-${seat}`)).toHaveAttribute("data-status", "HELD", { timeout: 10_000 });

  await a.context.close();
  await b.context.close();
});
