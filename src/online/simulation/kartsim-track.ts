import type { DrivingTrack } from "@kartsim/physics";
import { createKartSimSurface } from "../../game/kartsim-track";
import type { TrackScene } from "./contracts";
import { trackStride } from "./scene";

const surfaces = new WeakMap<TrackScene, DrivingTrack>();

// Read the same little-endian records as RaceCore, including records in a
// Node Buffer or an unaligned view. The shared WASM input stays untouched.
function readFaces(bytes: Uint8Array, kindOffset: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length / trackStride;
  const vertices = new Float32Array(count * 9);
  const normals = new Float32Array(count * 3);
  const kinds = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const offset = i * trackStride;
    for (let j = 0; j < 9; j++) vertices[i * 9 + j] = view.getFloat32(offset + j * 4, true);
    for (let j = 0; j < 3; j++) normals[i * 3 + j] = view.getFloat32(offset + 36 + j * 4, true);
    kinds[i] = view.getInt32(offset + kindOffset, true);
  }
  return { count, vertices, normals, kinds };
}

export function onlineKartSimTrack(scene: TrackScene): DrivingTrack {
  const cached = surfaces.get(scene);
  if (cached) return cached;

  // Track records have a surface ID before kind. Mechanic records have
  // kind followed by the three native direction-jump components instead.
  const geometry = readFaces(scene.track, 52);
  const mechanics = readFaces(scene.mechanics, 48);
  const view = new DataView(scene.mechanics.buffer, scene.mechanics.byteOffset, scene.mechanics.length);
  const params = new Float32Array(mechanics.count * 3);
  for (let i = 0; i < mechanics.count; i++) {
    for (let j = 0; j < 3; j++) params[i * 3 + j] = view.getFloat32(i * trackStride + 52 + j * 4, true);
  }
  const { track } = createKartSimSurface(geometry, { ...mechanics, params }, scene.kartSimRoads);
  surfaces.set(scene, track);
  return track;
}
