import { readFile } from "node:fs/promises";
import { bindGf3044RaceCore, type Gf3044RaceCoreExports } from "../src/game/gf3044-race-core";
import { resolveKartTuning } from "../src/game/kart-tuning";
import {
  configBytes, headerBytes, poseStride, routeStride, sceneMagic, trackStride, type Pose,
} from "../src/online/simulation/scene";
import { loadTrack } from "./support/track";

export async function buildScene(): Promise<Uint8Array> {
  const { route, collision } = await loadTrack("village_I04", "public/assets");
  const meta = JSON.parse(await readFile("public/assets/karts/cotton6/kart_meta.json", "utf8"));
  const { tuning, fallbackReason } = resolveKartTuning("cn-s7", "cotton6", meta);
  if (fallbackReason) throw new Error(fallbackReason);
  const wasm = await readFile("experiments/gf3044-race-core/gf3044-race-core.wasm");
  const { instance } = await WebAssembly.instantiate(wasm);
  const core = instance.exports as Gf3044RaceCoreExports;
  const runtime = bindGf3044RaceCore(core);
  const geometry = collision.coreGeometry();
  if (collision.mechanicGeometry("village_I04", false).count) throw new Error("Unexpected canal mechanics");
  runtime.configure(tuning, 3);
  runtime.loadRoute(route);
  runtime.loadTrack(geometry);

  const pose = (index: number, lateral = 0): Pose => {
    const { p: position, f: forward } = route.points[index];
    const yaw = Math.atan2(forward[0], forward[2]);
    const posX = position[0] + Math.cos(yaw) * lateral;
    const posZ = position[2] - Math.sin(yaw) * lateral;
    const height = collision.groundHeight(posX, position[1], posZ);
    if (height === null || collision.queryWall(posX, height, posZ, yaw,
      tuning.vehicleHalfWidth, tuning.vehicleHalfLength)) {
      throw new Error(`Unsafe canal placement at ${index}, lateral ${lateral}`);
    }
    return [posX, height, posZ, yaw];
  };
  const poses = [pose(0, 1.25), pose(0, -1.25), ...route.points.map((_, index) => pose(index))];
  const header = Buffer.alloc(headerBytes);
  header.writeUInt32LE(sceneMagic);
  header.writeUInt32LE(geometry.count, 4);
  header.writeUInt32LE(route.points.length, 8);
  header.writeFloatLE(route.length, 12);
  header.writeFloatLE(route.halfWidth, 16);
  const placements = Buffer.alloc(poses.length * poseStride);
  poses.forEach((values, index) => values.forEach((value, axis) =>
    placements.writeFloatLE(value, index * poseStride + axis * 4)));
  const region = (offset: number, size: number) => new Uint8Array(core.memory.buffer, offset, size);
  return Buffer.concat([
    header,
    region(core.gf3044RaceConfigOffset(), configBytes),
    region(core.gf3044RaceRouteOffset(), route.points.length * routeStride),
    region(core.gf3044RaceTrackOffset(), geometry.count * trackStride),
    placements,
  ]);
}

export { buildMultiplayerPack } from "./multiplayer-pack";
