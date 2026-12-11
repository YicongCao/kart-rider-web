/**
 * GF3044 0xA3C250 wall-collision-response WASM adapter.
 *
 * The kernel is free of Vite/fetch imports so Node tests can instantiate the
 * checked-in `experiments/gf3044-collision/gf3044-collision.wasm` bytes and
 * the browser loader installs the same module through the shared registry.
 *
 * Native field mapping (see wasm-src/gf3044_collision_abi.h):
 * - `pos_*` carries native kart +0xc0..c8. A34B40 integrates +0xb10 into
 *   this vector, so it is the world velocity; +0x90 is the world position.
 *   The race adapter passes the world velocity and applies the returned x/z.
 * - `vel_cc`/`vel_d0` are native +0xcc/+0xd0. They are returned for
 *   telemetry; the current TS body has no direct equivalent pair.
 * - `a44` is the body up axis, `a38` the body
 *   right axis and `a50` the body forward axis.
 * - `normal_*` is the triangle plane normal from 0x968AA0 result +0x0c
 *   (triangle record +0x28), supplied by the track collision mesh.
 *
 * Native 0xA3C250 never writes +0x90, so wall depth still comes from
 * TrackCollision.queryWall; the race uses the WASM horizontal velocity
 * response. The `?gf3044WasmCollision=1` switch is off by default.
 */
import {
  STATE_SIZE,
  readState,
  writeState,
} from "../../experiments/gf3044-collision/layout.mjs";

export const GF3044_COLLISION_WALL_THRESHOLD = Math.fround(0.65);
export const GF3044_COLLISION_PUSH_SCALE = Math.fround(0.7);
export const GF3044_COLLISION_TANGENT_DAMP = Math.fround(0.1);
export const GF3044_COLLISION_ASSIST_THRESHOLD = Math.fround(100);

export interface Gf3044CollisionModule {
  memory: DataView;
  /** gf3044A3C250Collision(ptr) -> collision flag. */
  run: (ptr: number) => number;
}

let sharedCollision: Gf3044CollisionModule | null = null;

export function setSharedGf3044Collision(
  module: Gf3044CollisionModule | null,
): void {
  sharedCollision = module;
}

