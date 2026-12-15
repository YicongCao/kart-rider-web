import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const LANDSCAPE = { width: 844, height: 390 };
const PORTRAIT = { width: 390, height: 844 };

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

let vite: ViteDevServer;
let url: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  vite = await startIsolatedViteServer("mobile-landscape", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = vite.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

async function openRoom(page: Page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.locator('[data-screen="room"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "开始 F5", exact: true })).toBeEnabled();
}

async function rotate(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
}

async function phase(page: Page) {
  return page.evaluate(() => (window as any).kartGame.snapshot().phase as string);
}

async function gameSnapshot(page: Page) {
  return page.evaluate(() => (window as any).kartGame.snapshot());
}

async function holdTouch(page: Page, selector: string) {
  const target = page.locator(selector);
  const box = (await target.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  return async () => {
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
  };
}

async function thumbControls(page: Page) {
  const buttons = page.locator("[data-touch-controls] [data-control]");
  await expect(buttons).toHaveCount(6);
  const controls = await buttons.evaluateAll(elements => Object.fromEntries(elements.map(element => {
    const rect = element.getBoundingClientRect();
    const name = element.getAttribute("data-control")!;
    const xCenter = rect.left + rect.width / 2;
    const yCenter = rect.top + rect.height / 2;
    return [name, {
      x: xCenter, y: yCenter, size: Math.min(rect.width, rect.height),
      reachable: document.elementFromPoint(xCenter, yCenter)?.closest("[data-control]") === element,
      inBounds: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
    }];
  })));
  for (const [name, button] of Object.entries(controls)) {
    expect(button.reachable && button.inBounds, name).toBe(true);
    expect(button.size, name).toBeGreaterThanOrEqual(["left", "right", "drift"].includes(name) ? 70 : 44);
  }
  const middle = page.viewportSize()!.width / 2;
  expect(controls.left.x).toBeLessThan(controls.right.x);
  expect(controls.right.x).toBeLessThan(middle);
  expect(controls.throttle.x).toBeGreaterThan(middle);
  expect(controls.drift.x).toBeGreaterThan(controls.throttle.x);
  expect(controls.boost.y).toBeLessThan(controls.brake.y);
  return (name: string, id: number) => ({ id, x: controls[name].x, y: controls[name].y });
}

test("portrait gate sits above native pickers and restores them after rotation", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({
    viewport: LANDSCAPE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await openRoom(page);
    await page.locator('[data-menu-action="tracks"]').tap();
    const picker = page.getByRole("dialog", { name: "选择赛道" });
    const search = picker.getByRole("searchbox");
    await expect(picker).toBeVisible();
    await search.fill("城镇 运河");
    await picker.locator('[data-track-id="village_I04"]').tap();
    await expect(picker.getByRole("button", { name: "确认" })).toBeEnabled();

    await rotate(page, PORTRAIT);
    const gate = page.locator(".orientation-gate");
    await expect(gate).toBeVisible();
    await expect(gate.locator("#orientation-gate-title")).toHaveText("请横屏游玩");
    expect(await page.evaluate(() => {
      const dialog = document.querySelector<HTMLDialogElement>(".orientation-gate")!;
      const center = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return center === dialog || dialog.contains(center);
    })).toBe(true);
    expect(await picker.evaluate((dialog: HTMLDialogElement) => dialog.open)).toBe(true);

    await page.keyboard.press("F5");
    await page.keyboard.press("ArrowUp");
    await page.touchscreen.tap(PORTRAIT.width / 2, 422);
    await page.waitForTimeout(250);
    expect(await phase(page)).toBe("menu");
    expect(await page.evaluate(() => (window as any).__kartDebug.game.input.snapshot())).toEqual({
      throttle: false, brake: false, steer: 0, drift: false, boost: false,
    });
    expect(await picker.evaluate((dialog: HTMLDialogElement) => dialog.open)).toBe(true);

    await rotate(page, LANDSCAPE);
    await expect(gate).toBeHidden();
    await expect(picker).toBeVisible();
    await expect(search).toHaveValue("城镇 运河");
    await picker.getByRole("button", { name: "确认" }).tap();
    await expect(page.locator('[data-screen="room"]')).toBeVisible();
    await expect(page.locator('[data-menu-action="tracks"]')).toHaveAccessibleName(/城镇 运河/);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("a narrow desktop mouse window keeps the normal game UI", async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({ viewport: PORTRAIT });
  try {
    await openRoom(page);
    await expect(page.locator(".orientation-gate")).toBeHidden();
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
  } finally {
    await page.close();
  }
});

test("a touchscreen desktop with a fine mouse pointer keeps the room playable in portrait", async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({ viewport: { width: 480, height: 800 } });
  await page.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: 10,
  }));
  try {
    await openRoom(page);
    expect(await page.evaluate(() => ({
      points: navigator.maxTouchPoints,
      coarse: matchMedia("(pointer: coarse)").matches,
      fine: matchMedia("(pointer: fine)").matches,
    }))).toEqual({ points: 10, coarse: false, fine: true });
    await expect(page.locator(".orientation-gate")).toBeHidden();
    await page.keyboard.press("F5");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
    await expect(page.locator(".orientation-gate")).toBeHidden();
  } finally {
    await page.close();
  }
});

test("an identifiable phone keeps the portrait gate when a mouse makes the pointer fine", async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await browser.newPage({
    viewport: LANDSCAPE,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) " +
      "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: 5,
  }));
  try {
    await openRoom(page);
    expect(await page.evaluate(() => ({
      coarse: matchMedia("(pointer: coarse)").matches,
      fine: matchMedia("(pointer: fine)").matches,
    }))).toEqual({ coarse: false, fine: true });
    await expect(page.locator(".orientation-gate")).toBeHidden();

    await rotate(page, PORTRAIT);
    const gate = page.locator(".orientation-gate");
    await expect(gate).toBeVisible();
    await expect(gate.locator("#orientation-gate-title")).toHaveText("请横屏游玩");
    await page.keyboard.press("F5");
    await page.waitForTimeout(200);
    expect(await phase(page)).toBe("menu");
  } finally {
    await page.close();
  }
});

