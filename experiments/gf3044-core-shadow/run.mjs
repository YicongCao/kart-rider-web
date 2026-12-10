#!/usr/bin/env node
/*
 * Reproducible shadow experiment for the normal practice-room physics path.
 *
 * It loads the TypeScript KartVehicle through Vite SSR, installs the checked
 * in shared module and the three already-validated independent kernels, and
 * runs four scenarios:
 *   - straight
 *   - drift entry
 *   - drift release
 *   - reset/restart isolation
 *
 * The shadow never applies forces. The active path remains the independent
 * kernels (the same setup used by the opt-in practice-room flags); the shadow
 * writes only the checked-in shared WASM memory.
 *
 * Usage: node experiments/gf3044-core-shadow/run.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const wasm = (path) => readFileSync(join(repo, path));

const server = await createServer({
  root: repo,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true },
});

try {
  const vehicleModule = await server.ssrLoadModule("/src/game/vehicle.ts");
  const shadowModule = await server.ssrLoadModule("/src/game/gf3044-core-shadow.ts");
  const kernelModule = await server.ssrLoadModule("/src/game/gf3044-wasm-kernel.ts");
  const drivetrainModule = await server.ssrLoadModule("/src/game/gf3044-wasm-drivetrain.ts");
  const gaugeModule = await server.ssrLoadModule("/src/game/gf3044-wasm-gauge.ts");
  const tuningModule = await server.ssrLoadModule("/src/game/kart-tuning.ts");

  const sharedInstance = await WebAssembly.instantiate(
    wasm("experiments/gf3044-shared-state/gf3044-core-shared.wasm"),
  );
  const se = sharedInstance.instance.exports;
  const shadowFn = (name) => se[name];
  shadowModule.setSharedGf3044CoreShadow({
    memory: new DataView(se.memory.buffer),
    stateSize: () => shadowFn("gf3044CoreStateSize")(),
    stateOffset: () => shadowFn("gf3044CoreStateOffset")(),
    storageBytes: () => shadowFn("gf3044CoreStorageBytes")(),
    copyBytesPerStep: () => shadowFn("gf3044CoreCopyBytesPerStep")(),
    traceOffset: () => shadowFn("gf3044CoreTraceOffset")(),
    resetAt: (ptr) => shadowFn("gf3044CoreResetAt")(ptr),
    stepAt: (ptr) => shadowFn("gf3044CoreStepAt")(ptr),
    stepAtWithGaugeVel: (ptr, vf, vl) =>
      shadowFn("gf3044CoreStepAtWithGaugeVel")(ptr, vf, vl),
    stepAtWithGaugeInputs: (ptr, vf, vl, driftEvent) =>
      shadowFn("gf3044CoreStepAtWithGaugeInputs")(ptr, vf, vl, driftEvent),
    stepAtWithGaugeInputsNoDrive: (ptr, vf, vl, driftEvent) =>
      shadowFn("gf3044CoreStepAtWithGaugeInputsNoDrive")(
        ptr,
        vf,
        vl,
        driftEvent,
      ),
  });

  const lateral = await WebAssembly.instantiate(
    wasm("experiments/gf3044-core/gf3044-core.wasm"),
  );
  const le = lateral.instance.exports;
  kernelModule.setSharedGf3044Kernel({
    memory: new DataView(le.memory.buffer),
    run: le.gf3044A39040Surface0,
  });
  const drivetrain = await WebAssembly.instantiate(
    wasm("experiments/gf3044-drivetrain/gf3044-drivetrain.wasm"),
  );
  const de = drivetrain.instance.exports;
  drivetrainModule.setSharedGf3044Drivetrain({
    memory: new DataView(de.memory.buffer),
    run: de.gf3044A387C0Drivetrain,
  });
  const gauge = await WebAssembly.instantiate(
    wasm("experiments/gf3044-gauge/gf3044-gauge.wasm"),
  );
  const ge = gauge.instance.exports;
  gaugeModule.setSharedGf3044Gauge({
    memory: new DataView(ge.memory.buffer),
    run: ge.gf3044A35D60Gauge,
  });

  const meta = JSON.parse(
    readFileSync(join(repo, "public/assets/karts/cotton6/kart_meta.json"), "utf8"),
  );
  const resolved = tuningModule.resolveKartTuning("cn-s7", "cotton6", meta);
  const tuning = {
    ...resolved.tuning,
    gf3044WasmKernel: true,
    gf3044WasmDrivetrain: true,
    gf3044WasmGauge: true,
    gf3044CoreShadow: true,
  };

  function makeVehicle(speed = 0) {
    return new vehicleModule.KartVehicle({
      speed,
      tuning,
    });
  }

  function run(vehicle, steps, inputAt) {
    for (let i = 0; i < steps; i++) {
      vehicle.step(vehicleModule.FIXED_STEP_SECONDS, inputAt(i));
    }
  }

  function report(name, vehicle, extra = {}) {
    const stats = vehicle.gf3044CoreShadowStats();
    return {
      name,
      ...extra,
      stats,
      snapshot: vehicle.state,
    };
  }

  const results = [];

  const straight = makeVehicle();
  run(straight, 300, () => ({ throttle: 1, steer: 0 }));
  results.push(report("straight", straight));

  const entry = makeVehicle(25);
  run(entry, 200, () => ({ throttle: 1, steer: 0.7, drift: true }));
  results.push(report("drift-entry", entry, {
    driftPhase: entry.state.driftPhase,
    gauge: entry.state.gauge,
  }));

  const release = makeVehicle(25);
  run(release, 120, () => ({ throttle: 1, steer: 0.7, drift: true }));
  const entryPhase = release.state.driftPhase;
  let exitSubstep = null;
  for (let i = 0; i < 700; i += 1) {
    release.step(vehicleModule.FIXED_STEP_SECONDS, {
      throttle: 1,
      steer: 0.2,
    });
    if (exitSubstep === null && release.state.driftPhase === "none") {
      exitSubstep = i;
    }
  }
  const releasePhase = release.state.driftPhase;
  results.push(report("drift-release", release, {
    entryPhase,
    releasePhase,
    exitSubstep,
    gauge: release.state.gauge,
  }));

  const reentry = makeVehicle(25);
  run(reentry, 120, () => ({ throttle: 1, steer: 0.7, drift: true }));
  run(reentry, 700, () => ({ throttle: 1, steer: 0.2 }));
  const betweenPhase = reentry.state.driftPhase;
  run(reentry, 150, () => ({
    throttle: 1,
    steer: -0.7,
    drift: true,
  }));
  results.push(report("drift-reentry", reentry, {
    betweenPhase,
    reentryPhase: reentry.state.driftPhase,
    gauge: reentry.state.gauge,
  }));

  const restart = makeVehicle();
  run(restart, 80, () => ({ throttle: 1, steer: 0.2 }));
  const beforeReset = restart.gf3044CoreShadowStats();
  restart.resetPose(0, 0, 0, 0, 0);
  const afterReset = restart.gf3044CoreShadowStats();
  run(restart, 80, () => ({ throttle: 1, steer: -0.2 }));
  results.push(report("restart-isolation", restart, {
    beforeReset,
    afterReset,
  }));

  const lowSpeedStop = makeVehicle(25);
  run(lowSpeedStop, 120, () => ({ throttle: 1, steer: 0.7, drift: true }));
  run(lowSpeedStop, 300, () => ({ throttle: 1, steer: 0.2 }));
  run(lowSpeedStop, 3000, () => ({ throttle: 0, brake: 1, steer: 0 }));
  results.push(report("low-speed-stop", lowSpeedStop, {
    speedKmh: lowSpeedStop.state.speed * 3.6,
  }));

  const windowConsume = makeVehicle(25);
  run(windowConsume, 120, () => ({ throttle: 1, steer: 0.7, drift: true }));
  run(windowConsume, 8, () => ({ throttle: 0, steer: 0.2 }));
  run(windowConsume, 1, () => ({ throttle: 1, steer: 0.2 }));
  run(windowConsume, 40, () => ({ throttle: 1, steer: 0.2 }));
  results.push(report("window-consume", windowConsume, {
    miniBoostCount: windowConsume.state.miniBoostCount,
    boostKind: windowConsume.state.boostKind,
  }));

  const out = {
    generatedAt: new Date().toISOString(),
    branch: "integration/gf3044-core-shadow-drift-window",
    base: "7253fab7 + decbed26 (merge 18b5fa63)",
    sharedWasm: "experiments/gf3044-shared-state/gf3044-core-shared.wasm",
    activePath: "independent kernels",
    results,
  };
  writeFileSync(
    join(here, "playback-results.json"),
    JSON.stringify(out, null, 2),
  );
  console.log(JSON.stringify(out, null, 2));
} finally {
  await server.close();
}
