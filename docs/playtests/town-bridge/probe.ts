/**
 * Static collision probe for the two reported town bridges.
 *
 * Run from the repository root:
 *   ./node_modules/.bin/esbuild docs/playtests/town-bridge/probe.ts \
 *     --bundle --platform=node --format=esm --loader:.wasm=file \
 *     --outfile=/tmp/town-bridge-probe.mjs
 *   node /tmp/town-bridge-probe.mjs village_I02
 *   node /tmp/town-bridge-probe.mjs village_I01
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadTrack } from "../../../tests/support/drift-course";

const track = process.argv[2] ?? "village_I02";
const { route, collision } = await loadTrack(track, resolve("public/assets"));
const gltf = JSON.parse(readFileSync(resolve(`public/assets/tracks/${track}/track.gltf`), "utf8"));
const meshNamed = (name: string) => gltf.nodes
  .map((node: any, index: number) => ({ node, index }))
  .find(({ node }) => node.name === name);

function meshInfo(name: string) {
  const found = meshNamed(name);
  if (!found) return null;
  const mesh = gltf.meshes[found.node.mesh];
  return { node: found.index, mesh: found.node.mesh, name, roadRanges: mesh.extras?.roadRanges ?? null };
}

function routePointAt(s: number) {
  return route.points.reduce((a, b) => Math.abs(a.s - s) < Math.abs(b.s - s) ? a : b);
}

function sampleGround(s: number) {
  const point = routePointAt(s);
  const [x, y, z] = point.p;
  const [fx, , fz] = point.f;
  const right = [fz, 0, -fx];
  const ground = (lateral: number) =>
    collision.groundHeight(x + right[0] * lateral, y + 1.5, z + right[2] * lateral);
  return {
    s: +point.s.toFixed(2), x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3),
    forward: point.f.map((value: number) => +value.toFixed(3)),
    center: ground(0), left8: ground(-8), right8: ground(8), left14: ground(-14), right14: ground(14),
  };
}

console.log(JSON.stringify({
  track,
  routePoints: route.points.length,
  routeLength: route.length,
  bridge: track === "village_I01" ? meshInfo("F_road00") : meshInfo("v_bridge00"),
  fence: meshInfo("fence11"),
  samples: track === "village_I02"
    ? [1960, 1963, 1968, 1974, 1980, 1986, 1992, 1998].map(sampleGround)
    : [1440, 1470, 1492, 1496, 1500, 1504, 1508, 1512, 1516].map(sampleGround),
  wallAtBridgeEnd: track === "village_I01"
    ? collision.queryWall(285.32, 31.37, -566, 0, 0.9, 1.4)
    : null,
}, null, 2));
