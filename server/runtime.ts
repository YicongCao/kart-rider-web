import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MultiplayerBuild } from "../src/online/protocol";
import {
  checkedAsset, decodeTrackScene, loadKartConfigs, readManifest, type SimulationFactoryV2,
} from "../src/online/simulation";
import { loadCatalog } from "./catalog";
import { Race, type RaceFactory } from "./race";

export async function loadRuntime(site: string, build: MultiplayerBuild, factory: Partial<SimulationFactoryV2>) {
  const read = async (path: string) => readFileSync(join(site, path));
  const raw = await checkedAsset(read, "online-catalog.json", build.catalog);
  const manifest = await readManifest(async () => raw, build.buildId);
  if (manifest.wasm !== build.wasm || manifest.simulation !== build.simulation ||
      manifest.wasmUrl !== "./duel.wasm" || manifest.configUrl !== "./mp-v2/karts.bin") {
    throw Error("联机构建版本不匹配");
  }
  const module = await WebAssembly.compile(new Uint8Array(await checkedAsset(read, manifest.wasmUrl, build.wasm)));
  const configs = await loadKartConfigs(read, manifest);
  const catalog = loadCatalog(site, manifest);
  const createRace: RaceFactory = (spec, now) => {
    if (!factory.createWorld) throw Error("当前构建缺少联机仿真");
    const track = manifest.tracks.find(row => row.id === spec.trackId);
    if (!track || track.url !== "./mp-v2/" + track.hash + ".trk" || !/^[0-9a-f]{64}$/.test(track.hash)) {
      throw Error("赛道清单无效");
    }
    // Only keep scenes for active races. Verify bytes before constructing the synchronous World.
    const bytes = readFileSync(join(site, track.url));
    if (bytes.length !== track.bytes || createHash("sha256").update(bytes).digest("hex") !== track.hash) {
      throw Error("赛道文件损坏");
    }
    const scene = decodeTrackScene(bytes, track.hash);
    if (scene.laps !== spec.laps) throw Error("赛道圈数错误");
    const world = factory.createWorld({ module, spec, scene, configs });
    return new Race(spec, now, () => world);
  };
  return { manifest, catalog, createRace };
}
