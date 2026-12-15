import { existsSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { startIsolatedViteServer } from "./support/isolated-vite";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));
const supportModule = /gf3044-native-support(?:-[\w-]+)?\.wasm(?:\?|$)/;
const wasmRequest = /\.wasm(?:\?|$)/;
const emptyWasm = Buffer.from("0061736d01000000", "hex");

test.setTimeout(120_000);

async function stubSupportAsset(page: Page, response: { status: number } | { body: Buffer }) {
  await page.route(supportModule, route => {
    return route.request().resourceType() === "fetch" ? route.fulfill(response) : route.fallback();
  });
}

async function enterPractice(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.waitForFunction(() => {
    const api = (window as any).kartGame;
    const start = document.querySelector<HTMLButtonElement>('[data-menu-action="start"]');
    return api?.snapshot().phase === "menu" && start && !start.disabled;
  });
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
}

test("ordinary F5 keeps the TS support writer with default, enabled, missing and invalid WASM", async ({}, testInfo) => {
  const externalUrl = process.env.GF3044_SUPPORT_F5_BASE_URL;
  const vite = externalUrl ? null : await startIsolatedViteServer("gf3044-support-f5");
  const base = externalUrl ?? vite!.resolvedUrls!.local[0];
  const browser = await chromium.launch({ executablePath });
  try {
    for (const mode of ["default", "enabled", "missing", "invalid"] as const) {
      const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const requests: { url: string; type: string }[] = [];
      const errors: string[] = [];
      page.on("request", request => {
        if (wasmRequest.test(request.url())) requests.push({ url: request.url(), type: request.resourceType() });
      });
      page.on("pageerror", error => errors.push(String(error)));
      await page.addInitScript(() => {
        const calls: string[] = [];
        (window as any).supportTestWasmCalls = calls;
        for (const name of ["instantiate", "instantiateStreaming"] as const) {
          const original = WebAssembly[name];
          Object.defineProperty(WebAssembly, name, {
            value: (...args: unknown[]) => {
              calls.push(name);
              return Reflect.apply(original, WebAssembly, args);
            },
          });
        }
        WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
          construct(target, args, newTarget) {
            calls.push("Instance");
            return Reflect.construct(target, args, newTarget);
          },
        });
      });
      if (mode === "missing") await stubSupportAsset(page, { status: 404 });
      if (mode === "invalid") await stubSupportAsset(page, { body: emptyWasm });
      const url = new URL(base);
      if (mode !== "default") url.searchParams.set("gf3044WasmSupport", "1");
      await enterPractice(page, url.href);
      await page.keyboard.down("ArrowUp");
      await page.waitForFunction(({ mode }) => {
        const api = (window as any).kartGame;
        const stats = api.gf3044NativeSupportStats();
        const snapshot = api.snapshot();
        if (snapshot.time < 0.35) return false;
        if (mode === "default") return true;
        return mode === "enabled" ? stats?.executed >= 24 : stats?.load === "failed" && stats.unavailable >= 24;
      }, { mode });
      await page.keyboard.up("ArrowUp");
      const run = await page.evaluate(() => {
        const api = (window as any).kartGame;
        return { stats: api.gf3044NativeSupportStats(), snapshot: api.snapshot(), wasm: (window as any).supportTestWasmCalls };
      });
      writeFileSync(testInfo.outputPath(`f5-${mode}.json`), JSON.stringify({ ...run, requests, errors }, null, 2));
      await page.screenshot({ path: testInfo.outputPath(`f5-${mode}.png`) });
      expect(errors).toEqual([]);
      expect(run.snapshot.phase).toBe("racing");
      if (mode === "default") {
        expect(requests).toEqual([]);
        expect(run.wasm).toEqual([]);
        expect(run.stats).toBeNull();
      } else {
        expect(requests.filter(request => request.type === "fetch" && supportModule.test(request.url))).toHaveLength(1);
        expect(run.wasm).toEqual(mode === "missing" ? [] : ["instantiate"]);
        if (mode === "enabled") {
          expect(run.stats).toMatchObject({ mode: "compute-only", load: "ready", rejected: 0 });
          expect(run.stats.last.native.compression).toHaveLength(4);
          expect(run.stats.last.ts.compression).toHaveLength(4);
        } else {
          expect(run.stats).toMatchObject({ mode: "compute-only", load: "failed", executed: 0, last: null });
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await vite?.close();
  }
});

test("fixed vehicle substeps are identical with support off, loaded or rejected", async ({}, testInfo) => {
  const vite = await startIsolatedViteServer("gf3044-support-fixed-steps");
  const browser = await chromium.launch({ executablePath });
  try {
    const reports = [];
    for (const mode of ["off", "ready", "failed"] as const) {
      const page = await browser.newPage();
      if (mode === "failed") await stubSupportAsset(page, { body: emptyWasm });
      await page.goto(new URL("/@vite/client", vite.resolvedUrls!.local[0]).href);
      const report = await page.evaluate(async ({ mode, path }) => {
        const { KartVehicle } = await import(path);
        const vehicle = new KartVehicle({
          position: { x: 0, y: 0, z: 0 }, speed: 18, yaw: 0.1,
          tuning: { gf3044RoadForces: true }, nativeSupportShadow: mode !== "off",
          groundHeightAt: (x: number, z: number) => 0.012 * x + Math.sin(z * 0.4) * 0.11,
        });
        vehicle.prepareGf3044Wasm();
        const deadline = performance.now() + 10000;
        while (vehicle.gf3044NativeSupportStats()?.load === "loading" && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        const samples = [];
        for (let index = 0; index < 400; index++) {
          vehicle.stepSubstep(0.002, { throttle: true, steer: index < 200 ? 0.5 : -0.5 });
          samples.push(JSON.stringify([vehicle.state, vehicle.physicsSnapshot, vehicle.supportProbes()], (_key, value) => {
            return Object.is(value, -0) ? "-0" : value;
          }));
        }
        return { samples, stats: vehicle.gf3044NativeSupportStats() };
      }, { mode, path: "/src/game/vehicle.ts" });
      reports.push(report);
      await page.close();
    }
    expect(reports[0].stats).toBeNull();
    expect(reports[1].stats).toMatchObject({ load: "ready", executed: 400, rejected: 0 });
    expect(reports[2].stats).toMatchObject({ load: "failed", executed: 0, unavailable: 400 });
    expect(reports[1].samples).toEqual(reports[0].samples);
    expect(reports[2].samples).toEqual(reports[0].samples);
    writeFileSync(testInfo.outputPath("fixed-step-counts.json"), JSON.stringify(reports.map(report => report.stats), null, 2));
  } finally {
    await browser.close();
    await vite.close();
  }
});
