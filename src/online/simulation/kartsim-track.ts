import type { DrivingTrack } from "@kartsim/physics";
import { createKartSimSurface } from "../../game/kartsim-track";
import type { TrackScene } from "./contracts";
import { trackStride } from "./scene";

const surfaces = new WeakMap<TrackScene, DrivingTrack>();

function readFaces(bytes: Uint8Array, kindOffset: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length / trackStride;
  const vertices = new Float32Array(count * 9);
  const normals = new Float32Array(count * 3);
  const kinds = new Int32Array(count);
  for (let index = 0; index < count; index++) {
    const offset = index * trackStride;
    for (let component = 0; component < 9; component++) vertices[index * 9 + component] = view.getFloat32(offset + component * 4, true);
    for (let component = 0; component < 3; component++) normals[index * 3 + component] = view.getFloat32(offset + 36 + component * 4, true);
    kinds[index] = view.getInt32(offset + kindOffset, true);
  }
  return { count, vertices, normals, kinds };
}

export function onlineKartSimTrack(scene: TrackScene): DrivingTrack {
  const cached = surfaces.get(scene);
  if (cached) return cached;

  const geometry = readFaces(scene.track, 52);
  const mechanics = readFaces(scene.mechanics, 48);
  const view = new DataView(scene.mechanics.buffer, scene.mechanics.byteOffset, scene.mechanics.length);
  const params = new Float32Array(mechanics.count * 3);
  for (let index = 0; index < mechanics.count; index++) {
    for (let component = 0; component < 3; component++) params[index * 3 + component] = view.getFloat32(index * trackStride + 52 + component * 4, true);
  }
  const { track } = createKartSimSurface(geometry, { ...mechanics, params }, scene.kartSimRoads);
  surfaces.set(scene, track);
  return track;
}
