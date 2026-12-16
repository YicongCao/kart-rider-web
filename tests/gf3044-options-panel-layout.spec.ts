import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page, TestInfo } from "playwright/test";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

const shotDir = process.env.GF3044_OPTIONS_PANEL_SHOT_DIR;

let server: ViteDevServer;

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-options-panel-layout", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await server?.close();
});

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number };

async function readLayout(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        right: rect.right, bottom: rect.bottom,
      };
    };
    const panel = document.querySelector(".trial-settings")!;
    const mask = getComputedStyle(panel, "::before");
    return {
      panel: box(panel),
      title: box(panel.querySelector("h2")!),
      mask: {
        top: mask.top, right: mask.right, bottom: mask.bottom, left: mask.left,
        backgroundColor: mask.backgroundColor,
      },
      rows: Array.from(panel.querySelectorAll(".practice-setting"), (row) => {
        const control = row.querySelector(".practice-switch, .gf-combobox-trigger, strong")!;
        const rowStyle = getComputedStyle(row);
        return {
          box: box(row),
          title: box(row.querySelector("span")!),
          control: box(control),
          controlBackground: getComputedStyle(control).backgroundImage,
          iconBackground: rowStyle.backgroundImage,
          iconSize: rowStyle.backgroundSize,
          buttons: Array.from(row.querySelectorAll("button"), (button) => ({
            text: (button.textContent ?? "").trim(),
            pressed: button.getAttribute("aria-pressed"),
            background: getComputedStyle(button).backgroundImage,
            box: box(button),
          })),
        };
      }),
    };
  });
}

function expectWithin(inner: Box, outer: Box, label: string) {
  expect(inner.x, `${label} left`).toBeGreaterThanOrEqual(outer.x - 0.5);
  expect(inner.y, `${label} top`).toBeGreaterThanOrEqual(outer.y - 0.5);
  expect(inner.right, `${label} right`).toBeLessThanOrEqual(outer.right + 0.5);
  expect(inner.bottom, `${label} bottom`).toBeLessThanOrEqual(outer.bottom + 0.5);
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const panel = page.locator(".trial-settings");
  const box = await panel.boundingBox();
  if (!box) throw new Error("settings panel has no box");
  const viewport = page.viewportSize()!;
  const clip = {
    x: Math.max(0, box.x - 8),
    y: Math.max(0, box.y - 8),
    width: Math.min(viewport.width, box.width + 16),
    height: Math.min(viewport.height, box.height + 16),
  };
  const panelShot = await page.screenshot({ clip });
  await testInfo.attach(`${name}-panel`, { body: panelShot, contentType: "image/png" });
  if (shotDir) {
    mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: join(shotDir, `${name}-panel.png`), clip });
    await page.screenshot({ path: join(shotDir, `${name}-room.png`) });
  }
}

