/*
 * GF3044 0xA35D60 drift-gauge WASM checks.
 *
 * Covered here:
 *  1. the kernel builds dependency-free and matches the committed native
 *     Unicorn oracle: 157 synthetic states, all three time branches, every
 *     gate arm, the 2x mode flag, exact 0.2/0.5 edges and gauge/max-gauge
 *     corners. gauge/elapsed/charge must be f32 bit-identical;
 *  2. switch off, explicit off and unloaded-module fallback are bit-identical
 *     to the pre-WASM TS path;
 *  3. adapter branches 1/2/3 and the mode-1 doubling;
 *  4. a full vehicle drift session banks N2O before the drift ends, while
 *     traction/lateral dynamics stay identical to the TS path;
 *  5. the browser loader serves the `?url` asset, installs the module and
 *     retries after a failed fetch;
 *  6. the real game entry honors `?gf3044WasmGauge=1` and its vehicle calls
 *     the installed gauge kernel.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect, test } from "playwright/test";
import { createServer } from "vite";
import {
  OFFSETS,
  STATE_SIZE,
} from "../experiments/gf3044-core/layout.mjs";
import {
  Gf3044DriftGaugeKernel,
  getSharedGf3044Gauge,
  setSharedGf3044Gauge,
  type Gf3044GaugeModule,
  type Gf3044GaugeStepInput,
} from "../src/game/gf3044-wasm-gauge";
import {
  DEFAULT_TUNING,
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleTuning,
} from "../src/game/vehicle";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const viteCacheDir = join(tmpdir(), `gf3044-gauge-vite-${process.pid}`);
const gaugeDir = join(repo, "experiments", "gf3044-gauge");
const wasmPath = join(gaugeDir, "gf3044-gauge.wasm");
const statesPath = join(gaugeDir, "states.json");
const nativePath = join(gaugeDir, "native.json");

function build() {
  execFileSync("node", [join(repo, "wasm-src", "build-gauge.mjs")], {
    stdio: "inherit",
  });
}

async function instantiate(): Promise<{
  module: Gf3044GaugeModule;
  exports: WebAssembly.Exports;
}> {
  const bytes = readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(bytes);
  const exports = instance.exports;
  return {
    exports,
    module: {
      memory: new DataView((exports.memory as WebAssembly.Memory).buffer),
      run: exports.gf3044A35D60Gauge as (ptr: number) => number,
    },
  };
}

function f32(value: number): number {
  return Math.fround(value);
}

function gaugeInput(
  overrides: Partial<Gf3044GaugeStepInput> = {},
): Gf3044GaugeStepInput {
  return {
    dt: f32(0.002),
    forwardVelocity: f32(20),
    lateralVelocity: f32(10),
    maxGauge: f32(6000),
    elapsed: f32(0),
    gauge: f32(0),
    driftEvent: 1,
    mode1cc: 1,
    driftLatch188: 0,
    stateE00: 0,
    perDriftCap6bc: f32(6000),
    driftCapB44: f32(1),
    ...overrides,
  };
}

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  return {
    ...DEFAULT_TUNING,
    gf3044RoadForces: true,
    ...overrides,
  };
}

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((candidate): candidate is string =>
    !!candidate && existsSync(candidate));
}

test.afterEach(() => {
  setSharedGf3044Gauge(null);
});

test("the gauge kernel builds dependency-free and matches the native oracle bit-exactly", async () => {
  build();
  expect(existsSync(wasmPath)).toBe(true);
  const bytes = readFileSync(wasmPath);
  const webModule = new WebAssembly.Module(bytes);
  expect(WebAssembly.Module.imports(webModule)).toEqual([]);
  expect(WebAssembly.Module.exports(webModule).map((e) => e.name).sort())
    .toEqual([
      "gf3044A35D60Gauge",
      "gf3044GaugeStateSize",
      "memory",
    ]);

  const { module, exports } = await instantiate();
  expect((exports.gf3044GaugeStateSize as () => number)()).toBe(STATE_SIZE);
  /* v1 200 B + P3-A surface fields + gauge v3 fields. */
  expect(STATE_SIZE).toBe(416);
  expect(OFFSETS.gauge_mode_1cc).toBe(372);
  expect(OFFSETS.gauge).toBe(392);
  expect(OFFSETS.gauge_charge).toBe(404);
  expect(OFFSETS.gauge_branch).toBe(408);

  const states = JSON.parse(readFileSync(statesPath, "utf8")) as Array<
    Record<string, number | string>
  >;
  const native = JSON.parse(readFileSync(nativePath, "utf8")) as Array<{
    id: string;
    gauge: number;
    elapsed: number;
    gauge_add: number | null;
    gated: boolean;
  }>;
  expect(states.length).toBe(157);
  expect(native.length).toBe(157);

  const kernel = new Gf3044DriftGaugeKernel(module);
  const branches = { 1: 0, 2: 0, 3: 0 };
  let exact = 0;
  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    const expected = native[i];
    const out = kernel.step({
      dt: state.dt as number,
      forwardVelocity: state.v_forward as number,
      lateralVelocity: state.v_lateral as number,
      maxGauge: state.drift_max_gauge as number,
      elapsed: state.gauge_elapsed as number,
      gauge: state.gauge as number,
      driftEvent: (state.drift_event as number) ? 1 : 0,
      mode1cc: (state.gauge_mode_1cc as number) ? 1 : 0,
      driftLatch188: (state.gauge_flag_188 as number) ? 1 : 0,
      stateE00: (state.gauge_state_e00 as number) ? 1 : 0,
      perDriftCap6bc: state.per_drift_cap_6bc as number,
      driftCapB44: state.drift_cap_b44 as number,
    });
    expect(out.status, `${expected.id} status`).toBe(
      expected.gated ? 1 : 0,
    );
    expect(out.gauge, `${expected.id} gauge`).toBe(expected.gauge);
    expect(out.elapsed, `${expected.id} elapsed`).toBe(expected.elapsed);
    expect(out.charge, `${expected.id} charge`).toBe(
      expected.gauge_add ?? 0,
    );
    expect(out.branch, `${expected.id} branch`).toBe(
      state.expected_branch as number,
    );
    if (out.branch >= 1 && out.branch <= 3) {
      branches[out.branch as 1 | 2 | 3] += 1;
    }
    exact += 1;
  }
  expect(exact).toBe(157);
  expect(branches[1]).toBeGreaterThan(0);
  expect(branches[2]).toBeGreaterThan(0);
  expect(branches[3]).toBeGreaterThan(0);
});

