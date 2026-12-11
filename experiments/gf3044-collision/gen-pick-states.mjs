#!/usr/bin/env node
/*
 * Deterministic states for the 0x996930 AABB-vs-triangle primitive and the
 * 0x968AA0 first-hit OBB pick loop.
 */
import { writeFileSync } from "node:fs";

const f = Math.fround;
let seed = 0x3044c011;
function rnd() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x100000000;
}
const rr = (lo, hi) => f(lo + (hi - lo) * rnd());
const rf = (v) => f(v);

const triStates = [];
function tri(half, a, b, c, group) {
  triStates.push({
    group,
    half_x: rf(half[0]), half_y: rf(half[1]), half_z: rf(half[2]),
    a_x: rf(a[0]), a_y: rf(a[1]), a_z: rf(a[2]),
    b_x: rf(b[0]), b_y: rf(b[1]), b_z: rf(b[2]),
    c_x: rf(c[0]), c_y: rf(c[1]), c_z: rf(c[2]),
    intersects: 0,
  });
}

for (let i = 0; i < 24; i++) {
  const h = [0.2 + (i % 4) * 0.3, 0.3 + (i % 3) * 0.25, 0.2 + (i % 5) * 0.2];
  tri(h, [rr(-0.9, 0.9), rr(-0.9, 0.9), rr(-0.9, -0.05)],
    [rr(-0.9, 0.9), rr(-0.9, 0.9), rr(-0.2, 0.9)],
    [rr(-0.9, 0.9), rr(-0.9, 0.9), rr(-0.5, 0.5)], "tri-mixed");
}
for (let i = 0; i < 12; i++) {
  const h = [0.5, 0.5, 0.5];
  const z = (i % 3 - 1) * 0.5;
  tri(h, [-1, -1, z], [1, -1, z], [0, 1, z], "tri-coplanar");
}
for (let i = 0; i < 12; i++) {
  const d = 0.35 + i * 0.03;
  tri([0.3, 0.3, 0.3], [-d, -d, 0], [d, -d, 0], [0, d, 0], "tri-boundary");
}
for (let i = 0; i < 8; i++) {
  const s = 2 + i;
  tri([0.01, 0.01, 0.01], [-s, -s, -s], [s, -s, s], [0, s, -s], "tri-away");
}

const pickStates = [];
function makeTriangle(local, normal, extra, item) {
  return {
    a_x: rf(local[0][0]), a_y: rf(local[0][1]), a_z: rf(local[0][2]),
    b_x: rf(local[1][0]), b_y: rf(local[1][1]), b_z: rf(local[1][2]),
    c_x: rf(local[2][0]), c_y: rf(local[2][1]), c_z: rf(local[2][2]),
    normal_x: rf(normal[0]), normal_y: rf(normal[1]), normal_z: rf(normal[2]),
    extra0_x: rf(extra[0]), extra0_y: rf(extra[1]),
    extra0_z: rf(extra[2]), extra0_w: rf(extra[3]),
    item_x: rf(item[0]), item_y: rf(item[1]), item_z: rf(item[2]),
  };
}

function rot(axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  if (axis === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
function mulMat(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}
function transpose(m) {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

for (let scene = 0; scene < 36; scene++) {
  const m = rot(scene % 3, rr(-0.8, 0.8));
  const mt = transpose(m);
  const center = [rr(-0.4, 0.4), rr(-0.4, 0.4), rr(-0.4, 0.4)];
  const half = [rr(0.25, 0.9), rr(0.25, 0.9), rr(0.25, 0.9)];
  const count = 1 + (scene % 5);
  const triangles = [];
  for (let i = 0; i < count; i++) {
    const hit = i === scene % count || (scene % 4 === 0 && i === 0);
    const local = hit ? [
      [rr(-0.4, 0.4), rr(-0.4, 0.4), rr(-0.1, 0.1)],
      [rr(-0.4, 0.4), rr(-0.4, 0.4), rr(-0.1, 0.1)],
      [rr(-0.4, 0.4), rr(-0.4, 0.4), rr(-0.1, 0.1)],
    ] : [
      [rr(2, 4), rr(2, 4), rr(2, 4)],
      [rr(2, 4), rr(2, 4), rr(2, 4)],
      [rr(2, 4), rr(2, 4), rr(2, 4)],
    ];
    const world = local.map((v) => {
      const r = mulMat(mt, v);
      return [r[0] + center[0], r[1] + center[1], r[2] + center[2]];
    });
    triangles.push(makeTriangle(world,
      [rr(-1, 1), rr(-1, 1), rr(0.1, 1)],
      [scene, i, rf(scene * 0.5 + i), 1],
      [scene, i, rf(-scene - i)]));
  }
  pickStates.push({
    group: "pick-obb",
    center_x: rf(center[0]), center_y: rf(center[1]), center_z: rf(center[2]),
    m0: rf(m[0]), m1: rf(m[1]), m2: rf(m[2]),
    m3: rf(m[3]), m4: rf(m[4]), m5: rf(m[5]),
    m6: rf(m[6]), m7: rf(m[7]), m8: rf(m[8]),
    half_x: rf(half[0]), half_y: rf(half[1]), half_z: rf(half[2]),
    tris_ptr: 0,
    tri_count: count,
    out_index: -1,
    out_hit: 0,
    triangles,
  });
}

/* First-hit iteration order: a near triangle after a far one must not win. */
for (let i = 0; i < 12; i++) {
  const far = makeTriangle(
    [[-0.2 + i * 0.01, -0.2, 3], [0.2, -0.2, 3], [0, 0.2, 3]],
    [0, 0, 1], [9, 9, 9, 9], [9, 9, 9]);
  const near = makeTriangle(
    [[-0.2, -0.2, -0.1], [0.2, -0.2, -0.1], [0, 0.2, -0.1]],
    [0, 0, -1], [i, i, i, i], [i, i, i]);
  pickStates.push({
    group: "pick-order",
    center_x: 0, center_y: 0, center_z: 0,
    m0: 1, m1: 0, m2: 0, m3: 0, m4: 1, m5: 0, m6: 0, m7: 0, m8: 1,
    half_x: 0.5, half_y: 0.5, half_z: 0.5,
    tris_ptr: 0, tri_count: 2, out_index: -1, out_hit: 0,
    triangles: i % 2 ? [far, near] : [near, far],
  });
}

/* No-hit scenes and a count-zero scene. */
for (let i = 0; i < 8; i++) {
  pickStates.push({
    group: "pick-miss",
    center_x: 0, center_y: 0, center_z: 0,
    m0: 1, m1: 0, m2: 0, m3: 0, m4: 1, m5: 0, m6: 0, m7: 0, m8: 1,
    half_x: 0.2, half_y: 0.2, half_z: 0.2,
    tris_ptr: 0, tri_count: i, out_index: -1, out_hit: 0,
    triangles: Array.from({ length: i }, (_, j) => makeTriangle(
      [[4 + j, 4, 4], [5 + j, 4, 4], [4 + j, 5, 4]],
      [0, 0, 1], [0, 0, 0, 0], [0, 0, 0])),
  });
}

writeFileSync(process.argv[2] ?? "pick-states.json",
  JSON.stringify({ schema: 1, triStates, pickStates }, null, 1) + "\n");
console.log(`generated ${triStates.length} tri-box states, ${pickStates.length} pick states`);
