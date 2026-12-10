#!/usr/bin/env node
/*
 * Real-state proxy check for the shared three-kernel shadow.
 *
 * The extracted rows are real P3563 practice-room captures from
 * feat/gf3044-p3-telemetry@a739110b:
 *   capture/straight_town.jsonl.gz      kind=p3563 seq=5336
 *   capture/corner11.jsonl.gz           kind=p3563 seq=52466, 52467
 *
 * P3563 is a behavioural proxy only. Its RVA/field offsets are not GF3044
 * oracle evidence, so this script does NOT compare against a GF3044 native
 * force oracle. It feeds the real speed/steer/drift/axes state into the
 * already validated GF3044 C kernels and checks the single-instance shared
 * path against the three independent modules.
 *
 * `v_lat` in the P3563 row is a known invalid +0xAE0 denormal; the proxy
 * derives lateral speed as dot(velocity, right), as documented in
 * experiments/gf3044-p3-telemetry/provenance.md.
 *
 * Usage: node experiments/gf3044-core-shadow/p3563-proxy.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const readWasm = (path) => readFileSync(join(repo, path));

const PROXY_ROWS = [
  {
    name: "straight-50mps",
    source: "P3 telemetry straight_town seq 5336",
    dt: 0.0020000000949949026,
    vel: [0.04603171721100807, 50.00341796875, -0.0003418822307139635],
    up: [-0.9999995231628418, 0.000921170343644917, -0.000003352312660354073],
    right: [-0.0000033552962577232393, -0.0000032373977774113882, 1],
    fwd: [0.000921170343644917, 0.9999995231628418, 0.000003240487330913311],
    v_fwd: 50.00343704223633,
    speed: 50.003440856933594,
    yaw_rate: -6.6187587766608596e-21,
    steer_raw: 0,
    steer_rad: 0,
    surface: 0,
    drift_input: 0,
    trigger_window: 0,
    entry_was_forward: 0,
    linger: 0,
    trigger_timer: 0,
  },
  {
    name: "corner11-drift-trigger",
    source: "P3 telemetry corner11 seq 52466",
    dt: 0.0020000000949949026,
    vel: [-65.39395904541016, 3.605128049850464, -0.18859121203422546],
    up: [-0.20997345447540283, -0.9766027331352234, -0.046459298580884933],
    right: [-0.13773947954177856, -0.017497055232524872, 0.9903139472007751],
    fwd: [-0.9679562449455261, 0.21433889865875244, -0.13084283471107483],
    v_fwd: 64.09588623046875,
    speed: 65.4935302734375,
    yaw_rate: -0.7420011162757874,
    steer_raw: -1,
    steer_rad: -0.014084006659686565,
    surface: 0,
    drift_input: 1,
    trigger_window: 1,
    entry_was_forward: 1,
    linger: 0,
    trigger_timer: 0,
  },
  {
    name: "corner11-drift-linger",
    source: "P3 telemetry corner11 seq 52467",
    dt: 0.0020000000949949026,
    vel: [-65.39387512207031, 3.6062211990356445, -0.19894525408744812],
    up: [-0.21149218082427979, -0.9762803912162781, -0.04634292051196098],
    right: [-0.13569264113903046, -0.017627201974391937, 0.9905941486358643],
    fwd: [-0.9679145216941833, 0.21579134464263916, -0.12874606251716614],
    v_fwd: 64.0994873046875,
    speed: 65.49353790283203,
    yaw_rate: -0.7619919180870056,
    steer_raw: -1,
    steer_rad: -0.014080598019063473,
    surface: 0,
    drift_input: 1,
    trigger_window: 1,
    entry_was_forward: 1,
    linger: 0.4000000059604645,
    trigger_timer: 0.20000000298023224,
  },
];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => Math.hypot(v[0], v[1], v[2]);

const server = await createServer({
  root: repo,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true },
});

try {
  const shadowModule = await server.ssrLoadModule(
    "/src/game/gf3044-core-shadow.ts",
  );
  const kernelModule = await server.ssrLoadModule(
    "/src/game/gf3044-wasm-kernel.ts",
  );
  const drivetrainModule = await server.ssrLoadModule(
    "/src/game/gf3044-wasm-drivetrain.ts",
  );
  const gaugeModule = await server.ssrLoadModule(
    "/src/game/gf3044-wasm-gauge.ts",
  );
  const tuningModule = await server.ssrLoadModule("/src/game/kart-tuning.ts");

  const shared = await WebAssembly.instantiate(
    readWasm("experiments/gf3044-shared-state/gf3044-core-shared.wasm"),
  );
  const se = shared.instance.exports;
  shadowModule.setSharedGf3044CoreShadow({
    memory: new DataView(se.memory.buffer),
    stateSize: () => se.gf3044CoreStateSize(),
    stateOffset: () => se.gf3044CoreStateOffset(),
    storageBytes: () => se.gf3044CoreStorageBytes(),
    copyBytesPerStep: () => se.gf3044CoreCopyBytesPerStep(),
    traceOffset: () => se.gf3044CoreTraceOffset(),
    resetAt: (ptr) => se.gf3044CoreResetAt(ptr),
    stepAt: (ptr) => se.gf3044CoreStepAt(ptr),
    stepAtWithGaugeVel: (ptr, vf, vl) =>
      se.gf3044CoreStepAtWithGaugeVel(ptr, vf, vl),
    stepAtWithGaugeInputs: (ptr, vf, vl, event) =>
      se.gf3044CoreStepAtWithGaugeInputs(ptr, vf, vl, event),
    stepAtWithGaugeInputsNoDrive: (ptr, vf, vl, event) =>
      se.gf3044CoreStepAtWithGaugeInputsNoDrive(ptr, vf, vl, event),
  });

  const lateral = await WebAssembly.instantiate(
    readWasm("experiments/gf3044-core/gf3044-core.wasm"),
  );
  const le = lateral.instance.exports;
  kernelModule.setSharedGf3044Kernel({
    memory: new DataView(le.memory.buffer),
    run: le.gf3044A39040Surface0,
  });
  const drivetrain = await WebAssembly.instantiate(
    readWasm("experiments/gf3044-drivetrain/gf3044-drivetrain.wasm"),
  );
  const de = drivetrain.instance.exports;
  drivetrainModule.setSharedGf3044Drivetrain({
    memory: new DataView(de.memory.buffer),
    run: de.gf3044A387C0Drivetrain,
  });
  const gauge = await WebAssembly.instantiate(
    readWasm("experiments/gf3044-gauge/gf3044-gauge.wasm"),
  );
  const ge = gauge.instance.exports;
  gaugeModule.setSharedGf3044Gauge({
    memory: new DataView(ge.memory.buffer),
    run: ge.gf3044A35D60Gauge,
  });

  const meta = JSON.parse(
    readFileSync(join(repo, "public/assets/karts/cotton6/kart_meta.json"), "utf8"),
  );
  const tuning = tuningModule.resolveKartTuning("cn-s7", "cotton6", meta).tuning;
  const shadow = new shadowModule.Gf3044CoreShadow(
    shadowModule.getSharedGf3044CoreShadow(),
  );
  const kernel = new kernelModule.Gf3044VehicleKernel(
    kernelModule.getSharedGf3044Kernel(),
  );

  const results = [];
  for (const row of PROXY_ROWS) {
    shadow.reset();
    kernel.reset();
    const forwardVelocity = row.v_fwd;
    const lateralVelocity = dot(row.vel, row.right);
    const worldSpeed = norm(row.vel);
    const drift = {
      inputActive: row.drift_input !== 0,
      triggerActive: row.trigger_window !== 0,
      entryWasForward: row.entry_was_forward !== 0,
      slipDetected: false,
      triggerTimer: row.trigger_timer,
      lingerTimer: row.linger,
    };
    const driftEventBefore = kernel.nativeDriftEvent();
    const lateralOut = kernel.step({
      mass: tuning.mass,
      maxSteerDeg: tuning.maxSteerDeg,
      steerConstraint: tuning.steerConstraint,
      frontGripFactor: tuning.frontGripFactor,
      rearGripFactor: tuning.rearGripFactor,
      driftTriggerFactor: tuning.driftTriggerFactor,
      driftTriggerTime: tuning.driftTrigTime,
      driftSlipFactor: tuning.driftSlipFactor,
      driftLeanFactor: tuning.driftLeanFactor,
      steerLeanFactor: tuning.steerLeanFactor,
      cornerDrawFactor: tuning.cornerDrawFactor,
      steerTarget: row.steer_raw,
      throttle: 1,
      forwardVelocity,
      lateralVelocity,
      yawRate: row.yaw_rate,
      worldSpeed,
      previousSteerAngleRad: 0,
      timeNowSeconds: 0,
      dt: row.dt,
      surfaceMode: row.surface,
      drift,
    });
    if (!lateralOut) throw new Error(`${row.name}: independent lateral fallback`);

    let drive = null;
    if (!drift.inputActive && !drift.slipDetected) {
      drive = drivetrainModule.stepGf3044Drivetrain(
        drivetrainModule.getSharedGf3044Drivetrain(),
        {
          dt: row.dt,
          throttle: 1,
          brake: 0,
          forwardVelocity,
          lateralVelocity,
          worldSpeed,
          mass: tuning.mass,
          accelerationMultiplier: 1,
          driveForceN: tuning.forwardAccel,
          brakeForceN: tuning.backwardAccel,
          gripBrake: tuning.gripBrake,
          slipBrake: tuning.slipBrake,
          right: { x: row.right[0], y: row.right[1], z: row.right[2] },
          normal: { x: row.up[0], y: row.up[1], z: row.up[2] },
          forwardDir: { x: row.fwd[0], y: row.fwd[1], z: row.fwd[2] },
          velocity: { x: row.vel[0], y: row.vel[1], z: row.vel[2] },
          grounded: true,
          reverseReadySeconds: 0,
          driftInputActive: false,
          slipDetected: false,
          boostActive: false,
          boostMultiplier: 1,
        },
      );
    }

    let gaugeOut = null;
    if (drift.triggerActive || drift.inputActive) {
      gaugeOut = gaugeModule.getSharedGf3044Gauge() && new gaugeModule.Gf3044DriftGaugeKernel(
        gaugeModule.getSharedGf3044Gauge(),
      ).step({
        dt: row.dt,
        forwardVelocity,
        lateralVelocity,
        maxGauge: tuning.driftMaxGauge,
        elapsed: 0,
        gauge: 0,
        driftEvent: 1,
        mode1cc: 0,
        driftLatch188: 1,
        stateE00: 0,
        perDriftCap6bc: 6000,
        driftCapB44: 1,
      });
    }

    const result = shadow.step({
      step: 0,
      time: 0,
      dt: row.dt,
      throttle: 1,
      brake: 0,
      forwardVelocity,
      lateralVelocity,
      worldSpeed,
      yawRate: row.yaw_rate,
      mass: tuning.mass,
      surfaceMode: row.surface,
      steerTarget: row.steer_raw,
      maxSteerDeg: tuning.maxSteerDeg,
      steerConstraint: tuning.steerConstraint,
      frontGripFactor: tuning.frontGripFactor,
      rearGripFactor: tuning.rearGripFactor,
      driftTriggerFactor: tuning.driftTriggerFactor,
      driftTriggerTime: tuning.driftTrigTime,
      driftSlipFactor: tuning.driftSlipFactor,
      driftLeanFactor: tuning.driftLeanFactor,
      steerLeanFactor: tuning.steerLeanFactor,
      cornerDrawFactor: tuning.cornerDrawFactor,
      drift,
      previousSteerAngleRad: 0,
      right: { x: row.right[0], y: row.right[1], z: row.right[2] },
      normal: { x: row.up[0], y: row.up[1], z: row.up[2] },
      forwardDir: { x: row.fwd[0], y: row.fwd[1], z: row.fwd[2] },
      velocity: { x: row.vel[0], y: row.vel[1], z: row.vel[2] },
      grounded: true,
      accelerationMultiplier: 1,
      boostMultiplier: 1,
      driveForceN: tuning.forwardAccel,
      brakeForceN: tuning.backwardAccel,
      gripBrake: tuning.gripBrake,
      slipBrake: tuning.slipBrake,
      reverseReadySeconds: 0,
      miniBoostLatch: row.entry_was_forward,
      miniBoostWindowSeconds: 0,
      driftEvent: driftEventBefore,
      hostWindowConsumed: false,
      hostWindowExpired: false,
      hostWindowClearedLowSpeed: false,
      hostLatchSet: false,
      gauge: {
        value: 0,
        elapsed: 0,
        max: tuning.driftMaxGauge,
        latch188: gaugeOut ? 1 : 0,
      },
      gaugeForwardVelocity: forwardVelocity,
      gaugeLateralVelocity: lateralVelocity,
      reference: {
        lateral: {
          path: "wasm",
          frontForce: lateralOut.lateral.frontForce,
          rearForce: lateralOut.lateral.rearForce,
          lateralForce:
            lateralOut.lateral.frontForce + lateralOut.lateral.rearForce,
          yawTorque:
            0.5 * lateralOut.lateral.frontForce -
            0.5 * lateralOut.lateral.rearForce,
          rollTorque: lateralOut.lateral.rollTorque,
          cornerDrawForwardForce:
            lateralOut.lateral.cornerDrawForwardForce,
          acc: lateralOut.acc,
          drift: { ...lateralOut.drift },
          nativeState: {
            miniBoostLatch: lateralOut.miniBoostLatch,
            miniBoostWindow: lateralOut.miniBoostWindowSeconds,
            driftEvent: lateralOut.driftEvent,
          },
        },
        drivetrain: drive
          ? {
              path: "wasm",
              force: { ...drive.force },
              reverseReadySeconds: drive.reverseReadySeconds,
            }
          : { path: "fallback", force: null, reverseReadySeconds: null },
        gauge: gaugeOut
          ? {
              path: "wasm",
              beforeGauge: 0,
              beforeElapsed: 0,
              afterGauge: gaugeOut.gauge,
              afterElapsed: gaugeOut.elapsed,
              charge: gaugeOut.charge,
              branch: gaugeOut.branch,
              status: gaugeOut.status,
              gated: gaugeOut.gated,
            }
          : null,
      },
    });
    results.push({
      name: row.name,
      source: row.source,
      derived: {
        forwardVelocity,
        lateralVelocity,
        worldSpeed,
        steerTarget: row.steer_raw,
      },
      status: result.status,
      stats: shadow.stats(),
    });
  }

  const out = {
    generatedAt: new Date().toISOString(),
    provenance: {
      branch: "feat/gf3044-p3-telemetry",
      commit: "a739110b",
      version: "P3563",
      limitation:
        "P3563 is a behavioural proxy; fields/RVAs are not GF3044 oracle evidence",
    },
    rows: results,
  };
  writeFileSync(join(here, "p3563-proxy-results.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));

  const mismatches = results.reduce(
    (sum, row) =>
      sum + Object.values(row.stats.comparison).reduce(
        (n, counter) => n + counter.mismatched,
        0,
      ),
    0,
  );
  if (mismatches !== 0) {
    throw new Error(`P3563 proxy shared/independent mismatches: ${mismatches}`);
  }
} finally {
  await server.close();
}
