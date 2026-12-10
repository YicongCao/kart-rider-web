#!/usr/bin/env node
/*
 * Compare 0x996930 / 0x968AA0 native outputs with the WASM pick kernel.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PICK_STATE_FIELDS, PICK_STATE_OFFSETS, PICK_STATE_SIZE,
  PICK_TRIANGLE_FIELDS, PICK_TRIANGLE_OFFSETS, PICK_TRIANGLE_SIZE,
  TRI_BOX_FIELDS, TRI_BOX_OFFSETS, TRI_BOX_SIZE,
  readFields, writeFields,
} from "./pick-layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const payload = JSON.parse(readFileSync(
  process.argv[2] ?? join(here, "pick-states.json"), "utf8"));
const native = JSON.parse(readFileSync(
  process.argv[3] ?? join(here, "native-pick.json"), "utf8"));

const wasmBytes = readFileSync(join(here, "gf3044-collision.wasm"));
const { instance } = await WebAssembly.instantiate(wasmBytes);
const exports = instance.exports;
for (const [name, expected] of [
  ["gf3044TriBoxStateSize", TRI_BOX_SIZE],
  ["gf3044PickTriangleSize", PICK_TRIANGLE_SIZE],
  ["gf3044PickStateSize", PICK_STATE_SIZE],
]) {
  const actual = exports[name]();
  if (actual !== expected) throw new Error(`${name} ${actual} != ${expected}`);
}
const memory = new DataView(exports.memory.buffer);
const TRI_PTR = 0x2000;

let triCompared = 0;
let triMismatches = 0;
for (let i = 0; i < payload.triStates.length; i++) {
  const state = payload.triStates[i];
  const expected = native.triStates[i];
  if (!expected || expected.error) continue;
  triCompared++;
  writeFields(memory, 0, TRI_BOX_FIELDS, TRI_BOX_OFFSETS, state);
  exports.gf3044TriBoxTest(0);
  const actual = readFields(memory, 0, TRI_BOX_FIELDS, TRI_BOX_OFFSETS);
  if ((actual.intersects | 0) !== (expected.intersects | 0)) {
    triMismatches++;
    console.log(`tri #${i} ${state.group}: native=${expected.intersects} ` +
      `wasm=${actual.intersects}`);
  }
}

const FLOAT_OUT = [
  "out_normal_x", "out_normal_y", "out_normal_z",
  "out_centroid_x", "out_centroid_y", "out_centroid_z",
  "out_extra0_x", "out_extra0_y", "out_extra0_z", "out_extra0_w",
  "out_item_x", "out_item_y", "out_item_z",
];
let pickCompared = 0;
let pickMismatches = 0;
let hitStates = 0;
const rows = [];
for (let i = 0; i < payload.pickStates.length; i++) {
  const state = payload.pickStates[i];
  const expected = native.pickStates[i];
  if (!expected || expected.error) continue;
  pickCompared++;
  const triangles = state.triangles ?? [];
  if (triangles.length > 600) throw new Error("pick fixture too large");
  triangles.forEach((tri, j) => {
    writeFields(memory, TRI_PTR + j * PICK_TRIANGLE_SIZE,
      PICK_TRIANGLE_FIELDS, PICK_TRIANGLE_OFFSETS, tri);
  });
  writeFields(memory, 0, PICK_STATE_FIELDS, PICK_STATE_OFFSETS, {
    ...state, tris_ptr: TRI_PTR, tri_count: triangles.length,
  });
  exports.gf3044PickFirst(0);
  const actual = readFields(memory, 0, PICK_STATE_FIELDS, PICK_STATE_OFFSETS);
  let expectedIndex = -1;
  if (expected.out_hit) {
    hitStates++;
    expectedIndex = triangles.findIndex((tri) =>
      Object.is(Math.fround(tri.normal_x), expected.out_normal_x) &&
      Object.is(Math.fround(tri.normal_y), expected.out_normal_y) &&
      Object.is(Math.fround(tri.normal_z), expected.out_normal_z));
  }
  const fields = [
    ["out_hit", expected.out_hit, actual.out_hit],
    ["out_index", expectedIndex, actual.out_index],
    ...FLOAT_OUT.map((name) =>
      [name, expected[name], actual[name]]),
  ];
  for (const [field, n, w] of fields) {
    const exact = Object.is(n, w);
    if (!exact) {
      pickMismatches++;
      rows.push({ index: i, group: state.group, field, native: n, wasm: w });
    }
  }
}

console.log(`tri-box: ${triCompared} states, ${triMismatches} mismatches`);
console.log(`pick: ${pickCompared} states (${hitStates} hits), ` +
  `${pickMismatches} mismatches`);
for (const row of rows.slice(0, 12)) {
  console.log(`  #${row.index} ${row.group} ${row.field}: ` +
    `native=${row.native} wasm=${row.wasm}`);
}
writeFileSync(join(here, "compare-pick-summary.json"),
  JSON.stringify({
    schema: 1, triCompared, triMismatches, pickCompared, hitStates,
    pickMismatches, rows,
  }, null, 1) + "\n");
process.exitCode = triMismatches + pickMismatches === 0 ? 0 : 1;
