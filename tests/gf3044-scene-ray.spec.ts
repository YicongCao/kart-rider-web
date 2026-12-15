import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { expect, test } from "playwright/test";
import { bindGf3044SceneRay, type SceneRayCandidate } from "../src/game/gf3044-scene-ray";
import { startIsolatedViteServer } from "./support/isolated-vite";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));
const sceneRayAsset = /gf3044-scene-ray(?:-[\w-]+)?\.wasm(?:\?|$)/;
const wasmAsset = /\.wasm(?:\?|$)/;
const noAbiWasm = Buffer.from("0061736d01000000", "hex");

test("scene ray loader rejects malformed ABI and invalid queries", () => {
  const bytes = readFileSync(new URL("../experiments/gf3044-scene-ray/gf3044-scene-ray.wasm", import.meta.url));
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  const sample: SceneRayCandidate = {
    group: 1, a: [-1, -1, 0], b: [1, -1, 0], c: [0, 1, 0], normal: [0, 0, 1],
    material: 7, surface: [0, 0, 0], motion: [0, 0, 0],
  };
  expect(() => bindGf3044SceneRay(new WebAssembly.Instance(new WebAssembly.Module(noAbiWasm)).exports)).toThrow();
  const step = bindGf3044SceneRay(exports);
  expect(step([0, 0, 1], [0, 0, -2], 0, [sample])).toMatchObject({ kind: 1, t: 0.5, material: 7 });
  expect(step([NaN, 0, 1], [0, 0, -2], 0, [sample])).toBeNull();
  expect(step([0, 0, 1], [0, 0, -2], 0, [sample, { ...sample, group: 0 }])).toBeNull();
  expect(step([0, 0, 1], [0, 0, -2], 0, Array(257).fill(sample))).toBeNull();
  expect(step([0, 0, 1], [0, 0, -2], 0, [])).toMatchObject({ kind: 0, t: 0, material: 0 });
});

test("GF3044 F5 and 400 fixed substeps keep TS scene selection authoritative", async ({}, testInfo) => {
  test.setTimeout(150_000);
  const external = process.env.GF3044_SCENE_RAY_F5_BASE_URL;
  const vite = external ? null : await startIsolatedViteServer("gf3044-scene-ray-f5");
  const base = external ?? vite!.resolvedUrls!.local[0];
  const browser = await chromium.launch({ executablePath });
  let baseline: string[] | null = null;
  try {
    for (const mode of ["default", "enabled", "missing", "invalid"] as const) {
      const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const requests: { url: string; type: string }[] = [];
      const errors: string[] = [];
      page.on("request", request => {
        if (wasmAsset.test(request.url())) requests.push({ url: request.url(), type: request.resourceType() });
      });
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => {
        const calls: string[] = [];
        (window as any).sceneRayWasmCalls = calls;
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
      if (mode === "missing" || mode === "invalid") await page.route(sceneRayAsset, route => {
        if (route.request().resourceType() !== "fetch") return route.fallback();
        return route.fulfill(mode === "missing" ? { status: 404 } : { body: noAbiWasm });
      });
      const url = new URL(base);
      url.searchParams.set("gf3044WasmSceneRay", mode === "default" ? "0" : "1");
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "单人计时赛" }).click();
      await page.waitForFunction(() => {
        const start = document.querySelector<HTMLButtonElement>('[data-menu-action="start"]');
        return (window as any).kartGame?.snapshot().phase === "menu" && start && !start.disabled;
      });
      await page.keyboard.press("F5");
      await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
      await page.keyboard.down("ArrowUp");
      await page.waitForFunction(({ mode }) => {
        const api = (window as any).kartGame;
        if (api.snapshot().time < 0.35) return false;
        const stats = api.gf3044SceneRayStats();
        if (mode === "default") return true;
        return mode === "enabled" ? stats?.executed >= 24 : stats?.load === "failed" && stats.unavailable >= 24;
      }, { mode });
      await page.keyboard.up("ArrowUp");
      const f5 = await page.evaluate(() => {
        const api = (window as any).kartGame;
        return { stats: api.gf3044SceneRayStats(), snapshot: api.snapshot(), calls: (window as any).sceneRayWasmCalls };
      });
      await page.screenshot({ path: testInfo.outputPath(`f5-${mode}.png`) });
      expect(f5.snapshot).toMatchObject({ phase: "racing", track: "village", kart: "cotton1" });
      if (mode === "default") {
        expect(requests).toEqual([]);
        expect(f5.calls).toEqual([]);
        expect(f5.stats).toBeNull();
      } else {
        expect(requests.filter(request => request.type === "fetch" && sceneRayAsset.test(request.url))).toHaveLength(1);
        expect(f5.calls).toEqual(mode === "missing" ? [] : ["instantiate"]);
        if (mode === "enabled") expect(f5.stats).toMatchObject({ load: "ready", rejected: 0 });
        else expect(f5.stats).toMatchObject({ load: "failed", executed: 0, last: null });
      }
      const fixed = await page.evaluate(() => {
        const { game, world } = (window as any).__kartDebug;
        const { route, collision } = world;
        const start = route.points[0];
        const [x, y, z] = start.p;
        const yaw = Math.atan2(start.f[0], start.f[2]);
        const live = game.vehicle;
        const selections: unknown[] = [];
        const vehicle = new live.constructor({
          position: { x, y: collision.groundHeight(x, y, z) ?? y, z }, yaw, speed: 18,
          tuning: live.tuning,
          groundHeightAt: (x: number, z: number, _s: number, y: number, ceiling: number) => {
            const hit = live.probeGround(x, z, y, ceiling);
            selections.push(hit);
            return hit;
          },
          wallContactAt: collision.queryWall.bind(collision),
          sweepGround: (...args: number[]) => {
            const hit = collision.sweepGround(...args);
            selections.push(hit);
            return hit;
          },
        });
        const before = game.sceneRay?.stats() ?? null;
        const samples = [];
        for (let step = 0; step < 400; step++) {
          selections.length = 0;
          vehicle.stepSubstep(0.002, { throttle: true, steer: step < 200 ? 0.08 : -0.08 });
          samples.push(JSON.stringify([vehicle.state, vehicle.physicsSnapshot, vehicle.supportProbes(), selections], (_key, value) =>
            Object.is(value, -0) ? "-0" : value));
        }
        const after = game.sceneRay?.stats() ?? null;
        return { samples, before, after };
      });
      if (baseline) expect(fixed.samples).toEqual(baseline);
      else baseline = fixed.samples;
      if (mode === "enabled") {
        expect(fixed.after.executed - fixed.before.executed).toBeGreaterThanOrEqual(400);
        expect(fixed.after.rejected).toBe(fixed.before.rejected);
      } else if (mode !== "default") {
        expect(fixed.after.unavailable - fixed.before.unavailable).toBeGreaterThanOrEqual(400);
        expect(fixed.after.executed).toBe(0);
      }
      expect(errors).toEqual([]);
      writeFileSync(testInfo.outputPath(`f5-${mode}.json`), JSON.stringify({ ...f5, requests, errors, fixed }, null, 2));
      await page.close();
    }
  } finally {
    await browser.close();
    await vite?.close();
  }
});
