import { existsSync } from "node:fs";
import { expect, test } from "playwright/test";
import { scenePixelRatio } from "../src/game/world";
import { startIsolatedViteServer } from "./support/isolated-vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path): path is string => !!path && existsSync(path));

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

test("scene resolution keeps small screens sharp and bounds Retina supersampling", () => {
  expect(scenePixelRatio(844, 390, 3)).toBe(2);
  expect(scenePixelRatio(960, 720, 2)).toBe(2);
  expect(scenePixelRatio(3840, 2160, 2)).toBe(1);
  expect(scenePixelRatio(1920, 1080, 1)).toBe(1);
  expect(scenePixelRatio(2560, 1440, 2)).toBeCloseTo(Math.sqrt(1.125));
});

test("only sustained slow racing frames reduce the GL buffer, leaving layout and simulation untouched", async ({ browser }) => {
  test.setTimeout(90_000);
  const server = await startIsolatedViteServer("scene-resolution", { logLevel: "silent" });
  const page = await browser.newPage({ viewport: { width: 1728, height: 1117 }, deviceScaleFactor: 2 });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(server.resolvedUrls!.local[0]);
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.locator('[data-menu-action="start"]').click();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    const result = await page.evaluate(() => {
      const { world, game } = (window as any).__kartDebug;
      const renderer = world.renderer;
      const canvas = renderer.domElement;
      const initialTime = game.vehicle.state.time;
      const dimensions = () => ({
        ratio: renderer.getPixelRatio(),
        pixels: canvas.width * canvas.height,
        css: [canvas.clientWidth, canvas.clientHeight],
        blurPixels: world.boostFrame.width * world.boostFrame.height,
        score: document.querySelector(".race-score")!.getBoundingClientRect().toJSON(),
      });
      const frames = (count: number, delta: number, racing = true) => {
        for (let frame = 0; frame < count; frame++) world.update(delta, racing);
      };
      world.resize();
      const full = dimensions();
      frames(90, 0.04, false);
      frames(29, 0.033);
      frames(61, 1 / 60);
      const normal = dimensions();
      frames(30, 0.033);
      frames(60, 1 / 60);
      world.render(0.03);
      const reduced = dimensions();
      frames(450, 0.033);
      const floor = dimensions();
      world.resize();
      world.render();
      return { full, normal, reduced, floor, reset: dimensions(), elapsed: game.vehicle.state.time - initialTime };
    });
    expect(result.full.ratio).toBeGreaterThan(1);
    expect(result.full.pixels).toBeLessThanOrEqual(2 * 1920 * 1080);
    expect(result.full.blurPixels).toBeLessThanOrEqual(1920 * 1080);
    expect(result.normal).toEqual(result.full);
    expect(result.reduced.ratio).toBeCloseTo(result.full.ratio * 0.85);
    expect(result.reduced.pixels).toBeLessThan(result.full.pixels);
    expect(result.reduced.css).toEqual([1728, 1117]);
    expect(result.reduced.score).toEqual(result.full.score);
    expect(result.floor.ratio).toBe(1);
    expect(result.reset).toEqual(result.full);
    expect(result.elapsed).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    server.httpServer?.closeAllConnections();
    await server.close();
  }
});
