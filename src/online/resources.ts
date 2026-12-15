import type { MultiplayerBuild, RaceSpec, SimulationOptions, TrackScene } from "./protocol";
import { checkedAsset, digest, hashJson, loadKartConfigs, loadTrackScene, readManifest } from "./simulation";
import type { RoomInfo } from "./room-ui";
import { ServiceError } from "./account";

export const build: MultiplayerBuild = JSON.parse(import.meta.env.VITE_DUEL_BUILD);
export const versionError = "版本已更新，请刷新页面";

async function read(path: string) {
  const response = await fetch(path, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error("资源读取失败");
  return new Uint8Array(await response.arrayBuffer());
}

async function common() {
  const raw = await checkedAsset(read, "online-catalog.json", build.catalog);
  const manifest = await readManifest(async () => raw, build.buildId);
  if (manifest.wasm !== build.wasm || manifest.simulation !== build.simulation) throw new ServiceError(versionError);
  const [module, configs] = await Promise.all([
    checkedAsset(read, manifest.wasmUrl, build.wasm).then(bytes => WebAssembly.compile(new Uint8Array(bytes))),
    loadKartConfigs(read, manifest),
  ]);
  return { manifest, module, configs };
}

export class Resources {
  private shared?: ReturnType<typeof common>;
  private scene?: TrackScene;

  async load(room: RoomInfo): Promise<SimulationOptions> {
    this.shared ??= common().catch(error => {
      this.shared = undefined;
      throw error;
    });
    const { manifest, module, configs } = await this.shared;
    const track = manifest.tracks.find(row => row.id === room.trackId);
    if (!track || track.laps !== room.laps || room.build !== manifest.buildId || room.speed !== "cn-s7") {
      throw new ServiceError(versionError);
    }
    // Waiting rooms also lock a grid for one person, before RaceSpec can start.
    const entries = room.entries.map(({ seat, grid, kartId, kartHash }) => ({ seat, grid, kartId, kartHash }));
    const locked = { buildId: room.build, trackId: track.id, sceneHash: track.hash, channel: room.speed,
      laps: track.laps, entries };
    if (await hashJson(locked) !== room.specId) throw new ServiceError(versionError);
    for (const entry of entries) {
      const config = configs.get(entry.kartId);
      if (!config || config.hash !== entry.kartHash || await digest(config.bytes) !== config.hash) {
        throw new ServiceError(versionError);
      }
    }
    const spec: RaceSpec = { ...locked, raceId: room.raceId, specId: room.specId };
    if (this.scene?.hash !== track.hash) this.scene = await loadTrackScene(read, manifest, track.id);
    return { spec, module, configs, scene: this.scene };
  }
}