test("switch off, explicit off and unloaded fallback are bit-identical", () => {
  setSharedGf3044Gauge(null);
  const script: VehicleInput[] = [];
  for (let i = 0; i < 240; i++) {
    script.push({
      throttle: i % 7 === 0 ? 0 : 1,
      steer: ((i * 7) % 19 - 9) / 9,
      drift: i >= 20 && i < 150,
      brake: i >= 190 ? 1 : 0,
    });
  }
  const baseline = new KartVehicle({
    speed: 42,
    tuning: tuning({ gf3044WasmGauge: false }),
  });
  const defaultOff = new KartVehicle({
    speed: 42,
    tuning: tuning(),
  });
  const unloaded = new KartVehicle({
    speed: 42,
    tuning: tuning({ gf3044WasmGauge: true }),
  });
  for (let i = 0; i < script.length; i++) {
    const base = JSON.stringify(baseline.step(FIXED_STEP_SECONDS, script[i]));
    expect(JSON.stringify(defaultOff.step(FIXED_STEP_SECONDS, script[i])))
      .toBe(base);
    expect(JSON.stringify(unloaded.step(FIXED_STEP_SECONDS, script[i])))
      .toBe(base);
  }
});

test("adapter runs the three native branches and the mode-1 doubling", async () => {
  const { module } = await instantiate();
  const kernel = new Gf3044DriftGaugeKernel(module);

  const branch1 = kernel.step(gaugeInput({ gauge: f32(0), elapsed: f32(0) }));
  expect(branch1.branch).toBe(1);
  expect(branch1.status).toBe(0);
  expect(branch1.gauge).toBe(1.2000000476837158);
  expect(branch1.elapsed).toBe(0.0020000000949949026);

  const branch2 = kernel.step(gaugeInput({
    gauge: f32(0),
    elapsed: f32(0.198),
  }));
  expect(branch2.branch).toBe(2);
  expect(branch2.gauge).toBe(0.6000000238418579);

  const branch3 = kernel.step(gaugeInput({
    gauge: f32(0),
    elapsed: f32(0.5),
  }));
  expect(branch3.branch).toBe(3);
  expect(branch3.gauge).toBe(0.39840641617774963);

  const mode0 = kernel.step(gaugeInput({
    gauge: f32(0),
    elapsed: f32(0.198),
    mode1cc: 0,
    driftLatch188: 1,
  }));
  expect(mode0.branch).toBe(2);
  expect(mode0.gauge).toBe(0.30000001192092896);

  const gated = kernel.step(gaugeInput({
    gauge: f32(7),
    elapsed: f32(0.4),
    mode1cc: 0,
    driftLatch188: 0,
  }));
  expect(gated.status).toBe(1);
  expect(gated.gauge).toBe(7);
  expect(gated.elapsed).toBe(f32(0.4));
  expect(gated.charge).toBe(0);

  const shortcut = kernel.step(gaugeInput({
    gauge: f32(42),
    elapsed: f32(0.75),
    maxGauge: f32(1),
  }));
  expect(shortcut.branch).toBe(4);
  expect(shortcut.gauge).toBe(1);
  expect(shortcut.elapsed).toBe(f32(0.75));
});

