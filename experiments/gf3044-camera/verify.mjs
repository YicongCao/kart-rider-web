#!/usr/bin/env node
/*
 * Compare the WASM transcription against the Unicorn native trace of
 * GF3044 ChaseCameraman update 0xA6CC20.
 *
 * The native trace is produced by oracle.py from the dump with SHA-256
 * 7aa1c9d...e895f. This script does not use the TypeScript camera and does
 * not fit any parameter; it only executes the ABI v3 state machine.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAMERA_ABI_VERSION,
  CAMERA_STATE_BASE,
  CAMERA_STATE_SIZE,
  readCameraState,
  writeCameraInputs,
  writeCameraResetPrefix,
} from "./layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const wasmPath = join(here, "gf3044-camera.wasm");
const nativePath = join(here, "native-trace.json");
const reportPath = join(here, "validation.json");

function clampUnit(value) {
  return value < -1 ? -1 : value > 1 ? 1 : value;
}

function degrees(value) {
  return (value * 180) / Math.PI;
}

function yawErrorDegrees(a, b) {
  let delta = a - b;
  while (delta > 180) delta -= 360;
  while (delta < -180) delta += 360;
  return Math.abs(delta);
}

function metrics(pose) {
  const m = pose.rotation;
  const right = { x: m[0], y: m[3], z: m[6] };
  const back = { x: m[1], y: m[4], z: m[7] };
  const up = { x: m[2], y: m[5], z: m[8] };
  const forward = { x: -back.x, y: -back.y, z: -back.z };
  return {
    position: pose.position,
    target: {
      x: pose.position.x + forward.x * 10,
      y: pose.position.y + forward.y * 10,
      z: pose.position.z + forward.z * 10,
    },
    fov: pose.fov,
    roll: degrees(Math.asin(clampUnit(right.y))),
    pitch: degrees(
      Math.atan2(forward.y, Math.hypot(forward.x, forward.z)),
    ),
    yaw: degrees(Math.atan2(forward.x, forward.z)),
    right,
    up,
    forward,
    rotation: m,
  };
}

function maxError(errors, key, a, b, frame) {
  const error = Math.abs(a - b);
  if (error > errors[key].value) {
    errors[key] = { value: error, frame };
  }
}

function compare(actual, expected, frame, errors) {
  const a = metrics(actual);
  const e = metrics(expected);
  for (const axis of ["x", "y", "z"]) {
    maxError(errors, "position", a.position[axis], e.position[axis], frame);
    maxError(errors, "target", a.target[axis], e.target[axis], frame);
    maxError(errors, "right", a.right[axis], e.right[axis], frame);
    maxError(errors, "up", a.up[axis], e.up[axis], frame);
    maxError(errors, "forward", a.forward[axis], e.forward[axis], frame);
  }
  maxError(errors, "fov", a.fov, e.fov, frame);
  maxError(errors, "roll", a.roll, e.roll, frame);
  maxError(errors, "pitch", a.pitch, e.pitch, frame);
  maxError(errors, "yaw", yawErrorDegrees(a.yaw, e.yaw), 0, frame);
  for (let index = 0; index < 9; index++) {
    maxError(
      errors,
      "rotation",
      a.rotation[index],
      e.rotation[index],
      frame,
    );
  }
}

function emptyErrors() {
  return Object.fromEntries(
    [
      "position",
      "target",
      "fov",
      "roll",
      "pitch",
      "yaw",
      "rotation",
      "right",
      "up",
      "forward",
    ].map((key) => [key, { value: 0, frame: -1 }]),
  );
}

const native = JSON.parse(readFileSync(nativePath, "utf8"));
const wasmBytes = readFileSync(wasmPath);
const wasmSha256 = createHash("sha256").update(wasmBytes).digest("hex");
const { instance } = await WebAssembly.instantiate(wasmBytes);
const exports = instance.exports;
if (exports.gf3044CameraStateSize() !== CAMERA_STATE_SIZE) {
  throw new Error("WASM camera state size does not match layout.mjs");
}
if (exports.gf3044CameraAbiVersion() !== CAMERA_ABI_VERSION) {
  throw new Error("WASM camera ABI version does not match layout.mjs");
}
const view = new DataView(exports.memory.buffer);

const scenarios = [];
for (const scenario of native.scenarios) {
  view.setUint8(0, view.getUint8(0));
  for (let offset = 0; offset < CAMERA_STATE_SIZE; offset++) {
    view.setUint8(CAMERA_STATE_BASE + offset, 0);
  }
  const errors = emptyErrors();
  let statusFailures = 0;
  let nonFinite = 0;
  for (const [frame, expected] of scenario.frames.entries()) {
    const input = expected.input;
    if (input.reset) writeCameraResetPrefix(view, CAMERA_STATE_BASE);
    writeCameraInputs(
      view,
      {
        timeNowMs: input.timeNowMs,
        dtScalar: input.dtScalar ?? 0,
        targetPosition: input.targetPosition,
        targetBasis: input.targetBasis,
        targetVelocity: input.targetVelocity,
        targetScale: input.targetScale,
        wideFovA: input.wideFovA,
        wideFovB: input.wideFovB,
        wideFovC: input.wideFovC,
        reset: false,
      },
      CAMERA_STATE_BASE,
    );
    const status = exports.gf3044CameraStep(CAMERA_STATE_BASE);
    const raw = readCameraState(view, CAMERA_STATE_BASE);
    if (status !== 0 || raw.status !== 0) statusFailures++;
    const actual = {
      position: raw.out_position,
      rotation: raw.out_rotation,
      fov: raw.out_fov,
    };
    if (
      !Number.isFinite(actual.position.x) ||
      !Number.isFinite(actual.position.y) ||
      !Number.isFinite(actual.position.z) ||
      !Number.isFinite(actual.fov) ||
      actual.rotation.some((value) => !Number.isFinite(value))
    ) {
      nonFinite++;
    }
    compare(actual, expected, frame, errors);
  }
  scenarios.push({
    name: scenario.name,
    frames: scenario.frames.length,
    statusFailures,
    nonFinite,
    maxErrors: Object.fromEntries(
      Object.entries(errors).map(([key, value]) => [key, value.value]),
    ),
    firstErrorFrames: Object.fromEntries(
      Object.entries(errors).map(([key, value]) => [key, value.frame]),
    ),
  });
}

const overall = {};
const firstErrorFrames = {};
for (const key of Object.keys(scenarios[0].maxErrors)) {
  overall[key] = Math.max(...scenarios.map((scenario) => scenario.maxErrors[key]));
  firstErrorFrames[key] = scenarios.reduce(
    (best, scenario) =>
      scenario.maxErrors[key] === overall[key] && best.frame < 0
        ? { name: scenario.name, frame: scenario.firstErrorFrames[key] }
        : best,
    { name: "", frame: -1 },
  ).frame >= 0
    ? scenarios
        .filter((scenario) => scenario.maxErrors[key] === overall[key])
        .map((scenario) => ({
          scenario: scenario.name,
          frame: scenario.firstErrorFrames[key],
        }))
    : [];
}

const report = {
  nativeTrace: {
    file: "experiments/gf3044-camera/native-trace.json",
    provenance: native.provenance,
  },
  reference:
    "Unicorn execution of GF3044 ChaseCameraman update 0xA6CC20; no TS fit.",
  wasmSha256,
  wasmBytes: wasmBytes.length,
  units: {
    position: "engine world units (native basis: X right, Y back, Z up)",
    target: "position + native view-forward * 10, engine units",
    fov: "degrees",
    rollPitchYaw: "degrees",
    rotation: "row-major component; max absolute difference",
  },
  scenarios,
  overall,
  firstErrorFrames,
};
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);

console.log(
  "scenario          frames  pos       target    fov       roll      pitch     yaw       rot",
);
for (const scenario of scenarios) {
  const e = scenario.maxErrors;
  console.log(
    `${scenario.name.padEnd(17)} ${String(scenario.frames).padStart(4)}  ` +
      `${e.position.toExponential(2)} ${e.target.toExponential(2)} ` +
      `${e.fov.toExponential(2)} ${e.roll.toExponential(2)} ` +
      `${e.pitch.toExponential(2)} ${e.yaw.toExponential(2)} ` +
      `${e.rotation.toExponential(2)}`,
  );
}
console.log(`overall`, overall);
console.log(`WASM SHA-256 ${wasmSha256}`);
console.log(`wrote ${reportPath}`);
