import { existsSync } from "node:fs";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

let server: ViteDevServer;
const enabled = "?gf3044WasmVehicleStep=1";
const disabled = ["", "?gf3044WasmVehicleStep=0", "?gf3044WasmVehicleStep=true",
  `${enabled}&gf3044Wasm=0`, `${enabled}&gf3044WasmPhysics=0`];

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));
test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  server = await startIsolatedViteServer("gf3044-vehicle-step", {
    logLevel: "silent", optimizeDeps: { noDiscovery: true, include: [] },
  });
  console.log("Vehicle step Vite", server.resolvedUrls!.local[0]);
});

test.afterAll(async () => { await server?.close(); });

async function start(page: Page, query: string, controlled: boolean, fault = "") {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
  page.on("request", request => {
    if (new URL(request.url()).pathname.endsWith(".wasm")) requests.push(request.url());
  });
  if (fault === "module") {
    await page.route("**/gf3044-vehicle-step.wasm*", route => route.request().resourceType() === "fetch"
      ? route.fulfill({ contentType: "application/wasm", body: "broken" }) : route.continue());
  }
  await page.addInitScript((fault) => {
    const calls = (window as any).wasmCalls = { instantiate: 0, replay: 0 };
    const wasm = WebAssembly as any;
    for (const method of ["instantiate", "instantiateStreaming"]) {
      const instantiate = wasm[method];
      wasm[method] = async (...args: any[]) => {
        calls.instantiate++;
        const result = await instantiate(...args);
        const api = result.instance?.exports;
        if (!api?.replay) return result;
        const replay = () => {
          calls.replay++;
          const success = api.replay();
          const view = new DataView(api.memory.buffer, api.offset());
          if (fault === "trap") throw new WebAssembly.RuntimeError();
          if (fault === "count") view.setUint32(12, 251, true);
          if (fault === "nan" || fault === "infinity") {
            view.setFloat32(20 + 7 * 8, fault === "nan" ? NaN : Infinity, true);
          }
          return success;
        };
        return { ...result, instance: { exports: { ...api, replay,
          version: fault === "version" ? () => 2 : api.version,
          offset: fault === "offset" ? () => api.memory.buffer.byteLength : api.offset,
        } } };
      };
    }
  }, fault);
  await page.goto(server.resolvedUrls!.local[0] + query);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
  if (controlled) await page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    cancelAnimationFrame(game.animationFrame);
    game.world.render = () => {};
  });
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
  await page.keyboard.down("KeyW");
  await page.waitForFunction(() => (window as any).kartGame.gf3044VehicleStepStats()?.status !== "loading");
  return { requests, errors };
}

for (const query of [...disabled, enabled]) {
  test(`practice F5 with browser rAF ${query || "default"}`, async ({ page }) => {
    test.setTimeout(90_000);
    const { requests, errors } = await start(page, query, false);
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 1);
    if (query === enabled) await page.waitForFunction(() =>
      (window as any).kartGame.gf3044VehicleStepStats().reasons["fractional-time"] > 0);
    const { calls, stats, snapshot } = await page.evaluate(() => ({
      calls: (window as any).wasmCalls, stats: (window as any).kartGame.gf3044VehicleStepStats(),
      snapshot: (window as any).kartGame.snapshot(),
    }));
    expect(snapshot.phase).toBe("racing");
    expect(snapshot.physicsEngine).toBe(query ? "gf3044" : "kartsim");
    if (!query) expect(snapshot.tuningSource).toBe("kartsim-body-param");
    expect(errors).toEqual([]);
    if (query === enabled) {
      expect(stats.status).toBe("ready");
      expect(stats.reasons["fractional-time"]).toBeGreaterThan(0);
      expect(stats.rejected).toBe(0);
      expect(calls.replay).toBe(stats.accepted);
    } else {
      expect(stats).toBeNull();
      expect(requests).toEqual([]);
      expect(calls).toEqual({ instantiate: 0, replay: 0 });
    }
    console.log(query || "default", calls, stats?.reasons, requests.length);
  });
}

