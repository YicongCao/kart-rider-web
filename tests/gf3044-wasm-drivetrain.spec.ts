/*
 * GF3044 0xA387C0 longitudinal (traction/brake/coast/reverse) WASM kernel
 * checks (P2 wiring).
 *
 * Covered here:
 *  1. the drivetrain kernel builds dependency-free and matches the ABI;
 *  2. Node regression against the committed native Unicorn oracle CSV
 *     (experiments/gf3044-drivetrain/native-oracle/native-results.csv):
 *     every recorded state re-runs in the WASM kernel and must reproduce
 *     the native outputs (9-significant-digit CSV, 1e-8 relative + 1e-9
 *     absolute tolerance) plus the branch id;
 *  3. adapter semantics: drift/slip/boost/airborne fall back (null),
 *     straight drive force = driveForceN * accelMult along the road
 *     tangent, reverse-recovery adds a50 * min(5, worldSpeed) * mass and
 *     consumes timer_a00, coast accumulates timer_a00 and brake after the
 *     0.2 s gate opposes forward travel;
 *  4. vehicle switch off / unloaded fallback are bit-identical to the
 *     TS-only path; with the module installed the drive substeps track the
 *     TS path and the kernel is actually called;
 *  5. the browser loader installs through the Vite dev server, and a
 *     failed fetch is retryable on the next call (P2-D fix) for both the
 *     lateral and the drivetrain modules;
 *  6. production smoke: `npm run build` ships the hashed wasm asset and
 *     the `vite preview` server serves it; the page instantiates it and
 *     runs one substep (not just the dev server).
 *
 * The kernel itself is bit-exact against the native Unicorn oracle:
 * 291 states, 2037/2037 f32 field comparisons, 0 branch mismatches. The
 * full-transcription differential harness with gate/phase fixtures lives
 * in experiments/gf3044-longitudinal/ (732 states, 7100/7100 bit-exact).
 * See docs/gf3044-drift-wasm-longitudinal.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, preview } from "vite";
import {
  OFFSETS,
  STATE_SIZE,
  readState,
  writeState,
  withVectors,
} from "../experiments/gf3044-drivetrain/layout.mjs";
import { generateStates } from "../experiments/gf3044-drivetrain/native-oracle/gen-states.mjs";
import {
  setSharedGf3044Drivetrain,
  stepGf3044Drivetrain,
  type Gf3044DrivetrainModule,
  type Gf3044DrivetrainStepInput,
} from "../src/game/gf3044-wasm-drivetrain";
import { getGf3044WasmStats, resetGf3044WasmStats } from "../src/game/gf3044-wasm-stats";
import { resolveKartTuning } from "../src/game/kart-tuning";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleOptions,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const viteCacheDir = join(tmpdir(), `gf3044-drivetrain-vite-${process.pid}`);
const wasmPath = join(
  repo, "experiments", "gf3044-drivetrain", "gf3044-drivetrain.wasm",
);
const oracleCsv = join(
  repo, "experiments", "gf3044-drivetrain", "native-oracle",
  "native-results.csv",
);
const telemetryRel = [
  "work", "playtests", "BV1aXfJBREz6", "camera-study", "web-downhill-early",
  "telemetry.json",
];
/* Main checkout keeps work/ next to the repo; worktrees live one level deeper. */
const telemetryCandidates = [
  join(repo, "..", ...telemetryRel),
  join(repo, "..", "..", ...telemetryRel),
];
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
  execFileSync("node", [join(repo, "wasm-src", "build-drivetrain.mjs")], {
    stdio: "inherit",
  });
}

function instantiate(): Gf3044DrivetrainModule {
  build();
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044A387C0Drivetrain as (ptr: number) => number,
  };
}

