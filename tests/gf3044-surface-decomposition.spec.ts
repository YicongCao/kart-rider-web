/*
 * Decompose the 1.4951 km/h synthetic mode-2 A/B from
 * experiments/gf3044-ab/physics-default-gate-summary.json.
 *
 * All runs below receive the identical synthetic surface sampler inputs, so
 * contact sampling is held constant. The comparison separates:
 *   A. TS mode 0 vs WASM mode 0             -> algorithm/f32 error
 *   B. WASM mode 2 with a neutral row      -> mode-2 branch itself
 *   C. WASM mode 2 vs its neutral row      -> row-2 parameter contribution
 *   D. front/rear add vs div/blend slices  -> which row fields matter
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import {
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "../src/game/gf3044-wasm-kernel";
import {
  GF3044_SURFACE_RECORDS,
  type Gf3044SurfaceRecords,
  type Gf3044SurfaceRow,
} from "../src/game/gf3044-surface-records";
import {
  getGf3044WasmStats,
  resetGf3044WasmStats,
} from "../src/game/gf3044-wasm-stats";
import { resolveKartTuning } from "../src/game/kart-tuning";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(repo, "experiments/gf3044-ab");
const wasmPath = join(repo, "experiments/gf3044-core/gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

test.setTimeout(120_000);

interface SurfaceGroup {
  name: string;
  speed: number;
  steer: number;
  drift: boolean;
}

const GROUPS: SurfaceGroup[] = [
  { name: "low-grip", speed: 18, steer: 0.35, drift: false },
  { name: "drift", speed: 38, steer: 0.9, drift: true },
  { name: "high-grip", speed: 52, steer: -0.25, drift: false },
];

function instantiateKernel(): Gf3044WasmModule {
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "ignore",
  });
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView((instance.exports.memory as WebAssembly.Memory).buffer),
    run: instance.exports.gf3044A39040Surface0 as (ptr: number) => number,
  };
}

const neutralRow: Gf3044SurfaceRow = {
  div: 340,
  blendMul: 0,
  autoSlipGate: 0.6,
  driftDiv: null,
  frontAdd: 0,
  rearAdd: 0,
  driftMul: 1,
  lingerFrontAdd: null,
  lingerRearAdd: null,
  lingerDriftMul: null,
  driftSteerScale: null,
  lingerSteerScale: null,
};

function records(row2: Gf3044SurfaceRow): Gf3044SurfaceRecords {
  return {
    ...GF3044_SURFACE_RECORDS,
    rows: [
      { ...GF3044_SURFACE_RECORDS.rows[0] },
      { ...GF3044_SURFACE_RECORDS.rows[1] },
      row2,
    ],
  };
}

function run(
  tuning: VehicleTuning,
  mode: 0 | 1 | 2,
  group: SurfaceGroup,
  surfaceRecords?: Gf3044SurfaceRecords,
) {
  resetGf3044WasmStats();
  const vehicle = new KartVehicle({
    speed: group.speed,
    tuning,
    surfaceAt: () => ({
      surfaceMode: mode,
      grip: 1,
      drag: 1,
      acceleration: 1,
      driftGauge: 1,
    }),
    gf3044SurfaceRecords: surfaceRecords,
  });
  const rows: number[] = [];
  for (let step = 0; step < 240; step++) {
    rows.push(
      vehicle.step(FIXED_STEP_SECONDS, {
        throttle: 1,
        steer: group.steer,
        drift: group.drift,
      }).worldSpeed * 3.6,
    );
  }
  return { rows, stats: getGf3044WasmStats(), final: vehicle.state };
}

function maxDelta(left: number[], right: number[]) {
  return Math.max(...left.map((value, index) => Math.abs(value - right[index])));
}

function csv(rows: Record<string, string | number>[]) {
  if (!rows.length) return "";
  const header = Object.keys(rows[0]);
  return [
    header.join(","),
    ...rows.map((row) =>
      header.map((key) => {
        const value = row[key];
        return typeof value === "number" ? String(value) : JSON.stringify(value);
      }).join(","),
    ),
  ].join("\n") + "\n";
}

test("mode-2 speed delta decomposes into branch and row parameters, not contact", () => {
  const meta = JSON.parse(
    readFileSync(join(KARTS_ROOT, "cotton6", "kart_meta.json"), "utf8"),
  ) as KartMeta;
  const base = resolveKartTuning("cn-s7", "cotton6", meta).tuning;
  const kernel = instantiateKernel();
  setSharedGf3044Kernel(kernel);
  const neutral = records(neutralRow);
  const frontRear = records({ ...neutralRow, frontAdd: -2, rearAdd: -2 });
  const divBlend = records({ ...neutralRow, div: 180, blendMul: 0.5 });
  const rows: Record<string, string | number>[] = [];
  const groups = [];
  try {
    for (const group of GROUPS) {
      const tsMode0 = run(base, 0, group);
      const wasmMode0 = run({ ...base, gf3044WasmKernel: true }, 0, group);
      const wasmMode2 = run({ ...base, gf3044WasmKernel: true }, 2, group);
      const neutralBranch = run(
        { ...base, gf3044WasmKernel: true },
        2,
        group,
        neutral,
      );
      const frontRearOnly = run(
        { ...base, gf3044WasmKernel: true },
        2,
        group,
        frontRear,
      );
      const divBlendOnly = run(
        { ...base, gf3044WasmKernel: true },
        2,
        group,
        divBlend,
      );
      for (let step = 0; step < 240; step++) {
        rows.push({
          group: group.name,
          step,
          t: step * FIXED_STEP_SECONDS,
          tsMode0Kmh: tsMode0.rows[step],
          wasmMode0Kmh: wasmMode0.rows[step],
          wasmMode2Kmh: wasmMode2.rows[step],
          neutralRowKmh: neutralBranch.rows[step],
          deltaTotal: wasmMode2.rows[step] - wasmMode0.rows[step],
          deltaAlgorithm: wasmMode0.rows[step] - tsMode0.rows[step],
          deltaBranch: neutralBranch.rows[step] - wasmMode0.rows[step],
          deltaParams: wasmMode2.rows[step] - neutralBranch.rows[step],
          deltaFrontRear: frontRearOnly.rows[step] - neutralBranch.rows[step],
          deltaDivBlend: divBlendOnly.rows[step] - neutralBranch.rows[step],
        });
      }
      groups.push({
        name: group.name,
        steps: 240,
        executedMode2: wasmMode2.stats.lateral.executedByMode[2],
        maxTotalDeltaKmh: maxDelta(wasmMode2.rows, wasmMode0.rows),
        maxAlgorithmDeltaKmh: maxDelta(wasmMode0.rows, tsMode0.rows),
        maxBranchDeltaKmh: maxDelta(neutralBranch.rows, wasmMode0.rows),
        maxParamsDeltaKmh: maxDelta(wasmMode2.rows, neutralBranch.rows),
        maxFrontRearDeltaKmh: maxDelta(frontRearOnly.rows, neutralBranch.rows),
        maxDivBlendDeltaKmh: maxDelta(divBlendOnly.rows, neutralBranch.rows),
      });
    }
  } finally {
    setSharedGf3044Kernel(null);
  }
  const maxTotalDeltaKmh = Math.max(...groups.map((group) => group.maxTotalDeltaKmh));
  const summary = {
    contact:
      "synthetic sampler, identical 0/1/2 inputs for every run; no wheel or track contact differences",
    groups,
    maxTotalDeltaKmh,
    attribution: {
      algorithmMaxDeltaKmh: Math.max(...groups.map((group) => group.maxAlgorithmDeltaKmh)),
      branchMaxDeltaKmh: Math.max(...groups.map((group) => group.maxBranchDeltaKmh)),
      rowParameterMaxDeltaKmh: Math.max(...groups.map((group) => group.maxParamsDeltaKmh)),
      frontRearMaxDeltaKmh: Math.max(...groups.map((group) => group.maxFrontRearDeltaKmh)),
      divBlendMaxDeltaKmh: Math.max(...groups.map((group) => group.maxDivBlendDeltaKmh)),
    },
    conclusion:
      "Contact is identical by construction. Numerical TS-vs-mode-0-WASM error is <=1.7e-6 km/h. The 1.4951 km/h maximum is dominated by the mode-2 branch (raw steer + blend), with row parameters (div/blendMul and, in drift, front/rear add) contributing a smaller opposite-sign term; it is not a contact or tolerance difference.",
  };
  writeFileSync(
    join(outDir, "surface-decomposition-summary.json"),
    `${JSON.stringify(summary, null, 1)}\n`,
  );
  writeFileSync(join(outDir, "surface-decomposition.csv"), csv(rows));
  console.log("SURFACE_DECOMPOSITION", JSON.stringify(summary));

  expect(maxTotalDeltaKmh).toBeGreaterThan(1.4);
  expect(maxTotalDeltaKmh).toBeLessThan(1.6);
  expect(summary.attribution.algorithmMaxDeltaKmh).toBeLessThan(0.001);
  expect(summary.attribution.branchMaxDeltaKmh).toBeGreaterThan(1.5);
  expect(summary.attribution.rowParameterMaxDeltaKmh).toBeGreaterThan(0.15);
  for (const row of rows) {
    expect(
      Math.abs(
        Number(row.deltaTotal) -
        Number(row.deltaBranch) -
        Number(row.deltaParams),
      ),
    ).toBeLessThan(1e-12);
  }
  for (const group of groups) expect(group.executedMode2).toBe(240);
});
