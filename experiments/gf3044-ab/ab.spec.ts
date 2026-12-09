/**
 * P2-A: full-vehicle A/B — GF3044 0xA39040 WASM kernel on vs off.
 *
 * Runs the same input scripts twice (kernel off = production default tuning,
 * kernel on = same tuning + gf3044WasmKernel:true with the shared WASM module
 * installed) and writes compact CSV + a summary JSON into experiments/gf3044-ab/.
 *
 * Question under test: does replacing only A39040 produce a measurable
 * behaviour change? See docs/gf3044-drift-wasm-ab.md for the verdict.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import {
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "../../src/game/gf3044-wasm-kernel";
import { SteeringOwnership } from "../../src/game/input";
import { resolveKartTuning } from "../../src/game/kart-tuning";
import { trackSurface } from "../../src/game/track-surface";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleInput,
  type VehicleState,
  type VehicleTuning,
} from "../../src/game/vehicle";
import type { KartMeta } from "../../src/types";
import {
  loadTrack,
  type TrackAssets,
} from "../../tests/support/drift-course";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(repo, "experiments", "gf3044-ab");
const KARTS_ROOT = path.resolve(repo, "public/assets/karts");
const wasmPath = join(
  repo,
  "experiments",
  "gf3044-core",
  "gf3044-core.wasm",
);
const TELEMETRY_PATH =
  "/Volumes/INTEL/Projects/kart-rider-remake/work/playtests/" +
  "BV1aXfJBREz6/camera-study/web-downhill-early/telemetry.json";

mkdirSync(outDir, { recursive: true });

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
}

function instantiateKernel(): Gf3044WasmModule {
  expect(existsSync(wasmPath), "gf3044-core.wasm must be built").toBe(true);
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044A39040Surface0 as (ptr: number) => number,
  };
}

function createVillageVehicle(
  track: TrackAssets,
  startS: number,
  speedMs: number,
  tuning: Partial<VehicleTuning>,
): KartVehicle {
  const point = track.route.points.reduce((best, candidate) =>
    Math.abs(candidate.s - startS) < Math.abs(best.s - startS) ? candidate : best,
  );
  const yaw = Math.atan2(point.f[0], point.f[2]);
  const [x, h, z] = point.p;
  const y = track.collision.groundHeight(x, h, z);
  if (y === null) {
    throw new Error(`Missing village ground height near s=${startS}`);
  }
  const sampler = {
    length: track.route.length,
    nearest: (px: number, pz: number, hint = -1, height?: number) => {
      const sample = track.route.query(px, pz, hint, height);
      return {
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tangentX: sample.forward[0],
        tangentZ: sample.forward[2],
        rightX: sample.right[0],
        rightZ: sample.right[2],
        progress: sample.s,
        lateral: sample.lateral,
        segment: sample.index,
      };
    },
  };
  return new KartVehicle({
    position: { x, y, z },
    yaw,
    speed: speedMs,
    tuning,
    route: sampler,
    sweepGround: track.collision.sweepGround.bind(track.collision),
    wallContactAt: track.collision.queryWall.bind(track.collision),
    groundHeightAt: (px, pz, _progress, height, ceiling) =>
      track.collision.groundHeight(px, height, pz, ceiling),
    surfaceAt: () => trackSurface("village"),
  });
}

interface NativeSpeedFixture {
  car: string;
  track: string;
  channel: string;
  perfectStartBoost: boolean;
  keys: [number, string, number][];
  samples: {
    request: number;
    before: number;
    after: number;
    nativeKmh: number;
  }[];
}

function csv(rows: Record<string, string | number>[]): string {
  if (rows.length === 0) return "";
  const header = Object.keys(rows[0]);
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      header
        .map((key) => {
          const value = row[key];
          return typeof value === "number"
            ? String(value)
            : JSON.stringify(String(value));
        })
        .join(","),
    );
  }
  return lines.join("\n") + "\n";
}

function write(name: string, content: string) {
  writeFileSync(join(outDir, name), content);
}

/** Replay the village native fixtures: kernel off vs on, plus native kmh. */
function runVillageFixture(
  track: TrackAssets,
  file: string,
  label: string,
  through: number,
  kernel: Gf3044WasmModule | null,
  extraOff: Partial<VehicleTuning> = {},
) {
  const fixture = JSON.parse(
    readFileSync(path.join(repo, "tests/fixtures", file), "utf8"),
  ) as NativeSpeedFixture;
  const tuning = resolveKartTuning(
    fixture.channel as never,
    fixture.car,
    loadKartMeta(fixture.car),
  );
  const offTuning: Partial<VehicleTuning> = {
    ...tuning.tuning,
    ...extraOff,
  };
  const onTuning: Partial<VehicleTuning> = {
    ...tuning.tuning,
    ...extraOff,
    gf3044WasmKernel: true,
  };

  const runOnce = (
    tuningValue: Partial<VehicleTuning>,
  ): {
    states: VehicleState[];
    windows: { request: number; nativeKmh: number; kmh: number }[];
  } => {
    if (kernel) setSharedGf3044Kernel(kernel);
    else setSharedGf3044Kernel(null);
    const vehicle = createVillageVehicle(track, 0, 0, tuningValue);
    const drive = (kart: KartVehicle, ms: number, input: VehicleInput) => {
      const steps = Math.round(ms / (FIXED_STEP_SECONDS * 1000));
      for (let i = 0; i < steps; i++) {
        kart.step(FIXED_STEP_SECONDS, input);
      }
    };
    drive(vehicle, 120, {});
    const steering = new SteeringOwnership();
    const held = new Set<string>();
    const states: VehicleState[] = [vehicle.state];
    const stepAt = (seconds: number) =>
      Math.round(seconds / FIXED_STEP_SECONDS);
    const tracked = fixture.samples.filter(
      ({ request }) => request >= 0,
    );
    const last = stepAt(tracked.at(-1)!.after);
    let edge = 0;
    for (let step = 0; step < last; step++) {
      const time = step * FIXED_STEP_SECONDS;
      while (edge < fixture.keys.length && fixture.keys[edge][0] <= time + 1e-9) {
        const [, key, value] = fixture.keys[edge++];
        if (value) held.add(key);
        else held.delete(key);
        if (key === "left" || key === "right") {
          if (value) steering.press(key, key === "left" ? -1 : 1);
          else steering.release(key);
        }
      }
      states.push(vehicle.step(FIXED_STEP_SECONDS, {
        throttle: Number(held.has("up")),
        brake: Number(held.has("down")),
        steer: -steering.steer,
        drift: held.has("shift"),
        boost: held.has("ctrl"),
      }));
    }
    const windows = tracked.map(({ request, before, after, nativeKmh }) => {
      const first = stepAt(before);
      const final = stepAt(after);
      const midpoint = states[stepAt((before + after) / 2)];
      const window = states.slice(first, final + 1);
      const error = Math.max(
        ...window.map(
          (state) => Math.abs(state.worldSpeed * 3.6 - nativeKmh),
        ),
      );
      return {
        request,
        nativeKmh,
        kmh: midpoint.worldSpeed * 3.6,
        maxError: error,
      };
    });
    setSharedGf3044Kernel(null);
    return { states, windows };
  };

  const off = runOnce(offTuning);
  const on = runOnce(onTuning);
  const rows = off.windows.map((offWindow, i) => ({
    label,
    request: offWindow.request,
    nativeKmh: offWindow.nativeKmh,
    offKmh: offWindow.kmh,
    offMaxErrorKmh: offWindow.maxError,
    onKmh: on.windows[i].kmh,
    onMaxErrorKmh: on.windows[i].maxError,
    onMinusOffKmh: on.windows[i].kmh - offWindow.kmh,
  }));
  const finalOff = off.states.at(-1)!;
  const finalOn = on.states.at(-1)!;
  /* First substep where the on/off runs diverge at worldSpeed level. */
  let firstDivergence: Record<string, unknown> | null = null;
  for (let i = 0; i < Math.min(off.states.length, on.states.length); i++) {
    const offState = off.states[i];
    const onState = on.states[i];
    if (offState.worldSpeed !== onState.worldSpeed) {
      firstDivergence = {
        step: i,
        time: i * FIXED_STEP_SECONDS,
        deltaWorldSpeed: onState.worldSpeed - offState.worldSpeed,
        deltaX: onState.x - offState.x,
        driftPhase: onState.driftPhase,
      };
      break;
    }
  }
  const summary = {
    label,
    windows: rows,
    firstDivergence,
    calibratedWindows: rows.filter((row) => row.request <= through),
    maxKmhDeltaCalibrated: Math.max(
      ...rows
        .filter((row) => row.request <= through)
        .map((row) => Math.abs(row.onMinusOffKmh)),
    ),
    maxKmhDeltaBeyondCalibration: Math.max(
      ...rows
        .filter((row) => row.request > through)
        .map((row) => Math.abs(row.onMinusOffKmh)),
    ),
    final: {
      xDelta: finalOn.x - finalOff.x,
      zDelta: finalOn.z - finalOff.z,
      yawDelta: finalOn.yaw - finalOff.yaw,
      speedKmhDelta:
        (finalOn.worldSpeed - finalOff.worldSpeed) * 3.6,
      lateralOffsetDelta:
        finalOn.lateralOffset - finalOff.lateralOffset,
    },
    maxKmhDelta: Math.max(
      ...rows.map((row) => Math.abs(row.onMinusOffKmh)),
    ),
  };
  return { rows, summary };
}