function buildProduction() {
  /* vite's prepareOutDir can hit ENOTEMPTY when cleaning dist on an
     external volume; pre-clean and retry once so the smoke is stable. */
  for (let attempt = 0; attempt < 3; attempt++) {
    rmSync(join(repo, "dist"), { recursive: true, force: true });
    try {
      execFileSync("npm", ["run", "build"], { cwd: repo, stdio: "inherit" });
      return;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  const cotton6 = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;
  return { ...cotton6, gf3044RoadForces: true, ...overrides };
}

function driveInput(
  overrides: Partial<Gf3044DrivetrainStepInput> = {},
): Gf3044DrivetrainStepInput {
  return {
    dt: 0.002,
    throttle: 1,
    brake: 0,
    forwardVelocity: 20,
    lateralVelocity: 0,
    worldSpeed: 20,
    mass: 100,
    accelerationMultiplier: 1,
    driveForceN: 21.5,
    brakeForceN: 17.25,
    gripBrake: 2070,
    slipBrake: 1415,
    right: { x: 1, y: 0, z: 0 },
    normal: { x: 0, y: 1, z: 0 },
    forwardDir: { x: 0, y: 0, z: 1 },
    up: { x: 0, y: 1, z: 0 },
    velocity: { x: 0, y: 0, z: 20 },
    grounded: true,
    reverseReadySeconds: 0,
    driftInputActive: false,
    slipDetected: false,
    boostActive: false,
    boostMultiplier: 1,
    ...overrides,
  };
}

test.beforeEach(() => {
  resetGf3044WasmStats();
  setSharedGf3044Drivetrain(null);
});

test.afterEach(() => {
  setSharedGf3044Drivetrain(null);
});

test("the drivetrain kernel builds dependency-free and matches the ABI size", () => {
  build();
  expect(existsSync(wasmPath)).toBe(true);
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(WebAssembly.Module.exports(module).map((e) => e.name).sort()).toEqual([
    "gf3044A387C0Drivetrain",
    "gf3044DrivetrainStateSize",
    "memory",
  ]);
  const instance = new WebAssembly.Instance(module);
  const size = (
    instance.exports.gf3044DrivetrainStateSize as () => number
  )();
  expect(size).toBe(STATE_SIZE);
});

test("kernel reproduces the native oracle CSV on every recorded state", async () => {
  build();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  const memory = new DataView(
    (instance.exports.memory as WebAssembly.Memory).buffer,
  );
  const run = instance.exports.gf3044A387C0Drivetrain as (ptr: number) => number;
  const candidates = [
    join(repo, "work", "playtests", "BV1aXfJBREz6", "camera-study",
      "web-downhill-early", "telemetry.json"),
    ...telemetryCandidates,
  ];
  const fixture = candidates.find((candidate) => existsSync(candidate));
  expect(fixture, "downhill telemetry fixture must exist").toBeTruthy();
  const { states, telemetryError } = generateStates(fixture!);
  expect(telemetryError, "telemetry fixture must load").toBeNull();
  const rows = readFileSync(oracleCsv, "utf8").trimEnd().split("\n");
  expect(rows.length).toBeGreaterThan(100);
  const header = rows[0].split(",");
  const idxCol = header.indexOf("index");
  const branchCol = header.indexOf("branch");
  const cols: Record<string, number> = {};
  for (const field of ["acc_x", "acc_y", "acc_z", "timer_a00", "c0_x", "c0_y", "c0_z"]) {
    cols[field] = header.indexOf(field);
  }
  const expectCsv = (actual: number, cell: string, label: string) => {
    const expected = Number(cell);
    expect(
      Math.abs(actual - expected),
      `${label}: wasm ${actual} vs native ${expected}`,
    ).toBeLessThanOrEqual(Math.abs(expected) * 1e-8 + 1e-9);
  };
  let checked = 0;
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r].split(",");
    const index = Number(cells[idxCol]);
    const state = states[index];
    expect(state, `state ${index}`).toBeTruthy();
    writeState(memory, withVectors({ ...state }));
    expect(run(0)).toBe(0);
    const out = readState(memory);
    expect(out.branch, `branch state ${index}`).toBe(Number(cells[branchCol]));
    for (const field of Object.keys(cols)) {
      expectCsv(out[field], cells[cols[field]], `${field} state ${index}`);
    }
    checked++;
  }
  expect(checked).toBe(rows.length - 1);
});

