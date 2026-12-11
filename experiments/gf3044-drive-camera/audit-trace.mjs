import { createHash } from "node:crypto";
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Matrix4, Quaternion } from "three";

const [tracePath, reportPath, startArg, endArg, landingArg] = process.argv.slice(2);
const [start, end, landing] = [startArg, endArg, landingArg].map(Number);
if (!tracePath || !reportPath || ![start, end, landing].every(Number.isSafeInteger) ||
    start < 0 || start >= landing || landing >= end) {
  throw new Error("usage: node audit-trace.mjs CAM_JSONL REPORT_JSON FIRST_SEQ LAST_SEQ LANDING_SEQ");
}

const wasmBytes = readFileSync(new URL("./gf3044-drive-camera.wasm", import.meta.url));
const { instance: { exports: wasm } } = await WebAssembly.instantiate(wasmBytes);
const slotSize = wasm.gf3044DriveCameraSize();
if (wasm.gf3044DriveCameraAbiVersion() !== 1 || slotSize !== 0x16c) throw new Error("unexpected Drive ABI");
const slot = Buffer.from(wasm.memory.buffer, wasm.gf3044DriveCameraOffset(), slotSize);
const matrix = new Matrix4();
const quaternion = new Quaternion();

function readHex(hex, bytes, label, seq) {
  if (typeof hex !== "string" || hex.length !== 2 * bytes || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error(`invalid ${label} at seq ${seq}`);
  }
  return Buffer.from(hex, "hex");
}

function writeFloats(offset, values, count) {
  if (values.length !== count || !values.every(Number.isFinite)) throw new Error(`invalid input at +0x${offset.toString(16)}`);
  values.forEach((value, index) => slot.writeFloatLE(value, offset + 4 * index));
}

function floatsAt(buffer, offset, count) {
  return Array.from({ length: count }, (_, index) => buffer.readFloatLE(offset + 4 * index));
}

function fromTargetBasis(basis) {
  matrix.set(
    ...basis.slice(0, 3), 0,
    ...basis.slice(3, 6), 0,
    ...basis.slice(6, 9), 0,
    0, 0, 0, 1,
  );
  quaternion.setFromRotationMatrix(matrix);
  return [quaternion.w, quaternion.x, quaternion.y, quaternion.z];
}

const ordered = (word) => word >= 0x80000000 ? 0xffffffff - word : word + 0x80000000;

function compareWord(actual, actualOffset, expected, expectedOffset) {
  const got = actual.readUInt32LE(actualOffset);
  const want = expected.readUInt32LE(expectedOffset);
  return {
    got: got.toString(16).padStart(8, "0"),
    want: want.toString(16).padStart(8, "0"),
    ulp: Math.abs(ordered(got) - ordered(want)),
    abs: Math.abs(actual.readFloatLE(actualOffset) - expected.readFloatLE(expectedOffset)),
  };
}

function viewAngles(basis, nativeFov, travel) {
  // Native [right, back, up] columns. Convert the directions to Web axes
  // before deriving the same angles as the browser's camera telemetry.
  const degrees = 180 / Math.PI;
  const yaw = Math.atan2(-basis[1], basis[4]);
  const travelYaw = Math.atan2(travel[0], -travel[1]);
  return {
    yaw: yaw * degrees,
    yawRelativeTravel: Math.atan2(Math.sin(yaw - travelYaw), Math.cos(yaw - travelYaw)) * degrees,
    pitch: Math.asin(Math.max(-1, Math.min(1, -basis[7]))) * degrees,
    roll: Math.atan2(-basis[6], basis[8]) * degrees,
    nativeFov,
    verticalFov: 2 * Math.atan(0.75 * Math.tan(nativeFov / (2 * degrees))) * degrees,
  };
}

const rows = [];
const traceHash = createHash("sha256");
const stream = createReadStream(tracePath);
stream.on("data", (chunk) => traceHash.update(chunk));
const lines = createInterface({ input: stream, crlfDelay: Infinity });

