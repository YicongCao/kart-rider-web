#!/usr/bin/env node
/*
 * Reproducible nine-group strict comparison for the CORE-A05 shadow.
 *
 * The nine groups match the independent QA analysis: straight, drift-release,
 * full-gauge, full-gauge boundary, drift-release-dev, restart, airborne,
 * collision and collision+drift. The reference is the old Web path, not a
 * GF3044 native oracle. Results are split into exact / signedZero /
 * numericMismatch so the 184 airborne -0 points are not reported as numeric
 * mismatches.
 *
 * Usage: node experiments/gf3044-core-shadow/strict-analysis.mjs
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const wasm = (path) => readFileSync(join(repo, path));
const cacheDir = mkdtempSync(join(tmpdir(), "gf3044-strict-"));

const server = await createServer({
  root: repo,
  cacheDir,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true },
});

try {
  const V = await server.ssrLoadModule("/src/game/vehicle.ts");
  const S = await server.ssrLoadModule("/src/game/gf3044-core-shadow.ts");
  const K = await server.ssrLoadModule("/src/game/gf3044-wasm-kernel.ts");
  const D = await server.ssrLoadModule("/src/game/gf3044-wasm-drivetrain.ts");
  const G = await server.ssrLoadModule("/src/game/gf3044-wasm-gauge.ts");
  const T = await server.ssrLoadModule("/src/game/kart-tuning.ts");

  const meta = JSON.parse(
    readFileSync(join(repo, "public/assets/karts/cotton6/kart_meta.json"), "utf8"),
  );
  const resolved = T.resolveKartTuning("cn-s7", "cotton6", meta).tuning;
  const FLAGS = {
    gf3044WasmKernel: true,
    gf3044WasmDrivetrain: true,
    gf3044WasmGauge: true,
  };
  const baseTuning = { ...resolved, ...FLAGS, gf3044CoreShadow: false };
  const shadowTuning = { ...resolved, ...FLAGS, gf3044CoreShadow: true };

  const instantiate = async (path) =>
    (await WebAssembly.instantiate(wasm(path))).instance.exports;
  const se = await instantiate("experiments/gf3044-shared-state/gf3044-core-shared.wasm");
  S.setSharedGf3044CoreShadow({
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

  const le = await instantiate("experiments/gf3044-core/gf3044-core.wasm");
  K.setSharedGf3044Kernel({
    memory: new DataView(le.memory.buffer),
    run: le.gf3044A39040Surface0,
  });
  const de = await instantiate("experiments/gf3044-drivetrain/gf3044-drivetrain.wasm");
  D.setSharedGf3044Drivetrain({
    memory: new DataView(de.memory.buffer),
    run: de.gf3044A387C0Drivetrain,
  });
  const ge = await instantiate("experiments/gf3044-gauge/gf3044-gauge.wasm");
  G.setSharedGf3044Gauge({
    memory: new DataView(ge.memory.buffer),
    run: ge.gf3044A35D60Gauge,
  });

  function make(tuning, options = {}) {
    return new V.KartVehicle({
      speed: options.speed ?? 0,
      tuning,
      initialGauge: options.initialGauge ?? 0,
      groundHeightAt: options.groundHeightAt ?? null,
      wallContactAt: options.wallContactAt ?? null,
      followRouteHeight: options.followRouteHeight ?? true,
    });
  }

  function run(kart, steps, inputAt) {
    const states = [];
    for (let i = 0; i < steps; i++) {
      kart.step(V.FIXED_STEP_SECONDS, inputAt(i));
      states.push(kart.state);
    }
    return states;
  }

  const script = (i) => {
    if (i < 400) return { throttle: 1, steer: 0 };
    if (i < 600) return { throttle: 1, steer: 0.7, drift: true };
    return { throttle: 1, steer: 0.2 };
  };

  const scenarios = [
    ["straight", 300, () => ({ throttle: 1, steer: 0 }), {}],
    ["driftRelease", 1200, script, {}],
    [
      "fullGauge",
      700,
      (i) => i < 100
        ? { throttle: 1, steer: 0 }
        : { throttle: 1, steer: 0.7, drift: true },
      { initialGauge: 0.99 },
    ],
    ["fullGaugeBoundary", 20, () => ({ throttle: 1, steer: 0 }), { initialGauge: 1.0 }],
    [
      "driftReleaseDev",
      820,
      (i) => i < 120
        ? { throttle: 1, steer: 0.7, drift: true }
        : { throttle: 1, steer: 0.2 },
      { speed: 25 },
    ],
    ["restart", 80, (i) => ({ throttle: 1, steer: i < 40 ? 0.2 : -0.2 }), {}],
    [
      "airborne",
      400,
      () => ({ throttle: 1, steer: 0 }),
      {
        speed: 25,
        groundHeightAt: (_x, z) => (z < 18 ? 0 : null),
        followRouteHeight: false,
      },
    ],
    [
      "collision",
      400,
      () => ({ throttle: 1, steer: 0 }),
      {
        speed: 25,
        wallContactAt: (_x, _y, z) =>
          z > 10 ? { normalX: 0, normalZ: -1, depth: z - 10 } : null,
        followRouteHeight: false,
      },
    ],
    [
      "collisionDrift",
      500,
      () => ({ throttle: 1, steer: 0.7, drift: true }),
      {
        speed: 25,
        wallContactAt: (_x, _y, z) =>
          z > 8 ? { normalX: 0, normalZ: -1, depth: z - 8 } : null,
        followRouteHeight: false,
      },
    ],
  ];

  const sections = ["lateral", "drivetrain", "gauge", "accumulator", "nativeState"];
  const rows = [];
  const results = [];
  for (const [name, steps, inputAt, options] of scenarios) {
    const baseKart = make(baseTuning, options);
    const baseStates = run(baseKart, steps, inputAt);
    const shadowKart = make(shadowTuning, options);
    const shadowStates = run(shadowKart, steps, inputAt);
    let stateMismatches = 0;
    let firstStateMismatch = null;
    for (let i = 0; i < steps; i++) {
      if (JSON.stringify(baseStates[i]) !== JSON.stringify(shadowStates[i])) {
        stateMismatches += 1;
        firstStateMismatch ??= {
          step: i,
          base: baseStates[i],
          shadow: shadowStates[i],
        };
      }
    }
    const stats = shadowKart.gf3044CoreShadowStats();
    const groupRows = sections.map((section) => {
      const counter = stats.comparison[section];
      const firstSignedZero = stats.firstSignedZeroBySection[section] ?? null;
      const firstDivergence = stats.firstBySection[section] ?? null;
      return {
        section,
        compared: counter.compared,
        exact: counter.exact,
        signedZero: counter.signedZero,
        numericMismatch: counter.numericMismatch,
        firstSignedZeroField: firstSignedZero?.field ?? "",
        firstDivergenceField: firstDivergence?.field ?? "",
      };
    });
    rows.push(...groupRows.map((row) => ({ group: name, ...row })));
    results.push({
      name,
      steps,
      stateMismatches,
      firstStateMismatch,
      boundaryBytes: stats.boundaryBytes,
      coverage: stats.coverage,
      transitions: stats.transitions,
      comparison: stats.comparison,
      firstDivergence: stats.firstDivergence,
      firstSignedZero: stats.firstSignedZero,
    });
  }
  const header = [
    "group", "section", "compared", "exact", "signedZero",
    "numericMismatch", "firstSignedZeroField", "firstDivergenceField",
  ];
  const csv = [
    header.join(","),
    ...rows.map((row) => header.map((key) => {
      const value = row[key];
      return typeof value === "string" && value.includes(",")
        ? `"${value}"`
        : value;
    }).join(",")),
  ].join("\n");
  writeFileSync(
    join(here, "strict-results.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
  );
  writeFileSync(join(here, "strict-results.csv"), `${csv}\n`);
  console.log(JSON.stringify({ rows, results }, null, 2));
} finally {
  await server.close();
}