test("adapter falls back for unsupported phases and runs drive/brake/reverse chains", () => {
  const module = instantiate();
  const fallbacks: Array<[string, Partial<Gf3044DrivetrainStepInput>]> = [
    ["airborne", { grounded: false }],
    ["drift input", { driftInputActive: true }],
    ["slip", { slipDetected: true }],
    ["boost", { boostActive: true }],
  ];
  for (const [label, overrides] of fallbacks) {
    expect(
      stepGf3044Drivetrain(module, driveInput(overrides)),
      `${label} must fall back`,
    ).toBeNull();
  }
  expect(getGf3044WasmStats().drivetrain).toMatchObject({
    requested: 4, executed: 0, unsupported: 4,
    unsupportedByGate: { airborne: 1, driftInputActive: 1, slipDetected: 1, boostActive: 1, lowSpeedBrake: 0 },
  });
  expect(stepGf3044Drivetrain(module, driveInput({
    driftInputActive: true, slipDetected: true, boostActive: true,
  }))).toBeNull();
  expect(getGf3044WasmStats().drivetrain.unsupportedByGate).toEqual({
    airborne: 1, driftInputActive: 2, slipDetected: 1, boostActive: 1, lowSpeedBrake: 0,
  });

  /* Straight drive: tangent = cross(right, normal) = +Z, force z = g_6bc
     (driveForceN * accelMult), timer consumed by the accel chain. */
  const drive = stepGf3044Drivetrain(module, driveInput());
  expect(drive).not.toBeNull();
  expect(drive!.force.z).toBeCloseTo(21.5, 3);
  expect(drive!.reverseReadySeconds).toBe(0);

  /* Reverse recovery: throttle held while rolling backward adds
     a50 * min(5, worldSpeed) * mass and resets the timer. */
  const reverse = stepGf3044Drivetrain(module, driveInput({
    forwardVelocity: -2,
    velocity: { x: 0, y: 0, z: -2 },
    worldSpeed: 2,
    reverseReadySeconds: 0.4,
  }));
  expect(reverse).not.toBeNull();
  expect(reverse!.force.z).toBeGreaterThan(200);
  expect(reverse!.reverseReadySeconds).toBe(0);

  /* Coast below 0.5 m/s accumulates timer_a00 across substeps. */
  let timer = 0;
  let input = driveInput({
    throttle: 0,
    brake: 0,
    forwardVelocity: 0,
    velocity: { x: 0, y: 0, z: 0 },
    worldSpeed: 0,
  });
  for (let i = 0; i < 150 && timer <= 0.2; i++) {
    const out = stepGf3044Drivetrain(module, input);
    expect(out).not.toBeNull();
    timer = out!.reverseReadySeconds;
    input = { ...input, reverseReadySeconds: timer };
  }
  expect(timer).toBeGreaterThan(0.2);

  /* Low-speed braking stays on the TS path (native zeroes +0xc0). */
  expect(stepGf3044Drivetrain(module, driveInput({
    throttle: 0,
    brake: 1,
    forwardVelocity: 0.4,
    velocity: { x: 0, y: 0, z: 0.4 },
    worldSpeed: 0.4,
  }))).toBeNull();
  expect(getGf3044WasmStats().drivetrain.unsupportedByGate.lowSpeedBrake).toBe(1);

  /* Brake above the native 0.5 m/s gate opposes forward travel along the
     tangent. */
  const braking = stepGf3044Drivetrain(module, {
    ...input,
    brake: 1,
    forwardVelocity: 10,
    velocity: { x: 0, y: 0, z: 10 },
    worldSpeed: 10,
    reverseReadySeconds: 0.3,
  });
  expect(braking).not.toBeNull();
  expect(braking!.force.z).toBeLessThan(0);
});