test("village native fixtures: kernel on/off vs native speed samples", async () => {
  const track = await loadTrack("village");
  const kernel = instantiateKernel();
  const all: Record<string, unknown> = {};
  const s7 = runVillageFixture(
    track,
    "gf3044-village-cotton6-s7.json",
    "village-s7",
    6.65,
    kernel,
  );
  const later = runVillageFixture(
    track,
    "gf3044-village-cotton6-later-turn.json",
    "village-later-turn",
    9.5,
    kernel,
  );
  /* Isolate the drift-window delta: disable the TS drift-exit assist on both
     sides; the kernel never applies the assist. */
  const laterNoAssist = runVillageFixture(
    track,
    "gf3044-village-cotton6-later-turn.json",
    "village-later-turn-noassist",
    9.5,
    kernel,
    { assistDriftExit: false },
  );
  write("village-s7.csv", csv(s7.rows));
  write("village-later-turn.csv", csv(later.rows));
  write("village-later-turn-noassist.csv", csv(laterNoAssist.rows));
  all.villageS7 = s7.summary;
  all.villageLaterTurn = later.summary;
  all.villageLaterTurnNoAssist = laterNoAssist.summary;

  write(
    "village-summary.json",
    JSON.stringify(
      {
        villageS7: s7.summary,
        villageLaterTurn: later.summary,
      },
      null,
      1,
    ),
  );

  /* Calibrated windows: kernel on/off identical at f32 rounding scale. */
  expect(s7.summary.maxKmhDeltaCalibrated).toBeLessThan(0.001);
  expect(later.summary.maxKmhDeltaCalibrated).toBeLessThan(0.15);
  /* Assist does not engage in this replay: the drift-window delta is the
     f32/double rounding amplification, not the assist bypass. */
  expect(
    laterNoAssist.summary.maxKmhDeltaCalibrated,
  ).toBeLessThan(0.15);
  console.log(
    "AB_VILLAGE",
    JSON.stringify({
      s7CalibratedMaxKmhDelta: s7.summary.maxKmhDeltaCalibrated,
      s7BeyondCalibrationMaxKmhDelta:
        s7.summary.maxKmhDeltaBeyondCalibration,
      laterCalibratedMaxKmhDelta:
        later.summary.maxKmhDeltaCalibrated,
      laterBeyondCalibrationMaxKmhDelta:
        later.summary.maxKmhDeltaBeyondCalibration,
      laterNoAssistCalibratedMaxKmhDelta:
        laterNoAssist.summary.maxKmhDeltaCalibrated,
      laterNoAssistBeyondCalibrationMaxKmhDelta:
        laterNoAssist.summary.maxKmhDeltaBeyondCalibration,
    }),
  );
});

