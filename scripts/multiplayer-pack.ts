import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bindGf3044RaceCore, validateGf3044RaceFrame, type Gf3044RaceCoreExports } from "../src/game/gf3044-race-core";
import { getSelectableKarts, parseKartCatalog } from "../src/game/kart-catalog";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { practiceLapRule } from "../src/game/practice-records";
import { Route } from "../src/game/route";
import type { TrackInfo } from "../src/types";
import { MP_RULES, type PackManifest } from "../src/online/simulation/contracts";
import { decodeTrackScene, hashJson, packBuildId, TRACK_MAGIC } from "../src/online/simulation/pack";
import { configBytes, type Pose } from "../src/online/simulation/scene";
import { loadTrackUncached } from "./support/track";

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function buildMultiplayerPack(wasm: Uint8Array, simulation: string) {
  const core = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(wasm))).exports as Gf3044RaceCoreExports;
  const runtime = bindGf3044RaceCore(core);
  const region = (start: number, size: number) => Buffer.from(core.memory.buffer, start, size);
  const files = new Map<string, Uint8Array>();
  const excluded = { tracks: {} as Record<string, string[]>, vehicles: {} as Record<string, string> };
  const vehicles: PackManifest["vehicles"] = [];
  const tracks: PackManifest["tracks"] = [];
  const configs: Buffer[] = [];
  let maxWidth = 0, maxLength = 0;
  const catalog = parseKartCatalog(readJson("public/assets/karts/index.json"));
  for (const kart of getSelectableKarts(catalog)) {
    const meta = readJson("public" + kart.metaUrl);
    const { tuning, fallbackReason } = resolveKartTuning("cn-s7", kart.id, meta);
    if (fallbackReason) {
      excluded.vehicles[kart.id] = fallbackReason;
      continue;
    }
    // Support bounds come from the model when available. The existing Web body
    // dimensions are the fallback. These two config words do not change tyre forces.
    const width = tuning.supportDimensions?.halfWidth ?? tuning.vehicleHalfWidth;
    const length = tuning.supportDimensions?.halfLength ?? tuning.vehicleHalfLength;
    maxWidth = Math.max(maxWidth, width);
    maxLength = Math.max(maxLength, length);
    runtime.configure({ ...tuning, vehicleHalfWidth: width, vehicleHalfLength: length }, 1);
    const config = Buffer.from(region(core.gf3044RaceConfigOffset(), configBytes));
    for (let i = 8; i < configBytes - 4; i += 4) {
      if (!Number.isFinite(config.readFloatLE(i))) throw Error("Invalid tuning " + kart.id);
    }
    const modelUrl = "." + kart.modelUrl!;
    vehicles.push({ id: kart.id, name: kart.displayName, hash: sha(config),
      modelUrl: kart.id === "cotton1" ? modelUrl : modelUrl.replace(/\.gltf$/, ".glb.gz") });
    configs.push(config);
  }
  const table = Buffer.concat(configs);
  files.set("mp-v2/karts.bin", table);

  async function packTrack(track: TrackInfo) {
    const id = track.id;
    const folder = pathToFileURL(resolve("public/assets/tracks", id) + "/");
    const loaded = await loadTrackUncached(id, folder);
    const { collision } = loaded;
    const route = new Route(loaded.route.data, track.start);
    const geometry = collision.coreGeometry();
    const mechanics = collision.mechanicGeometry(id, true);
    const points = route.points.length;
    const laps = practiceLapRule(id).laps;
    const reasons = new Set<string>();
    if (route.data.warp) reasons.add("warp");
    if (id === "jurassic_R03" || id === "nemo_I03") reasons.add("rail");
    if (mechanics.count || mechanics.skipped) reasons.add("mechanic-unverified");
    if (geometry.count > core.gf3044RaceTrackCapacity() || points > core.gf3044RaceRouteCapacity() ||
        mechanics.count > core.gf3044RaceMechanicCapacity()) return ["capacity"];
    runtime.reset();
    region(core.gf3044RaceConfigOffset(), configBytes).set(configs[0]);
    region(core.gf3044RaceConfigOffset(), configBytes).writeUInt32LE(laps, 4);
    core.gf3044RaceConfigCommit();
    runtime.loadRoute(route);
    runtime.loadTrack(geometry);
    runtime.loadMechanics(mechanics);
    const gridEntries = core.gf3044RaceTrackGridEntries();
    // Commit returns the triangle count even when the spatial grid is truncated.
    if (gridEntries >= 262144) reasons.add("grid-saturated");
    if (reasons.size) return [...reasons];

    const session = region(core.gf3044RaceSessionOffset(), 712);
    const initial = Buffer.from(session);
    const poses: Pose[] = [];
    function place(index: number, side = 0, back = 0) {
      const kind = side ? "grid-pose" : "reset";
      const { p, f } = route.points[index];
      const yaw = Math.fround(Math.atan2(f[0], f[2]));
      const x = Math.fround(p[0] + Math.cos(yaw) * side - Math.sin(yaw) * back);
      const z = Math.fround(p[2] - Math.sin(yaw) * side - Math.cos(yaw) * back);
      const ground = collision.groundHeight(x, p[1], z);
      if (ground === null || Math.abs(ground - p[1]) >= 3) {
        reasons.add(kind + "-support");
        return;
      }
      const y = Math.fround(ground);
      if (collision.queryWall(x, y, z, yaw, maxWidth, maxLength)) {
        reasons.add(kind + "-wall");
        return;
      }
      const pose: Pose = [x, y, z, yaw];
      session.set(initial);
      core.gf3044RaceSetRouteHint(index);
      core.gf3044RaceSetPose(...pose);
      core.gf3044RaceStepSubstep(0, 0, 0, 0, 0);
      const frame = runtime.readFrame();
      const { state, race } = frame;
      if (validateGf3044RaceFrame(frame) || !state.grounded || state.resetCount ||
          Math.hypot(state.x - x, state.z - z) > 0.01 || Math.abs(state.y - y) > 0.1 ||
          race.progress < 0 || race.progress >= route.length) {
        reasons.add(kind + "-core");
        return;
      }
      poses.push(pose);
    }
    const rowGap = Math.max(3, Math.ceil(2 * maxLength * 10) / 10 + 0.1);
    if (maxWidth >= 1.25) throw Error("Grid too narrow for vehicle catalog");
    for (let row = 0; row < 4; row++) {
      place(0, 1.25, row * rowGap);
      place(0, -1.25, row * rowGap);
    }
    for (let i = 0; i < points; i++) place(i);
    if (reasons.size) return [...reasons];
    const header = Buffer.alloc(32);
    header.writeUInt32LE(TRACK_MAGIC);
    header.writeUInt32LE(geometry.count, 4);
    header.writeUInt32LE(points, 8);
    header.writeUInt32LE(mechanics.count, 12);
    header.writeUInt32LE(laps, 16);
    header.writeFloatLE(route.length, 20);
    header.writeFloatLE(route.halfWidth, 24);
    header.writeUInt32LE(gridEntries, 28);
    const placement = Buffer.alloc(16 * poses.length);
    poses.forEach((pose, i) => pose.forEach((v, axis) => placement.writeFloatLE(v, i * 16 + axis * 4)));
    const bytes = Buffer.concat([header, region(core.gf3044RaceRouteOffset(), points * 32),
      region(core.gf3044RaceTrackOffset(), geometry.count * 64),
      region(core.gf3044RaceMechanicOffset(), mechanics.count * 64), placement]);
    const hash = sha(bytes);
    decodeTrackScene(bytes, hash);
    const path = "mp-v2/" + hash + ".trk";
    files.set(path, bytes);
    tracks.push({ id, name: track.name, laps, hash, bytes: bytes.length, url: "./" + path });
    return [];
  }

  for (const track of readJson("public/assets/tracks.json") as TrackInfo[]) {
    const reasons = await packTrack(track);
    if (reasons.length) excluded.tracks[track.id] = reasons;
  }
  if (!tracks.some(t => t.id === "village_I04") || !vehicles.some(k => k.id === "cotton6")) {
    throw Error("Missing default multiplayer selection");
  }
  const content = { version: 2 as const, wasm: sha(wasm), scene: await hashJson(tracks), karts: sha(table),
    simulation, rules: await hashJson([MP_RULES, readJson("src/game/gf3044-practice-laps.json")]),
    tracks, vehicles, configUrl: "./mp-v2/karts.bin", wasmUrl: "./duel.wasm" };
  const manifest: PackManifest = { ...content, buildId: await packBuildId(content) };
  const catalogBytes = Buffer.from(JSON.stringify(manifest));
  files.set("online-catalog.json", catalogBytes);
  return { files, manifest, excluded, catalogHash: sha(catalogBytes) };
}