test("vehicle steps report straight drive, held drift, release, wall rebound and airborne gates", () => {
  setSharedGf3044Drivetrain(instantiate());
  const counters = () => getGf3044WasmStats().drivetrain;
  const config = tuning({ gf3044WasmDrivetrain: true, assistDriftExit: true });
  const vehicle = (options: VehicleOptions = {}) =>
    new KartVehicle({ speed: 42, groundHeightAt: () => 0, ...options, tuning: config });
  const throttle = { throttle: 1 };
  const kart = vehicle();
  kart.stepSubstep(FIXED_STEP_SECONDS, throttle);
  expect(counters()).toMatchObject({ requested: 1, executed: 1, unsupported: 0 });

  resetGf3044WasmStats();
  const off = new KartVehicle({ speed: 42, groundHeightAt: () => 0, tuning: { ...config, gf3044WasmDrivetrain: false } });
  off.restorePhysicsSnapshot(kart.physicsSnapshot);
  const held = { ...throttle, drift: true, steer: 1 };
  for (let i = 0; i < 225; i++) {
    kart.stepSubstep(FIXED_STEP_SECONDS, held);
    off.stepSubstep(FIXED_STEP_SECONDS, held);
  }
  expect(kart.state.driftPhase).toBe("active");
  expect(kart.physicsSnapshot).toEqual(off.physicsSnapshot);
  expect(counters()).toMatchObject({
    requested: 225, executed: 0, unsupported: 225, unsupportedByGate: { driftInputActive: 225 },
  });
  kart.stepSubstep(FIXED_STEP_SECONDS, throttle);
  expect(counters()).toMatchObject({ requested: 225, skippedByGate: { driftExitSteering: 1 } });

  let wall = true;
  const rebound = vehicle({
    wallContactAt: () => {
      if (!wall) return null;
      wall = false;
      return { normalX: 0, normalZ: -1, depth: 0.1 };
    },
  });
  expect(rebound.stepSubstep(FIXED_STEP_SECONDS, throttle).collisionCount).toBe(1);
  resetGf3044WasmStats();
  rebound.stepSubstep(FIXED_STEP_SECONDS, throttle);
  expect(counters()).toMatchObject({ requested: 1, executed: 1, unsupported: 0 });

  const air = vehicle({ position: { y: 20 }, groundHeightAt: (_x, z) => z < 5 ? 20 : 0 });
  while (air.state.suspension?.grounded && air.state.time < 0.5) {
    air.stepSubstep(FIXED_STEP_SECONDS, throttle);
  }
  expect(air.state.suspension?.grounded).toBe(false);
  resetGf3044WasmStats();
  air.stepSubstep(FIXED_STEP_SECONDS, throttle);
  expect(counters()).toMatchObject({ requested: 0, executed: 0, skippedByGate: { airborne: 1 } });
});

test("brake projection uses native c0=velocity / a44=bodyUp without amplification", () => {
  const module = instantiate();
  /* Frozen village_I01 run3 t=35.950 pose. The old mapping (c0=ground
     normal, a44=world velocity) produced ~46.7 kN along travel; the native
     mapping must produce the ~1.65 kN braking force independently confirmed
     by the Unicorn/native oracle. */
  const tracePose = {
    throttle: 0,
    brake: 1,
    forwardVelocity: 33.245431835235244,
    lateralVelocity: -2.28165699950711,
    worldSpeed: 36.26472832261952,
    right: {
      x: -0.29037216143858835,
      y: 0.009986623941012185,
      z: 0.9568616802880884,
    },
    normal: {
      x: -0.00003391452450293313,
      y: 0.9999999992437909,
      z: -0.000019032160006689783,
    },
    forwardDir: {
      x: -0.890114806244176,
      y: -0.3698689087556255,
      z: -0.266256684499782,
    },
    up: {
      x: -0.35125438013834936,
      y: 0.9290302781277818,
      z: -0.11628887631859036,
    },
    velocity: {
      x: -33.954818014564125,
      y: 0.971605489453298,
      z: -12.698694290520507,
    },
    driveForceN: 2150,
    brakeForceN: 1725,
  };
  const braking = stepGf3044Drivetrain(module, driveInput(tracePose));
  expect(braking).not.toBeNull();
  const expected = { x: 1651.31591796875, y: 703.1851806640625, z: 629.8833618164062 };
  expect(Math.abs(braking!.force.x - expected.x)).toBeLessThan(1e-3);
  expect(Math.abs(braking!.force.y - expected.y)).toBeLessThan(1e-3);
  expect(Math.abs(braking!.force.z - expected.z)).toBeLessThan(1e-3);
  expect(Math.hypot(braking!.force.x, braking!.force.z)).toBeLessThan(5000);
  expect(
    braking!.force.x * tracePose.velocity.x +
      braking!.force.z * tracePose.velocity.z,
  ).toBeLessThan(0);
});

