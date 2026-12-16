import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { bindGf3044RaceCore, validateGf3044RaceFrame, type Gf3044OnlineExports } from "../src/game/gf3044-race-core";
import { GF3044_SUPPORT_GEOMETRY } from "../src/game/gf3044-support-geometry";
import { getSelectableKarts, parseKartCatalog } from "../src/game/kart-catalog";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { kartSimRoads } from "../src/game/kartsim-track";
import type { TrackCollision } from "../src/game/track-collision";
import { practiceLapRule } from "../src/game/practice-records";
import { Route } from "../src/game/route";
import type { TrackInfo } from "../src/types";
import { MP_RULES, type KartConfig, type PackManifest } from "../src/online/simulation/contracts";
import { decodeTrackScene, hashJson, packBuildId, TRACK_MAGIC } from "../src/online/simulation/pack";
import { configBytes, type Pose } from "../src/online/simulation/scene";
import { loadTrackUncached } from "./support/track";
import verified from "./multiplayer-verified.json" with { type: "json" };

const verifiedScenes = new Map(Object.entries(verified));
type ResetMapping = { index: number; from: number; side: number; reason: string };

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// Only maps with additional authored decks need a trailer. Keep the original
// vertex precision and descriptor attributes, including native jump strings.
export function packKartSimRoads(collision: TrackCollision, id: string) {
  const roads = kartSimRoads(collision, id);
  return roads.length ? Buffer.from("KSR1" + JSON.stringify(roads)) : Buffer.alloc(0);
}