for await (const line of lines) {
  if (!line.includes('"camBefore"')) continue;
  const frame = JSON.parse(line);
  const { seq, tgt, integLast } = frame;
  if (frame.kind !== "cam" || seq < start || seq > end) continue;
  if (seq !== start + rows.length || frame.args?.length !== 4 || frame.args[0] !== frame.now ||
      frame.slot28 !== "0xa6a400" || integLast?.this_ !== tgt?.ptr) {
    throw new Error(`unpaired camera call at seq ${seq}`);
  }

  const before = readHex(frame.camBefore, 0xf0, "camBefore", seq);
  const after = readHex(frame.camAfter, 0xf0, "camAfter", seq);
  const expected = Buffer.concat([
    readHex(frame.outPosHex, 12, "outPosHex", seq),
    readHex(frame.outBasisHex, 36, "outBasisHex", seq),
    readHex(frame.outFovHex, 4, "outFovHex", seq),
  ]);

  // Candidate inputs for diagnosing the existing module. These raw target
  // fields were captured before the scene resolves the actual ABI inputs.
  slot.fill(0);
  before.copy(slot);
  after.copy(slot, 0xbc, 0xbc, 0xc8);
  slot.writeUInt32LE(1, 0xf0);
  slot.writeUInt32LE(frame.args[0], 0xf4);
  slot.writeUInt32LE(0, 0xf8);
  writeFloats(0xfc, [frame.view.f888], 1);
  writeFloats(0x100, tgt.pos, 3);
  writeFloats(0x10c, fromTargetBasis(tgt.basis), 4);
  writeFloats(0x11c, integLast.vel, 3);
  readHex(tgt.raw388, 24, "target +0x388", seq).copy(slot, 0x128, 0, 12);
  if (wasm.gf3044DriveCameraStep() !== 0) throw new Error(`WASM rejected seq ${seq}`);

  const result = Buffer.from(slot.subarray(0x134, 0x168));
  const prePose = [0x78, 0x7c, 0x80, 0x98, 0x9c, 0xa0, 0xa4, 0xa8, 0xb8]
    .map((offset) => ({
      offset: `0x${offset.toString(16)}`,
      ...compareWord(slot, offset, after, offset),
    }));

  // Separately exercise the existing basis stage with the observed exit
  // orientation and speed. This deliberately bypasses the upstream filter.
  const orientation = floatsAt(after, 0x9c, 4);
  const speed = after.readFloatLE(0x98);
  slot.writeUInt32LE(0, 0x90);
  writeFloats(0x10c, orientation, 4);
  writeFloats(0x11c, [speed, 0, 0], 3);
  if (wasm.gf3044DriveCameraStep() !== 0) throw new Error(`WASM rejected isolated basis at seq ${seq}`);

  rows.push({
    seq, now: frame.now,
    integrationGapMs: frame.msEntry - integLast.ms,
    velocityXAgrees: Math.fround(integLast.vel[0]) === Math.fround(tgt.speed),
    output: Array.from({ length: 13 }, (_, i) => compareWord(result, i * 4, expected, i * 4)),
    basisWithObservedState: Array.from({ length: 9 }, (_, i) => compareWord(slot, 0x140 + i * 4, expected, 12 + i * 4)),
    prePose,
    targetView: viewAngles(tgt.basis, expected.readFloatLE(48), integLast.vel),
    observedView: viewAngles(floatsAt(expected, 12, 9), expected.readFloatLE(48), integLast.vel),
    candidateView: viewAngles(floatsAt(result, 12, 9), result.readFloatLE(48), integLast.vel),
  });
}

if (rows.length !== end - start + 1) throw new Error(`expected ${end - start + 1} frames, got ${rows.length}`);
const landingNow = rows[landing - start].now;
for (const row of rows) row.fromLandingMs = row.now - landingNow;

function summarize(section, fields) {
  return fields.map((field, index) => {
    const pairs = rows.map((row) => row[section][index]);
    const first = pairs.findIndex(({ got, want }) => got !== want);
    return {
      field,
      exact: pairs.filter(({ got, want }) => got === want).length,
      maxUlp: Math.max(...pairs.map(({ ulp }) => ulp)),
      maxAbs: Math.max(...pairs.map(({ abs }) => abs)),
      firstDifference: first < 0 ? null : { seq: rows[first].seq, ...pairs[first] },
    };
  });
}

const basisFields = Array.from({ length: 9 }, (_, i) => `basis[${i}]`);
const summary = {
  traceSha256: traceHash.digest("hex"),
  wasmSha256: createHash("sha256").update(wasmBytes).digest("hex"),
  window: { start, end, landing, firstMs: rows[0].fromLandingMs, lastMs: rows.at(-1).fromLandingMs },
  status: "diagnostic replay with unobserved ABI fields",
  inferredInputs: ["flags and height-latch input = 0", "view.f888 as response",
    "raw target position as resolved anchor", "raw target basis converted to WXYZ as resolved orientation",
    "latest integration velocity as call-time velocity", "exit effects as pre-compute effects"],
  frames: rows.length,
  exactOutputFrames: rows.filter((row) => row.output.every(({ got, want }) => got === want)).length,
  exactIsolatedBasisFrames: rows.filter((row) => row.basisWithObservedState.every(({ got, want }) => got === want)).length,
  output: summarize("output", ["position.x", "position.y", "position.z", ...basisFields, "fov"]),
  isolatedBasis: summarize("basisWithObservedState", basisFields),
  prePose: summarize("prePose", rows[0].prePose.map(({ offset }) => offset)),
};
writeFileSync(reportPath, `${JSON.stringify({ ...summary, rows }, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
