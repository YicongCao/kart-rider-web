import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { MeshBasicMaterial } from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { Route } from "../../src/game/route";
import { TrackCollision, type CourseCollisionRanges } from "../../src/game/track-collision";
import type { RouteData } from "../../src/types";

export interface TrackAssets {
  track: string;
  route: Route;
  collision: TrackCollision;
}

const trackCache = new Map<string, Promise<TrackAssets>>();

function trackFolderUrl(track: string, assetsRoot?: string | URL) {
  const configured = assetsRoot ?? process.env.KART_DRIFT_ASSET_ROOT;
  if (!configured) {
    return new URL(`../../public/assets/tracks/${track}/`, import.meta.url);
  }
  const root = configured instanceof URL
    ? new URL(configured)
    : pathToFileURL(`${resolve(configured)}/`);
  if (!root.pathname.endsWith("/")) root.pathname += "/";
  return new URL(`tracks/${track}/`, root);
}

export function loadTrack(track: string, assetsRoot?: string | URL): Promise<TrackAssets> {
  const folder = trackFolderUrl(track, assetsRoot);
  const cached = trackCache.get(folder.href);
  if (cached) return cached;
  const loading = loadTrackUncached(track, folder);
  trackCache.set(folder.href, loading);
  return loading;
}

export async function loadTrackUncached(
  track: string,
  folder = trackFolderUrl(track),
  supplement?: CourseCollisionRanges,
): Promise<TrackAssets> {
  const routeFile = new URL("route.json", folder);
  const route = new Route(JSON.parse(readFileSync(routeFile, "utf8")) as RouteData);
  const collision = new TrackCollision(await loadTrackGltfUncached(track, folder), track, supplement);
  return { track, route, collision };
}

export async function loadTrackGltfUncached(
  track: string,
  folder = trackFolderUrl(track),
): Promise<GLTF> {
  const scene = readFileSync(new URL("track.gltf", folder), "utf8");
  const binary = readFileSync(new URL("track.bin", folder));
  const loader = new GLTFLoader().register(parser => ({
    name: "localDriftCourseGeometry",
    loadBufferView: async index => {
      const view = parser.json.bufferViews[index];
      const start = view.byteOffset ?? 0;
      return Uint8Array.from(binary.subarray(start, start + view.byteLength)).buffer;
    },
    loadMaterial: async index =>
      new MeshBasicMaterial({ name: parser.json.materials[index].name }),
  }));
  return loader.parseAsync(scene, "");
}
