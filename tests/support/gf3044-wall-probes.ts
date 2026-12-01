import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import ranges from '../../src/game/collision-mesh-ranges.json' with { type: 'json' };
import { TrackCollision, type CourseCollisionRanges } from '../../src/game/track-collision';
import { DEFAULT_TUNING } from '../../src/game/vehicle';

// Coordinates are at wheel height. A solid sample must lose all contact when
// only its Object47 node is removed, keeping other nodes in the same batch.
export const probes: [string, string, number, number, number, number, number, boolean][] = [
  ['001 container', 'factory_R02', 4, 172.24, 102.829, -347.83, Math.PI / 2, true],
  ['002 front crates', 'factory_R03', 1191, 692.118, 102.63, -916.12, Math.PI, true],
  ['002 second container', 'factory_R03', 2038, 691.318, 102.63, -928.1, Math.PI, true],
  ['003 crate', 'factory_I01', 2142, 433.545, 50, -825.49, 0, true],
  ['004 numbered blocks', 'castle_I02', 209, 576.515, 69.222, -903.89, Math.PI, true],
  ['005 trunk', 'forest_I01', 976, 378.0, 48.096, -174.7, 1.5872, true],
  ['005 canopy gap', 'forest_I01', 976, 376.247, 48.047, -171.531, 1.5872, false],
  ['006 first tree', 'moonhill_I02', 656, 509.028, 50.306, -831.49, 0, true],
  ['006 second tree', 'moonhill_I02', 656, 509.033, 50.306, -816.6, 0, true],
  ['006 transparent', 'moonhill_I02', 656, 509.428, 50.306, -832.490, 0, false],
  ['007 bridge pier', 'wkc_R01', 1716, 275.72, 25.281, -191.3, Math.PI / 2, true],
  ['007 tree', 'wkc_R01', 1850, 276.058, 25.281, -187.71, 0, true],
  ['007 transparent', 'wkc_R01', 1850, 278.258, 25.281, -187.710, 0, false],
  ['008 railing', 'castle_I02', 698, 727.98, 69.47, -846.85, Math.PI / 2, true],
  ['009 fence', 'gold_I04', 780, 429.402, 411.773, -873.184, Math.PI / 2, true],
];

export function withoutNode(track: string, node: number): CourseCollisionRanges {
  const course = (ranges as Record<string, CourseCollisionRanges>)[track];
  const remaining: CourseCollisionRanges = {};
  for (const [mesh, rows] of Object.entries(course)) {
    const kept = rows.filter(row => row.node !== node);
    if (kept.length) remaining[mesh] = kept;
  }
  return remaining;
}

export function wallDepth(collision: TrackCollision, x: number, y: number, z: number, yaw: number) {
  return collision.queryWall(x, y, z, yaw, DEFAULT_TUNING.vehicleHalfWidth,
    DEFAULT_TUNING.vehicleHalfLength)?.depth ?? null;
}

export async function browserProbes(track: string, live: TrackCollision) {
  const gltf = await new GLTFLoader().loadAsync(`/assets/tracks/${track}/track.gltf`);
  const controls = new Map<number, TrackCollision>();
  return probes.filter(p => p[1] === track).map(([name, , node, x, y, z, yaw, solid]) => {
    if (!controls.has(node)) controls.set(node, new TrackCollision(gltf, track, withoutNode(track, node)));
    return { name, node, solid, live: wallDepth(live, x, y, z, yaw),
      removed: wallDepth(controls.get(node)!, x, y, z, yaw) };
  });
}
