/*
 * Production-entry check for the GF3044 frame clock.
 *
 * The normal practice-room F5 path must select `?gf3044WasmFrameClock=1`,
 * drive the real vehicle with <=2 ms steps, and keep the default path
 * untouched when the switch is absent. Pause/resume/restart must reset the
 * pending clock and latched input so a suspended page cannot catch up with
 * physics time or replay a held key edge.
 */
import { existsSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));

let server: ViteDevServer;
const baseUrl = () => {
  const url = server?.resolvedUrls?.local[0];
  if (!url) throw new Error("Vite did not expose a local URL");
  return url;
};

/**
 * Reserve an explicit loopback port instead of passing `port: 0` to Vite:
 * Vite treats 0 as "use the default" and may fall back to the user's 5173.
 * The probe is closed before Vite starts; the caller pairs the returned
 * number with `strictPort: true` so a race fails instead of hopping ports.
 */
function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.unref();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("failed to reserve a loopback port"));
        return;
      }
      const { port } = address;
      probe.close((error) => {
        if (error) reject(error);
        else if (port === 5173) reject(new Error("refusing port 5173"));
        else resolve(port);
      });
    });
  });
}

async function startTestServer(): Promise<ViteDevServer> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = await reserveLoopbackPort();
    let candidate: ViteDevServer | null = null;
    try {
      candidate = await createServer({
        logLevel: "silent",
        optimizeDeps: { noDiscovery: true, include: [] },
        server: {
          host: "127.0.0.1",
          port,
          strictPort: true,
          hmr: false,
          watch: null,
        },
      });
      await candidate.listen();
      return candidate;
    } catch (error) {
      await candidate?.close().catch(() => {});
      if (attempt === 4) throw error;
    }
  }
  throw new Error("unreachable");
}

test.use({
  launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] },
});

test.beforeAll(async () => {
  server = await startTestServer();
  console.log(`[gf3044-frame-clock-entry] Vite listening at ${baseUrl()}`);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await server?.close();
});

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction(
    (target) => (window as any).kartGame.snapshot().phase === target,
    phase,
  );
}

async function openRoom(page: Page, query = "") {
  await page.goto(`${baseUrl()}${query}`);
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function startRace(page: Page) {
  await page.keyboard.press("F5");
  await waitForPhase(page, "countdown");
}

function readState(page: Page) {
  return page.evaluate(() => {
    const game = (window as any).kartGame;
    return {
      clock: game.frameClock(),
      snapshot: game.snapshot(),
      input: game.inputState(),
    };
  });
}

test("F5 practice start runs the GF3044 clock and pause/resume/restart reset it", async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await openRoom(page, "?gf3044WasmFrameClock=1");
  await startRace(page);
  await expect.poll(
    () => page.evaluate(() => (window as any).kartGame.frameClock().moduleReady),
    { timeout: 30_000 },
  ).toBe(true);
  await waitForPhase(page, "racing");

  await page.keyboard.down("KeyW");
  await page.waitForTimeout(1200);
  const driving = await readState(page);
  await page.keyboard.up("KeyW");

  expect(driving.clock.enabled).toBe(true);
  expect(driving.clock.moduleReady).toBe(true);
  expect(driving.clock.active).toBe(true);
  expect(driving.clock.loadFailed).toBe(false);
  expect(driving.clock.stats.frames).toBeGreaterThan(10);
  expect(driving.clock.stats.steps).toBeGreaterThan(0);
  expect(driving.clock.stats.maxStepMs).toBeLessThanOrEqual(2 + 1e-9);
  expect(driving.clock.stats.simulatedMs).toBeGreaterThan(500);
  expect(driving.clock.stats.lastStepsMs.length).toBeGreaterThan(0);
  for (const dt of driving.clock.stats.lastStepsMs) {
    expect(dt).toBeGreaterThan(0);
    expect(dt).toBeLessThanOrEqual(2 + 1e-9);
  }
  expect(driving.snapshot.phase).toBe("racing");
  expect(Math.abs(
    driving.snapshot.time * 1000 - driving.clock.stats.simulatedMs,
  )).toBeLessThan(20);
  expect(driving.snapshot.speedKmh).toBeGreaterThan(1);
  expect(driving.input.throttle).toBe(true);

  // Pause while W is held: the input edge/held state must not survive.
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(100);
  expect((await readState(page)).input.throttle).toBe(true);
  await page.keyboard.press("Escape");
  await waitForPhase(page, "paused");
  const paused = await readState(page);
  expect(paused.input.throttle).toBe(false);
  await page.waitForTimeout(800);
  const stillPaused = await readState(page);
  expect(stillPaused.snapshot.time).toBeCloseTo(paused.snapshot.time, 9);
  expect(stillPaused.clock.stats.frames).toBe(paused.clock.stats.frames);

  await page.keyboard.press("Escape");
  await waitForPhase(page, "racing");
  await page.waitForTimeout(500);
  const resumed = await readState(page);
  expect(resumed.input.throttle).toBe(false);
  expect(resumed.clock.stats.frames).toBeGreaterThan(paused.clock.stats.frames);
  expect(resumed.snapshot.time).toBeGreaterThan(paused.snapshot.time);
  await page.keyboard.up("KeyW");

  // Restart rebuilds the vehicle and resets the frame-clock counters.
  await page.keyboard.press("Escape");
  await waitForPhase(page, "paused");
  await page.locator('[data-modal-action="restart"]').click();
  await waitForPhase(page, "countdown");
  await waitForPhase(page, "racing");
  const restarted = await readState(page);
  expect(restarted.clock.moduleReady).toBe(true);
  expect(restarted.clock.active).toBe(true);
  expect(restarted.clock.stats.frames).toBeLessThan(5);
  expect(restarted.snapshot.time).toBeLessThan(0.2);
  await page.waitForTimeout(400);
  const afterRestart = await readState(page);
  expect(afterRestart.clock.stats.frames).toBeGreaterThan(
    restarted.clock.stats.frames,
  );
  expect(afterRestart.snapshot.time).toBeGreaterThan(restarted.snapshot.time);

  expect(pageErrors).toEqual([]);
});

test("the default practice path does not install the frame clock", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await openRoom(page);
  await startRace(page);
  await waitForPhase(page, "racing");
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(700);
  const state = await readState(page);
  await page.keyboard.up("KeyW");

  expect(state.clock.enabled).toBe(false);
  expect(state.clock.moduleReady).toBe(false);
  expect(state.clock.active).toBe(false);
  expect(state.clock.stats.frames).toBe(0);
  expect(state.snapshot.time).toBeGreaterThan(0.2);
  expect(state.snapshot.speedKmh).toBeGreaterThan(0);
});
