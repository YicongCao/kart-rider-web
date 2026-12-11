import { gf3044Export } from "./gf3044-core-io";
import type { BodyAxes, Quat, Vec3 } from "./original-kinematics";

type Triple = readonly [number, number, number];
type Basis = readonly [...Triple, ...Triple, ...Triple];

export interface NativeAttitudeState {
  position: Triple;
  basis: Basis;
  velocity: Triple;
  angularVelocity: Triple;
}

export interface NativeAttitudeInput extends NativeAttitudeState {
  force: Triple;
  torque: Triple;
  extraForce: Triple;
  inertia: Basis;
  mass: number;
  dt: number;
  surfaceTimer: number;
  modelScale: Triple;
  supportNormal: Triple;
  cachedRight: Triple;
  flags: number;
  contactMask: number;
  vehicleMode: number;
  surfaceMode: number;
}

export function bindNativeAttitude(exports: WebAssembly.Exports) {
  const memory = exports.memory;
  const size = gf3044Export(exports, "gf3044NativeAttitudeSize")();
  const version = gf3044Export(exports, "gf3044NativeAttitudeVersion")();
  const offset = gf3044Export(exports, "gf3044NativeAttitudeOffset")();
  const run = gf3044Export(exports, "gf3044NativeAttitudeStep");
  if (!(memory instanceof WebAssembly.Memory) || version !== 1 || size !== 208 ||
      offset <= 0 || offset % 4 !== 0 || offset > memory.buffer.byteLength - size) {
    throw new Error("Invalid GF3044 native attitude ABI");
  }
  const slot = new DataView(memory.buffer, offset, size);
  return (input: NativeAttitudeInput, stages: 1 | 2 | 3 = 3) => {
    const floats = [
      ...input.position, ...input.basis, ...input.velocity, ...input.angularVelocity,
      ...input.force, ...input.torque, ...input.extraForce, ...input.inertia,
      input.mass, input.dt, input.surfaceTimer, ...input.modelScale, ...input.supportNormal, ...input.cachedRight,
    ];
    floats.forEach((value, index) => slot.setFloat32(index * 4, value, true));
    [input.flags, input.contactMask, input.vehicleMode, input.surfaceMode].forEach((value, index) => {
      slot.setUint32(192 + index * 4, value, true);
    });
    const status = run(stages);
    const read = (index: number) => slot.getFloat32(index * 4, true);
    const vector = (index: number): Triple => [read(index), read(index + 1), read(index + 2)];
    const state: NativeAttitudeState = {
      position: vector(0), basis: [...vector(3), ...vector(6), ...vector(9)],
      velocity: vector(12), angularVelocity: vector(15),
    };
    return { status, state };
  };
}

type NativeStep = ReturnType<typeof bindNativeAttitude>;

interface HostAttitudeInput {
  position: Vec3;
  axes: BodyAxes;
  velocity: Vec3;
  angularVelocity: Vec3;
  force: Vec3;
  torque: Vec3;
  mass: number;
  inverseInertia: number;
  dt: number;
  groundNormal: Vec3;
  grounded: boolean;
  contactMask: number;
}

const native = ({ x, y, z }: Vec3): Triple => [x, -z, y];
const ZERO: Triple = [0, 0, 0];

/** Convert the native body basis into the Web body basis (right/up/forward). */
export function nativeAttitudePose(state: NativeAttitudeState) {
  const m = state.basis;
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[2], -m[1], m[6], m[8], -m[7], -m[3], -m[5], m[4]];
  const determinant = a*(e*i-f*h) - b*(d*i-f*g) + c*(d*h-e*g);
  if (Math.abs(determinant - 1) > 1e-4) return null;
  const squares = [1 + a-e-i, 1 + e-a-i, 1 + i-a-e, 1 + a+e+i];
  const largest = squares.indexOf(Math.max(...squares));
  const quaternions: Quat[] = [
    { x: squares[0], y: b+d, z: c+g, w: h-f },
    { x: b+d, y: squares[1], z: f+h, w: c-g },
    { x: c+g, y: f+h, z: squares[2], w: d-b },
    { x: h-f, y: c-g, z: d-b, w: squares[3] },
  ];
  const { x, y, z, w } = quaternions[largest];
  const norm = Math.hypot(x, y, z, w);
  if (!Number.isFinite(norm) || norm === 0) return null;
  const vector = ([x, y, z]: Triple): Vec3 => ({ x, y: z, z: -y });
  return {
    position: vector(state.position), velocity: vector(state.velocity), angularVelocity: vector(state.angularVelocity),
    orientation: { x: x/norm, y: y/norm, z: z/norm, w: w/norm },
  };
}

