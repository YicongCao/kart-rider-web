export const sceneMagic = 0x314c5544;
export const headerBytes = 20;
export const configBytes = 112;
export const routeStride = 32;
export const trackStride = 64;
export const poseStride = 16;
export type Pose = [number, number, number, number];

export function decodeScene(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangles = view.getUint32(4, true);
  const points = view.getUint32(8, true);
  const length = view.getFloat32(12, true);
  const halfWidth = view.getFloat32(16, true);
  const routeStart = headerBytes + configBytes;
  const trackStart = routeStart + points * routeStride;
  const posesStart = trackStart + triangles * trackStride;
  if (view.getUint32(0, true) !== sceneMagic ||
      points < 2 || triangles === 0 || !(length > 0 && halfWidth > 0) ||
      bytes.byteLength !== posesStart + (points + 2) * poseStride ||
      view.getUint32(headerBytes, true) !== 1 || view.getUint32(headerBytes + 4, true) !== 3) {
    throw new Error("Invalid duel scene");
  }
  for (let offset = 12; offset < bytes.byteLength; offset += 4) {
    if (offset >= trackStart && offset < posesStart && (offset - trackStart) % trackStride >= 48) continue;
    if (!Number.isFinite(view.getFloat32(offset, true))) throw new Error("Non-finite duel scene");
  }
  const poses = Array.from({ length: points + 2 }, (_, index): Pose => {
    const offset = posesStart + index * poseStride;
    return [view.getFloat32(offset, true), view.getFloat32(offset + 4, true),
      view.getFloat32(offset + 8, true), view.getFloat32(offset + 12, true)];
  });
  return {
    triangles, points, length, halfWidth,
    config: bytes.subarray(headerBytes, routeStart),
    route: bytes.subarray(routeStart, trackStart),
    track: bytes.subarray(trackStart, posesStart),
    starts: poses.slice(0, 2),
    resets: poses.slice(2),
  };
}
