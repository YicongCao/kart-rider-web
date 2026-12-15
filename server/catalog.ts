import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PackManifest, RaceSpec } from "../src/online/simulation";

export type Track = { id: string; name: string; theme: string; laps: number; previewUrl?: string };
export type Kart = { id: string; name: string; type?: number; grade?: number; previewUrl?: string; modelUrl?: string };
export type Catalog = { build: string; channel: "cn-s7"; tracks: Track[]; karts: Kart[] };

// Match createRaceSpec's canonical field order synchronously inside the room admission turn.
export function lockGrid(manifest: PackManifest, track: Track, players: { seat: number; kartId: string }[]) {
  const scene = manifest.tracks.find(row => row.id === track.id)!;
  const entries = players.map(({ seat, kartId }, grid) => ({
    seat, grid, kartId, kartHash: manifest.vehicles.find(row => row.id === kartId)!.hash,
  }));
  const locked = { buildId: manifest.buildId, trackId: track.id, sceneHash: scene.hash,
    channel: "cn-s7" as const, laps: track.laps, entries };
  const specId = createHash("sha256").update(JSON.stringify(locked)).digest("hex");
  return { ...locked, specId } satisfies Omit<RaceSpec, "raceId">;
}

// The simulation build supplies the allowlist. Static asset indexes only supply display fields.
export function loadCatalog(site: string, manifest: PackManifest): Catalog {
  const read = (file: string) => JSON.parse(readFileSync(join(site, "assets", file), "utf8"));
  const tracks: (Track & { thumb?: string })[] = read("tracks.json");
  const karts: (Kart & { displayName?: string; kartType?: number })[] = read("karts/index.json").karts;
  const names = new Map(karts.map(kart => [kart.id, kart]));
  if (!manifest.tracks.length || !manifest.vehicles.length) throw Error("联机目录为空");
  return {
    build: manifest.buildId, channel: "cn-s7",
    tracks: manifest.tracks.map(({ id, laps }) => {
      const track = tracks.find(row => row.id === id);
      if (!track || ![1, 2, 3].includes(laps)) throw Error("赛道目录不匹配");
      return { id, name: track.name, theme: track.theme, laps,
        previewUrl: track.thumb ? "/assets/" + track.thumb : undefined };
    }),
    karts: manifest.vehicles.map(({ id }) => {
      const kart = names.get(id);
      if (!kart?.modelUrl) throw Error("车辆目录不匹配");
      return { id, name: kart.displayName || kart.name, type: kart.kartType, grade: kart.grade,
        previewUrl: kart.previewUrl, modelUrl: kart.modelUrl.replace(/^\.\//, "/") };
    }),
  };
}
