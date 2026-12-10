/**
 * GF3044 boosterZone / boosterJumpZone / boosterDelivery / rail speed
 * multiplier adapter (native 0x952040 / 0xA3E680).
 *
 * The kernel is Node-safe (no Vite asset-URL or fetch imports). The browser loader in
 * gf3044-wasm-browser.ts installs the checked-in
 * experiments/gf3044-track-mechanics/gf3044-track-mechanics.wasm.
 *
 * Only the statically confirmed speed/state path is exposed:
 *   J -> 0xe, 1500 ms, 1.5x; B -> 0xd, 1500 ms, 1.5x;
 *   D -> 0xf, 3000 ms, 2.0x; rail -> 2.0x.
 * The jump vertical launch and rail min/max/accel/resist/gravity fields are
 * reported as unresolved status bits, never fabricated.
 */
import {
  STATE_SIZE,
  readState,
  writeState,
} from "../../experiments/gf3044-track-mechanics/layout.mjs";
import type { Vec3 } from "./original-kinematics";

export const GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED = 0x1;
export const GF3044_MECH_STATUS_RAIL_FIELDS_UNRESOLVED = 0x2;
export const GF3044_MECH_STATUS_PLAYER_PATH_UNVERIFIED = 0x4;
/**
 * The published sidecars label boost pads `surface=bcharge`. The static native
 * evidence only identifies the stroke `B` path, so the adapter records this
 * provisional name mapping instead of presenting it as verified.
 */
export const GF3044_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED = 0x8;

export const GF3044_MECH_EVENT_BOOST_ZONE = 0x1;
export const GF3044_MECH_EVENT_JUMP_ZONE = 0x2;
export const GF3044_MECH_EVENT_DELIVERY = 0x4;
export const GF3044_MECH_EVENT_RAIL = 0x8;
export const GF3044_MECH_EVENT_TIMER_EXPIRED = 0x10;

export interface Gf3044TrackMechanicsModule {
  memory: DataView;
  /** gf3044TrackMechanicsStep(ptr) -> event bits. */
  run: (ptr: number) => number;
  directionJump?: Gf3044DirectionJumpModule;
}

export interface Gf3044DirectionJumpModule {
  advanceCooldown: (remaining: number, dt: number) => number;
  assign: (native: Vec3, scaleFlag: boolean) => { velocity: Vec3; cooldown: number };
}

export function bindGf3044TrackMechanics(exports: WebAssembly.Exports): Gf3044TrackMechanicsModule {
  const {
    memory,
    gf3044TrackMechanicsStateSize: stateSize,
    gf3044TrackMechanicsStep: run,
    gf3044DirectionJumpCooldown: advanceCooldown,
    gf3044DirectionJumpAssign: assign,
  } = exports;
  if (!(memory instanceof WebAssembly.Memory) || typeof run !== "function" ||
      typeof stateSize !== "function" || stateSize() !== STATE_SIZE ||
      memory.buffer.byteLength < STATE_SIZE) {
    throw new Error("Invalid GF3044 track mechanics ABI");
  }
  const view = new DataView(memory.buffer);
  const module: Gf3044TrackMechanicsModule = { memory: view, run: run as (ptr: number) => number };
  const result = STATE_SIZE;
  if (typeof advanceCooldown === "function" && typeof assign === "function" &&
      view.byteLength >= result + 16) {
    module.directionJump = {
      advanceCooldown: advanceCooldown as Gf3044DirectionJumpModule["advanceCooldown"],
      assign(native, scaleFlag) {
        assign(result, native.x, native.y, native.z, Number(scaleFlag));
        return {
          velocity: {
            x: view.getFloat32(result, true),
            y: view.getFloat32(result + 4, true),
            z: view.getFloat32(result + 8, true),
          },
          cooldown: view.getFloat32(result + 12, true),
        };
      },
    };
  }
  return module;
}

let sharedMechanics: Gf3044TrackMechanicsModule | null = null;

export function setSharedGf3044TrackMechanics(
  module: Gf3044TrackMechanicsModule | null,
): void {
  sharedMechanics = module;
}

export function getSharedGf3044TrackMechanics(): Gf3044TrackMechanicsModule | null {
  return sharedMechanics;
}

export interface TrackMechanicsSample {
  strokeJ: boolean;
  strokeB: boolean;
  strokeD: boolean;
  strokeIndex: number;
  strokeFlagOk: boolean;
  rail: boolean;
  railDirectionOk: boolean;
}

export interface Gf3044TrackMechanicsState {
  stateByte: number;
  timerMs: number;
  multiplier: number;
  railActive: boolean;
}

export interface Gf3044TrackMechanicsInput extends TrackMechanicsSample {
  dt: number;
  nowMs: number;
  stateByte: number;
  timerMs: number;
  multiplier: number;
  railActive: boolean;
  speed: number;
}

export interface Gf3044TrackMechanicsResult {
  stateByte: number;
  timerMs: number;
  multiplier: number;
  railActive: boolean;
  effectiveSpeed: number;
  distance: number;
  event: number;
  timerExpired: boolean;
  status: number;
}

export function createGf3044TrackMechanicsState(): Gf3044TrackMechanicsState {
  return { stateByte: 0, timerMs: 0, multiplier: 1, railActive: false };
}

export function stepGf3044TrackMechanics(
  module: Gf3044TrackMechanicsModule,
  input: Gf3044TrackMechanicsInput,
): Gf3044TrackMechanicsResult {
  writeState(module.memory, {
    dt: input.dt,
    now_ms: input.nowMs,
    stroke_j: input.strokeJ ? 1 : 0,
    stroke_b: input.strokeB ? 1 : 0,
    stroke_d: input.strokeD ? 1 : 0,
    stroke_index: input.strokeIndex,
    stroke_flag_ok: input.strokeFlagOk ? 1 : 0,
    rail: input.rail ? 1 : 0,
    rail_direction_ok: input.railDirectionOk ? 1 : 0,
    state_byte: input.stateByte,
    timer_ms: input.timerMs,
    multiplier: input.multiplier,
    rail_active: input.railActive ? 1 : 0,
    speed: input.speed,
    effective_speed: 0,
    distance: 0,
    event: 0,
    timer_expired: 0,
    status: 0,
  });
  module.run(0);
  const out = readState(module.memory);
  return {
    stateByte: out.state_byte,
    timerMs: out.timer_ms,
    multiplier: out.multiplier,
    railActive: out.rail_active === 1,
    effectiveSpeed: out.effective_speed,
    distance: out.distance,
    event: out.event,
    timerExpired: out.timer_expired === 1,
    status: out.status,
  };
}

export { STATE_SIZE as GF3044_TRACK_MECHANICS_STATE_SIZE };
