import { expect, type Locator, type Page } from "playwright/test";

export const viewports = [
  { width: 1280, height: 800 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 640, height: 320 },
];

export async function expectEntry(page: Page) {
  const buttons = page.getByRole("navigation", { name: "比赛模式" }).getByRole("button");
  await expect(buttons).toHaveText(["多人竞速赛", "单人计时赛", "多人道具赛"]);
  await expect(buttons.last()).toBeDisabled();
  await expect(buttons.last()).toHaveAccessibleDescription("暂未开放");
  await expectTargets(buttons);
}

export async function expectTargets(buttons: Locator) {
  expect(await buttons.count()).toBeGreaterThan(0);
  for (const button of await buttons.all()) {
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
}

export async function expectCentered(dialog: Locator) {
  await expect(dialog).toBeVisible();
  const geometry = await dialog.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const footer = el.querySelector("footer")!.getBoundingClientRect();
    const body = el.querySelector(".trial-track-grid, .trial-inventory-catalog, .duel-options")!;
    const header = el.querySelector("header")!.getBoundingClientRect();
    const previous = body.scrollTop;
    body.scrollTop = body.scrollHeight;
    const fixed = footer.top === el.querySelector("footer")!.getBoundingClientRect().top;
    body.scrollTop = previous;
    return {
      dx: Math.abs(rect.left + rect.right - innerWidth) / 2,
      dy: Math.abs(rect.top + rect.bottom - innerHeight) / 2,
      gap: Math.min(rect.top, rect.left, innerWidth - rect.right, innerHeight - rect.bottom),
      minimum: innerHeight >= 800 ? 32 : innerHeight >= 390 ? 12 : innerHeight >= 375 ? 10 : 8,
      header: header.top >= rect.top && header.height >= 24,
      inside: footer.bottom <= rect.bottom && body.getBoundingClientRect().bottom <= footer.top + 1,
      overflow: el.scrollWidth - el.clientWidth,
      fixed,
    };
  });
  expect(geometry.dx).toBeLessThanOrEqual(2);
  expect(geometry.dy).toBeLessThanOrEqual(2);
  expect(geometry.gap).toBeGreaterThanOrEqual(geometry.minimum);
  expect(geometry).toMatchObject({ header: true, inside: true, fixed: true, overflow: 0 });
  await expectTargets(dialog.locator("footer button:visible"));
}

export async function expectKartSearch(dialog: Locator, options: Locator) {
  const search = dialog.getByRole("searchbox", { name: "搜索车辆" });
  for (const [query, text] of [
    ["C1", "C1"], ["R4", "R4"], ["分级4", "R4"], ["4", "R4"],
    ["道具车", "道具车"], ["竞速车", "竞速车"], ["1", "C1"], ["XUN", "迅"],
  ]) {
    await search.fill(query);
    await expect(options.filter({ hasText: text }).first(), query).toBeAttached();
  }
  await search.fill("no_matching_kart_000");
  await expect(dialog.getByText("没有匹配项")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "确定" })).toBeDisabled();
  await expectCentered(dialog);
  await search.fill("");
}
