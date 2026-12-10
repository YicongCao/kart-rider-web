/*
 * Unified physics switch and P3563 state-mapping checks (PHYS-B04 / B09).
 *
 * The A/B gate lives in experiments/gf3044-ab/ab.spec.ts; this file covers
 * the default value, kill switch, legacy flag isolation, missing-WASM
 * fallback and the state values that the adapter now feeds to A39040.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import {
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

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(repo, "experiments", "gf3044-core", "gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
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
  setSharedGf3044Kernel(null);
  setSharedGf3044Drivetrain(null);
});

test.afterEach(() => {
  setSharedGf3044Kernel(null);
  setSharedGf3044Drivetrain(null);
});

test("physics WASM defaults off and ?gf3044WasmPhysics=0 is a kill switch", () => {
  expect(GF3044_WASM_PHYSICS_DEFAULT).toBe(false);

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
    rec_front_add: 0,
    rec_rear_add: 0,
    rec_drift_mul: 1,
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