for (const viewport of [
  { width: 1024, height: 768, touch: false },
  { width: 701, height: 505, touch: false },
  { width: 844, height: 390, touch: true },
  { width: 667, height: 375, touch: true },
]) {
  test(`practice-room settings render five aligned rows at ${viewport.width}×${viewport.height}`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.touch,
      hasTouch: viewport.touch,
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      await page.goto(server.resolvedUrls!.local[0], { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "单人计时赛" }).click();
      const panel = page.locator(".trial-settings");
      await expect(panel).toBeVisible();
      await panel.scrollIntoViewIfNeeded();

      const initial = await readLayout(page);
      expect(initial.rows).toHaveLength(5);
      expect(initial.title.bottom).toBeLessThanOrEqual(initial.panel.bottom);
      expect(initial.rows[0].box.y).toBeCloseTo(initial.title.bottom, 1);
      // options-panel.png paints three slot rows at these relative Y ranges
      // (56..79, 109..132 and 162..185 of 196); the live mask must cover all
      // of them so they cannot cut across the DOM rows.
      expect(initial.mask.backgroundColor).toBe("rgb(196, 206, 214)");
      expect(parseFloat(initial.mask.top)).toBeGreaterThanOrEqual(initial.panel.height * 32 / 196 - 1);
      expect(parseFloat(initial.mask.top)).toBeLessThanOrEqual(initial.panel.height * 56 / 196 + 1);
      expect(parseFloat(initial.mask.bottom)).toBeGreaterThanOrEqual(2);
      expect(parseFloat(initial.mask.bottom)).toBeLessThanOrEqual(initial.panel.height * 11 / 196 + 1);
      expect(parseFloat(initial.mask.left)).toBeGreaterThanOrEqual(2);
      expect(parseFloat(initial.mask.left)).toBeLessThanOrEqual(initial.panel.width * 86 / 212 + 1);
      expect(parseFloat(initial.mask.right)).toBeGreaterThanOrEqual(2);
      expect(parseFloat(initial.mask.right)).toBeLessThanOrEqual(initial.panel.width * 14 / 212 + 1);
      for (const [index, row] of initial.rows.entries()) {
        expectWithin(row.box, initial.panel, `row ${index}`);
        expectWithin(row.title, row.box, `row ${index} title`);
        expectWithin(row.control, row.box, `row ${index} control`);
        expect(row.title.right, `row ${index} title/control overlap`).toBeLessThanOrEqual(row.control.x + 0.5);
        expect(row.control.x).toBeCloseTo(initial.rows[0].control.x, 1);
        expect(row.control.width).toBeCloseTo(initial.rows[0].control.width, 1);
        if (index > 0) {
          expect(row.box.y, `row ${index} overlaps previous row`).toBeGreaterThanOrEqual(initial.rows[index - 1].box.bottom - 0.5);
        }
      }

      const [speed, era] = initial.rows;
      expect(speed.buttons.map((button) => button.text)).toEqual(["标准", "无限"]);
      expect(era.buttons.map((button) => button.text)).toEqual(["早期", "后期"]);
      expect(speed.buttons.map((button) => button.pressed)).toEqual(["true", "false"]);
      expect(era.buttons.map((button) => button.pressed)).toEqual(["false", "true"]);
      expect(speed.buttons[0].background).toContain("option-left-2.png");
      expect(era.buttons[1].background).toContain("option-right-2.png");
      for (const row of initial.rows.slice(3)) {
        expect(row.controlBackground).toContain("option-left-1.png");
        expect(row.controlBackground).toContain("option-right-1.png");
      }
      for (const row of [initial.rows[0], initial.rows[3], initial.rows[4]]) {
        expect(row.iconBackground).toContain("-icon.png");
        expect(row.iconSize).toBe("auto 65%");
      }
      const engine = panel.getByRole("combobox", { name: "物理内核" });
      await expect(engine).toHaveText("KartSim");
      expect(await engine.locator(".gf-combobox-label").evaluate(label => label.scrollWidth <= label.clientWidth)).toBe(true);
      if (viewport.touch) expect(initial.rows[2].control.height).toBeGreaterThanOrEqual(44);
      await capture(page, testInfo, `${viewport.width}x${viewport.height}-standard-late`);

      const toggle = async (selector: string) =>
        viewport.touch ? page.locator(selector).tap() : page.locator(selector).click();
      await toggle("[data-physics-engine]");
      const engines = panel.getByRole("listbox", { name: "物理内核" });
      await expect(engines.getByRole("option")).toHaveText(["TS", "WASM", "KartSim"]);
      await expect(engines).toBeInViewport({ ratio: 1 });
      await toggle('[data-option-value="wasm"]');
      await toggle('[data-room-speed="cn-s4"]');
      await toggle('[data-room-hud-era="early"]');
      await expect(page.locator('[data-room-speed="cn-s4"]')).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('[data-room-speed="cn-s7"]')).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator('[data-room-hud-era="late"]')).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator('[data-room-hud-era="early"]')).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('[data-room-speed="cn-s4"]')).toHaveCSS(
        "background-image",
        /option-right-2\.png/,
      );
      await expect(page.locator('[data-room-hud-era="early"]')).toHaveCSS(
        "background-image",
        /option-left-2\.png/,
      );

      const changed = await readLayout(page);
      await expect(engine).toHaveText("WASM");
      expect(changed.rows[0].buttons.map((button) => button.pressed)).toEqual(["false", "true"]);
      expect(changed.rows[1].buttons.map((button) => button.pressed)).toEqual(["true", "false"]);
      for (const row of changed.rows.slice(3)) {
        expect(row.control.width).toBeCloseTo(changed.rows[0].control.width, 1);
        expect(row.control.height).toBeCloseTo(changed.rows[0].control.height, 1);
      }

      await capture(page, testInfo, `${viewport.width}x${viewport.height}-infinite-early`);
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