async function simulate(page: Page, frames: number, boundaries = false) {
  return page.evaluate(({ frames, boundaries }) => {
    const game = (window as any).__kartDebug.game;
    const debug = (window as any).kartGame;
    let now = 100_000;
    performance.now = () => now;
    const tick = (milliseconds: number) => {
      now += milliseconds;
      game.frame(now);
      cancelAnimationFrame(game.animationFrame);
    };
    for (let index = 0; index < 10 && game.phase === "countdown"; index++) tick(1000);
    if (game.phase !== "racing") throw new Error(`Unexpected phase ${game.phase}`);
    const vehicle = game.vehicle;
    const trace: string[] = [];
    const substep = vehicle.substep;
    vehicle.substep = function (...args: any[]) {
      substep.apply(this, args);
      trace.push(JSON.stringify({ input: args[0], seconds: args[2] ?? 0.002,
        state: this.state, physics: this.physicsSnapshot }, (_key, value) => {
        if (Object.is(value, -0)) return "-0";
        if (typeof value === "number" && !Number.isFinite(value)) return String(value);
        return value === undefined ? "undefined" : value;
      }));
    };
    for (let index = 0; index < frames; index++) tick(16);
    if (trace.length !== frames * 8) throw new Error(`Expected ${frames * 8} TS steps, got ${trace.length}`);
    if (boundaries) {
      const event = new KeyboardEvent("keydown", { code: "KeyD" });
      Object.defineProperty(event, "timeStamp", { value: now + 8 });
      now += 8;
      window.dispatchEvent(event);
      tick(8);
      tick(102);
      tick(15);
      tick(17);
      tick(16.5);
      tick(15.5);
    }
    return { trace, calls: (window as any).wasmCalls, stats: debug.gf3044VehicleStepStats(),
      speed: debug.snapshot().speedKmh, input: debug.inputState() };
  }, { frames, boundaries });
}

function compare(expected: string[], actual: string[]) {
  expect(actual.length).toBe(expected.length);
  const first = expected.findIndex((step, index) => actual[index] !== step);
  if (first !== -1) expect(JSON.parse(actual[first]), `first difference at step ${first}`).toEqual(JSON.parse(expected[first]));
}

for (const frames of [50, 250]) {
  test(`integer F5 replay preserves ${frames * 8} actual TS steps and unsupported boundaries`, async ({ browser }) => {
    test.setTimeout(120_000);
    const run = async (query: string) => {
      const page = await browser.newPage();
      const { errors } = await start(page, query, true);
      const result = await simulate(page, frames, true);
      expect(errors).toEqual([]);
      await page.close();
      return result;
    };
    const baseline = await run("?gf3044WasmVehicleStep=0");
    const shadow = await run(enabled);
    compare(baseline.trace, shadow.trace);
    expect(shadow.speed).toBeGreaterThan(1);
    expect(shadow.input.steer).not.toBe(0);
    expect(shadow.calls).toEqual({ instantiate: 1, replay: frames });
    expect(shadow.stats).toMatchObject({ accepted: frames, attempts: frames, steps: frames * 8,
      rejected: 0, unsupported: 6, firstDifference: null, reasons: { "fractional-time": 2,
        "input-segments": 1, "host-clamp": 1, "odd-tail": 1, "incoming-remainder": 1 } });
    console.log("TS exact steps", shadow.trace.length, shadow.stats);
  });
}

test("module, ABI, trap and late invalid output preserve every TS substep", async ({ browser }) => {
  test.setTimeout(180_000);
  const run = async (fault: string) => {
    const page = await browser.newPage();
    const { errors } = await start(page, fault ? enabled : "?gf3044WasmVehicleStep=0", true, fault);
    const result = await simulate(page, 3);
    expect(errors).toEqual([]);
    await page.close();
    return result;
  };
  const baseline = await run("");
  expect(baseline.trace).toHaveLength(24);
  for (const fault of ["module", "version", "offset", "trap", "count", "nan", "infinity"]) {
    const { trace, stats, calls } = await run(fault);
    compare(baseline.trace, trace);
    const outcome = fault === "module" ? "module-error" : ["version", "offset"].includes(fault)
      ? "abi-error" : fault === "trap" ? "trap" : "invalid-output";
    const attempts = outcome.endsWith("-error") ? 0 : 3;
    expect(calls.replay).toBe(attempts);
    expect(stats).toMatchObject({ frames: 3, accepted: 0, steps: 0, rejected: attempts, last: { outcome } });
    if (outcome === "invalid-output") expect(stats.firstDifference).toMatchObject({ frame: 1,
      field: fault === "count" ? "count" : "dtSeconds", step: fault === "count" ? null : 7 });
    console.log(fault, outcome, calls, stats.firstDifference);
  }
});