test("a vehicle full-gauge drift banks N2O before the drift ends", async () => {
  const { module } = await instantiate();
  let calls = 0;
  setSharedGf3044Gauge({
    memory: module.memory,
    run: (ptr) => {
      calls++;
      return module.run(ptr);
    },
  });
  const kart = new KartVehicle({
    speed: 42,
    tuning: tuning({
      gf3044WasmGauge: true,
      driftMaxGauge: 30,
      n2oCapacity: 2,
    }),
  });
  let awarded = null;
  for (let i = 0; i < 3000; i++) {
    const state = kart.step(FIXED_STEP_SECONDS, {
      throttle: 1,
      steer: 1,
      drift: true,
    });
    if (state.n2oCharges > 0) {
      awarded = state;
      break;
    }
  }
  expect(calls).toBeGreaterThan(0);
  expect(awarded).not.toBeNull();
  expect(awarded!.drifting).toBe(true);
  expect(awarded!.gauge).toBeLessThan(0.1);
  expect(awarded!.n2oCharges).toBe(1);
});

test("gauge switch on changes only gauge/inventory, not vehicle dynamics", async () => {
  const { module } = await instantiate();
  setSharedGf3044Gauge(module);
  const baseTuning = tuning({ driftMaxGauge: 30, n2oCapacity: 2 });
  const off = new KartVehicle({
    speed: 42,
    tuning: { ...baseTuning, gf3044WasmGauge: false },
  });
  const on = new KartVehicle({
    speed: 42,
    tuning: { ...baseTuning, gf3044WasmGauge: true },
  });
  const dynamicFields = [
    "x", "y", "z", "yaw", "speed", "lateralSpeed", "planarSpeed",
    "worldSpeed", "yawRate", "rollRate", "drifting", "driftPhase",
    "boostKind", "boosting",
  ] as const;
  let sawDifferentGauge = false;
  for (let i = 0; i < 220; i++) {
    const input: VehicleInput = {
      throttle: 1,
      steer: i < 140 ? 0.85 : -0.4,
      drift: i >= 15 && i < 140,
    };
    const a = off.step(FIXED_STEP_SECONDS, input);
    const b = on.step(FIXED_STEP_SECONDS, input);
    for (const field of dynamicFields) {
      expect(b[field], `step ${i} ${field}`).toBe(a[field]);
    }
    if (b.gauge !== a.gauge) sawDifferentGauge = true;
  }
  expect(sawDifferentGauge).toBe(true);
});

