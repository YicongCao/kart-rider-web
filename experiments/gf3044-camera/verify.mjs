#!/usr/bin/env node
/*
 * Trace oracle: run the four recovered camera scenarios through the WASM
 * module and compare position/target/FOV/roll/pitch/yaw with the independent
 * double-precision reference in reference.mjs.
 *
 * This is a formula-level trace, not the GF3044/P3563 native trace. The
 * P3-A runtime trace is still required for CAM-D02/CAM-D05; see
 * docs/gf3044-drift-wasm-camera.md.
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
import { generateScenarios } from "./reference.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const wasmPath = join(repo, "experiments", "gf3044-camera", "gf3044-camera.wasm");
const reportPath = join(
  repo,
  "experiments",
  "gf3044-camera",
  "validation.json",
);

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

function poseMetrics(pose, frame) {
  const target = {
    x: pose.position.x + pose.forward.x * 10,
    y: pose.position.y + pose.forward.y * 10,
    z: pose.position.z + pose.forward.z * 10,
  };
  return {
    position: pose.position,
    target,
    fov: pose.fovDeg,
    roll: degrees(Math.asin(clampUnit(pose.right.y))),
    pitch: degrees(
      Math.atan2(pose.forward.y, Math.hypot(pose.forward.x, pose.forward.z)),
    ),
    yaw: degrees(Math.atan2(pose.forward.x, pose.forward.z)),
    right: pose.right,
    up: pose.up,
    forward: pose.forward,
    frame,
  };
}

function maxError(a, b) {
  return Math.max(Math.abs(a - b), 0);
}

function comparePose(actual, expected, errors, frame) {
  const actualMetrics = poseMetrics(actual, frame);
  const expectedMetrics = poseMetrics(expected, frame);
  errors.position = Math.max(
    errors.position,
    maxError(actualMetrics.position.x, expectedMetrics.position.x),
    maxError(actualMetrics.position.y, expectedMetrics.position.y),
    maxError(actualMetrics.position.z, expectedMetrics.position.z),
  );
  errors.target = Math.max(
    errors.target,
    maxError(actualMetrics.target.x, expectedMetrics.target.x),
    maxError(actualMetrics.target.y, expectedMetrics.target.y),
    maxError(actualMetrics.target.z, expectedMetrics.target.z),
  );
  errors.fov = Math.max(errors.fov, maxError(actualMetrics.fov, expectedMetrics.fov));
  errors.roll = Math.max(
    errors.roll,
    maxError(actualMetrics.roll, expectedMetrics.roll),
  );
  errors.pitch = Math.max(
    errors.pitch,
    maxError(actualMetrics.pitch, expectedMetrics.pitch),
  );
  errors.yaw = Math.max(
    errors.yaw,
    yawErrorDegrees(actualMetrics.yaw, expectedMetrics.yaw),
  );
  for (const axis of ["x", "y", "z"]) {
    errors.forward = Math.max(
      errors.forward,
      maxError(actualMetrics.forward[axis], expectedMetrics.forward[axis]),
    );
    errors.up = Math.max(
      errors.up,
      maxError(actualMetrics.up[axis], expectedMetrics.up[axis]),
    );
    errors.right = Math.max(
      errors.right,
      maxError(actualMetrics.right[axis], expectedMetrics.right[axis]),
    );
  }
}

function runScenario(exports, memory, scenario) {
  const view = new DataView(memory.buffer);
  const errors = {
    position: 0,
    target: 0,
    fov: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    forward: 0,
    up: 0,
    right: 0,
  };
  let statusFailures = 0;
  let nonFinite = 0;
  for (const [index, frame] of scenario.frames.entries()) {
    if (frame.input.reset) writeCameraResetPrefix(view, CAMERA_STATE_BASE);
    writeCameraInputs(
      view,
      {
        ...frame.input,
        abiVersion: CAMERA_ABI_VERSION,
        kartPosition: frame.input.position,
        kartRight: frame.input.right,
        kartForward: frame.input.forward,
        kartUp: frame.input.up,
        kartSpeed: frame.input.speed,
      },
      CAMERA_STATE_BASE,
    );
    const status = exports.gf3044CameraStep(CAMERA_STATE_BASE);
    const raw = readCameraState(view, CAMERA_STATE_BASE);
    if (status !== 0 || raw.status !== 0) statusFailures++;
    const actual = {
      position: {
        x: raw.out_position_x,
        y: raw.out_position_y,
        z: raw.out_position_z,
      },
      right: { x: raw.out_right_x, y: raw.out_right_y, z: raw.out_right_z },
      up: { x: raw.out_up_x, y: raw.out_up_y, z: raw.out_up_z },
      forward: {
        x: raw.out_forward_x,
        y: raw.out_forward_y,
        z: raw.out_forward_z,
      },
      fovDeg: raw.out_fov_deg,
    };
    const finite =
      Number.isFinite(actual.position.x) &&
      Number.isFinite(actual.position.y) &&
      Number.isFinite(actual.position.z) &&
      Number.isFinite(actual.forward.x) &&
      Number.isFinite(actual.forward.y) &&
      Number.isFinite(actual.forward.z) &&
      Number.isFinite(actual.up.x) &&
      Number.isFinite(actual.up.y) &&
      Number.isFinite(actual.up.z) &&
      Number.isFinite(actual.fovDeg);
    if (!finite) nonFinite++;
    comparePose(actual, frame.expected, errors, index);
  }
  return {
    name: scenario.name,
    frames: scenario.frames.length,
    statusFailures,
    nonFinite,
    maxErrors: errors,
  };
}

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

const scenarios = generateScenarios().map((scenario) =>
  runScenario(exports, exports.memory, scenario));
const overall = {
  position: Math.max(...scenarios.map((s) => s.maxErrors.position)),
  target: Math.max(...scenarios.map((s) => s.maxErrors.target)),
  fov: Math.max(...scenarios.map((s) => s.maxErrors.fov)),
  roll: Math.max(...scenarios.map((s) => s.maxErrors.roll)),
  pitch: Math.max(...scenarios.map((s) => s.maxErrors.pitch)),
  yaw: Math.max(...scenarios.map((s) => s.maxErrors.yaw)),
  forward: Math.max(...scenarios.map((s) => s.maxErrors.forward)),
  up: Math.max(...scenarios.map((s) => s.maxErrors.up)),
  right: Math.max(...scenarios.map((s) => s.maxErrors.right)),
};
const report = {
  wasmSha256,
  wasmBytes: wasmBytes.length,
  reference:
    "Double-precision transcription of the recovered 2004 demo ChaseCameraman " +
    "mode-0 update (0x00444c30); GF3044/P3563 native trace pending P3-A.",
  units: {
    position: "engine world units (original Z-up frame)",
    target: "engine world units; target = position + forward * 10",
    fov: "degrees",
    rollPitchYaw: "degrees",
    basis: "unit vector component",
  },
  scenarios,
  overall,
};
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);

console.log(
  "scenario          frames  pos      target   fov      roll     pitch    yaw",
);
for (const scenario of scenarios) {
  const e = scenario.maxErrors;
  console.log(
    `${scenario.name.padEnd(17)} ${String(scenario.frames).padStart(4)}  ` +
      `${e.position.toExponential(2)} ${e.target.toExponential(2)} ` +
      `${e.fov.toExponential(2)} ${e.roll.toExponential(2)} ` +
      `${e.pitch.toExponential(2)} ${e.yaw.toExponential(2)}`,
  );
}
console.log(`WASM SHA-256 ${wasmSha256}`);
console.log(`wrote ${reportPath}`);
