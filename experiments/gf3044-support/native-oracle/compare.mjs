import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const states = JSON.parse(readFileSync(join(here, "states.json"), "utf8"));
const native = JSON.parse(readFileSync(join(here, "native.json"), "utf8"));
const nativeByName = new Map(native.results.map((row) => [row.name, row]));

const f32 = (value) => Math.fround(value);
const summary = {
  states: states.states.length,
  compared: 0,
  widthBitExact: 0,
  lengthBitExact: 0,
  failures: [],
};
const csvRows = [["name", "nativeHalfWidth", "halfWidth", "nativeHalfLength", "halfLength", "widthExact", "lengthExact"]];
const bits = (value) => {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value, true);
  return view.getUint32(0, true);
};

for (const state of states.states) {
  const row = nativeByName.get(state.name);
  if (!row || row.error) {
    summary.failures.push({ name: state.name, error: row?.error ?? "missing native row" });
    continue;
  }
  const minX = f32(state.min[0]);
  const maxX = f32(state.max[0]);
  const minY = f32(state.min[1]);
  const maxY = f32(state.max[1]);
  const rawWidth = f32(f32(maxX - minX) * f32(0.5));
  const halfWidth = rawWidth > f32(0.98) ? f32(0.98) : rawWidth;
  const halfLength = f32(f32(maxY - minY) * f32(0.5));
  const widthExact = bits(halfWidth) === bits(row.halfWidth);
  const lengthExact = bits(halfLength) === bits(row.halfLength);
  summary.compared += 1;
  if (widthExact) summary.widthBitExact += 1;
  if (lengthExact) summary.lengthBitExact += 1;
  if (!widthExact || !lengthExact) {
    summary.failures.push({
      name: state.name,
      halfWidth,
      nativeHalfWidth: row.halfWidth,
      halfLength,
      nativeHalfLength: row.halfLength,
    });
  }
  csvRows.push([
    state.name,
    row.halfWidth,
    halfWidth,
    row.halfLength,
    halfLength,
    widthExact ? "yes" : "no",
    lengthExact ? "yes" : "no",
  ]);
}

writeFileSync(
  join(here, "compare-summary.json"),
  `${JSON.stringify(summary, null, 2)}\n`,
);
writeFileSync(
  join(here, "compare.csv"),
  `${csvRows.map((row) => row.join(",")).join("\n")}\n`,
);
console.log(JSON.stringify(summary, null, 2));
if (summary.failures.length > 0 || summary.compared !== summary.states) {
  process.exitCode = 1;
}