export async function buildMultiplayerPack(wasm: Uint8Array, simulation: string) {
  const core = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(wasm))).exports as Gf3044OnlineExports;
  const runtime = bindGf3044RaceCore(core);
  const region = (start: number, size: number) => Buffer.from(core.memory.buffer, start, size);
  const files = new Map<string, Uint8Array>();
  const excluded = { tracks: {} as Record<string, string[]>, vehicles: {} as Record<string, string> };
  const vehicles: PackManifest["vehicles"] = [];
  const tracks: PackManifest["tracks"] = [];
  const configs: Buffer[] = [];
  const bodies: Pick<KartConfig, "kart" | "meta">[] = [];
  const resets: Record<string, ResetMapping[]> = {};
  let maxWidth = 0, maxLength = 0;
  const catalog = parseKartCatalog(readJson("public/assets/karts/index.json"));
  for (const kart of getSelectableKarts(catalog)) {
    const meta = readJson("public" + kart.metaUrl);
    const { tuning, source, fallbackReason } = resolveKartTuning("cn-s7", kart.id, meta);
    // docs/handling.md specifies the S7 default only for these two selectable
    // models without KartSpec parameters. Both retain their own GF3044 bounds.
    const compatible = (kart.id === "rudolf8" || kart.id === "wolverine") &&
      source === "fallback-default-tuning" && fallbackReason === "missing-kart-parameters";
    if (fallbackReason && !compatible) {
      excluded.vehicles[kart.id] = fallbackReason;
      continue;
    }
    // Support bounds come from the model when available. The existing Web body
    // dimensions are the fallback. These two config words do not change tyre forces.
    const bounds = compatible ? GF3044_SUPPORT_GEOMETRY[kart.id] : tuning.supportDimensions;
    if (compatible && !bounds) throw Error("Missing model bounds " + kart.id);
    const width = bounds?.halfWidth ?? tuning.vehicleHalfWidth;
    const length = bounds?.halfLength ?? tuning.vehicleHalfLength;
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
    bodies.push({ kart: { id: kart.id, engineGrade: kart.engineGrade }, meta: { parameters: meta.parameters } });
  }
  // Per-kart hashes still cover the 112-byte records used for contacts.
  // The catalog's karts digest and buildId cover the entire table.
  const table = Buffer.concat([...configs, gzipSync(JSON.stringify(bodies))]);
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
    if (mechanics.skipped) reasons.add("mechanic-incomplete");
    if (geometry.count > core.gf3044RaceTrackCapacity() || points > core.gf3044RaceRouteCapacity() ||
        mechanics.count > core.gf3044RaceMechanicCapacity()) return ["capacity"];
    runtime.reset();
    region(core.gf3044RaceConfigOffset(), configBytes).set(configs[0]);
    region(core.gf3044RaceConfigOffset(), configBytes).writeUInt32LE(laps, 4);
    core.gf3044RaceConfigCommit();
    runtime.loadRoute(route);
    runtime.loadTrack(geometry);
    runtime.loadMechanics(mechanics);
    const committed = core.gf3044RaceOnlineTrackCommit(geometry.count);
    if (committed !== geometry.count) reasons.add(committed === -4 ? "grid-chain" : "grid-saturated");
    const gridEntries = core.gf3044RaceTrackGridEntries();
    if (reasons.size) return [...reasons];

    const session = region(core.gf3044RaceSessionOffset(), 712);
    const initial = Buffer.from(session);
    const poses: Pose[] = [];
    const redirects: ResetMapping[] = [];

    // Try the original pose first. Every candidate, including a redirect,
    // must pass the same surface, largest body and committed WASM checks.
    function place(index: number, side = 0, back = 0, redirectFrom?: number): Pose | string {
      const { p, f } = route.points[index];
      const yaw = Math.fround(Math.atan2(f[0], f[2]));
      const x = Math.fround(p[0] + Math.cos(yaw) * side - Math.sin(yaw) * back);
      const z = Math.fround(p[2] - Math.sin(yaw) * side - Math.cos(yaw) * back);
      const ground = collision.groundHeight(x, p[1], z);
      if (ground === null || Math.abs(ground - p[1]) >= 3) return "support";
      const y = Math.fround(ground);
      if (collision.queryWall(x, y, z, yaw, maxWidth, maxLength)) return "wall";
      const pose: Pose = [x, y, z, yaw];
      session.set(initial);
      core.gf3044RaceSetRouteHint(redirectFrom ?? index);
      core.gf3044RaceSetPose(...pose);
      core.gf3044RaceStepSubstep(0, 0, 0, 0, 0);
      const frame = runtime.readFrame();
      const { state, race } = frame;
      if (validateGf3044RaceFrame(frame) || !state.grounded || state.resetCount ||
          Math.hypot(state.x - x, state.z - z) > 0.01 || Math.abs(state.y - y) > 0.1 ||
          race.progress < 0 || race.progress >= route.length) return "core";
      if (redirectFrom !== undefined) {
        const origin = route.points[redirectFrom];
        if (!race.onRoad || Math.abs(y - origin.p[1]) >= 3 ||
            race.progress > origin.s + 0.01 || race.progress < origin.s - 16 ||
            Math.abs(race.progress - route.points[index].s) > 1) return "layer";
      }
      return pose;
    }

    const rowGap = Math.max(3, Math.ceil(2 * maxLength * 10) / 10 + 0.1);
    if (maxWidth >= 1.25) throw Error("Grid too narrow for vehicle catalog");
    const gridFailures = new Set<string>();
    for (const shift of [0, 0.5, 1, 1.5, 2, 2.5, 3]) {
      const grid: Pose[] = [];
      for (let row = 0; row < 4; row++) {
        for (const side of [1.25, -1.25]) {
          const pose = place(0, side, row * rowGap + shift);
          if (typeof pose === "string") gridFailures.add("grid-pose-" + pose);
          else grid.push(pose);
        }
      }
      if (grid.length === 8) {
        poses.push(...grid);
        break;
      }
    }
    if (!poses.length) return [...gridFailures];

    // A legal stationary pose can still face directly into a reset plane.
    // Probe the first metres on the same deck with the actual WASM query.
    function canExit([x, y, z, yaw]: Pose, index: number) {
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      session.set(initial);
      core.gf3044RaceSetRouteHint(index);
      for (const side of [0, maxWidth, -maxWidth]) {
        for (let distance = 0; distance <= 5; distance += 0.25) {
          const px = x + dx * distance + dz * side;
          const pz = z + dz * distance - dx * side;
          const ground = collision.groundHeight(px, y, pz);
          core.gf3044RaceSetPose(px, ground ?? y, pz, yaw);
          core.gf3044RaceStepSubstep(0, 0, 0, 0, 0);
          if (runtime.readState().resetCount) return false;
        }
      }
      return true;
    }

    function redirect(index: number, reason: string) {
      const origin = route.points[index];
      // Never cross the lap boundary or advance to a later sample. Search
      // the same cross-section, then a short contiguous section behind it.
      for (let from = index; from >= 0; from--) {
        const point = route.points[from];
        if (origin.s - point.s > 15 || Math.abs(point.p[1] - origin.p[1]) >= 3 ||
            point.f[0] * origin.f[0] + point.f[2] * origin.f[2] < 0.7) break;
        for (const side of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5, 3, -3]) {
          if (from === index && !side) continue;
          const pose = place(from, side, 0, index);
          if (typeof pose === "string" || (reason === "exit" && !canExit(pose, index))) continue;
          redirects.push({ index, from, side, reason });
          return pose;
        }
      }
    }

    for (let i = 0; i < points; i++) {
      const pose = place(i);
      if (typeof pose !== "string") {
        poses.push(pose);
        continue;
      }
      const safe = redirect(i, pose);
      if (safe) poses.push(safe);
      else reasons.add("reset-" + pose);
    }
    if (reasons.size) return [...reasons];
    if (geometry.kinds.includes(2)) {
      for (let index = 0; index < points; index++) {
        if (canExit(poses[index + 8], index)) continue;
        const prior = redirects.findIndex(mapping => mapping.index === index);
        if (prior >= 0) redirects.splice(prior, 1);
        const safe = redirect(index, "exit");
        if (!safe) return ["reset-exit"];
        poses[index + 8] = safe;
      }
    }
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
      region(core.gf3044RaceMechanicOffset(), mechanics.count * 64), placement, packKartSimRoads(collision, id)]);
    const hash = sha(bytes);
    decodeTrackScene(bytes, hash);
    // An eight-seat launch and a full race must be reproduced on these exact
    // bytes. A successful placement probe alone cannot certify passability.
    const witness = verifiedScenes.get(id);
    if (!witness) return ["race-unverified"];
    if (witness.hash !== hash || witness.lapSteps.length !== laps) return ["scene-changed"];
    if (redirects.length) resets[id] = redirects;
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
  return { files, manifest, excluded, resets, catalogHash: sha(catalogBytes) };
}
