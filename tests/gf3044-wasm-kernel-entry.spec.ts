/*
 * Production-entry checks for the GF3044 0xA39040 surface-0 WASM kernel
 * (runtime switch `gf3044WasmKernel`, default off).
 *
 * Covered here:
 *  1. switch off / kernel not loaded -> bit-identical to the TS-only path;
 *  2. same-state kernel vs `computeOriginalLateralResponse` tolerances on
 *     grip / trigger / drift / linger / low-speed inputs;
 *  3. surface 2 executes with the captured row, surface 1 falls back until
 *     a GF3044 row-1 sample exists;
 *  4. whole-vehicle substeps with the kernel installed stay within the
 *     agreed tolerance of the TS-only vehicle.
 *
 * The kernel itself is bit-exact against the native Unicorn oracle (166
 * states, 3320/3320 f32 field comparisons); see
 * experiments/gf3044-core/native-oracle/ and docs/gf3044-drift-wasm-research.md.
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
  Gf3044VehicleKernel,
  setSharedGf3044Kernel,
  type Gf3044KernelStepInput,
  type Gf3044WasmModule,
} from "../src/game/gf3044-wasm-kernel";
import {
  computeOriginalLateralResponse,
  createOriginalDriftState,
  originalLateralMode,
} from "../src/game/lateral-physics";
import { resolveKartTuning } from "../src/game/kart-tuning";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const viteCacheDir = join(tmpdir(), `gf3044-entry-vite-${process.pid}`);
const wasmPath = join(repo, "experiments", "gf3044-core", "gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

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

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
}

function build() {
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "inherit",
  });
}

function instantiate(): Gf3044WasmModule {
  build();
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
  const vF = overrides.forwardVelocity ?? 20;
  const vL = overrides.lateralVelocity ?? 0;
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
    forwardVelocity: vF,
    lateralVelocity: vL,
    yawRate: 0,
    worldSpeed: Math.hypot(vF, vL),
    previousSteerAngleRad: 0,
    timeNowSeconds: 0,
    dt: FIXED_STEP_SECONDS,
    surfaceMode: 0,
    drift: createOriginalDriftState(),
    ...overrides,
  };
}

function expectClose(
  actual: number,
  expected: number,
  label: string,
  rel: number,
  abs: number,
) {
  const tolerance = Math.max(abs, Math.abs(expected) * rel);
  expect(
    Math.abs(actual - expected),
    `${label}: kernel ${actual} vs TS ${expected} (tol ${tolerance})`,
  ).toBeLessThanOrEqual(tolerance);
}

test.beforeEach(() => {
  setSharedGf3044Kernel(null);
});

test.afterEach(() => {
  setSharedGf3044Kernel(null);
});

test("switch off and unloaded-kernel fallback are bit-identical to the TS-only path", () => {
  const script: VehicleInput[] = [];
  for (let i = 0; i < 120; i++) {
    const steer = ((i * 7) % 19 - 9) / 9;
    script.push({
      throttle: i % 4 === 3 ? 0 : 1,
      steer,
      drift: i >= 20 && i < 40,
      brake: i >= 90 ? 1 : 0,
    });
  }
  const baseline = new KartVehicle({ tuning: tuning() });
  const explicitOff = new KartVehicle({
    tuning: tuning({ gf3044WasmKernel: false }),
  });
  const unloadedFallback = new KartVehicle({
    tuning: tuning({ gf3044WasmKernel: true }),
  });
  for (let i = 0; i < script.length; i++) {
    const base = JSON.stringify(baseline.step(FIXED_STEP_SECONDS, script[i]));
    expect(JSON.stringify(explicitOff.step(FIXED_STEP_SECONDS, script[i])))
      .toBe(base);
    /* No shared module installed: the switch must transparently fall back
       to lateral-physics.ts with bit-identical results. */
    expect(JSON.stringify(unloadedFallback.step(FIXED_STEP_SECONDS, script[i])))
      .toBe(base);
  }
});

