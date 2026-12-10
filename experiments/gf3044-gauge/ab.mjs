#!/usr/bin/env node
/*
 * Off/on A/B for the `?gf3044WasmGauge=1` wiring.
 *
 * Runs the same kart, tuning (GF3044 cn-s7 cotton6) and input script through
 * the pre-WASM TS gauge formula and the 0xA35D60 WASM path. Writes
 * ab-results.json with gauge checkpoints, first-N2O times and a bit-exact
 * dynamics comparison (the gauge switch must not touch traction/lateral).
 *
 * Usage: node experiments/gf3044-gauge/ab.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const checkpointsMs = [200, 500, 1000, 2000, 3000, 4000];

const vite = await createServer({
  root: repo,
  logLevel: "silent",
  server: { middlewareMode: true },
  appType: "custom",
});

try {
  const vehicle = await vite.ssrLoadModule("/src/game/vehicle.ts");
  const kartTuning = await vite.ssrLoadModule("/src/game/kart-tuning.ts");
  const gauge = await vite.ssrLoadModule("/src/game/gf3044-wasm-gauge.ts");

  const meta = JSON.parse(
    readFileSync(join(repo, "public/assets/karts/cotton6/kart_meta.json"), "utf8"),
  );
  const resolved = kartTuning.resolveKartTuning("cn-s7", "cotton6", meta);
  const tuning = {
    ...resolved.tuning,
    n2oCapacity: 2,
    driftMaxGauge: resolved.tuning.driftMaxGauge,
  };

  const bytes = readFileSync(join(here, "gf3044-gauge.wasm"));
  const { instance } = await WebAssembly.instantiate(bytes);
  gauge.setSharedGf3044Gauge({
    memory: new DataView(instance.exports.memory.buffer),
    run: instance.exports.gf3044A35D60Gauge,
  });

  const vehicles = {
    off: new vehicle.KartVehicle({
      speed: 42,
      tuning: { ...tuning, gf3044WasmGauge: false },
    }),
    on: new vehicle.KartVehicle({
      speed: 42,
      tuning: { ...tuning, gf3044WasmGauge: true },
    }),
  };

  const samples = [];
  const firstN2o = { off: null, on: null };
  let checkedDynamics = 0;
  let exactDynamics = 0;
  let maxDynamicDiff = 0;
  const dynamicFields = [
    "x", "y", "z", "yaw", "speed", "lateralSpeed", "planarSpeed",
    "worldSpeed", "yawRate", "rollRate",
  ];

  for (let elapsedMs = 0; elapsedMs <= 4000; elapsedMs += 2) {
    const input = {
      throttle: 1,
      steer: 1,
      drift: elapsedMs < 4000,
    };
    const off = vehicles.off.step(vehicle.FIXED_STEP_SECONDS, input);
    const on = vehicles.on.step(vehicle.FIXED_STEP_SECONDS, input);
    for (const field of dynamicFields) {
      const diff = Math.abs(off[field] - on[field]);
      maxDynamicDiff = Math.max(maxDynamicDiff, diff);
      checkedDynamics += 1;
      if (off[field] === on[field]) exactDynamics += 1;
    }
    for (const key of ["off", "on"]) {
      if (firstN2o[key] === null && (key === "off" ? off : on).n2oCharges > 0) {
        firstN2o[key] = elapsedMs;
      }
    }
    if (checkpointsMs.includes(elapsedMs)) {
      samples.push({
        t_ms: elapsedMs,
        off: {
          gauge: off.gauge,
          n2oCharges: off.n2oCharges,
          drifting: off.drifting,
          speed: off.speed,
          lateralSpeed: off.lateralSpeed,
        },
        on: {
          gauge: on.gauge,
          n2oCharges: on.n2oCharges,
          drifting: on.drifting,
          speed: on.speed,
          lateralSpeed: on.lateralSpeed,
        },
      });
    }
    if (elapsedMs < 4000 && !on.drifting) break;
  }

  /*
   * Pure-rate cross-check that is not affected by the vehicle spinning out:
   * hold a constant lateral speed, bank at maxGauge, and measure the time to
   * the first full bar. The TS column is the exact pre-WASM formula.
   */
  const f32 = Math.fround;
  const kernel = new gauge.Gf3044DriftGaugeKernel({
    memory: new DataView(instance.exports.memory.buffer),
    run: instance.exports.gf3044A35D60Gauge,
  });
  function wasmFullTime(vLat) {
    let elapsed = 0;
    let value = 0;
    for (let step = 1; step <= 10000; step++) {
      const out = kernel.step({
        dt: f32(0.002),
        forwardVelocity: f32(30),
        lateralVelocity: f32(vLat),
        maxGauge: f32(tuning.driftMaxGauge),
        elapsed,
        gauge: value,
        driftEvent: 1,
        mode1cc: 0,
        driftLatch188: 1,
        stateE00: 0,
        perDriftCap6bc: 6000,
        driftCapB44: 1,
      });
      elapsed = out.elapsed;
      value = out.gauge;
      if (value >= tuning.driftMaxGauge) {
        return step * 2;
      }
    }
    return null;
  }
  function tsFullTime(vLat) {
    let elapsed = 0;
    let value = 0;
    for (let step = 1; step <= 10000; step++) {
      elapsed += vehicle.FIXED_STEP_SECONDS;
      const weight = elapsed < 0.2 ? 3 : elapsed < 0.5 ? 1.5 : 1 / (2 * elapsed);
      value += vLat * vLat * vehicle.FIXED_STEP_SECONDS *
        tuning.driftGaugeScale * weight;
      if (value >= tuning.driftMaxGauge) return step * 2;
    }
    return null;
  }
  /* 46.9 m/s is the max lateral in the GF3044 telemetry group. */
  const constantLateral = [10, 20, 30, 40, 47, 50].map((vLat) => ({
    vLat,
    wasmMode0FullMs: wasmFullTime(vLat),
    tsFormulaFullMs: tsFullTime(vLat),
  }));

  const result = {
    channel: "cn-s7",
    kart: "cotton6",
    tuning: {
      driftMaxGauge: tuning.driftMaxGauge,
      n2oCapacity: tuning.n2oCapacity,
      driftGaugeScale: tuning.driftGaugeScale,
      fixedStepSeconds: vehicle.FIXED_STEP_SECONDS,
    },
    input: { speed: 42, throttle: 1, steer: 1, driftMs: 4000 },
    checkpointsMs,
    samples,
    firstN2oMs: firstN2o,
    constantLateral,
    dynamics: {
      checked: checkedDynamics,
      exact: exactDynamics,
      mismatched: checkedDynamics - exactDynamics,
      maxAbsDiff: maxDynamicDiff,
    },
    onConfig: {
      mode1cc: 0,
      driftLatch188: 1,
      stateE00: 0,
      note: "neutral +0x1cc; native drift phase 2/3 is not wired",
    },
  };
  writeFileSync(join(here, "ab-results.json"), JSON.stringify(result, null, 2) + "\n");

  console.log(`tuning: S7 cotton6 driftMaxGauge=${tuning.driftMaxGauge} ` +
    `scale=${tuning.driftGaugeScale}`);
  console.log("t_ms   off gauge  on gauge   off n2o on n2o");
  for (const sample of samples) {
    console.log(
      `${String(sample.t_ms).padStart(4)}  ` +
      `${sample.off.gauge.toFixed(6).padStart(9)}  ` +
      `${sample.on.gauge.toFixed(6).padStart(9)}  ` +
      `${String(sample.off.n2oCharges).padStart(7)} ` +
      `${String(sample.on.n2oCharges).padStart(6)}`,
    );
  }
  console.log(`first N2O: off=${firstN2o.off} ms, on=${firstN2o.on} ms`);
  console.log("constant vLat -> first full (ms): vLat wasm-mode0 ts-formula");
  for (const row of constantLateral) {
    console.log(`  ${String(row.vLat).padStart(2)}  ` +
      `${String(row.wasmMode0FullMs).padStart(9)}  ` +
      `${String(row.tsFormulaFullMs).padStart(10)}`);
  }
  console.log(`dynamics: ${exactDynamics}/${checkedDynamics} exact, ` +
    `maxAbsDiff=${maxDynamicDiff}`);
  console.log("wrote ab-results.json");
} finally {
  await vite.close();
}
