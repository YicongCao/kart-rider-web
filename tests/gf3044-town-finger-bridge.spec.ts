/*
 * COL-014: the village_I02 finger bridge is road-tagged through its
 * TexProperty (<road sound="돌다리">) but its geometry node is not named
 * Road*. The reviewed source ranges keep only the eight central deck
 * triangles, so a kart crossing the canal climbs the arch instead of
 * falling through the hole.
 *
 * This also exercises the production entry: a track without mechanics.json
 * must not parse the dev server's index.html fallback as JSON.
 */
import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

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
  vite = await createServer({
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  await vite.listen();
  url = vite.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  await vite?.close();
});

async function startTrack(page: Page, trackId: string, kartId?: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => Boolean((window as any).kartGame));
  await page.evaluate(({ id, kart }) =>
    (window as any).kartGame.startTrack(id, kart), { id: trackId, kart: kartId });
  await page.waitForFunction(() =>
    (window as any).kartGame.snapshot().phase === "countdown");
  await page.evaluate(() => {
    (window as any).__kartDebug.game.gridElapsed = 6.5;
  });
  await page.waitForFunction(() =>
    (window as any).kartGame.snapshot().phase === "racing");
}

for (const [kartId, speed] of [
  ["cotton6", 22],
  ["cotton1", 25.9],
  ["cotton6", 34.4],
] as const) {
  test(`014 village_I02 finger bridge supports a real-entry crossing (${kartId}, ${speed} m/s)`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await startTrack(page, "village_I02", kartId);
    await page.evaluate((initialSpeed) => {
      const { game } = (window as any).__kartDebug;
      const route = game.world.route;
      let index = 0;
      for (let i = 0; i < route.points.length; i++) {
        if (Math.abs(route.points[i].s - 1950) <
            Math.abs(route.points[index].s - 1950)) index = i;
      }
      game.routeHint = index;
      game.previousProgress = route.points[index].s;
      game.lastGroundedRouteIndex = index;
      game.vehicle.resetPose(119.26, 8.578, -262, Math.PI, initialSpeed);
    }, speed);
    await page.keyboard.down("ArrowUp");
    const samples: { x: number; y: number; z: number; grounded: boolean | null;
      collisions: number; phase: string }[] = [];
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(100);
      samples.push(await page.evaluate(() => {
        const state = (window as any).__kartDebug.game.vehicle.state;
        return {
          x: +state.x.toFixed(2),
          y: +state.y.toFixed(2),
          z: +state.z.toFixed(2),
          grounded: state.suspension?.grounded ?? null,
          collisions: state.collisionCount,
          phase: (window as any).__kartDebug.game.phase,
        };
      }));
      if (samples[samples.length - 1].z < -302) break;
    }
    await page.keyboard.up("ArrowUp");
    expect(samples.at(-1)!.z).toBeLessThan(-300);
    expect(Math.max(...samples.map((sample) => sample.y))).toBeGreaterThan(11);
    expect(samples.at(-1)!.grounded).toBe(true);
    expect(samples.at(-1)!.collisions).toBe(0);
    expect(errors).toEqual([]);
    await page.close();
  });
}

test("native mechanics sidecars still load through the room entry", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startTrack(page, "village_R14");
  expect(await page.evaluate(() =>
    Boolean((window as any).__kartDebug.game.world.mechanics))).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
});
