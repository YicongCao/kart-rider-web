import { staticRoadIssue, type AL, type DrivingInputAccumulator, type Vector3 } from "@kartsim/physics";
import type { BoostKind } from "./vehicle";

// KartSim 6c631c8c, speed race. The world owns track, kart and channel identity.
// 8-byte header, 288 two-bit number tags, compact values, then the last road.
export const KARTSIM_CHECKPOINT_BYTES = 1024;
const magic = 0x0153434b; // KCS, version 1
const headerBytes = 8;
const dataStart = headerBytes + 72;
const boosts: BoostKind[] = ["none", "start", "drift", "nitro"];
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

interface HostState {
  startBoostConsumed: boolean;
  boostHeld: boolean;
  clockMs: number;
  elapsedMs: number;
  currentBoost: BoostKind;
  lastBoost: BoostKind;
  boostStartedMs: number;
  boosts: number;
  miniBoosts: number;
  impactSpeed: number;
  progress: number;
  lapProgress: number;
  lap: number;
  lateralOffset: number;
}

// The generated declarations infer undefined from the wheel initializer.
// A ray hit actually supplies the descriptor of the last contacted triangle.
interface RoadContact {
  roadDescriptor?: { road: {
    name: string;
    text: string;
    children: unknown[];
    attributes: { name: string; value: string }[];
  } };
  railContactDescriptor?: unknown;
}

function check(valid: boolean) {
  if (!valid) throw new Error("Invalid KartSim checkpoint");
}

