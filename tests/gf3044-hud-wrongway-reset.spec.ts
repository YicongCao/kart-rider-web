import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

let server: ViteDevServer;
let baseUrl: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-hud-wrongway-reset", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  baseUrl = server.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  server?.httpServer?.closeAllConnections();
  await server?.close();
});

async function enterRace(page: Page, query = "") {
  await page.goto(baseUrl + query, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.locator('[data-screen="room"] [data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill("cotton6");
  await page.locator('[data-kart-id="cotton6"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
  await page.waitForFunction(() => {
    const state = (window as any).kartGame.snapshot();
    return state.phase === "racing" && state.time > 0.25;
  }, null, { timeout: 30_000 });
}

async function faceWrongWay(page: Page, speed = 18) {
  await page.evaluate(speed => {
    const game = (window as any).__kartDebug.game;
    const state = game.vehicle.state;
    const sample = game.world.route.query(state.x, state.z, game.routeHint, state.y);
    const yaw = Math.atan2(-sample.forward[0], -sample.forward[2]);
    game.vehicle.resetPose(state.x, state.y, state.z, yaw, speed);
  }, speed);
}

async function faceForward(page: Page) {
  await page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    const state = game.vehicle.state;
    const sample = game.world.route.query(state.x, state.z, game.routeHint, state.y);
    const yaw = Math.atan2(sample.forward[0], sample.forward[2]);
    game.vehicle.resetPose(state.x, state.y, state.z, yaw, 18);
  });
}

for (const query of ["?gf3044Wasm=0", "?gf3044WasmRaceCore=1"]) {
  test(`F5 wrong-way feedback follows sustained travel with ${query}`, async ({ page }) => {
    test.setTimeout(60_000);
    await enterRace(page, query);
    const engine = await page.evaluate(() => {
      const api = (window as any).kartGame;
      return { vehicle: api.snapshot().physicsEngine, core: !!api.gf3044RaceCoreStats() };
    });
    expect(engine).toEqual({ vehicle: "gf3044", core: query.includes("RaceCore") });
    const sign = page.locator("[data-wrong-way]");
    const advance = async (seconds: number) => {
      const start = await page.evaluate(() => (window as any).kartGame.snapshot().time);
      await page.waitForFunction(until => (window as any).kartGame.snapshot().time >= until, start + seconds);
    };
    await faceWrongWay(page, -18);
    await advance(1.1);
    await expect(sign).toBeHidden();
    await faceWrongWay(page);
    await advance(0.4);
    await expect(sign).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-pause-overlay]")).toBeVisible();
    await page.waitForTimeout(1_050);
    await page.keyboard.press("Escape");
    await advance(0.2);
    await expect(sign).toBeHidden();
    await expect(sign).toBeVisible();
    await page.keyboard.press("r");
    await expect(sign).toBeHidden({ timeout: 250 });
  });
}

test("online wrong-way feedback uses confirmed motion and follows each spectator target silently", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(baseUrl);
  const result = await page.evaluate(async () => {
    const { RaceView } = await import("/src/online/race-view.ts");
    const { installSharedGf3044RaceCore } = await import("/src/game/gf3044-race-core-browser.ts");
    const { getSharedGf3044RaceCore } = await import("/src/game/gf3044-race-core.ts");
    const view = new RaceView(document.querySelector("#game-canvas"), document.querySelector("#game-ui"),
      () => {}, () => {});
    const entries = [0, 1, 2].map(seat => ({ seat, kartId: "cotton6" }));
    const spec = { entries, trackId: "village", laps: 2 };
    await Promise.all([view.load(spec), installSharedGf3044RaceCore()]);
    view.start(0, spec);
    const { state, race } = getSharedGf3044RaceCore().readFrame();
    const { p: position, f: forward } = view.world.route.points[0];
    const [startX, startY, startZ] = position;
    const yaw = Math.atan2(forward[0], forward[2]);
    const camera = { x: startX, y: startY + 3, z: startZ - 5, targetX: startX, targetY: startY,
      targetZ: startZ, upX: 0, upY: 1, upZ: 0, fov: 60 };
    const parked = { ...state, x: startX, y: startY, z: startZ, yaw };
    const reverse = { ...parked, yaw: yaw + Math.PI, vx: -10 * forward[0], vz: -10 * forward[2] };
    const remotes = [1, 2].map(seat => ({ ...reverse, seat, routeIndex: 0, resetSeq: 0, wrongWay: false }));
    const sign = document.querySelector("[data-wrong-way]")!;
    const sounds: boolean[] = [];
    const visible = () => !sign.classList.contains("is-hidden");
    view.audio.sfx = (name: string) => { if (name === "wrongWay") sounds.push(visible()); };
    const render = (step: number, reversing: boolean, target = 0, resetSeq = 0) => {
      const local = { state: reversing ? parked : reverse, camera, race: { ...race, wrongWay: !reversing } };
      const confirmed = { state: { ...reversing ? reverse : parked, step }, camera,
        race: { ...race, forward, wrongWay: !reversing } };
      const follow = target ? { seat: target, camera, lapSteps: [] } : undefined;
      const snapshot = { step, deadline: 10_000, remotes, follow,
        local: { seat: 0, lapSteps: [], resetSeq, finishStep: target ? 1 : null, dnfStep: null } };
      view.render({ seat: 0, local, camera, confirmed, snapshot, remotes, follow, watching: !!target, elapsed: 8_000 },
        performance.now(), new Map());
      return visible();
    };
    const driving = [render(1, false), render(501, false), render(550, true), render(1_049, true),
      render(1_050, true), render(1_050, true), render(1_051, true, 0, 1)];
    const watching = [render(1_600, true, 1), render(2_100, true, 1), render(2_101, true, 2),
      render(2_600, true, 2), render(2_601, true, 2)];
    view.stop();
    return { driving, watching, sounds, stopped: visible() };
  });
  expect(result).toEqual({
    driving: [false, false, false, false, true, true, false],
    watching: [false, true, false, false, true],
    sounds: [true],
    stopped: false,
  });
});