test("browser loader serves the wasm asset, installs it and retries", async () => {
  const vite = await createServer({
    cacheDir: viteCacheDir,
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 41853, strictPort: true },
  });
  await vite.listen();
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(vite.resolvedUrls!.local[0]);
    const result = await page.evaluate(async () => {
      const loader = await import("/src/game/gf3044-wasm-gauge-browser.ts");
      const gauge = await import("/src/game/gf3044-wasm-gauge.ts");
      const originalFetch = window.fetch.bind(window);
      let failNext = true;
      window.fetch = ((...args: Parameters<typeof window.fetch>) => {
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error("simulated gauge fetch failure"));
        }
        return originalFetch(...args);
      }) as typeof window.fetch;
      let firstFailed = false;
      try {
        await loader.installSharedGf3044Gauge();
      } catch {
        firstFailed = true;
      }
      const afterFailure = gauge.getSharedGf3044Gauge();
      window.fetch = originalFetch;
      await loader.installSharedGf3044Gauge();
      const shared = gauge.getSharedGf3044Gauge();
      const kernel = shared ? new gauge.Gf3044DriftGaugeKernel(shared) : null;
      const step = kernel?.step({
        dt: 0.002,
        forwardVelocity: 20,
        lateralVelocity: 10,
        maxGauge: 6000,
        elapsed: 0,
        gauge: 0,
        driftEvent: 1,
        mode1cc: 1,
        driftLatch188: 0,
        stateE00: 0,
        perDriftCap6bc: 6000,
        driftCapB44: 1,
      });
      return {
        firstFailed,
        afterFailure: afterFailure !== null,
        installed: shared !== null,
        gauge: step?.gauge ?? null,
        branch: step?.branch ?? null,
      };
    });
    expect(errors).toEqual([]);
    expect(result.firstFailed).toBe(true);
    expect(result.afterFailure).toBe(false);
    expect(result.installed).toBe(true);
    expect(result.gauge).toBe(1.2000000476837158);
    expect(result.branch).toBe(1);
  } finally {
    await browser.close();
    await vite.close();
  }
});

test("the real game entry honors ?gf3044WasmGauge=1 and calls the gauge kernel", async () => {
  const vite = await createServer({
    cacheDir: viteCacheDir,
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 41854, strictPort: true },
  });
  await vite.listen();
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(
      `${vite.resolvedUrls!.local[0]}?gf3044WasmGauge=1`,
      { waitUntil: "domcontentloaded" },
    );
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(
      () => Boolean((window as any).kartGame && (window as any).__kartDebug),
      null,
      { timeout: 30_000 },
    );
    await page.evaluate(() =>
      (window as any).kartGame.startTrack("village", "cotton6"));
    await page.waitForFunction(
      () => (window as any).kartGame?.snapshot().phase === "countdown",
      null,
      { timeout: 60_000 },
    );

    const result = await page.evaluate(async () => {
      const game = (window as any).__kartDebug.game;
      const vehicle = game.vehicle;
      const configured = vehicle.configuration.gf3044WasmGauge === true;
      const loader = await import("/src/game/gf3044-wasm-gauge-browser.ts");
      await loader.installSharedGf3044Gauge();
      const gauge = await import("/src/game/gf3044-wasm-gauge.ts");
      const shared = gauge.getSharedGf3044Gauge();
      if (!shared) return { configured, installed: false, calls: 0, drifting: false };

      let calls = 0;
      const run = shared.run;
      shared.run = (ptr: number) => {
        calls++;
        return run(ptr);
      };
      // The production vehicle starts at rest on the grid; give it the same
      // 42 m/s state used by the whole-vehicle drift check, then hold a
      // full-lock drift long enough to exercise fillDriftGauge.
      const state = vehicle.state;
      vehicle.resetPose(state.x, state.y, state.z, state.yaw, 42);
      // The grid still has the start-boost window open at race time 0, which
      // intentionally suppresses a Shift press. Move past it before drifting.
      vehicle.elapsedSeconds = 5;
      let drifting = false;
      for (let i = 0; i < 400; i++) {
        const next = vehicle.step(0.002, {
          throttle: 1,
          steer: 1,
          drift: true,
        });
        drifting ||= next.drifting;
      }
      return {
        configured,
        installed: true,
        calls,
        drifting,
        phase: game.phase,
        driftPhase: vehicle.state.driftPhase,
        grounded: vehicle.state.suspension?.grounded ?? null,
        gauge: vehicle.state.gauge,
        pending: vehicle.pendingGauge,
      };
    });

    expect(errors).toEqual([]);
    expect(result.configured).toBe(true);
    expect(result.installed).toBe(true);
    expect(result.calls).toBeGreaterThan(0);
    expect(result.drifting).toBe(true);
    expect(result.driftPhase).toBe("active");
    expect(result.grounded).toBe(true);
  } finally {
    await browser.close();
    await vite.close();
  }
});
