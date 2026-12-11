import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadTrack } from "../../../tests/support/drift-course";
import type { RouteData } from "../../../src/types";

const track = process.argv[2] ?? "village_I01";
const outFile = process.argv[3];
const { route, collision } = await loadTrack(track, resolve("public/assets"));
const data = JSON.parse(readFileSync(resolve(`public/assets/tracks/${track}/route.json`), "utf8")) as RouteData;

const rows: any[] = [];
for (const point of data.points) {
  const [x, y, z] = point.p;
  const [fx, fy, fz] = point.f;
  const right = [fz, 0, -fx]; // f x up
  const q = (dy: number, lateral: number) => {
    const px = x + right[0] * lateral, pz = z + right[2] * lateral;
    return collision.groundHeight(px, y + dy, pz);
  };
  const center = q(1.5, 0);
  const under = q(-1.5, 0);
  const left8 = q(1.5, -8);
  const right8 = q(1.5, 8);
  const left14 = q(1.5, -14);
  const right14 = q(1.5, 14);
  const delta = center === null ? null : center - y;
  rows.push({ s: +point.s.toFixed(2), x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2),
    f: point.f.map(v => +v.toFixed(2)), center, under, left8, right8, left14, right14, delta });
}
const missing = rows.filter(r => r.center === null);
const steep = rows.filter(r => r.delta !== null && Math.abs(r.delta) > 1.5);
const widthMiss = rows.filter(r => r.left8 === null || r.right8 === null);
console.log(JSON.stringify({ track, points: rows.length, missingCount: missing.length, widthMissCount: widthMiss.length, steepCount: steep.length }, null, 2));
console.log("missing:", JSON.stringify(missing.slice(0, 80), null, 1));
console.log("steep:", JSON.stringify(steep.slice(0, 80), null, 1));
console.log("widthMiss first:", JSON.stringify(widthMiss.slice(0, 20), null, 1));
if (outFile) writeFileSync(outFile, JSON.stringify(rows, null, 1));
