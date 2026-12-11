import { wasmCameraPose, type FloorHeightProbe, type RouteGradeSample } from "./chase-camera";
import { gf3044Export } from "./gf3044-core-io";
import type { Quat } from "./original-kinematics";
import type { VehicleState } from "./vehicle";

const ABI_VERSION = 1;
const SLOT_SIZE = 0x16c;
const OUTPUT_POSITION = 0x134;
const OUTPUT_BASIS = 0x140;
const OUTPUT_FOV = 0x164;
const OUTPUT_HEIGHT_LATCH = 0x168;
const HEIGHT_LATCH = 1 << 4;
const FLOOR_CLEARANCE = 0.22;

type Triple = readonly [number, number, number];

export interface DriveCameraInput {
  nowMs: number;
  mode: number;
  flags: number;
  orientationResponseMs: number;
  anchor: Triple;
  targetOrientation: readonly [number, number, number, number];
  velocity: Triple;
  scale: Triple;
  pitchEffect: number;
  fovEffect: number;
  heightEffect: number;
}

function validBasis(basis: number[]) {
  const [a, b, c, d, e, f, g, h, i] = basis;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const dot = (x: number, y: number) =>
    basis[x] * basis[y] + basis[x + 3] * basis[y + 3] + basis[x + 6] * basis[y + 6];
  return Math.abs(determinant - 1) < 0.1 && [0, 1, 2].every((column) => Math.abs(dot(column, column) - 1) < 0.1) &&
    Math.abs(dot(0, 1)) < 0.1 && Math.abs(dot(0, 2)) < 0.1 && Math.abs(dot(1, 2)) < 0.1;
}

export function bindDriveCamera(exports: WebAssembly.Exports) {
  const memory = exports.memory;
  const offset = gf3044Export(exports, "gf3044DriveCameraOffset")();
  const size = gf3044Export(exports, "gf3044DriveCameraSize")();
  const version = gf3044Export(exports, "gf3044DriveCameraAbiVersion")();
  const run = gf3044Export(exports, "gf3044DriveCameraStep");
  if (!(memory instanceof WebAssembly.Memory) || version !== ABI_VERSION || size !== SLOT_SIZE ||
      !Number.isInteger(offset) || offset <= 0 || offset % 4 || offset > memory.buffer.byteLength - size) {
    throw new Error("Invalid GF3044 Drive camera ABI");
  }

  return (input: DriveCameraInput, reset: boolean) => {
    const floats = [input.orientationResponseMs, ...input.anchor, ...input.targetOrientation, ...input.velocity, ...input.scale];
    const effects = [input.pitchEffect, input.fovEffect, input.heightEffect];
    const orientationLength = Math.hypot(...input.targetOrientation);
    if (!Number.isSafeInteger(input.nowMs) || input.nowMs < 0 || input.mode !== (input.mode >>> 0) ||
        !Number.isInteger(input.flags) || input.flags < 0 || input.flags >= HEIGHT_LATCH ||
        Math.fround(input.orientationResponseMs) <= 0 || Math.abs(orientationLength - 1) > 0.01 ||
        ![...floats, ...effects].every((value) => Number.isFinite(Math.fround(value)))) return null;

    const slot = new DataView(memory.buffer, offset, size);
    if (reset) new Uint8Array(memory.buffer, offset, size).fill(0);
    const latch = slot.getUint32(OUTPUT_HEIGHT_LATCH, true) === 1 ? HEIGHT_LATCH : 0;
    slot.setUint32(0x94, input.mode, true);
    effects.forEach((value, index) => slot.setFloat32(0xbc + index * 4, value, true));
    slot.setUint32(0xf0, ABI_VERSION, true);
    slot.setUint32(0xf4, input.nowMs >>> 0, true);
    slot.setUint32(0xf8, input.flags | latch, true);
    floats.forEach((value, index) => slot.setFloat32(0xfc + index * 4, value, true));
    for (let word = OUTPUT_POSITION; word <= OUTPUT_FOV; word += 4) slot.setFloat32(word, NaN, true);
    if (run() !== 0) return null;

    const result = new DataView(memory.buffer, offset, size);
    const f32 = (addr: number) => result.getFloat32(addr, true);
    const position = { x: f32(OUTPUT_POSITION), y: f32(OUTPUT_POSITION + 4), z: f32(OUTPUT_POSITION + 8) };
    const rotation = Array.from({ length: 9 }, (_, index) => f32(OUTPUT_BASIS + index * 4));
    const fovDeg = f32(OUTPUT_FOV);
    if (result.getUint32(0x90, true) !== 1 || result.getUint32(OUTPUT_HEIGHT_LATCH, true) > 1 ||
        ![position.x, position.y, position.z, ...rotation, fovDeg].every(Number.isFinite) ||
        fovDeg <= 0 || fovDeg >= 180 || !validBasis(rotation)) return null;
    return { position, rotation, fovDeg };
  };
}

export class DriveCameraWriter {
  private load: "idle" | "loading" | "ready" | "failed" = "idle";
  private kernel: ReturnType<typeof bindDriveCamera> | null = null;
  private resetPending = true;
  private applied = 0;
  private rejected = 0;
  private terrainRejected = 0;

  prepare() {
    if (this.load === "ready" || this.load === "loading") return;
    this.load = "loading";
    void import("./gf3044-drive-camera-browser").then(({ loadDriveCamera }) => loadDriveCamera()).then(
      (kernel) => { this.kernel = kernel; this.load = "ready"; },
      () => { this.load = "failed"; },
    );
  }

  reset() {
    this.resetPending = true;
  }

  stats() {
    return { load: this.load, applied: this.applied, rejected: this.rejected, terrainRejected: this.terrainRejected };
  }

  step(state: VehicleState, body: Quat, grade: RouteGradeSample, probeFloor: FloorHeightProbe | null) {
    if (!this.kernel) return null;
    const velocity = state.velocity;
    if (velocity) {
      try {
        // The Web host supplies the ordinary, non-wide branch and neutral
        // scene effects until the actual Drive scene decisions are traced.
        const result = this.kernel({
          nowMs: Math.round(state.time * 1000), mode: 0, flags: 0,
          orientationResponseMs: 400,
          anchor: [state.x, -state.z, state.y],
          targetOrientation: [body.w, body.x, -body.z, body.y],
          velocity: [velocity.x, -velocity.z, velocity.y],
          scale: [1, 1, 1], pitchEffect: 0, fovEffect: 0, heightEffect: 0,
        }, this.resetPending);
        if (result) {
          const pose = wasmCameraPose(result, state, grade);
          const floor = probeFloor?.(pose.positionX, state.y, pose.positionZ);
          const localFloor = probeFloor?.(pose.positionX, pose.positionY, pose.positionZ);
          const hasClearance = [floor, localFloor].every((height) =>
            height == null || pose.positionY >= height + FLOOR_CLEARANCE);
          if (hasClearance) {
            this.resetPending = false;
            this.applied++;
            return pose;
          }
          this.terrainRejected++;
        }
      } catch {
        this.kernel = null;
        this.load = "failed";
      }
    }
    this.reset();
    this.rejected++;
    return null;
  }
}