export function getSharedGf3044Collision(): Gf3044CollisionModule | null {
  return sharedCollision;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface Gf3044CollisionInput {
  /** World velocity (native +0xc0..c8). */
  velocity: Vec3Like;
  /** Wall plane normal pointing toward the kart. */
  normal: Vec3Like;
  /** Body up direction (native +0xa44). */
  up: Vec3Like;
  /** Body right axis (native +0xa38). */
  right: Vec3Like;
  /** Body forward axis (native +0xa50). */
  forward: Vec3Like;
  /** Native +0xcc/+0xd0, carried for oracle parity. */
  velCc: number;
  velD0: number;
  dt: number;
  throttle: number;
  steer: number;
  steerInvert: boolean;
  assistEligible: boolean;
  driftInput: boolean;
  yawSteer: number;
  gaugeGate: boolean;
  gaugeScale: number;
  gauge: number;
  gaugeBalance: number;
  wallContact: boolean;
  gaugeActive: boolean;
  miniboostLatch: boolean;
  outEnabled: boolean;
  suppressEvent: boolean;
  /** Native +0xdb0. Wall-mesh contacts force the deep branch. */
  forcedDeep: boolean;
  timeMs: number;
  eventCooldownMs: number;
  wallCount: number;
}

export interface Gf3044CollisionResult {
  /** Native +0xc0..c8 after the response. */
  velocity: Vec3Like;
  velCc: number;
  velD0: number;
  penetration: number;
  collision: boolean;
  deepWall: boolean;
  shallowWall: boolean;
  outFlag: boolean;
  outDepth: number;
  eventCooldownMs: number;
  wallCount: number;
  gauge: number;
  gaugeBalance: number;
  wallContact: boolean;
  gaugeActive: boolean;
  miniboostLatch: boolean;
  yawSteer: number;
  assistFlag: boolean;
  assistStrength: number;
  status: number;
}

/**
 * Run one native wall response. The caller must pass a contact normal; this
 * is the pure response kernel, not the broad-phase query.
 */
export function stepGf3044Collision(
  module: Gf3044CollisionModule,
  input: Gf3044CollisionInput,
): Gf3044CollisionResult {
  const state = {
    dt: input.dt,
    pos_x: input.velocity.x,
    pos_y: input.velocity.y,
    pos_z: input.velocity.z,
    vel_cc: input.velCc,
    vel_d0: input.velD0,
    tri0_x: 0,
    tri0_y: 0,
    tri0_z: 0,
    tri1_x: 0,
    tri1_y: 0,
    tri1_z: 0,
    tri2_x: 0,
    tri2_y: 0,
    tri2_z: 0,
    normal_x: input.normal.x,
    normal_y: input.normal.y,
    normal_z: input.normal.z,
    centroid_x: input.normal.x,
    centroid_y: input.normal.y,
    centroid_z: input.normal.z,
    a44_x: input.up.x,
    a44_y: input.up.y,
    a44_z: input.up.z,
    a38_x: input.right.x,
    a38_y: input.right.y,
    a38_z: input.right.z,
    a50_x: input.forward.x,
    a50_y: input.forward.y,
    a50_z: input.forward.z,
    candidate_hit: 1,
    forced_deep: input.forcedDeep ? 1 : 0,
    out_enabled: input.outEnabled ? 1 : 0,
    suppress_event: input.suppressEvent ? 1 : 0,
    wall_threshold: GF3044_COLLISION_WALL_THRESHOLD,
    push_scale: GF3044_COLLISION_PUSH_SCALE,
    tangent_damp: GF3044_COLLISION_TANGENT_DAMP,
    penetration: 0,
    collision: 0,
    deep_wall: 0,
    shallow_wall: 0,
    out_flag: 0,
    out_depth: 0,
    time_ms: input.timeMs,
    event_cooldown_ms: input.eventCooldownMs,
    wall_count: input.wallCount,
    gauge_gate: input.gaugeGate ? 1 : 0,
    gauge_scale: input.gaugeScale,
    gauge: input.gauge,
    gauge_balance: input.gaugeBalance,
    wall_contact_flag: input.wallContact ? 1 : 0,
    gauge_active: input.gaugeActive ? 1 : 0,
    miniboost_latch: input.miniboostLatch ? 1 : 0,
    gauge_event: 0,
    throttle: input.throttle,
    steer_mag: input.steer,
    steer_invert: input.steerInvert ? 1 : 0,
    assist_eligible: input.assistEligible ? 1 : 0,
    drift_input: input.driftInput ? 1 : 0,
    yaw_steer: input.yawSteer,
    assist_flag: 0,
    assist_strength: 0,
    assist_position_threshold: GF3044_COLLISION_ASSIST_THRESHOLD,
    charge_flag: 0,
    charge_eligible: 0,
    charge_disabled: 0,
    balance_gate: 0,
    gauge_delta: 0,
    status: 0,
  };
  writeState(module.memory, state);
  module.run(0);
  const out = readState(module.memory);
  return {
    velocity: { x: out.pos_x, y: out.pos_y, z: out.pos_z },
    velCc: out.vel_cc,
    velD0: out.vel_d0,
    penetration: out.penetration,
    collision: out.collision === 1,
    deepWall: out.deep_wall === 1,
    shallowWall: out.shallow_wall === 1,
    outFlag: out.out_flag === 1,
    outDepth: out.out_depth,
    eventCooldownMs: out.event_cooldown_ms,
    wallCount: out.wall_count,
    gauge: out.gauge,
    gaugeBalance: out.gauge_balance,
    wallContact: out.wall_contact_flag === 1,
    gaugeActive: out.gauge_active === 1,
    miniboostLatch: out.miniboost_latch === 1,
    yawSteer: out.yaw_steer,
    assistFlag: out.assist_flag === 1,
    assistStrength: out.assist_strength,
    status: out.status,
  };
}

export { STATE_SIZE as GF3044_COLLISION_STATE_SIZE };

export function stepGf3044StaticWall(
  module: Gf3044CollisionModule,
  input: Pick<Gf3044CollisionInput, "velocity" | "normal" | "up" | "right" | "forward" | "dt">,
): Gf3044CollisionResult {
  return stepGf3044Collision(module, {
    ...input,
    velCc: 0,
    velD0: 0,
    throttle: 0,
    steer: 0,
    steerInvert: false,
    assistEligible: false,
    driftInput: false,
    yawSteer: 0,
    gaugeGate: false,
    gaugeScale: 1,
    gauge: 0,
    gaugeBalance: 0,
    wallContact: false,
    gaugeActive: false,
    miniboostLatch: false,
    outEnabled: false,
    suppressEvent: false,
    forcedDeep: true,
    timeMs: 0,
    eventCooldownMs: -1,
    wallCount: 0,
  });
}