test("countdown freezes in portrait and resumes in landscape", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({
    viewport: LANDSCAPE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  try {
    await openRoom(page);
    await page.locator('[data-menu-action="start"]').tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
    await page.waitForFunction(() => (window as any).__kartDebug.game.gridElapsed > 1.2);

    await rotate(page, PORTRAIT);
    await expect(page.locator(".orientation-gate")).toBeVisible();
    const frozenAtGate = await page.evaluate(() => (window as any).__kartDebug.game.gridElapsed as number);
    await page.waitForTimeout(1800);
    expect(await phase(page)).toBe("countdown");
    const frozen = await page.evaluate(() => (window as any).__kartDebug.game.gridElapsed as number);
    expect(frozen).toBe(frozenAtGate);

    await rotate(page, LANDSCAPE);
    await expect(page.locator(".orientation-gate")).toBeHidden();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
  } finally {
    await page.close();
  }
});

test("racing clock and held input suspend across portrait, while manual pause is preserved", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({
    viewport: LANDSCAPE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  let releaseThrottle = async () => {};
  try {
    await openRoom(page);
    await page.locator('[data-menu-action="start"]').tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    releaseThrottle = await holdTouch(page, '[data-control="throttle"]');
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 5);
    expect(await page.evaluate(() => (window as any).__kartDebug.game.input.snapshot().throttle)).toBe(true);

    await rotate(page, PORTRAIT);
    await expect(page.locator(".orientation-gate")).toBeVisible();
    const frozenAtGate = await gameSnapshot(page);
    await page.waitForTimeout(900);
    const frozen = await gameSnapshot(page);
    expect(frozen.phase).toBe("racing");
    expect(frozen.time).toBe(frozenAtGate.time);
    expect(frozen.x).toBe(frozenAtGate.x);
    expect(frozen.z).toBe(frozenAtGate.z);
    expect(await page.evaluate(() => (window as any).__kartDebug.game.orientationSuspended)).toBe(true);
    expect(await page.evaluate(() => (window as any).__kartDebug.game.input.snapshot())).toEqual({
      throttle: false, brake: false, steer: 0, drift: false, boost: false,
    });

    await page.keyboard.press("ArrowUp");
    await page.touchscreen.tap(PORTRAIT.width / 2, PORTRAIT.height - 80);
    await page.waitForTimeout(250);
    expect((await gameSnapshot(page)).time).toBe(frozen.time);

    await rotate(page, LANDSCAPE);
    await expect(page.locator(".orientation-gate")).toBeHidden();
    await page.waitForTimeout(700);
    const resumed = await gameSnapshot(page);
    expect(resumed.phase).toBe("racing");
    expect(resumed.time).toBeGreaterThan(frozen.time + 0.25);
    expect(resumed.time).toBeLessThan(frozen.time + 1.5);
    expect(await page.evaluate(() => (window as any).__kartDebug.game.orientationSuspended)).toBe(false);

    await page.locator('[data-hud-action="pause"]').tap();
    const pause = page.getByRole("dialog", { name: "菜单", exact: true });
    await expect(pause).toBeVisible();
    const paused = await gameSnapshot(page);
    await rotate(page, PORTRAIT);
    await expect(page.locator(".orientation-gate")).toBeVisible();
    await rotate(page, LANDSCAPE);
    await expect(page.locator(".orientation-gate")).toBeHidden();
    await expect(pause).toBeVisible();
    expect(await phase(page)).toBe("paused");
    expect((await gameSnapshot(page)).time).toBe(paused.time);
  } finally {
    await releaseThrottle();
    await page.close();
  }
});

test("rotation during async loading does not duplicate or skip the launch", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({
    viewport: LANDSCAPE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  const errors: string[] = [];
  let routeRequests = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/assets/tracks/village_R03/route.json", async (route) => {
    routeRequests += 1;
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem("kart-rider-remake.menu-track.v1", "village_R03");
    localStorage.setItem("kart-rider-remake.menu-kart.v1", "cotton6");
  });
  try {
    await openRoom(page);
    await page.locator('[data-menu-action="start"]').tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "loading");
    await rotate(page, PORTRAIT);
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown", null, {
      timeout: 30_000,
    });
    const first = await page.evaluate(() => ({
      grid: (window as any).__kartDebug.game.gridElapsed as number,
      track: (window as any).kartGame.snapshot().track as string,
    }));
    expect(first.track).toBe("village_R03");
    await page.waitForTimeout(1300);
    expect(await phase(page)).toBe("countdown");
    expect(await page.evaluate(() => (window as any).__kartDebug.game.gridElapsed as number))
      .toBeCloseTo(first.grid, 5);

    await rotate(page, LANDSCAPE);
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    expect(routeRequests).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("667×375 landscape room keeps pickers, touch launch and HUD controls reachable", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({
    viewport: { width: 667, height: 375 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  try {
    await openRoom(page);
    for (const name of ["start", "tracks", "karts"]) {
      await expect(page.locator(`[data-menu-action="${name}"]`)).toBeInViewport();
    }

    await page.locator('[data-menu-action="tracks"]').tap();
    const trackPicker = page.getByRole("dialog", { name: "选择赛道" });
    await expect(trackPicker.getByRole("button", { name: "确认" })).toBeInViewport();
    await trackPicker.getByRole("button", { name: "取消" }).tap();

    await page.locator('[data-menu-action="karts"]').tap();
    const inventory = page.getByRole("dialog", { name: "我的物品" });
    await expect(inventory.getByRole("button", { name: "确定" })).toBeInViewport();
    await inventory.getByRole("button", { name: "取消" }).tap();

    await page.locator('[data-menu-action="start"]').tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await expect(page.locator(".race-hud")).toBeVisible();
    await expect(page.locator("[data-touch-controls]")).toBeVisible();
    await thumbControls(page);
    const release = await holdTouch(page, '[data-control="throttle"]');
    try {
      await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 3);
    } finally {
      await release();
    }
  } finally {
    await page.close();
  }
});

test("sliding across the steering pads preserves held pedals and cancels cleanly", async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: LANDSCAPE, hasTouch: true, isMobile: true });
  const session = await page.context().newCDPSession(page);
  const input = () => page.evaluate(() => (window as any).__kartDebug.game.input.snapshot());
  const idle = { throttle: false, brake: false, steer: 0, drift: false, boost: false };
  try {
    await openRoom(page);
    await page.locator('[data-menu-action="start"]').tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const point = await thumbControls(page);
    const gas = point("throttle", 1);
    const drift = point("drift", 3);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [gas] });
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 30);
    await page.mouse.click(gas.x, gas.y);
    expect(await input()).toEqual({ ...idle, throttle: true });
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [gas, point("left", 2), drift] });
    const sliding = { ...idle, throttle: true, drift: true };
    expect(await input()).toEqual({ ...sliding, steer: -1 });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [gas, point("right", 2), drift] });
    await expect.poll(input).toEqual({ ...sliding, steer: 1 });
    await expect(page.locator('[data-control="left"]')).not.toHaveClass(/is-down/);
    await expect(page.locator('[data-control="right"]')).toHaveClass(/is-down/);
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [gas, point("brake", 2), drift] });
    await expect.poll(input).toEqual(sliding);
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [gas, point("left", 2), drift] });
    await expect.poll(input).toEqual({ ...sliding, steer: -1 });
    await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await expect.poll(input).toEqual(idle);
    await expect(page.locator("[data-control].is-down")).toHaveCount(0);
    await page.getByRole("button", { name: "复位车辆" }).tap();
    await expect(page.locator(".race-hud")).toHaveClass(/is-reset-flash/);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point("brake", 4), point("boost", 5)] });
    expect(await input()).toEqual({ ...idle, brake: true, boost: true });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    expect(await input()).toEqual(idle);
  } finally {
    await session.detach();
    await page.close();
  }
});