test("same-state kernel outputs agree with the TS lateral path across branches", () => {
  const kernel = new Gf3044VehicleKernel(instantiate());
  const tuningValue = tuning();
  const cases: Gf3044KernelStepInput[] = [];
  const push = (input: Gf3044KernelStepInput) => cases.push(input);

  /* Ordinary grip, incl. larger lateral velocities. */
  for (let i = 0; i < 20; i++) {
    const vF = (i / 19) * 55 + 1;
    const vL = ((i * 5) % 13 - 6) * 1.6;
    const yaw = ((i * 7) % 17 - 8) * 0.1;
    const steer = ((i * 3) % 15 - 7) / 7;
    push(kernelInput(tuningValue, {
      forwardVelocity: vF,
      lateralVelocity: vL,
      yawRate: yaw,
      steerTarget: steer,
      throttle: i % 3 === 0 ? 0 : 1,
    }));
  }
  /* Trigger window. */
  for (let i = 0; i < 8; i++) {
    push(kernelInput(tuningValue, {
      forwardVelocity: 20 + i * 3,
      lateralVelocity: (i % 4 - 2) * 0.8,
      steerTarget: i % 2 ? 0.8 : -0.6,
      drift: createOriginalDriftState({
        triggerActive: true,
        triggerTimer: i % 3 === 0 ? 0 : 0.14,
      }),
    }));
  }
  /* Active drift and linger. */
  for (let i = 0; i < 12; i++) {
    push(kernelInput(tuningValue, {
      forwardVelocity: 22 + i,
      lateralVelocity: (i % 5 - 2) * 2.2,
      yawRate: (i % 7 - 3) * 0.18,
      steerTarget: i % 2 ? 0.9 : -0.9,
      drift: i % 2
        ? createOriginalDriftState({ inputActive: true })
        : createOriginalDriftState({ lingerTimer: 0.24 }),
    }));
  }
  /* Low-speed branch. */
  for (const vF of [4.9, 2, 0.4, 0]) {
    push(kernelInput(tuningValue, {
      forwardVelocity: vF,
      lateralVelocity: 0.2,
      steerTarget: 0.5,
      drift: createOriginalDriftState({
        inputActive: true,
        lingerTimer: 0.3,
        triggerActive: true,
      }),
    }));
  }

  let checked = 0;
  for (const input of cases) {
    const result = kernel.step(input);
    expect(result, `surface 0 must be supported`).not.toBeNull();
    const ts = computeOriginalLateralResponse(
      {
        mass: tuningValue.mass,
        maxSteerDegrees: tuningValue.maxSteerDeg,
        steerConstraint: tuningValue.steerConstraint,
        frontGripFactor: tuningValue.frontGripFactor,
        rearGripFactor: tuningValue.rearGripFactor,
        driftTriggerFactor: tuningValue.driftTriggerFactor,
        driftSlipFactor: tuningValue.driftSlipFactor,
        cornerDrawFactor: tuningValue.cornerDrawFactor,
        driftLeanFactor: tuningValue.driftLeanFactor,
        steerLeanFactor: tuningValue.steerLeanFactor,
        heldDriftSteer: "maximum",
      },
      {
        forwardVelocity: input.forwardVelocity,
        lateralVelocity: input.lateralVelocity,
        worldSpeed: input.worldSpeed,
        yawRate: input.yawRate,
        steeringInput: input.steerTarget,
        forwardInput: input.throttle,
        previousSteerAngleRad: 0,
        driftInputActive: input.drift.inputActive,
        mode: originalLateralMode(input.drift),
      },
    );
    const lateral = result!.lateral;
    expectClose(lateral.frontForce, ts.frontForce, "frontForce", 1e-5, 1e-2);
    expectClose(lateral.rearForce, ts.rearForce, "rearForce", 1e-5, 1e-2);
    expectClose(
      lateral.frontForce + lateral.rearForce,
      ts.lateralForce,
      "lateralForce",
      1e-5,
      1e-2,
    );
    expectClose(
      (lateral.frontForce - lateral.rearForce) / 2,
      ts.yawTorque,
      "yawTorque",
      1e-5,
      1e-2,
    );
    expectClose(lateral.rollTorque, ts.rollTorque, "rollTorque", 1e-4, 1e-3);
    expectClose(
      lateral.cornerDrawForwardForce,
      ts.cornerDrawForwardForce,
      "cornerDrawForwardForce",
      1e-5,
      1e-3,
    );
    expectClose(
      lateral.nextPreviousSteerAngleRad,
      ts.nextPreviousSteerAngleRad,
      "nextPreviousSteerAngleRad",
      1e-5,
      1e-5,
    );
    checked++;
  }
  expect(checked).toBe(cases.length);
});