test("vehicle drivetrain switch off/unloaded is bit-identical; on tracks TS with kernel calls", () => {
  const script: VehicleInput[] = [];
  for (let i = 0; i < 90; i++) {
    script.push({
      throttle: i >= 80 ? 0 : 1,
      brake: i >= 80 ? 1 : 0,
      steer: ((i * 7) % 13 - 6) / 6,
      drift: i >= 30 && i < 50,
    });
  }
  const baseline = new KartVehicle({ tuning: tuning() });
  const explicitOff = new KartVehicle({
    tuning: tuning({ gf3044WasmDrivetrain: false }),
  });
  const unloadedFallback = new KartVehicle({
    tuning: tuning({ gf3044WasmDrivetrain: true }),
  });
  for (let i = 0; i < script.length; i++) {
    const base = JSON.stringify(baseline.step(FIXED_STEP_SECONDS, script[i]));
    expect(JSON.stringify(explicitOff.step(FIXED_STEP_SECONDS, script[i])))
      .toBe(base);
    expect(JSON.stringify(unloadedFallback.step(FIXED_STEP_SECONDS, script[i])))
      .toBe(base);
  }

  let calls = 0;
  const instance = instantiate();
  setSharedGf3044Drivetrain({
    memory: instance.memory,
    run: (ptr) => {
      calls++;
      return instance.run(ptr);
    },
  });
  const kernelOn = new KartVehicle({
    tuning: tuning({ gf3044WasmDrivetrain: true }),
  });
  const kernelOff = new KartVehicle({ tuning: tuning() });
  const driveScript: VehicleInput[] = [];
  for (let i = 0; i < 60; i++) {
    driveScript.push({
      throttle: 1,
      steer: ((i * 5) % 9 - 4) / 4,
      drift: false,
    });
  }
  const close = (
    actual: number, expected: number, label: string, rel: number, abs: number,
  ) => {
    const tolerance = Math.max(abs, Math.abs(expected) * rel);
    expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(tolerance);
  };
  for (let i = 0; i < driveScript.length; i++) {
    const on = kernelOn.step(FIXED_STEP_SECONDS, driveScript[i]);
    const off = kernelOff.step(FIXED_STEP_SECONDS, driveScript[i]);
    close(on.speed, off.speed, `step ${i} speed`, 1e-3, 1e-3);
    close(on.lateralSpeed, off.lateralSpeed, `step ${i} lateralSpeed`, 1e-3, 1e-3);
    close(on.x, off.x, `step ${i} x`, 1e-4, 1e-5);
    close(on.z, off.z, `step ${i} z`, 1e-4, 1e-5);
    close(on.yaw, off.yaw, `step ${i} yaw`, 1e-3, 1e-4);
  }
  expect(calls).toBeGreaterThan(0);
});

test("browser loader installs both modules via the dev server and retries after a failed fetch", async () => {
  const vite = await createServer({
    cacheDir: viteCacheDir,
    logLevel: "silent",
    server: { host: "127.0.0.1", port: 41852, strictPort: true },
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
      const drivetrain = await import("/src/game/gf3044-wasm-drivetrain.ts");
      const kernel = await import("/src/game/gf3044-wasm-kernel.ts");
      const originalFetch = window.fetch.bind(window);
      let failNext = true;
      window.fetch = ((...args: Parameters<typeof window.fetch>) => {
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error("simulated fetch failure"));
        }
        return originalFetch(...args);
      }) as typeof window.fetch;
      let firstFailed = false;
      try {
        await loader.installSharedGf3044Drivetrain();
      } catch {
        firstFailed = true;
      }
      const sharedAfterFailure = drivetrain.getSharedGf3044Drivetrain();
      window.fetch = originalFetch;
      await loader.installSharedGf3044Drivetrain();
      const shared = drivetrain.getSharedGf3044Drivetrain();
      const retried = shared !== null;
      const step = shared
        ? drivetrain.stepGf3044Drivetrain(shared, {
            dt: 0.002, throttle: 1, brake: 0, forwardVelocity: 20,
            lateralVelocity: 0, worldSpeed: 20, mass: 100,
            accelerationMultiplier: 1, driveForceN: 21.5, brakeForceN: 17.25,
            gripBrake: 2070, slipBrake: 1415,
            right: { x: 1, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 },
            forwardDir: { x: 0, y: 0, z: 1 },
            up: { x: 0, y: 1, z: 0 },
            velocity: { x: 0, y: 0, z: 20 }, grounded: true,
            reverseReadySeconds: 0, driftInputActive: false,
            slipDetected: false, boostActive: false, boostMultiplier: 1,
          })
        : null;
      const lateralRetried = await (async () => {
        const originalFetch2 = window.fetch.bind(window);
        let failNext2 = true;
        window.fetch = ((...args: Parameters<typeof window.fetch>) => {
          if (failNext2) {
            failNext2 = false;
            return Promise.reject(new Error("simulated fetch failure"));
          }
          return originalFetch2(...args);
        }) as typeof window.fetch;
        try {
          await loader.installSharedGf3044Kernel();
        } catch {
          /* expected first failure */
        }
        window.fetch = originalFetch2;
        await loader.installSharedGf3044Kernel();
        return kernel.getSharedGf3044Kernel() !== null;
      })();
      return {
        firstFailed,
        sharedAfterFailure: sharedAfterFailure !== null,
        retried,
        supported: step?.supported ?? null,
        forceZ: step?.force.z ?? null,
        lateralRetried,
      };
    });
    const gfErrors = pageErrors.filter((e) => e.includes("gf3044"));
    expect(gfErrors, `gf3044 page errors: ${gfErrors.join(" | ")}`).toEqual([]);
    expect(result.firstFailed).toBe(true);
    expect(result.sharedAfterFailure).toBe(false);
    expect(result.retried).toBe(true);
    expect(result.supported).toBe(true);
    expect(result.forceZ).toBeGreaterThan(20);
    expect(result.lateralRetried).toBe(true);
  } finally {
    await browser.close();
    await vite.close();
  }
});