export class NativeAttitudeRuntime {
  private kernel: NativeStep | null = null;
  private load: "idle" | "loading" | "ready" | "failed" = "idle";
  private calls = 0;
  private executed = 0;
  private rejected = 0;
  private groundedSteps = 0;
  private twoMsSteps = 0;
  private last: NativeAttitudeState | null = null;
  private wasGrounded: boolean | null = null;
  private applied = 0;
  private appliedAirborne = 0;

  constructor(private readonly mode: "compute-only" | "writer") {}

  prepare() {
    if (this.load !== "idle") return;
    this.load = "loading";
    void import("./gf3044-native-attitude-browser").then(({ loadNativeAttitude }) => loadNativeAttitude()).then(
      (kernel) => { this.kernel = kernel; this.load = "ready"; },
      () => { this.load = "failed"; },
    );
  }

  reset() {
    this.calls = this.executed = this.rejected = this.groundedSteps = this.twoMsSteps = 0;
    this.last = null;
    this.wasGrounded = null;
    this.applied = this.appliedAirborne = 0;
  }

  stats() {
    return {
      mode: this.mode, load: this.load, calls: this.calls, executed: this.executed,
      rejected: this.rejected, groundedSteps: this.groundedSteps, twoMsSteps: this.twoMsSteps,
      last: this.last, ...(this.writing ? { applied: this.applied, appliedAirborne: this.appliedAirborne } : {}),
    };
  }

  get writing() { return this.mode === "writer"; }

  get ready() { return this.kernel !== null; }

  step(input: HostAttitudeInput) {
    if (!this.kernel) return;
    const right = native(input.axes.right);
    const back = native({ x: -input.axes.forward.x, y: -input.axes.forward.y, z: -input.axes.forward.z });
    const up = native(input.axes.up);
    const inertia = input.inverseInertia;
    const priorGrounded = this.wasGrounded ?? input.grounded;
    this.wasGrounded = input.grounded;
    this.calls++;
    try {
      const { status, state } = this.kernel({
        position: native(input.position),
        basis: [right[0], back[0], up[0], right[1], back[1], up[1], right[2], back[2], up[2]],
        velocity: native(input.velocity), angularVelocity: native(input.angularVelocity),
        force: native(input.force), torque: native(input.torque), extraForce: ZERO,
        inertia: [inertia, 0, 0, 0, inertia, 0, 0, 0, inertia], mass: input.mass, dt: input.dt,
        surfaceTimer: 0, modelScale: [1, 1, 1], supportNormal: native(input.groundNormal), cachedRight: right,
        flags: Number(input.grounded) | (Number(priorGrounded) << 1), contactMask: input.contactMask,
        vehicleMode: 0, surfaceMode: 0,
      });
      if (status !== 0 || ![...state.position, ...state.basis, ...state.velocity, ...state.angularVelocity].every(Number.isFinite)) {
        this.rejected++;
        return;
      }
      this.executed++;
      this.groundedSteps += Number(input.grounded);
      this.twoMsSteps += Number(input.dt === 0.002);
      this.last = state;
      if (this.writing) {
        const pose = nativeAttitudePose(state);
        if (pose) {
          this.applied++;
          this.appliedAirborne += Number(!input.grounded);
          return pose;
        }
        this.rejected++;
      }
    } catch {
      this.rejected++;
      this.kernel = null;
      this.load = "failed";
    }
  }
}
