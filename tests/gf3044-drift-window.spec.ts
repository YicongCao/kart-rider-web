/*
 * GF3044 drift-release / mini-boost window (PHYS-B06).
 *
 * Native evidence (GF3044 dump SHA-7aa1c9d9…6e895f):
 * - 0xA3AB67..0xA3AC32 arms +0xad0 = 0.5 s after a latched drift release
 *   and rewrites +0xadc from v_forward.
 * - 0xA36180 decrements +0xad0 by dt before the force step.
 * - 0xA2E860 consumes a positive +0xad0 on throttle press when +0xe00 == 0,
 *   sets +0xac4 from +0x67c/1000, then calls 0xA2EE40(0, 2).
 *
 * The WASM ABI carries +0xadc/+0xad0 so A39040 owns arming and clearing.
 * The countdown and throttle-press consumption stay in TS, mirroring
 * 0xA36180 / 0xA2E860; the +0xe00 gate is represented by `boostKind`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import {
  Gf3044VehicleKernel,
  setSharedGf3044Kernel,
  type Gf3044KernelStepInput,
  type Gf3044WasmModule,
} from "../src/game/gf3044-wasm-kernel";
import { createOriginalDriftState } from "../src/game/lateral-physics";
import { resolveKartTuning } from "../src/game/kart-tuning";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleState,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(repo, "experiments", "gf3044-core", "gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

let sharedKernel: Gf3044WasmModule | null = null;

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
}

function instantiate(): Gf3044WasmModule {
  if (sharedKernel) return sharedKernel;
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "ignore",
  });
  expect(existsSync(wasmPath)).toBe(true);
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  sharedKernel = {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044A39040Surface0 as (ptr: number) => number,
  };
  return sharedKernel;
}

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  const cotton6 = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;
  return {
    ...cotton6,
    gf3044RoadForces: true,
    gf3044WasmKernel: true,
    gf3044WasmDrivetrain: false,
    gf3044WasmGauge: false,
    ...overrides,
  };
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
    steerTarget: 0,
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
    miniBoostWindowSeconds: 0,
    ...overrides,
  };
}

function drive(kart: KartVehicle, ms: number, input: VehicleInput): VehicleState {
  const steps = Math.round(ms / (FIXED_STEP_SECONDS * 1000));
  for (let i = 0; i < steps; i++) {
    kart.step(FIXED_STEP_SECONDS, input);
  }
  return kart.state;
}

function driveUntil(
  kart: KartVehicle,
  done: (state: VehicleState) => boolean,
  ms: number,
  input: VehicleInput,
): VehicleState {
  const steps = Math.round(ms / (FIXED_STEP_SECONDS * 1000));
  for (let i = 0; i < steps; i++) {
    if (done(kart.state)) return kart.state;
    kart.step(FIXED_STEP_SECONDS, input);
  }
  return kart.state;
}

function armAutoSlipMini(kart: KartVehicle): void {
  drive(kart, 360, { throttle: 1, steer: 1, drift: true });
  expect(kart.state.drifting).toBe(true);
  for (let i = 0; i < 1000 && kart.state.drifting; i++) {
    kart.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1 });
  }
  expect(kart.state.drifting).toBe(false);
}

test.beforeEach(() => {
  setSharedGf3044Kernel(instantiate());
});

test.afterEach(() => {
  setSharedGf3044Kernel(null);
});

test("A39040 arms +0xad0 only from a latched release and keeps a live window", () => {
  const tuningValue = tuning();

  const release = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      drift: createOriginalDriftState({
        inputActive: false,
        slipDetected: true,
        entryWasForward: true,
      }),
    }),
  );
  expect(release).not.toBeNull();
  expect(release!.drift.entryWasForward).toBe(true);
  expect(release!.miniBoostWindowSeconds).toBe(0.5);

  const noLatch = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      drift: createOriginalDriftState({
        inputActive: false,
        slipDetected: true,
        entryWasForward: false,
      }),
    }),
  );
  expect(noLatch).not.toBeNull();
  expect(noLatch!.drift.entryWasForward).toBe(false);
  expect(noLatch!.miniBoostWindowSeconds).toBe(0);

  const stillHeld = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      drift: createOriginalDriftState({
        inputActive: true,
        slipDetected: false,
        entryWasForward: true,
      }),
    }),
  );
  expect(stillHeld).not.toBeNull();
  expect(stillHeld!.miniBoostWindowSeconds).toBe(0);
});

test("A39040 re-latches from current forward speed and does not re-arm a live window", () => {
  const tuningValue = tuning();

  const reverseRelease = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      forwardVelocity: -20,
      lateralVelocity: 0,
      worldSpeed: 20,
      drift: createOriginalDriftState({
        inputActive: false,
        slipDetected: true,
        entryWasForward: true,
      }),
    }),
  );
  expect(reverseRelease).not.toBeNull();
  expect(reverseRelease!.miniBoostWindowSeconds).toBe(0.5);
  expect(reverseRelease!.drift.entryWasForward).toBe(false);

  const liveWindow = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      miniBoostWindowSeconds: 0.3,
      drift: createOriginalDriftState({
        inputActive: false,
        slipDetected: true,
        entryWasForward: true,
      }),
    }),
  );
  expect(liveWindow).not.toBeNull();
  expect(liveWindow!.miniBoostWindowSeconds).toBeCloseTo(0.3, 6);
  expect(liveWindow!.drift.entryWasForward).toBe(true);

  const lowSpeed = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      forwardVelocity: 3,
      lateralVelocity: 0,
      worldSpeed: 3,
      drift: createOriginalDriftState({
        inputActive: false,
        slipDetected: true,
        entryWasForward: true,
      }),
    }),
  );
  expect(lowSpeed).not.toBeNull();
  expect(lowSpeed!.miniBoostWindowSeconds).toBe(0);
  expect(lowSpeed!.drift.entryWasForward).toBe(false);
});

test("A39040 clears a live window on the auto-slip surface switch", () => {
  const tuningValue = tuning();
  const cleared = new Gf3044VehicleKernel(instantiate()).step(
    kernelInput(tuningValue, {
      surfaceMode: 2,
      forwardVelocity: 20,
      lateralVelocity: 40,
      worldSpeed: Math.hypot(20, 40),
      miniBoostWindowSeconds: 0.3,
      drift: createOriginalDriftState({
        inputActive: false,
        slipDetected: true,
        entryWasForward: true,
      }),
    }),
  );
  expect(cleared).not.toBeNull();
  expect(cleared!.miniBoostWindowSeconds).toBe(0);
});

interface ScenarioResult {
  boostKind: string;
  miniBoostCount: number;
  nitroCount: number;
  boostCount: number;
}

function runScenario(
  scenario: "drift-only" | "early" | "late" | "nitro" | "linked",
  wasm: boolean,
): ScenarioResult {
  setSharedGf3044Kernel(wasm ? instantiate() : null);
  const kart = new KartVehicle({
    speed: scenario === "linked" ? 42 : 40,
    initialN2oCharges: scenario === "nitro" ? 1 : 0,
    tuning: tuning({ gf3044WasmKernel: wasm ? true : undefined }),
  });

  if (scenario === "drift-only") {
    armAutoSlipMini(kart);
    drive(kart, 700, { throttle: 0 });
  } else if (scenario === "early") {
    armAutoSlipMini(kart);
    drive(kart, 20, { throttle: 0 });
    drive(kart, 10, { throttle: 1 });
  } else if (scenario === "late") {
    armAutoSlipMini(kart);
    drive(kart, 600, { throttle: 0 });
    drive(kart, 10, { throttle: 1 });
  } else if (scenario === "nitro") {
    armAutoSlipMini(kart);
    kart.step(FIXED_STEP_SECONDS, { throttle: 1, boost: true });
  } else {
    for (let count = 1; count <= 3; count++) {
      const direction = count % 2 === 1 ? -1 : 1;
      const entry = drive(kart, 100, {
        throttle: 1,
        steer: direction,
        drift: true,
      });
      expect(entry.drifting).toBe(true);
      drive(kart, 10, { throttle: 1, steer: 0 });
      drive(kart, 20, { throttle: 0 });
      const fired = drive(kart, 10, { throttle: 1 });
      const label = `${wasm ? "WASM" : "TS"} linked drift ${count}`;
      expect(fired.boostKind, label).toBe("drift");
      expect(fired.miniBoostCount, label).toBe(count);
      if (count < 3) {
        driveUntil(
          kart,
          (state) => !state.drifting,
          4_000,
          { throttle: 1, steer: 0 },
        );
        expect(kart.state.drifting).toBe(false);
        drive(kart, 20, { throttle: 1, steer: 0 });
      }
    }
  }

  return {
    boostKind: kart.state.boostKind,
    miniBoostCount: kart.state.miniBoostCount,
    nitroCount: kart.state.nitroCount,
    boostCount: kart.state.boostCount,
  };
}

test("drift-only, early, late and N2O agree with the TS fallback", () => {
  const scenarios = ["drift-only", "early", "late", "nitro"] as const;
  const results: Record<string, { wasm: ScenarioResult; ts: ScenarioResult }> = {};
  for (const scenario of scenarios) {
    const wasm = runScenario(scenario, true);
    const ts = runScenario(scenario, false);
    results[scenario] = { wasm, ts };
    expect(wasm).toEqual(ts);
  }
  // Evidence record for the commit/QA log: counts, not trajectory equality.
  console.log(`gf3044-drift-window ${JSON.stringify(results)}`);
});

test("three manual drift releases each grant a mini in WASM and default TS", () => {
  const wasm = runScenario("linked", true);
  const ts = runScenario("linked", false);
  expect(wasm).toEqual({
    boostKind: "drift",
    miniBoostCount: 3,
    nitroCount: 0,
    boostCount: 3,
  });
  expect(ts).toEqual(wasm);
  console.log(`gf3044-linked-window ${JSON.stringify({ wasm, ts })}`);
});

for (const gf3044WasmKernel of [undefined, true]) {
  const path = gf3044WasmKernel ? "WASM" : "default TS";
  const manualDrift: VehicleInput = { throttle: 1, steer: -0.125, drift: true };
  const spawn = () =>
    new KartVehicle({ speed: 42, tuning: tuning({ gf3044WasmKernel }) });

  test(`${path} consumes a manual drift release on a new accelerator press`, () => {
    const kart = spawn();
    const held = drive(kart, 100, manualDrift);
    expect(held.drifting).toBe(true);
    expect(held.miniBoostCount).toBe(0);

    const released = drive(kart, 10, { throttle: 1 });
    expect(released.boostKind).toBe("none");
    expect(released.miniBoostCount).toBe(0);

    const lifted = drive(kart, 20, { throttle: 0 });
    expect(lifted.miniBoostCount).toBe(0);

    const pressed = drive(kart, 10, { throttle: 1 });
    expect(pressed.boostKind).toBe("drift");
    expect(pressed.miniBoostCount).toBe(1);
    expect(drive(kart, 20, { throttle: 1 }).miniBoostCount).toBe(1);
  });

  test(`${path} ignores an accelerator press before release or after expiry`, () => {
    const early = spawn();
    drive(early, 100, manualDrift);
    drive(early, 20, { ...manualDrift, throttle: 0 });
    expect(drive(early, 10, manualDrift).miniBoostCount).toBe(0);
    expect(drive(early, 600, { throttle: 1 }).miniBoostCount).toBe(0);

    const late = spawn();
    drive(late, 100, manualDrift);
    drive(late, 10, { throttle: 1 });
    const settled = driveUntil(late, (state) => !state.drifting, 4_000, { throttle: 0 });
    expect(settled.drifting).toBe(false);
    drive(late, 600, { throttle: 0 });
    expect(drive(late, 10, { throttle: 1 }).miniBoostCount).toBe(0);
  });
}

test("missing WASM with the switch on falls back to the TS mini window", () => {
  setSharedGf3044Kernel(null);
  const kart = new KartVehicle({
    speed: 40,
    tuning: tuning({ gf3044WasmKernel: true }),
  });
  armAutoSlipMini(kart);
  drive(kart, 20, { throttle: 0 });
  const lit = drive(kart, 10, { throttle: 1 });
  expect(lit.boostKind).toBe("drift");
  expect(lit.miniBoostCount).toBe(1);
  expect(lit.nitroCount).toBe(0);
});