/** downhill-early scripted corner 11 (camera-probe driver logic). */
function runDownhillEarly(
  track: TrackAssets,
  tuning: Partial<VehicleTuning>,
  kernel: Gf3044WasmModule | null,
) {
  if (kernel) setSharedGf3044Kernel(kernel);
  else setSharedGf3044Kernel(null);
  const vehicle = createVillageVehicle(track, 3430, 61.5, tuning);
  const held = new Set<string>();
  const set = (name: string, down: boolean) => {
    if (down === held.has(name)) return;
    if (down) held.add(name);
    else held.delete(name);
  };
  const input = (): VehicleInput => ({
    throttle: held.has("ArrowUp") ? 1 : 0,
    brake: held.has("ArrowDown") ? 1 : 0,
    steer: held.has("ArrowRight")
      ? 1
      : held.has("ArrowLeft")
        ? -1
        : 0,
    drift: held.has("ShiftLeft"),
  });
  let phase = "descent";
  let phaseAt = -1;
  const rows: Record<string, number>[] = [];
  let firstHitS = NaN;
  let hits = 0;
  const totalSteps = Math.round(6.5 / FIXED_STEP_SECONDS);
  for (let step = 0; step < totalSteps; step++) {
    const t = step * FIXED_STEP_SECONDS;
    const s = vehicle.state.progress;
    const st = vehicle.state;
    if (phase === "descent" && s >= 3546) {
      phase = "turnin";
      phaseAt = t;
    }
    if (phase === "turnin") {
      const dt = t - phaseAt;
      set("ArrowUp", dt < 0.1);
      set("ArrowDown", false);
      set("ArrowRight", true);
      phase = "drift";
      phaseAt = t;
    } else if (phase === "drift") {
      const dt = t - phaseAt;
      set("ShiftLeft", dt < 1.1);
      set("ArrowRight", dt < 0.95);
      set("ArrowLeft", dt >= 0.95 && dt < 1.5);
      set("ArrowUp", dt < 1.0 || dt > 1.05);
      if (st.drifting === false && dt > 0.85) phase = "recover";
    } else if (phase === "recover") {
      set("ShiftLeft", false);
      set("ArrowLeft", false);
      set("ArrowUp", true);
    }
    if (phase === "descent") set("ArrowUp", true);
    vehicle.step(FIXED_STEP_SECONDS, input());
    const after = vehicle.state;
    if (after.collisionCount > hits) {
      hits = after.collisionCount;
      if (Number.isNaN(firstHitS)) firstHitS = after.progress;
    }
    if (step % 125 === 0) {
      rows.push({
        t,
        s: after.progress,
        kmh: after.worldSpeed * 3.6,
        lateralOffset: after.lateralOffset,
        driftPhase: after.driftPhase === "none" ? 0
          : after.driftPhase === "trigger" ? 1
            : after.driftPhase === "active" ? 2
              : 3,
        collisionCount: after.collisionCount,
        x: after.x,
        z: after.z,
        yaw: after.yaw,
      });
    }
  }
  const exitLateral = Math.max(
    ...rows
      .filter((row) => row.s >= 3564 && row.s <= 3575)
      .map((row) => Math.abs(row.lateralOffset)),
    0,
  );
  setSharedGf3044Kernel(null);
  return {
    rows,
    firstHitS,
    hits,
    exitLateral,
    final: vehicle.state,
  };
}

