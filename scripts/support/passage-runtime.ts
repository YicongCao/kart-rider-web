import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { courseRecoveryDelay } from "../../src/game/course-recovery";
import { setSharedGf3044Drivetrain } from "../../src/game/gf3044-wasm-drivetrain";
import { setSharedGf3044Gauge } from "../../src/game/gf3044-wasm-gauge";
import { setSharedGf3044Kernel } from "../../src/game/gf3044-wasm-kernel";
import { getGf3044WasmStats, resetGf3044WasmStats } from "../../src/game/gf3044-wasm-stats";
import { resolveKartTuning } from "../../src/game/kart-tuning";
import { Route } from "../../src/game/route";
import { WHEEL_OFFSETS } from "../../src/game/suspension";
import { trackSurface } from "../../src/game/track-surface";
import { KartVehicle, type RouteSampler } from "../../src/game/vehicle";
import type { TrackInfo } from "../../src/types";
import { loadTrackUncached } from "./track";

export { practiceLapRule } from "../../src/game/practice-records";

function kernel(name: string, symbol: string) {
  const bytes = readFileSync(`experiments/gf3044-${name}/gf3044-${name}.wasm`);
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
  return {
    memory: new DataView((instance.exports.memory as WebAssembly.Memory).buffer),
    run: instance.exports[symbol] as (ptr: number) => number,
  };
}

setSharedGf3044Kernel(kernel("core", "gf3044A39040Surface0"));
setSharedGf3044Drivetrain(kernel("drivetrain", "gf3044A387C0Drivetrain"));
setSharedGf3044Gauge(kernel("gauge", "gf3044A35D60Gauge"));

const kart = JSON.parse(readFileSync("public/assets/karts/cotton1/kart_meta.json", "utf8"));
const resolved = resolveKartTuning("cn-s7", "cotton1", kart);
if (resolved.fallbackReason) throw Error(resolved.fallbackReason);
const tuning = { ...resolved.tuning, gf3044WasmKernel: true, gf3044WasmDrivetrain: true, gf3044WasmGauge: true };

export async function loadScene(track: TrackInfo) {
  resetGf3044WasmStats();
  const folder = pathToFileURL(resolve("public/assets/tracks", track.id) + "/");
  const assets = await loadTrackUncached(track.id, folder);
  const route = new Route(assets.route.data, track.start);
  const { collision } = assets;
  const sampler: RouteSampler = {
    length: route.length,
    nearest(worldX, worldZ, hint = -1, height) {
      const sample = route.query(worldX, worldZ, hint, height);
      return {
        x: sample.x, y: sample.y, z: sample.z,
        tangentX: sample.forward[0], tangentZ: sample.forward[2],
        rightX: sample.right[0], rightZ: sample.right[2],
        progress: sample.s, lateral: sample.lateral, segment: sample.index,
      };
    },
  };
  return {
    route, collision, tuning, wheels: WHEEL_OFFSETS, recoveryDelay: courseRecoveryDelay, stats: getGf3044WasmStats,
    vehicle(position: { x: number; y: number; z: number }, yaw: number, speed: number) {
      return new KartVehicle({
        position, yaw, speed, tuning, route: sampler,
        sweepGround: collision.sweepGround.bind(collision),
        wallContactAt: collision.queryWall.bind(collision),
        groundHeightAt: (worldX, worldZ, progress, height, ceiling) =>
          collision.groundHeight(worldX, height, worldZ, ceiling),
        surfaceAt: () => trackSurface(track.id),
      });
    },
  };
}