function checksum(bytes: Uint8Array) {
  let hash = 0x811c9dc5;
  for (let i = headerBytes; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  return hash >>> 0;
}

// Most AL quantities are 0, 1 or exactly representable in f32. Positions,
// velocities supplied by the world, fractional clocks and -0 must round-trip.
class Cursor {
  private index = 0;
  private offset = dataStart;
  readonly view: DataView;

  constructor(readonly bytes: Uint8Array, readonly mode: "write" | "check" | "restore") {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  number(value: number): number {
    const tagByte = headerBytes + (this.index >> 2);
    const shift = (this.index & 3) * 2;
    this.index++;
    check(tagByte < dataStart);
    if (this.mode === "write") {
      check(Number.isFinite(value));
      if (Object.is(value, 0)) return value;
      if (value === 1) {
        this.bytes[tagByte] |= 1 << shift;
      } else if (Math.fround(value) === value) {
        this.bytes[tagByte] |= 2 << shift;
        this.view.setFloat32(this.offset, value, true);
        this.offset += 4;
      } else {
        this.bytes[tagByte] |= 3 << shift;
        this.view.setFloat64(this.offset, value, true);
        this.offset += 8;
      }
      return value;
    }
    const tag = (this.bytes[tagByte] >> shift) & 3;
    if (tag < 2) return tag;
    const result = tag === 2 ? this.view.getFloat32(this.offset, true) : this.view.getFloat64(this.offset, true);
    this.offset += tag === 2 ? 4 : 8;
    check(Number.isFinite(result) && !Object.is(result, 0) && result !== 1);
    check(tag === 2 || Math.fround(result) !== result);
    return result;
  }

  integer(value: number, min = 0, max = 0xffffffff) {
    const result = this.number(value);
    check(Number.isInteger(result) && !Object.is(result, -0) && result >= min && result <= max);
    return result;
  }

  integers<K extends string>(object: Record<K, number>, keys: readonly K[], min: number, max: number) {
    for (const key of keys) {
      const value = this.integer(object[key], min, max);
      if (this.mode === "restore") object[key] = value;
    }
  }

  numbers<K extends string>(object: Record<K, number>, keys: readonly K[]) {
    for (const key of keys) {
      const value = this.number(object[key]);
      if (this.mode === "restore") object[key] = value;
    }
  }

  flags<K extends string>(object: Record<K, boolean>, keys: readonly K[]) {
    for (const key of keys) {
      const value = this.integer(Number(object[key]), 0, 1);
      if (this.mode === "restore") object[key] = !!value;
    }
  }

  vector(vector: Vector3) {
    this.numbers(vector, ["x", "y", "z"]);
  }

  array(values: number[] | Float64Array) {
    for (let i = 0; i < values.length; i++) {
      const value = this.number(values[i]);
      if (this.mode === "restore") values[i] = value;
    }
  }

  // AL reads the previous surface before probing again. Recasting after a
  // pair collision can select a different triangle. Never mutate the shared hit.
  road(wheels: RoadContact) {
    const offset = this.offset;
    if (this.mode === "write") {
      const road = wheels.roadDescriptor?.road;
      check(!wheels.railContactDescriptor && offset + 2 <= this.bytes.length);
      if (!road) return;
      const [attribute] = road.attributes;
      check(road.attributes.length <= 1 && !staticRoadIssue(wheels.roadDescriptor));
      this.bytes[offset] = 1;
      if (attribute) {
        check(attribute.name === "surface" || attribute.name === "dust");
        const value = encoder.encode(attribute.value);
        check(value.length <= 96 && offset + 2 + value.length <= this.bytes.length);
        this.bytes[offset] = attribute.name === "surface" ? 2 : 3;
        this.bytes[offset + 1] = value.length;
        this.bytes.set(value, offset + 2);
      }
      return;
    }
    const kind = this.bytes[offset];
    const length = this.bytes[offset + 1];
    const end = offset + 2 + length;
    check(kind <= 3 && length <= 96 && end <= this.bytes.length && (kind >= 2 || length === 0));
    const attributes = kind < 2 ? [] : [{
      name: kind === 2 ? "surface" : "dust",
      value: decoder.decode(this.bytes.subarray(offset + 2, end)),
    }];
    const descriptor = kind ? { road: { name: "road", text: "", children: [], attributes } } : undefined;
    if (descriptor) check(!staticRoadIssue(descriptor));
    if (this.mode === "check") {
      for (let i = this.index; i < (dataStart - headerBytes) * 4; i++) {
        check(((this.bytes[headerBytes + (i >> 2)] >> ((i & 3) * 2)) & 3) === 0);
      }
      for (let i = end; i < this.bytes.length; i++) check(this.bytes[i] === 0);
    } else {
      wheels.roadDescriptor = descriptor;
      wheels.railContactDescriptor = undefined;
    }
  }
}

function transfer(cursor: Cursor, physics: AL, input: DrivingInputAccumulator, host: HostState) {
  const { body, runtime, state, wheels } = physics;
  const restore = cursor.mode === "restore";
  cursor.flags(host, ["startBoostConsumed", "boostHeld"]);
  const clockMs = cursor.number(host.clockMs);
  check(clockMs >= 0 && clockMs <= Number.MAX_SAFE_INTEGER);
  if (restore) host.clockMs = clockMs;
  cursor.integers(host, ["elapsedMs", "boostStartedMs", "boosts", "miniBoosts"], 0, Number.MAX_SAFE_INTEGER);
  cursor.numbers(host, ["impactSpeed", "progress", "lapProgress", "lap", "lateralOffset"]);
  const current = cursor.integer(boosts.indexOf(host.currentBoost), 0, boosts.length - 1);
  const last = cursor.integer(boosts.indexOf(host.lastBoost), 0, boosts.length - 1);
  if (restore) {
    host.currentBoost = boosts[current];
    host.lastBoost = boosts[last];
  }

  cursor.flags(input, ["leftHeld", "rightHeld", "rawDriftHeld", "derivedDriftHeld", "driftStartedThisHold",
    "swapForwardReverse", "invertSteering", "forwardBatchGate", "forwardBatchDown", "driftReleaseMarker"]);
  cursor.integers(input, ["forwardSource", "reverseSource"], 0, 1);
  cursor.integers(input, ["rawSteer"], -1, 1);
  cursor.integers(input, ["actionMarkerWord"], 0, 255);
  cursor.integers(input, ["driftPressCount"], 0, 65535);
  for (const key of ["position", "linearVelocity", "angularVelocity", "right", "forward", "up"] as const) {
    cursor.vector(body[key]);
  }
  cursor.flags(state, ["drifting"]);
  cursor.integers(state, ["driftDirection"], -1, 1);
  cursor.numbers(state, ["driftTime", "boostTime", "motorcyclePresentation", "trackProgress"]);
  cursor.integers(state, ["nitro"], 0, runtime.speedSlots.length);
  cursor.flags(wheels, ["grounded", "obstacleRayHit"]);
  for (let i = 0; i < 4; i++) {
    const hit = cursor.integer(Number(wheels.hit[i]), 0, 1);
    if (restore) wheels.hit[i] = !!hit;
    cursor.vector(wheels.normals[i]);
  }
  cursor.array(wheels.compression);
  cursor.array(wheels.compressionDelta);
  cursor.vector(wheels.averageNormal);
  cursor.vector(wheels.surfaceVelocity);
  cursor.vector(wheels.auxiliaryDirection);

  // Runtime accessors backed by these two arrays include the short-drift
  // tail, timers, crash and booster counts, gauge owners and reset requests.
  check(runtime.numbers.length === 90 && runtime.flags.length === 34);
  check(!runtime.teamGaugeQueue.length && !runtime.railConfig && !runtime.railFrame);
  cursor.array(runtime.numbers);
  for (let i = 0; i < runtime.flags.length; i++) {
    const flag = cursor.integer(runtime.flags[i], 0, 1);
    if (restore) runtime.flags[i] = flag;
  }
  cursor.flags(runtime, ["automaticResetInteractionActive"]);
  for (const key of ["gravity", "specialNormal", "stagedExternalForce", "stagedExternalTorque",
    "integrationExtraForce", "visualScaleA", "eventScalePrimary", "eventScaleSecondary",
    "eventScaleTarget", "eventScaleStart"] as const) {
    cursor.vector(runtime[key]);
  }
  for (const key of ["tachometerNormalBoosterDuration", "visualScaleTransitionAnchorMs"] as const) {
    const value = cursor.integer(runtime[key] ?? -1, -1);
    if (restore) runtime[key] = value === -1 ? undefined : value;
  }
  // AL takes this snapshot before updating its dual booster state.
  const animated = cursor.integer(Number(runtime.animationInput !== undefined), 0, 1);
  if (animated) {
    const keys = ["physicsState", "displaySpeedKmh", "dualMode", "dualBoosterState", "dualReadyRemainingMs"] as const;
    const frame = (cursor.mode === "write" ? runtime.animationInput : {}) as Record<typeof keys[number], number>;
    cursor.numbers(frame, keys);
    if (restore) runtime.animationInput = frame;
  } else if (restore) {
    runtime.animationInput = undefined;
  }
  const capacity = cursor.integer(runtime.speedSlots.length, 0, 8);
  check(capacity === runtime.speedSlots.length && capacity === runtime.speedSlotDisabled.length);
  for (let i = 0; i < capacity; i++) {
    const slot = cursor.number(runtime.speedSlots[i]);
    const disabled = cursor.integer(Number(runtime.speedSlotDisabled[i]), 0, 1);
    check(slot === -1 || slot === 6 || slot === 14);
    if (restore) {
      runtime.speedSlots[i] = slot;
      runtime.speedSlotDisabled[i] = !!disabled;
    }
  }
  cursor.road(wheels);
}

export function writeKartSimCheckpoint(physics: AL, input: DrivingInputAccumulator, host: HostState) {
  const bytes = new Uint8Array(KARTSIM_CHECKPOINT_BYTES);
  const cursor = new Cursor(bytes, "write");
  transfer(cursor, physics, input, host);
  cursor.view.setUint32(0, magic, true);
  cursor.view.setUint32(4, checksum(bytes), true);
  return bytes;
}

export function readKartSimCheckpoint(bytes: Uint8Array, physics: AL, input: DrivingInputAccumulator, host: HostState) {
  check(bytes instanceof Uint8Array && bytes.length === KARTSIM_CHECKPOINT_BYTES);
  const cursor = new Cursor(bytes, "check");
  check(cursor.view.getUint32(0, true) === magic && cursor.view.getUint32(4, true) === checksum(bytes));
  // Validate the complete packet before writing into the live AL instance.
  transfer(cursor, physics, input, host);
  transfer(new Cursor(bytes, "restore"), physics, input, host);
  input.snapshot();
  // The adapter constructs AL with rhythm checks disabled. lastMs is always
  // the truncated host time, including after settle/resetPose (no clock tick).
  physics.synchronizeClock(host.clockMs);
  physics.syncPresentationFields();
}