test("844×390 landscape touch HUD respects safe-area insets and keeps late era controls usable", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({
    viewport: LANDSCAPE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 0, left: 44, bottom: 21, right: 44 },
  });
  let release = async () => {};
  try {
    await openRoom(page);
    const start = page.locator('[data-menu-action="start"]');
    const startBox = (await start.boundingBox())!;
    expect(startBox.x).toBeGreaterThanOrEqual(44);
    expect(startBox.x + startBox.width).toBeLessThanOrEqual(LANDSCAPE.width - 44);

    await page.locator('[data-room-hud-era="late"]').tap();
    await expect(page.locator('[data-room-hud-era="late"]')).toHaveAttribute("aria-pressed", "true");
    await start.tap();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");

    const controls = page.locator("[data-touch-controls]");
    await expect(controls).toBeVisible();
    await thumbControls(page);
    const controlsBox = (await controls.boundingBox())!;
    expect(controlsBox.x).toBeGreaterThanOrEqual(44);
    expect(controlsBox.x + controlsBox.width).toBeLessThanOrEqual(LANDSCAPE.width - 44);
    expect(controlsBox.y + controlsBox.height).toBeLessThanOrEqual(LANDSCAPE.height - 21);

    release = await holdTouch(page, '[data-control="throttle"]');
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 5);
    await release();
    release = async () => {};

    const right = page.locator('[data-control="right"]');
    const rightBox = (await right.boundingBox())!;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: rightBox.x + rightBox.width / 2, y: rightBox.y + rightBox.height / 2 }],
    });
    await expect.poll(() => page.evaluate(() => (window as any).__kartDebug.game.input.snapshot().steer)).toBe(1);
    await expect(right).toHaveClass(/is-down/);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await release();
    await session.detach();
    await page.close();
  }
});
