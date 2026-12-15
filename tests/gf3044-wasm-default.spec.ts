/*
 * Unified physics switch and P3563 state-mapping checks (PHYS-B04 / B09).
 *
 * The A/B gate lives in experiments/gf3044-ab/ab.spec.ts; this file covers
 * the default value, kill switch, legacy flag isolation, missing-WASM
 * fallback and the state values that the adapter now feeds to A39040. It
 * also drives a cold F5 practice start to verify each enabled kernel loads
 * independently and that one failed install retries without starving another.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { expect, test } from "playwright/test";
import {
  GF3044_WASM_GAUGE_DEFAULT,
  GF3044_WASM_PHYSICS_DEFAULT,
  resolveGf3044WasmFlags,
} from "../src/game/gf3044-wasm-flags";
import {
  GF3044_P3563_MODE0,
  GF3044_P3563_OFFSETS,
  GF3044_P3563_SURFACE_ROWS,
  gf3044P3563SurfaceRow,
} from "../src/game/gf3044-p3563-state";
import {
  Gf3044VehicleKernel,
  setSharedGf3044Kernel,
  type Gf3044KernelStepInput,
  type Gf3044WasmModule,
} from "../src/game/gf3044-wasm-kernel";
import { setSharedGf3044Drivetrain } from "../src/game/gf3044-wasm-drivetrain";
import { setSharedGf3044Gauge } from "../src/game/gf3044-wasm-gauge";
import {
  getGf3044WasmStats,
  resetGf3044WasmStats,
} from "../src/game/gf3044-wasm-stats";
import {
  createOriginalDriftState,
} from "../src/game/lateral-physics";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { readState } from "../experiments/gf3044-core/layout.mjs";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";
import { startIsolatedViteServer } from "./support/isolated-vite";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(repo, "experiments", "gf3044-core", "gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

test.setTimeout(120_000);

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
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

async function launchPracticeFromMenu(page: Page): Promise<void> {
  await page.bringToFront();
  await page.waitForFunction(
    () => {
      const api = (window as any).kartGame;
      const start = document.querySelector<HTMLButtonElement>(
        '[data-menu-action="start"]',
      );
      return api?.snapshot().phase === "menu" && start && !start.disabled;
    },
    null,
    { timeout: 60_000 },
  );
  await page.keyboard.press("F5");
  await page.waitForFunction(
    () => (window as any).kartGame?.snapshot().phase === "racing",
    null,
    { timeout: 90_000 },
  );
}

function instantiate(): Gf3044WasmModule {
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "ignore",
  });
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044A39040Surface0 as (ptr: number) => number,
  };
}

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  const cotton6 = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;
  return { ...cotton6, gf3044RoadForces: true, ...overrides };
}

function kernelInput(
  tuningValue: VehicleTuning,
  overrides: Partial<Gf3044KernelStepInput> = {},
): Gf3044KernelStepInput {
  const forwardVelocity = overrides.forwardVelocity ?? 20;
  const lateralVelocity = overrides.lateralVelocity ?? 0;
  return {
    mass: tuningValue.mass,
    maxSteerDeg: tuningValue.maxSteerDeg,
    steerConstraint: tuningValue.steerConstraint,
    frontGripFactor: tuningValue.frontGripFactor,
    rearGripFactor: tuningValue.rearGripFactor,
    driftTriggerFactor: tuningValue.driftTriggerFactor,
    driftTriggerTime: tuningValue.driftTrigTime,
    driftSlipFactor: tuningValue.driftSlipFactor,
    driftLeanFactor: tuningValue.driftLeanFactor,
    steerLeanFactor: tuningValue.steerLeanFactor,
    cornerDrawFactor: tuningValue.cornerDrawFactor,
    steerTarget: 0.7,
    throttle: 1,
    forwardVelocity,
    lateralVelocity,
    yawRate: 0,
    worldSpeed: Math.hypot(forwardVelocity, lateralVelocity),
    previousSteerAngleRad: 0,
    timeNowSeconds: 0,
    dt: FIXED_STEP_SECONDS,
    surfaceMode: 0,
    drift: createOriginalDriftState(),
    ...overrides,
  };
}

test.beforeEach(() => {
  resetGf3044WasmStats();
  setSharedGf3044Kernel(null);
  setSharedGf3044Drivetrain(null);
  setSharedGf3044Gauge(null);
});

test.afterEach(() => {
  setSharedGf3044Kernel(null);
  setSharedGf3044Drivetrain(null);
  setSharedGf3044Gauge(null);
});

test("WASM defaults off and the unified kill switch wins over legacy flags", () => {
  expect(GF3044_WASM_PHYSICS_DEFAULT).toBe(false);
  expect(GF3044_WASM_GAUGE_DEFAULT).toBe(false);

  const off = resolveGf3044WasmFlags("");
  expect(off).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: false,
    source: "default",
  });

  const on = resolveGf3044WasmFlags("?gf3044WasmPhysics=1");
  expect(on).toMatchObject({
    physics: true,
    lateralKernel: true,
    drivetrain: true,
    source: "gf3044WasmPhysics",
  });

  const allOn = resolveGf3044WasmFlags("?gf3044Wasm=1");
  expect(allOn).toMatchObject({
    physics: true,
    lateralKernel: true,
    drivetrain: true,
    gauge: true,
    source: "gf3044Wasm",
  });

  const allOff = resolveGf3044WasmFlags(
    "?gf3044Wasm=0&gf3044WasmPhysics=1&gf3044WasmGauge=1" +
      "&gf3044WasmKernel=1&gf3044WasmDrivetrain=1",
  );
  expect(allOff).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: false,
    gauge: false,
    source: "gf3044Wasm",
    killedByUnifiedSwitch: true,
  });

  const gaugeOnly = resolveGf3044WasmFlags("?gf3044WasmGauge=1");
  expect(gaugeOnly).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: false,
    gauge: true,
    source: "gf3044WasmGauge",
  });

  const killed = resolveGf3044WasmFlags(
    "?gf3044WasmPhysics=0&gf3044WasmKernel=1&gf3044WasmDrivetrain=1",
  );
  expect(killed).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: false,
    source: "gf3044WasmPhysics",
    killedByUnifiedSwitch: true,
  });

  const legacyKernel = resolveGf3044WasmFlags("?gf3044WasmKernel=1");
  expect(legacyKernel).toMatchObject({
    physics: false,
    lateralKernel: true,
    drivetrain: false,
    source: "legacy",
  });
  const legacyDrivetrain = resolveGf3044WasmFlags(
    new URLSearchParams("gf3044WasmDrivetrain=on"),
  );
  expect(legacyDrivetrain).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: true,
    source: "legacy",
  });
  expect(resolveGf3044WasmFlags("?gf3044WasmPhysics=banana").source).toBe(
    "default",
  );
});

test("the no-parameter entry reads the physics default; explicit off wins", () => {
  const defaultOn = resolveGf3044WasmFlags("", { physics: true });
  expect(defaultOn).toMatchObject({
    physics: true,
    lateralKernel: true,
    drivetrain: true,
    gauge: false,
    source: "default",
    killedByUnifiedSwitch: false,
  });

  const allOff = resolveGf3044WasmFlags(
    "?gf3044Wasm=0",
    { physics: true },
  );
  expect(allOff).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: false,
    gauge: false,
    source: "gf3044Wasm",
    killedByUnifiedSwitch: true,
  });

  const pairOff = resolveGf3044WasmFlags(
    "?gf3044WasmPhysics=0",
    { physics: true },
  );
  expect(pairOff).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: false,
    source: "gf3044WasmPhysics",
    killedByUnifiedSwitch: true,
  });

  const lateralOnly = resolveGf3044WasmFlags(
    "?gf3044WasmKernel=1",
    { physics: true },
  );
  expect(lateralOnly).toMatchObject({
    physics: false,
    lateralKernel: true,
    drivetrain: false,
    source: "legacy",
  });

  const drivetrainOnly = resolveGf3044WasmFlags(
    "?gf3044WasmDrivetrain=1",
    { physics: true },
  );
  expect(drivetrainOnly).toMatchObject({
    physics: false,
    lateralKernel: false,
    drivetrain: true,
    source: "legacy",
  });
});

test("P3563 surface rows and confirmed offset pairs stay explicit", () => {
  expect(GF3044_P3563_SURFACE_ROWS).toHaveLength(3);
  expect(GF3044_P3563_MODE0).toMatchObject({
    mode: 0,
    div: 120,
    blendMul: 1,
    autoSlipGate: 1,
    driftDiv: 120,
    frontAdd: 0,
    rearAdd: 0,
    driftMul: 1,
  });
  expect(GF3044_P3563_SURFACE_ROWS[1]).toMatchObject({
    mode: 1,
    div: 340,
    frontAdd: 0,
    rearAdd: 0,
    driftMul: 1,
  });
  expect(GF3044_P3563_SURFACE_ROWS[2]).toMatchObject({
    mode: 2,
    div: 180,
    blendMul: 0.5,
    frontAdd: -2,
    rearAdd: -2,
    driftMul: 1,
  });
  expect(gf3044P3563SurfaceRow(-1)).toBeNull();
  expect(gf3044P3563SurfaceRow(3)).toBeNull();
  expect(gf3044P3563SurfaceRow(1.5)).toBeNull();

  expect(GF3044_P3563_OFFSETS.flag6B9).toEqual({
    p3563: 0x6e5,
    gf3044: 0x6b9,
  });
  expect(GF3044_P3563_OFFSETS.slipForce640).toEqual({
    p3563: 0x65c,
    gf3044: 0x640,
  });
  expect(GF3044_P3563_OFFSETS.forceAccumulator).toEqual({
    p3563: 0x614,
    gf3044: 0x5fc,
  });
  expect(GF3044_P3563_OFFSETS.torqueAccumulator).toEqual({
    p3563: 0x620,
    gf3044: 0x608,
  });
});

test("kernel packs P3563 mode-0 records and optional native fields", () => {
  const memory = new DataView(new ArrayBuffer(512));
  let captured: Record<string, number> | null = null;
  const fake: Gf3044WasmModule = {
    memory,
    run() {
      captured = readState(memory);
      return 0;
    },
  };
  const kernel = new Gf3044VehicleKernel(fake);
  const input = kernelInput(tuning());

  expect(kernel.step(input)).not.toBeNull();
  expect(captured!).toMatchObject({
    rec_front_add0: 0,
    rec_rear_add0: 0,
    rec_drift_mul0: 1,
    flag_6b9: 0,
    slip_force_640: 0,
  });

  expect(
    kernel.step({ ...input, flag6B9: 1, slipForce640: 0.5 }),
  ).not.toBeNull();
  expect(captured!).toMatchObject({
    flag_6b9: 1,
    slip_force_640: 0.5,
  });
});

test("kernel packs the real miniboost latch/window and returns A39040 state", () => {
  const memory = new DataView(new ArrayBuffer(512));
  let captured: Record<string, number> | null = null;
  const fake: Gf3044WasmModule = {
    memory,
    run() {
      captured = readState(memory);
      return 0;
    },
  };
  const kernel = new Gf3044VehicleKernel(fake);
  const input = kernelInput(tuning(), {
    drift: createOriginalDriftState({
      inputActive: false,
      slipDetected: true,
      entryWasForward: true,
    }),
    miniBoostWindowSeconds: 0.25,
  });

  const result = kernel.step(input);
  expect(result).not.toBeNull();
  expect(captured!).toMatchObject({
    miniboost_latch: 1,
    miniboost_window: 0.25,
  });
  expect(result!.drift.entryWasForward).toBe(true);
  expect(result!.miniBoostWindowSeconds).toBeCloseTo(0.25, 6);

  const reverse = kernel.step({
    ...input,
    drift: createOriginalDriftState({
      inputActive: false,
      slipDetected: false,
      entryWasForward: false,
    }),
    miniBoostWindowSeconds: 0,
  });
  expect(reverse).not.toBeNull();
  expect(captured!).toMatchObject({
    miniboost_latch: 0,
    miniboost_window: 0,
  });
  expect(reverse!.drift.entryWasForward).toBe(false);
  expect(reverse!.miniBoostWindowSeconds).toBe(0);
});

test("surface mode seam: explicit 2 executes, mode 1 falls back, missing stays 0", () => {
  const memory = new DataView(new ArrayBuffer(512));
  let calls = 0;
  let captured: Record<string, number> | null = null;
  setSharedGf3044Kernel({
    memory,
    run() {
      calls++;
      captured = readState(memory);
      return 0;
    },
  });

  const run = (surfaceMode?: 0 | 1 | 2) => {
    resetGf3044WasmStats();
    calls = 0;
    captured = null;
    const kart = new KartVehicle({
      speed: 25,
      tuning: tuning({
        gf3044WasmKernel: true,
        gf3044WasmDrivetrain: false,
        gf3044WasmGauge: false,
      }),
      surfaceAt: () => surfaceMode === undefined
        ? { grip: 1 }
        : { grip: 1, surfaceMode },
    });
    for (let i = 0; i < 20; i++) {
      kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: 0.6 });
    }
    return {
      calls,
      captured,
      stats: getGf3044WasmStats(),
    };
  };

  const mode2 = run(2);
  expect(mode2.calls).toBe(20);
  expect(mode2.captured).toMatchObject({ surface_mode: 2 });
  expect(mode2.stats.surfaceSamples.explicitByMode).toEqual([0, 0, 20]);
  expect(mode2.stats.lateral.requestedByMode).toEqual([0, 0, 20]);
  expect(mode2.stats.lateral.executedByMode).toEqual([0, 0, 20]);

  const mode1 = run(1);
  expect(mode1.calls).toBe(0);
  expect(mode1.stats.lateral.requestedByMode).toEqual([0, 20, 0]);
  expect(mode1.stats.lateral.executedByMode).toEqual([0, 0, 0]);
  expect(mode1.stats.lateral.unsupportedByMode).toEqual([0, 20, 0]);

  const missing = run();
  expect(missing.calls).toBe(20);
  expect(missing.captured).toMatchObject({ surface_mode: 0 });
  expect(missing.stats.surfaceSamples.missingMode).toBe(20);
  expect(missing.stats.lateral.requestedByMode).toEqual([20, 0, 0]);
  expect(missing.stats.lateral.executedByMode).toEqual([20, 0, 0]);
});

test("flag6B9 and slipForce640 overrides reach the real WASM branches", () => {
  const kernel = new Gf3044VehicleKernel(instantiate());
  const tuningValue = tuning();

  const trigger = kernelInput(tuningValue, {
    forwardVelocity: 20,
    steerTarget: 0.7,
    drift: createOriginalDriftState({
      triggerActive: true,
      triggerTimer: 0.14,
    }),
  });
  const triggerOff = kernel.step(trigger);
  const triggerOn = kernel.step({ ...trigger, flag6B9: 1 });
  expect(triggerOff).not.toBeNull();
  expect(triggerOn).not.toBeNull();
  const expectedTriggerRear = triggerOff!.lateral.rearForce * 1.08;
  expect(
    Math.abs(triggerOn!.lateral.rearForce - expectedTriggerRear),
  ).toBeLessThanOrEqual(Math.abs(expectedTriggerRear) * 1e-6);

  const grip = kernelInput(tuningValue, {
    forwardVelocity: 24,
    steerTarget: 0.6,
  });
  const noSlipForce = kernel.step(grip);
  const withSlipForce = kernel.step({ ...grip, slipForce640: 0.5 });
  expect(noSlipForce).not.toBeNull();
  expect(withSlipForce).not.toBeNull();
  expect(withSlipForce!.lateral.frontForce).not.toBeCloseTo(
    noSlipForce!.lateral.frontForce,
    5,
  );
  expect(Number.isFinite(withSlipForce!.lateral.frontForce)).toBe(true);
  expect(Number.isFinite(withSlipForce!.lateral.rearForce)).toBe(true);
});

test("unified off / legacy / missing-WASM fallback are bit-identical", () => {
  const script: VehicleInput[] = [];
  for (let i = 0; i < 120; i++) {
    script.push({
      throttle: i % 5 === 4 ? 0 : 1,
      brake: i > 100 ? 1 : 0,
      steer: ((i * 7) % 19 - 9) / 9,
      drift: i >= 30 && i < 50,
    });
  }
  const baseline = new KartVehicle({ tuning: tuning() });
  const explicitOff = new KartVehicle({
    tuning: tuning({ gf3044WasmKernel: false, gf3044WasmDrivetrain: false }),
  });
  const legacyKernel = new KartVehicle({
    tuning: tuning({ gf3044WasmKernel: true, gf3044WasmDrivetrain: false }),
  });
  const unified = new KartVehicle({
    tuning: tuning({ gf3044WasmKernel: true, gf3044WasmDrivetrain: true }),
  });
  for (const input of script) {
    const expected = JSON.stringify(baseline.step(FIXED_STEP_SECONDS, input));
    expect(JSON.stringify(explicitOff.step(FIXED_STEP_SECONDS, input))).toBe(
      expected,
    );
    expect(JSON.stringify(legacyKernel.step(FIXED_STEP_SECONDS, input))).toBe(
      expected,
    );
    expect(JSON.stringify(unified.step(FIXED_STEP_SECONDS, input))).toBe(
      expected,
    );
  }
});

test("F5 practice start runs lateral, drivetrain and gauge kernels", async () => {
  const vite = await startIsolatedViteServer("default-f5-combined");
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1024, height: 768 },
    });
    const errors: string[] = [];
    const failed: string[] = [];
    const wasmRequests: { url: string; resourceType: string }[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("response", (response) => {
      if (response.status() >= 400) {
        failed.push(`${response.status()} ${response.url()}`);
      }
    });
    page.on("request", (request) => {
      if (/gf3044-(core|drivetrain|gauge)\.wasm/.test(request.url())) {
        wasmRequests.push({
          url: request.url(),
          resourceType: request.resourceType(),
        });
      }
    });
    await page.goto(
      `${vite.resolvedUrls!.local[0]}?gf3044Wasm=1`,
      { waitUntil: "domcontentloaded" },
    );
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(
      () => Boolean((window as any).kartGame && (window as any).__kartDebug),
      null,
      { timeout: 30_000 },
    );
    await launchPracticeFromMenu(page);

    await page.keyboard.down("ArrowUp");
    let firstDrivetrain;
    try {
      await page.waitForFunction(
        () =>
          (window as any).kartGame.gf3044WasmStats().drivetrain.executed > 0,
        null,
        { timeout: 5_000 },
      );
      firstDrivetrain = await page.evaluate(() => {
        const api = (window as any).kartGame;
        const stats = api.gf3044WasmStats();
        const game = (window as any).__kartDebug.game;
        return {
          time: api.snapshot().time,
          lateralExecuted:
            stats.lateral.executedByMode[0] +
            stats.lateral.executedByMode[1] +
            stats.lateral.executedByMode[2],
          drivetrainExecuted: stats.drivetrain.executed,
          drivetrainUnavailable: stats.drivetrain.unavailable,
          configured: {
            lateral: game.vehicle.configuration.gf3044WasmKernel === true,
            drivetrain:
              game.vehicle.configuration.gf3044WasmDrivetrain === true,
            gauge: game.vehicle.configuration.gf3044WasmGauge === true,
          },
        };
      });

      await page.waitForFunction(
        () => (window as any).kartGame.snapshot().speedKmh >= 110,
        null,
        { timeout: 60_000 },
      );
      await page.keyboard.down("ShiftLeft");
      await page.keyboard.down("ArrowRight");
      try {
        await page.waitForFunction(
          () => {
            const api = (window as any).kartGame;
            const state = api.snapshot();
            return state.drifting && state.gauge > 0 &&
              api.gf3044WasmStats().gauge.executed > 0;
          },
          null,
          { timeout: 20_000 },
        );
      } finally {
        await page.keyboard.up("ShiftLeft");
        await page.keyboard.up("ArrowRight");
      }
    } finally {
      await page.keyboard.up("ArrowUp");
    }

    const result = await page.evaluate(() => {
      const api = (window as any).kartGame;
      const snapshot = api.snapshot();
      return {
        phase: snapshot.phase,
        track: snapshot.track,
        kart: snapshot.kart,
        speedKmh: snapshot.speedKmh,
        gauge: snapshot.gauge,
        time: snapshot.time,
        stats: api.gf3044WasmStats(),
      };
    });

    const requestCount = (wasm: string) =>
      wasmRequests.filter(({ url, resourceType }) =>
        new URL(url).pathname.endsWith(wasm) && resourceType === "fetch"
      ).length;
    console.log("GF3044_F5_COMBINED", JSON.stringify({
      firstDrivetrain,
      requestCounts: {
        core: requestCount("gf3044-core.wasm"),
        drivetrain: requestCount("gf3044-drivetrain.wasm"),
        gauge: requestCount("gf3044-gauge.wasm"),
      },
      result,
    }));
    expect(errors).toEqual([]);
    expect(failed).toEqual([]);
    expect(firstDrivetrain.configured).toEqual({
      lateral: true,
      drivetrain: true,
      gauge: true,
    });
    expect(firstDrivetrain.lateralExecuted).toBeGreaterThan(0);
    expect(firstDrivetrain.drivetrainExecuted).toBeGreaterThan(0);
    expect(firstDrivetrain.time, "drivetrain must not wait for a 2 s throttle")
      .toBeLessThan(2);
    expect(result.phase).toBe("racing");
    expect(result.track).toBe("village");
    expect(result.kart).toBe("cotton1");
    expect(result.stats.surfaceSamples.total).toBeGreaterThan(0);
    expect(result.stats.lateral.executedByMode[0]).toBeGreaterThan(0);
    expect(result.stats.lateral.executedByMode[1]).toBe(0);
    expect(result.stats.lateral.executedByMode[2]).toBe(0);
    expect(result.stats.drivetrain.executed).toBeGreaterThan(0);
    expect(result.stats.gauge.executed).toBeGreaterThan(0);
    expect([result.speedKmh, result.gauge, result.time].every(Number.isFinite))
      .toBe(true);
    expect(requestCount("gf3044-core.wasm")).toBe(1);
    expect(requestCount("gf3044-drivetrain.wasm")).toBe(1);
    expect(requestCount("gf3044-gauge.wasm")).toBe(1);
  } finally {
    await browser.close();
    await vite.close();
  }
});

test("one failed kernel install retries without starving the other", async () => {
  const vite = await startIsolatedViteServer("default-f5-retry");
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1024, height: 768 },
    });
    const errors: string[] = [];
    const wasmRequests: { url: string; resourceType: string }[] = [];
    let drivetrainRequests = 0;
    let failFirstDrivetrainFetch!: () => void;
    const firstDrivetrainFailure = new Promise<void>((resolve) => {
      failFirstDrivetrainFetch = resolve;
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("request", (request) => {
      if (/gf3044-(core|drivetrain|gauge)\.wasm/.test(request.url())) {
        wasmRequests.push({
          url: request.url(),
          resourceType: request.resourceType(),
        });
      }
    });
    await page.route(/gf3044-drivetrain\.wasm/, async (route) => {
      if (route.request().resourceType() !== "fetch") {
        await route.continue();
        return;
      }
      drivetrainRequests++;
      if (drivetrainRequests === 1) {
        await firstDrivetrainFailure;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await page.goto(
      `${vite.resolvedUrls!.local[0]}?gf3044Wasm=1`,
      { waitUntil: "domcontentloaded" },
    );
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(
      () => Boolean((window as any).kartGame && (window as any).__kartDebug),
      null,
      { timeout: 30_000 },
    );
    await launchPracticeFromMenu(page);

    await page.keyboard.down("ArrowUp");
    let beforeRetry;
    try {
      await page.waitForFunction(
        () => {
          const stats = (window as any).kartGame.gf3044WasmStats();
          return stats.lateral.executedByMode[0] > 0;
        },
        null,
        { timeout: 5_000 },
      );
      beforeRetry = await page.evaluate(() => {
        const api = (window as any).kartGame;
        const stats = api.gf3044WasmStats();
        return {
          time: api.snapshot().time,
          lateralExecuted: stats.lateral.executedByMode[0],
          drivetrainExecuted: stats.drivetrain.executed,
          drivetrainUnavailable: stats.drivetrain.unavailable,
        };
      });
      expect(drivetrainRequests).toBe(1);
      expect(beforeRetry.lateralExecuted).toBeGreaterThan(0);
      expect(beforeRetry.drivetrainExecuted).toBe(0);
      expect(beforeRetry.drivetrainUnavailable).toBeGreaterThan(0);

      failFirstDrivetrainFetch();
      await page.waitForFunction(
        () =>
          (window as any).kartGame.gf3044WasmStats().drivetrain.unavailable > 0,
        null,
        { timeout: 5_000 },
      );
      await page.waitForFunction(
        () =>
          (window as any).kartGame.gf3044WasmStats().drivetrain.executed > 0,
        null,
        { timeout: 20_000 },
      );
    } finally {
      await page.keyboard.up("ArrowUp");
    }

    const retried = await page.evaluate(() => {
      const api = (window as any).kartGame;
      const stats = api.gf3044WasmStats();
      return {
        time: api.snapshot().time,
        lateralExecuted: stats.lateral.executedByMode[0],
        drivetrainExecuted: stats.drivetrain.executed,
        drivetrainStatusFallback: stats.drivetrain.statusFallback,
      };
    });
    const requestCount = (wasm: string) =>
      wasmRequests.filter(({ url, resourceType }) =>
        new URL(url).pathname.endsWith(wasm) && resourceType === "fetch"
      ).length;
    console.log("GF3044_F5_RETRY", JSON.stringify({
      drivetrainRequests,
      requestCounts: {
        core: requestCount("gf3044-core.wasm"),
        drivetrain: requestCount("gf3044-drivetrain.wasm"),
      },
      beforeRetry,
      retried,
    }));
    expect(errors).toEqual([]);
    expect(drivetrainRequests).toBe(2);
    expect(requestCount("gf3044-drivetrain.wasm")).toBe(2);
    expect(retried.lateralExecuted).toBeGreaterThan(0);
    expect(retried.drivetrainExecuted).toBeGreaterThan(0);
    expect(retried.drivetrainStatusFallback).toBe(0);
  } finally {
    await browser.close();
    await vite.close();
  }
});