test("downhill-early corner 11: kernel on/off trajectory", async () => {
  const track = await loadTrack("village");
  const kernel = instantiateKernel();
  const tuning = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;
  const off = runDownhillEarly(track, tuning, null);
  const on = runDownhillEarly(track, { ...tuning, gf3044WasmKernel: true }, kernel);
  const rows = off.rows.map((offRow, i) => {
    const onRow = on.rows[i];
    return {
      t: offRow.t,
      offS: offRow.s,
      offKmh: offRow.kmh,
      offLateral: offRow.lateralOffset,
      offHits: offRow.collisionCount,
      onS: onRow.s,
      onKmh: onRow.kmh,
      onLateral: onRow.lateralOffset,
      onHits: onRow.collisionCount,
      deltaS: onRow.s - offRow.s,
      deltaKmh: onRow.kmh - offRow.kmh,
      deltaLateral: onRow.lateralOffset - offRow.lateralOffset,
    };
  });
  write("downhill-early.csv", csv(rows));
  const speedDeltaMax = Math.max(...rows.map((row) => Math.abs(row.deltaKmh)));
  const sDeltaMax = Math.max(...rows.map((row) => Math.abs(row.deltaS)));
  const summary = {
    offFirstHitS: off.firstHitS,
    onFirstHitS: on.firstHitS,
    offHits: off.hits,
    onHits: on.hits,
    offExitLateral: off.exitLateral,
    onExitLateral: on.exitLateral,
    speedDeltaMax,
    sDeltaMax,
    offFinal: {
      s: off.final.progress,
      kmh: off.final.worldSpeed * 3.6,
      x: off.final.x,
      z: off.final.z,
      yaw: off.final.yaw,
    },
    onFinal: {
      s: on.final.progress,
      kmh: on.final.worldSpeed * 3.6,
      x: on.final.x,
      z: on.final.z,
      yaw: on.final.yaw,
    },
  };
  write("downhill-early-summary.json", JSON.stringify(summary, null, 1));
  console.log("AB_DOWNHILL", JSON.stringify(summary));
});

