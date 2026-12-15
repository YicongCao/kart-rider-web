import { checkEntries, MP_RULES, type KartConfig, type PackManifest, type RaceSpec, type TrackScene } from "./contracts";
import { configBytes, type Pose } from "./scene";

export const PACK_PATH = "mp-v2";
export const TRACK_MAGIC = 0x324b5254;
export type ReadAsset = (path: string) => Promise<Uint8Array>;

export async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export function hashJson(value: unknown) {
  return digest(new TextEncoder().encode(JSON.stringify(value)));
}

export function packBuildId(m: Omit<PackManifest, "buildId">) {
  return hashJson([MP_RULES, m.wasm, m.scene, m.karts, m.simulation, m.rules, m.vehicles, m.configUrl, m.wasmUrl]);
}

export async function readManifest(read: ReadAsset, expectedBuild?: string): Promise<PackManifest> {
  const m: PackManifest = JSON.parse(new TextDecoder().decode(await read("online-catalog.json")));
  if (m.version !== 2 || !Array.isArray(m.tracks) || !Array.isArray(m.vehicles) ||
      (expectedBuild !== undefined && m.buildId !== expectedBuild) ||
      m.scene !== await hashJson(m.tracks) || m.buildId !== await packBuildId(m)) {
    throw Error("Invalid multiplayer manifest");
  }
  return m;
}

export async function createRaceSpec(m: PackManifest, raceId: string, trackId: string,
  roster: readonly { seat: number; grid: number; kartId: string }[]): Promise<RaceSpec> {
  const track = m.tracks.find(t => t.id === trackId);
  if (!track) throw Error("Unknown track");
  const entries = roster.map(({ seat, grid, kartId }) => {
    const kart = m.vehicles.find(k => k.id === kartId);
    if (!kart) throw Error("Unknown kart");
    return { seat, grid, kartId, kartHash: kart.hash };
  }).sort((a, b) => a.seat - b.seat);
  checkEntries(entries);
  const locked = { buildId: m.buildId, trackId, sceneHash: track.hash, channel: "cn-s7" as const,
    laps: track.laps, entries };
  return { ...locked, raceId, specId: await hashJson(locked) };
}

export async function checkedAsset(read: ReadAsset, path: string, hash: string) {
  const bytes = await read(path);
  if (await digest(bytes) !== hash) throw Error("Multiplayer digest mismatch: " + path);
  return bytes;
}

export async function loadTrackScene(read: ReadAsset, m: PackManifest, id: string) {
  const track = m.tracks.find(t => t.id === id);
  if (!track || track.url !== "./" + PACK_PATH + "/" + track.hash + ".trk" || !/^[a-f0-9]{64}$/.test(track.hash)) throw Error("Unknown track");
  const bytes = await checkedAsset(read, track.url, track.hash);
  const scene = decodeTrackScene(bytes, track.hash);
  if (bytes.length !== track.bytes || scene.laps !== track.laps) throw Error("Incorrect track metadata");
  return scene;
}

export async function loadKartConfigs(read: ReadAsset, m: PackManifest) {
  const bytes = await checkedAsset(read, m.configUrl, m.karts);
  if (bytes.length !== m.vehicles.length * configBytes) throw Error("Incorrect kart table size");
  const configs = new Map<string, KartConfig>();
  for (const [index, kart] of m.vehicles.entries()) {
    const config = bytes.subarray(index * configBytes, (index + 1) * configBytes);
    if (configs.has(kart.id) || config[0] !== 1) throw Error("Invalid kart entry");
    configs.set(kart.id, { hash: kart.hash, bytes: config });
  }
  return configs;
}

export function decodeTrackScene(bytes: Uint8Array, hash: string): TrackScene {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u = (i: number) => view.getUint32(i, true);
  const f = (i: number) => view.getFloat32(i, true);
  const triangles = u(4), points = u(8), count = u(12), laps = u(16);
  const length = f(20), halfWidth = f(24), gridEntries = u(28);
  const track = 32 + points * 32;
  const mechanics = track + triangles * 64;
  const poses = mechanics + count * 64;
  if (u(0) !== TRACK_MAGIC || triangles < 1 || triangles > 65536 || points < 2 || points > 8192 ||
      count > 2048 || laps < 1 || laps > 3 || gridEntries < 1 || gridEntries >= 376832 ||
      !(length > 0 && halfWidth > 0) || bytes.length !== poses + (points + 8) * 16) {
    throw Error("Invalid TRK2 header");
  }
  for (let i = 20; i < bytes.length; i += 4) {
    if (i >= track && i < mechanics && (i - track) % 64 >= 48) {
      if ((i - track) % 64 === 52 && u(i) > 3) throw Error("Invalid track surface");
      continue;
    }
    if (i >= mechanics && i < poses && (i - mechanics) % 64 === 48) {
      if (![1, 2, 258].includes(u(i))) throw Error("Invalid mechanic");
      continue;
    }
    if (!Number.isFinite(f(i))) throw Error("Non-finite track data");
  }
  const pose = (index: number): Pose => {
    const i = poses + index * 16;
    return [f(i), f(i + 4), f(i + 8), f(i + 12)];
  };
  return { hash, triangles, points, length, halfWidth, laps, gridEntries,
    route: bytes.subarray(32, track), track: bytes.subarray(track, mechanics),
    mechanics: bytes.subarray(mechanics, poses),
    starts: Array.from({ length: 8 }, (_, i) => pose(i)),
    resets: Array.from({ length: points }, (_, i) => pose(i + 8)) };
}