for (const viewport of [
  { width: 1024, height: 768, mobile: false },
  { width: 844, height: 390, mobile: true },
]) {
  test(`native wrong-way and reset feedback at ${viewport.width}×${viewport.height}`, async ({ browser }, testInfo) => {
    test.setTimeout(120_000);
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.mobile,
      reducedMotion: "no-preference",
    });
    const pageErrors: string[] = [];
    const wrongWayImages: string[] = [];
    const wrongWayAudio: string[] = [];
    const resetAudio: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path === "/assets/ui/gf3044/hud/wrongway.png") wrongWayImages.push(path);
      if (path === "/assets/audio/wrongway.flac") wrongWayAudio.push(path);
      if (path === "/assets/audio/reset.flac") resetAudio.push(path);
    });

    try {
      await enterRace(page);

      const wrongWay = page.locator("[data-wrong-way]");
      const flag = wrongWay.locator("img");
      const overlay = page.locator("[data-reset-flash]");
      const hud = page.locator(".race-hud");

      await expect(wrongWay).toHaveClass(/is-hidden/);
      await faceWrongWay(page);
      await expect(wrongWay).toBeVisible();
      await expect(flag).toHaveAttribute("src", "/assets/ui/gf3044/hud/wrongway.png");
      expect(await flag.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight };
      })).toEqual({ width: 128, height: 128 });
      expect((await wrongWay.textContent())?.trim()).toBe("");
      expect(await flag.evaluate((image) => {
        const style = getComputedStyle(image);
        return {
          name: style.animationName,
          duration: style.animationDuration,
          iterations: style.animationIterationCount,
        };
      })).toEqual({ name: "wrongway-pulse", duration: "1s", iterations: "infinite" });

      const box = await wrongWay.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBe(viewport.width === 1024 ? 128 : 84);
      expect(box!.x + box!.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(box!.y).toBeGreaterThan(0);
      expect(box!.y + box!.height).toBeLessThan(viewport.height);
      await expect.poll(() => wrongWayImages.length).toBe(1);
      await expect.poll(() => wrongWayAudio.length).toBe(1);
      await testInfo.attach(`wrongway-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.waitForTimeout(1_200);
      await expect(wrongWay).toBeVisible();
      expect(await flag.evaluate((image) => image.getAnimations()[0]?.playState)).toBe("running");

      await faceForward(page);
      await expect(wrongWay).toBeHidden();
      await expect.poll(() => wrongWayAudio.length).toBe(1);

      await expect(overlay).toBeHidden();
      await page.keyboard.press("r");
      await expect(overlay).toBeVisible();
      await expect(hud).toHaveClass(/is-reset-flash/);
      await expect.poll(() => resetAudio.length).toBe(1);
      expect(await overlay.boundingBox()).toEqual({
        x: 0, y: 0, width: viewport.width, height: viewport.height,
      });
      await testInfo.attach(`reset-${viewport.width}x${viewport.height}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await expect(overlay).toBeHidden({ timeout: 1_000 });
      await expect(hud).not.toHaveClass(/is-reset-flash/);

      await page.evaluate(() => (window as any).__kartDebug.game.resetVehicle(true));
      await expect(overlay).toBeVisible();
      await expect(overlay).toBeHidden({ timeout: 1_000 });

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.keyboard.press("r");
      await page.waitForTimeout(120);
      await expect(overlay).toBeHidden();
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