test("surface 2 executes and surface 1 falls back to the TS path", () => {
  const kernel = new Gf3044VehicleKernel(instantiate());
  const input = kernelInput(tuning());
  expect(kernel.step({ ...input, surfaceMode: 1 })).toBeNull();
  expect(kernel.step({ ...input, surfaceMode: 0 })).not.toBeNull();
  const mode2 = kernel.step({ ...input, surfaceMode: 2 });
  expect(mode2).not.toBeNull();
  expect(Number.isFinite(mode2!.lateral.frontForce)).toBe(true);
  expect(Number.isFinite(mode2!.lateral.rearForce)).toBe(true);
});

test("whole-vehicle substeps with the kernel installed track the TS-only vehicle", () => {
  let calls = 0;
  const instance = instantiate();
  setSharedGf3044Kernel({
    memory: instance.memory,
    run: (ptr) => {
      calls++;
      return instance.run(ptr);
    },
  });
  const kernelOn = new KartVehicle({
    tuning: tuning({ gf3044WasmKernel: true, assistDriftExit: false }),
  });
  const kernelOff = new KartVehicle({
    tuning: tuning({ assistDriftExit: false }),
  });
  const script: VehicleInput[] = [];
  for (let i = 0; i < 60; i++) {
    script.push({
      throttle: 1,
      steer: ((i * 11) % 21 - 10) / 10,
      drift: i >= 10 && i < 30,
    });
  }
  for (let i = 0; i < script.length; i++) {
    const on = kernelOn.step(FIXED_STEP_SECONDS, script[i]);
    const off = kernelOff.step(FIXED_STEP_SECONDS, script[i]);
    expectClose(on.speed, off.speed, `step ${i} speed`, 1e-3, 1e-3);
    expectClose(on.lateralSpeed, off.lateralSpeed, `step ${i} lateralSpeed`, 1e-3, 1e-3);
    expectClose(on.x, off.x, `step ${i} x`, 1e-4, 1e-5);
    expectClose(on.z, off.z, `step ${i} z`, 1e-4, 1e-5);
    expectClose(on.yaw, off.yaw, `step ${i} yaw`, 1e-3, 1e-4);
  }
  expect(calls).toBeGreaterThan(0);
});

test("browser loader installs the kernel through the Vite dev server and runs a substep", async () => {
  const vite = await createServer({
    cacheDir: viteCacheDir,
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 41851, strictPort: true },
  });
  await vite.listen();
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto(vite.resolvedUrls!.local[0]);
    const result = await page.evaluate(async () => {
      const loader = await import("/src/game/gf3044-wasm-browser.ts");
      await loader.installSharedGf3044Kernel();
      const kernel = await import("/src/game/gf3044-wasm-kernel.ts");
      const shared = kernel.getSharedGf3044Kernel();
      if (!shared) return "no-instance";
      const session = new kernel.Gf3044VehicleKernel(shared);
      const result = session.step({
        mass: 100,
        maxSteerDeg: 10,
        steerConstraint: 22.8,
        frontGripFactor: 5,
        rearGripFactor: 5,
        driftTriggerFactor: 0.2,
        driftTriggerTime: 0.2,
        driftSlipFactor: 0.2,
        driftLeanFactor: 0.06,
        steerLeanFactor: 0.01,
        cornerDrawFactor: 0.18,
        steerTarget: 1,
        throttle: 1,
        forwardVelocity: 20,
        lateralVelocity: 0,
        yawRate: 0,
        worldSpeed: 20,
        previousSteerAngleRad: 0,
        timeNowSeconds: 0,
        dt: 0.002,
        surfaceMode: 0,
        drift: {
          inputActive: false,
          slipDetected: false,
          triggerActive: false,
          entryWasForward: false,
          triggerTimer: 0,
          lingerTimer: 0,
        },
      });
      return result ? result.lateral.frontForce : "fallback";
    });
    const kernelErrors = pageErrors.filter((error) => error.includes("gf3044"));
    expect(kernelErrors, `gf3044 page errors: ${kernelErrors.join(" | ")}`)
      .toEqual([]);
    expect(result).not.toBe("no-instance");
    expect(result).not.toBe("fallback");
    expect(Math.abs((result as number) - 355.7240905761719)).toBeLessThan(0.5);
  } finally {
    await browser.close();
    await vite.close();
  }
});