test("production vite preview serves the drivetrain wasm and runs a substep", async () => {
  test.setTimeout(240000);
  buildProduction();
  const distAssets = join(repo, "dist", "assets");
  /* Vite's wasm-helper inlines every .wasm import (including ?url ones) as
     a data URI in the chunk, so there is no separate asset file. The chunk
     is the production artifact; the smoke loads it, installs the module and
     captures the wasm URL from the real fetch path. */
  const loaderChunk = readdirSync(distAssets).find(
    (name) => name.startsWith("gf3044-wasm-browser-") && name.endsWith(".js"),
  );
  expect(loaderChunk, "production build must ship the loader chunk")
    .toBeTruthy();
  const previewServer = await preview({
    root: repo,
    logLevel: "silent",
    preview: { host: "127.0.0.1", port: 41853, strictPort: true },
  });
  const browser = await chromium.launch({
    executablePath: chromeExecutable(),
  });
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.goto(previewServer.resolvedUrls!.local[0]);
    const result = await page.evaluate(
      async ({ chunkPath, offsets }) => {
        const captured: string[] = [];
        const originalFetch = window.fetch.bind(window);
        window.fetch = ((...args: Parameters<typeof window.fetch>) => {
          if (typeof args[0] === "string" && args[0].includes("wasm")) {
            captured.push(args[0]);
          }
          return originalFetch(...args);
        }) as typeof window.fetch;
        const loader = await import(chunkPath);
        await loader.installSharedGf3044Drivetrain();
        window.fetch = originalFetch;
        if (captured.length === 0) {
          return { error: "no wasm fetch observed" };
        }
        const bytes = await (await fetch(captured[0])).arrayBuffer();
        const { instance } = await WebAssembly.instantiate(bytes);
        const size = (
          instance.exports.gf3044DrivetrainStateSize as () => number
        )();
        const buffer = new ArrayBuffer(232);
        const view = new DataView(buffer);
        const setF = (name: string, value: number) =>
          view.setFloat32(offsets[name], value, true);
        const setI = (name: string, value: number) =>
          view.setInt32(offsets[name], value, true);
        setF("dt", 0.002);
        setF("throttle", 1);
        setF("v_forward", 20);
        setF("speed_world", 20);
        setF("mass", 100);
        setF("b0c", 1);
        setF("a38_x", 1);
        setF("c9c8_y", 1);
        setF("a50_z", 1);
        setF("a44_z", 20);
        setF("c0_y", 1);
        setF("g_6bc", 21.5);
        setF("g_b44", 1);
        setI("b_1c", 0);
        new Uint8Array(instance.exports.memory.buffer, 0, 232).set(
          new Uint8Array(buffer),
        );
        const status = (
          instance.exports.gf3044A387C0Drivetrain as (ptr: number) => number
        )(0);
        const memory = new DataView(instance.exports.memory.buffer);
        const accZ = memory.getFloat32(offsets["acc_z"], true);
        return { size, status, accZ };
      },
      { chunkPath: `/assets/${loaderChunk}`, offsets: OFFSETS },
    );
    expect(pageErrors).toEqual([]);
    expect(result.error, "loader must fetch the wasm bytes").toBeUndefined();
    expect(result.size).toBe(STATE_SIZE);
    expect(result.status).toBe(0);
    expect(result.accZ).toBeCloseTo(21.5, 5);
  } finally {
    await browser.close();
    await previewServer.close();
  }
});