/** High-sideslip web telemetry replay: interpolated steer/throttle/drift. */
function runTelemetryReplay(
  track: TrackAssets,
  tuning: Partial<VehicleTuning>,
  kernel: Gf3044WasmModule | null,
) {
  const telemetry = JSON.parse(
    readFileSync(TELEMETRY_PATH, "utf8"),
  ) as {
    rows: {
      t: number;
      s: number;
      x: number;
      y: number;
      z: number;
      yaw: number;
      speed: number;
      steer: number;
      throttle: boolean;
      drifting: boolean;
    }[];
  };
  const rows = telemetry.rows;
  if (kernel) setSharedGf3044Kernel(kernel);
  else setSharedGf3044Kernel(null);
  const vehicle = createVillageVehicle(
    track,
    rows[0].s,
    rows[0].speed,
    tuning,
  );
  // place exactly like the probe run
  vehicle.resetPose(
    rows[0].x,
    vehicle.state.y,
    rows[0].z,
    rows[0].yaw,
    rows[0].speed,
  );
  const totalSteps = Math.round(
    (rows.at(-1)!.t - rows[0].t) / FIXED_STEP_SECONDS,
  );
  const samples: Record<string, number>[] = [];
  let firstHitS = NaN;
  let hits = 0;
  let rowIndex = 0;
  for (let step = 0; step <= totalSteps; step++) {
    const t = rows[0].t + step * FIXED_STEP_SECONDS;
    while (
      rowIndex < rows.length - 1 &&
      rows[rowIndex + 1].t <= t + 1e-9
    ) {
      rowIndex++;
    }
    const a = rows[rowIndex];
    const b = rows[Math.min(rowIndex + 1, rows.length - 1)];
    const span = Math.max(1e-9, b.t - a.t);
    const f = Math.min(1, Math.max(0, (t - a.t) / span));
    const steer = a.steer + (b.steer - a.steer) * f;
    const throttle = a.throttle;
    const drift = a.drifting;
    vehicle.step(FIXED_STEP_SECONDS, {
      throttle: throttle ? 1 : 0,
      steer,
      drift,
    });
    const after = vehicle.state;
    if (after.collisionCount > hits) {
      hits = after.collisionCount;
      if (Number.isNaN(firstHitS)) firstHitS = after.progress;
    }
    if (step % 10 === 0) {
      samples.push({
        t,
        s: after.progress,
        kmh: after.worldSpeed * 3.6,
        lateralOffset: after.lateralOffset,
        hits: after.collisionCount,
      });
    }
  }
  setSharedGf3044Kernel(null);
  return { samples, firstHitS, hits, final: vehicle.state };
}

test("downhill high-sideslip telemetry replay: kernel on/off", async () => {
  const track = await loadTrack("village");
  const kernel = instantiateKernel();
  const tuning = resolveKartTuning(
    "cn-s7",
    "cotton6",
    loadKartMeta("cotton6"),
  ).tuning;
  const off = runTelemetryReplay(track, tuning, null);
  const on = runTelemetryReplay(
    track,
    { ...tuning, gf3044WasmKernel: true },
    kernel,
  );
  const rows = off.samples.map((offRow, i) => {
    const onRow = on.samples[i];
    return {
      t: offRow.t,
      offS: offRow.s,
      offKmh: offRow.kmh,
      offHits: offRow.hits,
      onS: onRow.s,
      onKmh: onRow.kmh,
      onHits: onRow.hits,
      deltaS: onRow.s - offRow.s,
      deltaKmh: onRow.kmh - offRow.kmh,
    };
  });
  write("telemetry-replay.csv", csv(rows));
  const speedDeltaMax = Math.max(...rows.map((row) => Math.abs(row.deltaKmh)));
  const sDeltaMax = Math.max(...rows.map((row) => Math.abs(row.deltaS)));
  const summary = {
    offFirstHitS: off.firstHitS,
    onFirstHitS: on.firstHitS,
    offHits: off.hits,
    onHits: on.hits,
    speedDeltaMax,
    sDeltaMax,
  };
  write("telemetry-replay-summary.json", JSON.stringify(summary, null, 1));
  console.log("AB_TELEMETRY", JSON.stringify(summary));
});
