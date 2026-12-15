// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/item-effects.ts
var ITEM_EFFECT_KINDS = Object.freeze([
  "spin",
  "trap",
  "launch",
  "reverse",
  "slow",
  "shrink",
  "barrier",
  "pull",
  "knockback",
  "hold"
]);
var ITEM_REVERSE_MODES = Object.freeze(
  ["steering", "forwardBack", "all"]
);
var HELD_KINDS = /* @__PURE__ */ new Set(["trap", "launch", "barrier", "hold"]);
var TIMED_KINDS = /* @__PURE__ */ new Set(["reverse", "slow", "shrink"]);
var ITEM_EFFECT_TUNING = Object.freeze({
  /**
   * Banana: yaw turns over the effect, with the rate falling linearly to zero.
   * 0: the kart only loses grip and speed here; the eight turns of the
   * original's 당함 are drawn by the hit's kart motion (item-kart-motion.ts).
   */
  spinTurns: 0,
  /** Banana: horizontal speed decay while the tires have no grip, per second. */
  spinSpeedDecayPerSecond: 1.5,
  /**
   * Water bubble: float height, rise time and bob. 0: the bubble model lifts
   * the drawn kart into itself (its firedkart, 2.2–3.65 m, item-kart-motion.ts).
   */
  trapFloatHeight: 0,
  trapRiseMs: 400,
  trapBobHeight: 0,
  trapBobPeriodMs: 1200,
  /** Escape mashing: each left/right press shortens the trap, never below the minimum. */
  escapePressMs: 120,
  escapeMinimumMs: 500,
  /** Blue shield (파란방패) after leaving a bubble; `EscapeAffect.life`. */
  escapeImmunityMs: 2e3,
  /** waterAngel fast escape (`EnchanterWaterEscape`): the bubble ends 500 ms after it formed. */
  quickTrapMs: 500,
  /**
   * Escape boost (UseExtendedAfterBooster / useExtendedAfterBoosterMore): a
   * forward press this long after a water bubble ends starts the drift instant
   * boost (ITEM_MODE.md C.5).
   */
  escapeBoostWindowMs: 1e3,
  /** Spring trap (弹性陷阱 forceZone): pushed back along the reverse heading, no control. */
  knockbackRestitution: 0.5,
  knockbackMinimumSpeed: 8,
  knockbackMaximumSpeed: 25,
  knockbackSpeedDecayPerSecond: 2,
  /**
   * Missile and mine: airborne arc with full rolls, then a stop until the
   * effect ends. 0: the kart is held where it was hit and the explosion's
   * firedkart throws the drawn kart (~11 m, three flips, item-kart-motion.ts).
   */
  launchHeight: 0,
  launchAirMs: 1e3,
  launchTurns: 0,
  /** UFO and thunderbolt scales (Appendix B). */
  slowDriveScale: 0.4,
  slowDragScale: 2,
  shrinkDriveScale: 0.5,
  shrinkPercent: 60,
  /** Magnet: horizontal velocity steered at the target and raised toward a cap. */
  pullMinimumSpeed: 30,
  pullAcceleration: 30,
  pullMaximumSpeed: 60,
  pullArrivalDistance: 6,
  /** Magnet: the kart turns to face the target (yaw rate per radian of error, and its cap). */
  pullTurnGain: 8,
  pullTurnMaximumRate: 3,
  /** Character hit motions: above 30 plays the strong crash clip, 15..30 the medium one. */
  launchImpactStrength: 40,
  barrierImpactStrength: 35,
  spinImpactStrength: 20,
  knockbackImpactStrength: 25,
  maximumDurationMs: 6e4,
  /** Unconsumed QTE presses beyond this many are dropped oldest first. */
  maximumDirectionPresses: 32
});
var f32 = Math.fround;
var MAGNET_STATE = 16;
var MAX_PENDING_EVENTS = 64;
var TAU = Math.PI * 2;
var copy = (vector4) => ({ x: vector4.x, y: vector4.y, z: vector4.z });
var zero = (vector4) => {
  vector4.x = 0;
  vector4.y = 0;
  vector4.z = 0;
};
function set(target, x, y, z) {
  target.x = f32(x);
  target.y = f32(y);
  target.z = f32(z);
}
var basisOf = (body) => ({
  right: copy(body.right),
  forward: copy(body.forward),
  up: copy(body.up)
});
function smoothstep(value) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}
function rolledBasis(basis, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const { right, up } = basis;
  return {
    right: {
      x: right.x * cos + up.x * sin,
      y: right.y * cos + up.y * sin,
      z: right.z * cos + up.z * sin
    },
    up: {
      x: up.x * cos - right.x * sin,
      y: up.y * cos - right.y * sin,
      z: up.z * cos - right.z * sin
    }
  };
}
function finiteOr(value, fallback) {
  return value !== void 0 && Number.isFinite(value) ? value : fallback;
}
var steeringMode = (mode) => mode === "steering" || mode === "all";
var forwardBackMode = (mode) => mode === "forwardBack" || mode === "all";
var VehicleItemEffects = class {
  vehicle;
  kinds = /* @__PURE__ */ new Set();
  effects = /* @__PURE__ */ new Map();
  clockMs = 0;
  escapeShieldEndMs = 0;
  /** Escape boost window end (physics clock); 0 when closed. */
  escapeBoostEndMs = 0;
  /** Arrow keys pressed while a hold lasts, for the talisman QTE. */
  directionPresses = [];
  pendingImpact;
  appliedDriveScale = 1;
  appliedDragScale = 1;
  events = [];
  /**
   * A crush (directional press) asked for a reset. Unlike the wall timers it
   * asks only once, so the race owner keeps it until no effect suppresses resets.
   */
  crushResetRequested = false;
  constructor(vehicle) {
    this.vehicle = vehicle;
  }
  /** Kinds that are currently running. The set is live; do not mutate it. */
  get active() {
    return this.kinds;
  }
  /** Trapped, or inside the blue-shield window after leaving a bubble. */
  get immune() {
    return this.kinds.has("trap") || this.clockMs < this.escapeShieldEndMs;
  }
  get escapeShieldRemainingMs() {
    return this.kinds.has("trap") ? 0 : Math.max(0, this.escapeShieldEndMs - this.clockMs);
  }
  /** Items cannot be used while trapped, launched, stopped or held. */
  get canUseItem() {
    return !this.heldEffect();
  }
  /** The body follows a kinematic path and the physics substep is skipped. */
  get holdsBody() {
    return !!this.heldEffect();
  }
  /** Drive and tire grip are suppressed while spinning or knocked back. */
  get suppressesDrive() {
    return this.kinds.has("spin") || this.kinds.has("knockback");
  }
  get suppressesAutomaticReset() {
    return this.suppressesDrive || !!this.heldEffect();
  }
  /** Left and right are swapped (devil, drrMine). */
  get steeringInverted() {
    return this.reverseActive(steeringMode);
  }
  /** Forward and back are swapped (newDevil, drrMine). */
  get forwardBackSwapped() {
    return this.reverseActive(forwardBackMode);
  }
  /** The keys a running reverse swaps, or undefined without one. */
  get reverseMode() {
    const steering = this.steeringInverted;
    const forwardBack = this.forwardBackSwapped;
    return steering && forwardBack ? "all" : steering ? "steering" : forwardBack ? "forwardBack" : void 0;
  }
  /** A forward press now starts the escape boost (a water bubble ended moments ago). */
  get escapeBoostReady() {
    return this.clockMs < this.escapeBoostEndMs && !this.heldEffect();
  }
  get escapeBoostRemainingMs() {
    return this.escapeBoostReady ? Math.max(0, this.escapeBoostEndMs - this.clockMs) : 0;
  }
  /**
   * Called on a forward press: true (and the window closes) when the press
   * should start the drift instant boost after an escape. The vehicle command
   * enters physics state 2 exactly like a forward press after a drift.
   */
  consumeEscapeBoost() {
    if (!this.escapeBoostReady || this.vehicle.runtime.fullPhysicsBypass) return false;
    this.escapeBoostEndMs = 0;
    return true;
  }
  /** Called by the directional press next to its automatic reset request. */
  requestCrushReset() {
    this.crushResetRequested = true;
  }
  consumeCrushReset() {
    const requested = this.crushResetRequested;
    this.crushResetRequested = false;
    return requested;
  }
  /**
   * A stable basis for the chase camera while the body spins or flips, so the
   * camera keeps looking down the road instead of turning with the kart.
   */
  get cameraBasis() {
    const launch = this.effects.get("launch");
    if (launch) return launch.basis;
    return this.effects.get("spin")?.basis;
  }
  remainingMs(kind) {
    const effect = this.effects.get(kind);
    return effect ? Math.max(0, effect.endMs - this.clockMs) : 0;
  }
  consumeEvents() {
    const events = this.events;
    this.events = [];
    return events;
  }
  /** Start an effect. Returns false when the kart cannot take it right now. */
  apply(kind, durationMs, options = {}) {
    if (!ITEM_EFFECT_KINDS.includes(kind)) throw new Error(`\u672A\u77E5\u7684\u9053\u5177\u6548\u679C ${String(kind)}\u3002`);
    if (options.mode !== void 0 && !ITEM_REVERSE_MODES.includes(options.mode))
      throw new Error(`\u672A\u77E5\u7684\u53CD\u5411\u65B9\u5F0F ${String(options.mode)}\u3002`);
    if (!Number.isFinite(durationMs) || durationMs <= 0) return false;
    let duration = Math.min(Math.trunc(durationMs), ITEM_EFFECT_TUNING.maximumDurationMs);
    if (kind === "trap" && options.quick) duration = Math.min(duration, ITEM_EFFECT_TUNING.quickTrapMs);
    const elapsed = Math.max(0, Math.trunc(finiteOr(options.elapsedMs, 0)));
    if (elapsed >= duration) return false;
    if (this.vehicle.runtime.fullPhysicsBypass) return false;
    if (kind !== "pull" && this.immune) return false;
    const startMs = this.clockMs - elapsed;
    const effect = this.createEffect(kind, startMs, startMs + duration, options);
    switch (kind) {
      case "trap":
      case "launch":
      case "barrier":
      case "hold":
        return this.startHeld(effect);
      case "spin":
        return this.startSpin(effect);
      case "knockback":
        return this.startKnockback(effect);
      case "pull":
        return this.startPull(effect);
      default:
        return this.startTimed(effect);
    }
  }
  /**
   * End one effect early (EMP removing a UFO, a booster replacing a magnet
   * pull). With a `source`, a reverse, slow or shrink loses only that cause and
   * keeps running while another one lasts; false when that source is not running.
   */
  end(kind, source) {
    const effect = this.effects.get(kind);
    if (!effect) return false;
    if (source !== void 0 && TIMED_KINDS.has(kind)) {
      const key = String(source);
      const running = effect.sources.get(key);
      if (!running || running.endMs <= this.clockMs) return false;
      effect.sources.delete(key);
      const remaining = [...effect.sources.values()].filter((item) => item.endMs > this.clockMs);
      if (remaining.length > 0) {
        effect.endMs = Math.max(...remaining.map((item) => item.endMs));
        return true;
      }
    }
    this.finish(kind, "cancelled");
    return true;
  }
  /** Whether `source` currently causes `kind` (reverse, slow, shrink). */
  hasSource(kind, source) {
    const running = this.effects.get(kind)?.sources.get(String(source));
    return running !== void 0 && running.endMs > this.clockMs;
  }
  /** A left or right press while trapped shortens the bubble. */
  escapePress() {
    const trap = this.effects.get("trap");
    if (!trap) return false;
    const minimumEnd = trap.startMs + ITEM_EFFECT_TUNING.escapeMinimumMs;
    trap.endMs = Math.max(minimumEnd, trap.endMs - ITEM_EFFECT_TUNING.escapePressMs);
    trap.escaped = true;
    return true;
  }
  /**
   * An arrow key pressed while a hold lasts (the talisman QTE). The presses
   * are queued for the item controller, which judges the sequence and calls
   * `escapeHold`; false (nothing queued) without a hold.
   */
  directionPress(direction) {
    if (!this.effects.has("hold")) return false;
    if (direction !== "left" && direction !== "right" && direction !== "up" && direction !== "down")
      return false;
    this.directionPresses.push({ direction, atMs: this.clockMs });
    if (this.directionPresses.length > ITEM_EFFECT_TUNING.maximumDirectionPresses)
      this.directionPresses.shift();
    return true;
  }
  consumeDirectionPresses() {
    const presses = this.directionPresses;
    this.directionPresses = [];
    return presses;
  }
  /**
   * End a hold early (the talisman QTE succeeded): it ends `delayMs` from now
   * (the original `EscapeAffect.life`, 500 ms, plays meanwhile), never later
   * than its own end, and reports `escaped`.
   */
  escapeHold(delayMs = 0) {
    const hold = this.effects.get("hold");
    if (!hold) return false;
    const delay = Math.max(0, Math.trunc(finiteOr(delayMs, 0)));
    hold.endMs = Math.min(hold.endMs, this.clockMs + delay);
    hold.escaped = true;
    if (hold.endMs <= this.clockMs) this.finish("hold", "escaped");
    return true;
  }
  /** End every effect and restore the kart (reset, warp, finish, dispose). */
  clear() {
    for (const kind of [...this.effects.keys()]) this.finish(kind, "cleared");
    this.escapeShieldEndMs = 0;
    this.escapeBoostEndMs = 0;
    this.directionPresses = [];
    this.pendingImpact = void 0;
    this.crushResetRequested = false;
  }
  /** Forget all effects after the physics runtime was rebuilt by a full reset. */
  resetState() {
    for (const kind of this.effects.keys())
      this.record({ kind, phase: "end", atMs: this.clockMs, reason: "cleared" });
    this.effects.clear();
    this.kinds.clear();
    this.escapeShieldEndMs = 0;
    this.escapeBoostEndMs = 0;
    this.directionPresses = [];
    this.pendingImpact = void 0;
    this.crushResetRequested = false;
    this.appliedDriveScale = 1;
    this.appliedDragScale = 1;
  }
  /** Advance timers while the whole vehicle is bypassed (checkpoint reset, giant freeze). */
  advanceWithoutPhysics(elapsedMs) {
    if (elapsedMs > 0) this.advance(elapsedMs);
  }
  /** Called at the start of every ordinary physics substep. */
  beginSubstep(seconds) {
    this.advance(sliceMilliseconds(seconds));
    this.applyPendingImpact();
    const spin = this.effects.get("spin");
    if (spin) this.applySpin(spin, seconds);
    const knockback = this.effects.get("knockback");
    if (knockback) this.applyKnockback(seconds);
    const pull = this.effects.get("pull");
    if (pull) this.applyPull(pull, seconds);
  }
  /** Replaces the physics substep while an effect holds the body. */
  stepHeldSlice(seconds) {
    const vehicle = this.vehicle;
    vehicle.updateStateTimer(seconds);
    vehicle.updateDriftLifecycleTimers(seconds);
    const sliceMs = sliceMilliseconds(seconds);
    this.advance(sliceMs);
    this.applyPendingImpact();
    zero(vehicle.scratch.force);
    zero(vehicle.scratch.torque);
    zero(vehicle.runtime.stagedExternalForce);
    zero(vehicle.runtime.stagedExternalTorque);
    const held = this.heldEffect();
    if (!held) return;
    const runtime = vehicle.runtime;
    runtime.localForwardSpeed = 0;
    runtime.localRightSpeed = 0;
    if (held.kind === "trap") this.holdTrapped(held, sliceMs);
    else if (held.kind === "launch") this.holdLaunched(held);
    else this.placeOnAnchor(held);
    const velocity = vehicle.body.linearVelocity;
    runtime.bodySpeed = f32(Math.hypot(velocity.x, velocity.y, velocity.z));
  }
  heldEffect() {
    return this.effects.get("trap") ?? this.effects.get("launch") ?? this.effects.get("barrier") ?? this.effects.get("hold");
  }
  reverseActive(axis) {
    const reverse = this.effects.get("reverse");
    if (!reverse) return false;
    for (const source of reverse.sources.values())
      if (axis(source.mode) && source.endMs > this.clockMs) return true;
    return false;
  }
  /** The escape boost is a property of the kart (both spellings, ITEM_MODE.md C.5). */
  get escapeBoostEnabled() {
    const tuning = this.vehicle.tuning;
    return !!tuning.useExtendedAfterBooster || !!tuning.useExtendedAfterBoosterMore;
  }
  createEffect(kind, startMs, endMs, options) {
    const tuning = ITEM_EFFECT_TUNING;
    const body = this.vehicle.body;
    const direction = options.direction === -1 ? -1 : options.direction === 1 ? 1 : kind === "spin" && this.vehicle.runtime.localRightSpeed < 0 ? -1 : 1;
    return {
      kind,
      startMs,
      endMs,
      direction,
      turns: Math.max(0, finiteOr(
        options.turns,
        kind === "launch" ? tuning.launchTurns : tuning.spinTurns
      )),
      height: Math.max(0, finiteOr(options.height, tuning.launchHeight)),
      airMs: Math.max(1, Math.min(
        endMs - startMs,
        Math.trunc(finiteOr(options.airMs, tuning.launchAirMs))
      )),
      escapeImmunityMs: Math.max(0, Math.trunc(finiteOr(
        options.escapeImmunityMs,
        kind === "hold" ? 0 : tuning.escapeImmunityMs
      ))),
      escaped: false,
      afterBoost: kind === "trap" && options.afterBoost !== false,
      anchor: copy(body.position),
      basis: basisOf(body),
      target: options.target,
      acceleration: Math.max(0, finiteOr(options.acceleration, tuning.pullAcceleration)),
      maximumSpeed: Math.max(0, finiteOr(options.maximumSpeed, tuning.pullMaximumSpeed)),
      ...options.speed !== void 0 && Number.isFinite(options.speed) ? { speed: Math.max(0, options.speed) } : {},
      sources: TIMED_KINDS.has(kind) ? /* @__PURE__ */ new Map([[String(options.source ?? ""), { endMs, mode: options.mode ?? "steering" }]]) : /* @__PURE__ */ new Map()
    };
  }
  begin(effect) {
    this.effects.set(effect.kind, effect);
    this.kinds.add(effect.kind);
    this.record({ kind: effect.kind, phase: "start", atMs: this.clockMs });
  }
  record(event) {
    this.events.push(event);
    if (this.events.length > MAX_PENDING_EVENTS) this.events.shift();
  }
  /** A hostile hit cancels drift, boosters, a running magnet pull and an escape boost window. */
  interrupt() {
    const vehicle = this.vehicle;
    vehicle.hardCancelControls();
    const runtime = vehicle.runtime;
    if (runtime.physicsState >= 1 && runtime.physicsState <= 11) {
      runtime.physicsState = 0;
      runtime.stateRemainingMs = 0;
      vehicle.state.boostTime = 0;
    }
    if (this.effects.has("pull")) this.finish("pull", "cancelled");
    this.escapeBoostEndMs = 0;
  }
  /** End the sliding effects (spin, knockback) a new hit replaces. */
  replaceSliding() {
    for (const kind of ["spin", "knockback"])
      if (this.effects.has(kind)) this.finish(kind, "replaced");
  }
  startHeld(effect) {
    const previous = this.heldEffect();
    if (previous) {
      if (previous.kind === "trap" || effect.kind === "barrier") return false;
      if (effect.kind === "hold" && previous.kind === "launch") return false;
      if (effect.kind === "hold" && previous.kind === "hold") {
        previous.endMs = Math.max(previous.endMs, effect.endMs);
        previous.escapeImmunityMs = Math.max(previous.escapeImmunityMs, effect.escapeImmunityMs);
        previous.escaped = false;
        return true;
      }
      effect.anchor = copy(previous.anchor);
      effect.basis = basisOf(previous.basis);
      this.finish(previous.kind, "replaced");
    }
    this.interrupt();
    this.replaceSliding();
    this.begin(effect);
    if (effect.kind === "launch")
      this.pendingImpact = { strength: ITEM_EFFECT_TUNING.launchImpactStrength, audio: false };
    else if (effect.kind === "barrier")
      this.pendingImpact = { strength: ITEM_EFFECT_TUNING.barrierImpactStrength, audio: true };
    return true;
  }
  startSpin(effect) {
    if (this.heldEffect()) return false;
    this.interrupt();
    this.replaceSliding();
    this.begin(effect);
    this.pendingImpact = { strength: ITEM_EFFECT_TUNING.spinImpactStrength, audio: false };
    return true;
  }
  /**
   * Spring trap: the horizontal velocity turns to the reverse heading (half the
   * forward speed, within the minimum and maximum, or `speed`); drive and tire
   * grip stay off and the speed bleeds away until the effect ends. Collisions
   * keep running, so the kart cannot be pushed through a wall.
   */
  startKnockback(effect) {
    if (this.heldEffect()) return false;
    this.interrupt();
    this.replaceSliding();
    this.begin(effect);
    const tuning = ITEM_EFFECT_TUNING;
    const { forward, linearVelocity: velocity } = this.vehicle.body;
    const length7 = Math.hypot(forward.x, forward.z);
    const headingX = length7 > 1e-6 ? forward.x / length7 : 0;
    const headingZ = length7 > 1e-6 ? forward.z / length7 : 1;
    const forwardSpeed = velocity.x * headingX + velocity.z * headingZ;
    const speed2 = effect.speed ?? Math.min(
      tuning.knockbackMaximumSpeed,
      Math.max(tuning.knockbackMinimumSpeed, Math.abs(forwardSpeed) * tuning.knockbackRestitution)
    );
    velocity.x = f32(-headingX * speed2);
    velocity.z = f32(-headingZ * speed2);
    this.setYawRate(0);
    this.pendingImpact = { strength: tuning.knockbackImpactStrength, audio: false };
    return true;
  }
  startPull(effect) {
    if (!effect.target) throw new Error("\u78C1\u94C1\u7275\u5F15\u7F3A\u5C11\u76EE\u6807\u4F4D\u7F6E\u3002");
    if (!this.canUseItem) return false;
    if (this.effects.has("pull")) this.finish("pull", "replaced");
    this.begin(effect);
    const runtime = this.vehicle.runtime;
    runtime.physicsState = MAGNET_STATE;
    runtime.stateRemainingMs = Math.max(1, Math.ceil(effect.endMs - this.clockMs));
    this.vehicle.state.boostTime = 0;
    return true;
  }
  startTimed(effect) {
    const current = this.effects.get(effect.kind);
    if (current) {
      for (const [key, source] of effect.sources) {
        const running = current.sources.get(key);
        current.sources.set(key, running && running.endMs > this.clockMs ? {
          endMs: Math.max(running.endMs, source.endMs),
          mode: running.mode === source.mode ? source.mode : "all"
        } : source);
      }
      current.endMs = Math.max(current.endMs, effect.endMs);
      return true;
    }
    this.begin(effect);
    if (effect.kind === "shrink") this.vehicle.triggerEventScale(ITEM_EFFECT_TUNING.shrinkPercent);
    this.refreshScales();
    return true;
  }
  advance(milliseconds) {
    this.clockMs += milliseconds;
    for (const effect of [...this.effects.values()]) {
      if (this.clockMs >= effect.endMs)
        this.finish(effect.kind, effect.escaped ? "escaped" : "expired");
    }
  }
  finish(kind, reason) {
    const effect = this.effects.get(kind);
    if (!effect) return;
    this.effects.delete(kind);
    this.kinds.delete(kind);
    this.record({ kind, phase: "end", atMs: this.clockMs, reason });
    const vehicle = this.vehicle;
    const body = vehicle.body;
    if (HELD_KINDS.has(kind) && reason !== "replaced") {
      zero(body.linearVelocity);
      zero(body.angularVelocity);
      if (kind !== "trap") this.placeOnAnchor(effect);
      const released = reason === "expired" || reason === "escaped";
      if ((kind === "trap" || kind === "hold") && released && effect.escapeImmunityMs > 0)
        this.escapeShieldEndMs = Math.max(
          this.escapeShieldEndMs,
          effect.endMs + effect.escapeImmunityMs
        );
      if (kind === "trap" && released && effect.afterBoost && this.escapeBoostEnabled)
        this.escapeBoostEndMs = effect.endMs + ITEM_EFFECT_TUNING.escapeBoostWindowMs;
    }
    if (kind === "hold") this.directionPresses = [];
    if (kind === "pull" && vehicle.runtime.physicsState === MAGNET_STATE) {
      vehicle.runtime.physicsState = 0;
      vehicle.runtime.stateRemainingMs = 0;
      vehicle.state.boostTime = 0;
    }
    if (kind === "shrink") vehicle.triggerEventScale(100);
    if (kind === "slow" || kind === "shrink") this.refreshScales();
  }
  refreshScales() {
    const tuning = ITEM_EFFECT_TUNING;
    const drive = (this.kinds.has("slow") ? tuning.slowDriveScale : 1) * (this.kinds.has("shrink") ? tuning.shrinkDriveScale : 1);
    const drag = this.kinds.has("slow") ? tuning.slowDragScale : 1;
    if (drive === this.appliedDriveScale && drag === this.appliedDragScale) return;
    this.appliedDriveScale = drive;
    this.appliedDragScale = drag;
    this.vehicle.setRuntimeScales({ drive, drag });
  }
  applyPendingImpact() {
    const impact = this.pendingImpact;
    if (!impact) return;
    this.pendingImpact = void 0;
    const runtime = this.vehicle.runtime;
    runtime.collisionMotionHit = true;
    runtime.collisionMotionStrength = Math.max(runtime.collisionMotionStrength, impact.strength);
    if (impact.audio)
      runtime.collisionAudioStrength = Math.max(runtime.collisionAudioStrength, impact.strength);
  }
  /** Banana: yaw about the kart's up axis with a falling rate, and bleed off speed. */
  applySpin(spin, seconds) {
    const body = this.vehicle.body;
    const durationMs = spin.endMs - spin.startMs;
    const progress = Math.min(1, Math.max(0, (this.clockMs - spin.startMs) / durationMs));
    const initialRate = 2 * TAU * spin.turns / (durationMs / 1e3);
    this.setYawRate(spin.direction * initialRate * (1 - progress));
    const decay = Math.exp(-ITEM_EFFECT_TUNING.spinSpeedDecayPerSecond * seconds);
    body.linearVelocity.x = f32(body.linearVelocity.x * decay);
    body.linearVelocity.z = f32(body.linearVelocity.z * decay);
  }
  /** Spring trap: the push-back bleeds off; the heading stays put. */
  applyKnockback(seconds) {
    const velocity = this.vehicle.body.linearVelocity;
    const decay = Math.exp(-ITEM_EFFECT_TUNING.knockbackSpeedDecayPerSecond * seconds);
    velocity.x = f32(velocity.x * decay);
    velocity.z = f32(velocity.z * decay);
    this.setYawRate(0);
  }
  /** Magnet: aim the horizontal velocity at the target, like the `MZ` road, and speed up. */
  applyPull(pull, seconds) {
    const target = pull.target?.();
    if (!target || ![target.x, target.y, target.z].every(Number.isFinite)) {
      this.finish("pull", "target-lost");
      return;
    }
    const body = this.vehicle.body;
    const dx = target.x - body.position.x;
    const dz = target.z - body.position.z;
    const distance2 = Math.hypot(dx, dz);
    if (distance2 <= ITEM_EFFECT_TUNING.pullArrivalDistance) {
      this.finish("pull", "arrived");
      return;
    }
    const velocity = body.linearVelocity;
    const currentSpeed = Math.hypot(velocity.x, velocity.z);
    const speed2 = Math.max(currentSpeed, Math.min(
      pull.maximumSpeed,
      Math.max(currentSpeed, ITEM_EFFECT_TUNING.pullMinimumSpeed) + pull.acceleration * seconds
    ));
    const directionX = dx / distance2;
    const directionZ = dz / distance2;
    velocity.x = f32(directionX * speed2);
    velocity.z = f32(directionZ * speed2);
    const { forward } = body;
    const error = Math.atan2(
      forward.z * directionX - forward.x * directionZ,
      forward.x * directionX + forward.z * directionZ
    );
    const limit = ITEM_EFFECT_TUNING.pullTurnMaximumRate;
    this.setYawRate(Math.max(-limit, Math.min(limit, error * ITEM_EFFECT_TUNING.pullTurnGain)));
  }
  /** Replace the angular velocity about the kart's up axis, keeping pitch and roll. */
  setYawRate(rate) {
    const { up, angularVelocity: angular } = this.vehicle.body;
    const along = angular.x * up.x + angular.y * up.y + angular.z * up.z;
    angular.x = f32(angular.x + up.x * (rate - along));
    angular.y = f32(angular.y + up.y * (rate - along));
    angular.z = f32(angular.z + up.z * (rate - along));
  }
  /** Water bubble: rise off the ground, bob, and stay in place. */
  holdTrapped(trap, sliceMs) {
    const body = this.vehicle.body;
    const height = (elapsed2) => {
      const tuning = ITEM_EFFECT_TUNING;
      const rise = smoothstep(elapsed2 / tuning.trapRiseMs);
      return tuning.trapFloatHeight * rise + tuning.trapBobHeight * rise * Math.sin(TAU * elapsed2 / tuning.trapBobPeriodMs);
    };
    const elapsed = this.clockMs - trap.startMs;
    const current = height(elapsed);
    this.placeOnAnchor(trap);
    body.position.y = f32(trap.anchor.y + current);
    body.linearVelocity.y = f32((current - height(elapsed - sliceMs)) / (sliceMs / 1e3));
  }
  /** Missile or mine: thrown up in a parabola while rolling, then held until the effect ends. */
  holdLaunched(launch) {
    const body = this.vehicle.body;
    const elapsed = this.clockMs - launch.startMs;
    this.placeOnAnchor(launch);
    if (elapsed >= launch.airMs) return;
    const progress = elapsed / launch.airMs;
    const airSeconds = launch.airMs / 1e3;
    const height = 4 * launch.height * progress * (1 - progress);
    const rollRate = launch.direction * TAU * launch.turns / airSeconds;
    body.position.y = f32(launch.anchor.y + height);
    const rolled = rolledBasis(launch.basis, rollRate * (elapsed / 1e3));
    set(body.right, rolled.right.x, rolled.right.y, rolled.right.z);
    set(body.up, rolled.up.x, rolled.up.y, rolled.up.z);
    body.linearVelocity.y = f32(4 * launch.height * (1 - 2 * progress) / airSeconds);
    this.vehicle.scratch.force.y = f32(this.vehicle.tuning.mass * (-8 * launch.height / (airSeconds * airSeconds)));
    const forward = launch.basis.forward;
    set(body.angularVelocity, forward.x * rollRate, forward.y * rollRate, forward.z * rollRate);
  }
  /** Stand still on the pose where the effect started (barricade, end of a launch). */
  placeOnAnchor(effect) {
    const body = this.vehicle.body;
    set(body.position, effect.anchor.x, effect.anchor.y, effect.anchor.z);
    set(body.right, effect.basis.right.x, effect.basis.right.y, effect.basis.right.z);
    set(body.forward, effect.basis.forward.x, effect.basis.forward.y, effect.basis.forward.z);
    set(body.up, effect.basis.up.x, effect.basis.up.y, effect.basis.up.z);
    zero(body.linearVelocity);
    zero(body.angularVelocity);
  }
};
function sliceMilliseconds(seconds) {
  return Math.round(seconds * 1e6) / 1e3;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/item-mode.ts
var ITEM_BOOSTER_INDEX = 6;
var EMPTY_ITEM_SLOT = -1;
var MAX_ITEM_INDEX = 4096;
var ITEM_BOOSTER_STATE = 3;
var ITEM_BOOSTER_KINDS = Object.freeze(["item", "animal", "super"]);
var DEFAULT_ANIMAL_BOOSTER_MS = 4e3;
var DEFAULT_SUPER_BOOSTER_MS = 3500;
function itemBoosterDurationMs(tuning, kind = "item") {
  const value = kind === "animal" ? tuning.animalBoosterTime ?? DEFAULT_ANIMAL_BOOSTER_MS : kind === "super" ? tuning.superBoosterTime ?? DEFAULT_SUPER_BOOSTER_MS : tuning.itemBoosterTime ?? tuning.normalBoosterTime;
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}
function itemSlotCapacityFor(tuning) {
  const capacity = Math.trunc(Number(tuning.itemSlotCapacity));
  return capacity >= 3 ? 3 : capacity === 1 ? 1 : 2;
}
function installVehicleItemMode(vehicle) {
  vehicle.itemMode = true;
  const capacity = itemSlotCapacityFor(vehicle.tuning);
  const runtime = vehicle.runtime;
  if (runtime.speedSlots.length !== capacity) {
    runtime.speedSlots.length = 0;
    runtime.speedSlotDisabled.length = 0;
    for (let index = 0; index < capacity; index += 1) {
      runtime.speedSlots.push(EMPTY_ITEM_SLOT);
      runtime.speedSlotDisabled.push(false);
    }
    vehicle.state.nitro = 0;
  }
  vehicle.itemEffects ??= new VehicleItemEffects(vehicle);
}
function vehicleItemSlotCapacity(vehicle) {
  return vehicle.itemMode ? itemSlotCapacityFor(vehicle.tuning) : 0;
}
function setVehicleItemSlots(vehicle, slots) {
  if (!vehicle.itemMode) throw new Error("\u53EA\u6709\u9053\u5177\u8D5B\u8F66\u8F86\u6709\u9053\u5177\u69FD\u3002");
  const capacity = itemSlotCapacityFor(vehicle.tuning);
  if (!Array.isArray(slots) || slots.length > capacity || slots.some((slot) => !Number.isInteger(slot) || slot < EMPTY_ITEM_SLOT || slot > MAX_ITEM_INDEX))
    throw new Error(`\u9053\u5177\u69FD\u5FC5\u987B\u662F\u6700\u591A ${capacity} \u4E2A\u9053\u5177\u7F16\u53F7\uFF08-1 \u4E3A\u7A7A\uFF09\u3002`);
  const runtime = vehicle.runtime;
  runtime.speedSlots.length = capacity;
  runtime.speedSlotDisabled.length = capacity;
  for (let index = 0; index < capacity; index += 1) {
    runtime.speedSlots[index] = slots[index] ?? EMPTY_ITEM_SLOT;
    runtime.speedSlotDisabled[index] = false;
  }
  vehicle.state.nitro = runtime.speedSlots.filter((slot) => slot === ITEM_BOOSTER_INDEX).length;
}
function vehicleItemSlots(vehicle) {
  return vehicle.itemMode ? vehicle.runtime.speedSlots : [];
}
function startVehicleItemBooster(vehicle, kind = "item", options = {}) {
  if (!vehicle.itemMode) return false;
  if (!ITEM_BOOSTER_KINDS.includes(kind)) throw new Error(`\u672A\u77E5\u7684\u9053\u5177\u52A0\u901F ${String(kind)}\u3002`);
  const { runtime, tuning, state } = vehicle;
  if (runtime.raceMotionLocked || runtime.fullPhysicsBypass) return false;
  if (vehicle.itemEffects && !vehicle.itemEffects.canUseItem) return false;
  const duration = options.durationMs !== void 0 ? Number.isFinite(options.durationMs) ? Math.max(0, Math.trunc(options.durationMs)) : 0 : itemBoosterDurationMs(tuning, kind);
  if (duration === 0) return false;
  vehicle.itemEffects?.end("pull");
  runtime.physicsState = ITEM_BOOSTER_STATE;
  runtime.stateRemainingMs = duration;
  runtime.dualActiveSpeedLocked = false;
  state.boostTime = duration * 1e-3;
  runtime.resultBoosterCount = runtime.resultBoosterCount + 1 >>> 0;
  return true;
}
function cancelVehicleItemBooster(vehicle) {
  if (!vehicle.itemMode) return false;
  const { runtime, state } = vehicle;
  if (runtime.physicsState !== ITEM_BOOSTER_STATE) return false;
  runtime.physicsState = 0;
  runtime.stateRemainingMs = 0;
  state.boostTime = 0;
  runtime.resultBoosterCount = Math.max(0, runtime.resultBoosterCount - 1) >>> 0;
  return true;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/collision-geometry.ts
var f322 = Math.fround;
function createVehicleCollisionScratch(newVector) {
  return {
    force: newVector(),
    torque: newVector(),
    v0: newVector(),
    v1: newVector(),
    v2: newVector(),
    v3: newVector(),
    v4: newVector(),
    v5: newVector(),
    v6: newVector(),
    v7: newVector(),
    v8: newVector(),
    v9: newVector(),
    v10: newVector(),
    v11: newVector(),
    oldCompression: [0, 0, 0, 0],
    zeroNormals: [newVector(), newVector(), newVector(), newVector()],
    obb: {
      center: newVector(),
      axes: [newVector(), newVector(), newVector()],
      halfExtents: [0, 0, 0]
    },
    primaryResult: { responseHit: false, lowHit: false }
  };
}
function optionalRoadSurface(road, convert) {
  return road ? convert(road) : void 0;
}
function projectVertex(x, z, y, axis, flipSecondAxis) {
  const ax = f322(flipSecondAxis ? -axis.x : axis.x);
  const az = f322(flipSecondAxis ? axis.z : -axis.z);
  const ay = f322(flipSecondAxis ? -axis.y : axis.y);
  return f322(f322(f322(ax * x) + f322(az * z)) + f322(ay * y));
}
function intervalsSeparated(minA, maxA, limit) {
  const low = maxA > minA ? minA : maxA;
  const high = maxA > minA ? maxA : minA;
  return low > limit || -limit > high;
}
function edgeAgainstX(edgeY, edgeZ, ay, az, by, bz, boxY, boxZ) {
  return intervalsSeparated(
    f322(f322(edgeZ * ay) - f322(edgeY * az)),
    f322(f322(edgeZ * by) - f322(edgeY * bz)),
    f322(f322(Math.abs(edgeZ) * boxY) + f322(Math.abs(edgeY) * boxZ))
  );
}
function edgeAgainstY(edgeX, edgeZ, ax, az, bx, bz, boxX, boxZ) {
  return intervalsSeparated(
    f322(f322(-edgeZ * ax) + f322(edgeX * az)),
    f322(f322(-edgeZ * bx) + f322(edgeX * bz)),
    f322(f322(Math.abs(edgeZ) * boxX) + f322(Math.abs(edgeX) * boxZ))
  );
}
function edgeAgainstZ(edgeX, edgeY, ax, ay, bx, by, boxX, boxY) {
  return intervalsSeparated(
    f322(f322(edgeY * ax) - f322(edgeX * ay)),
    f322(f322(edgeY * bx) - f322(edgeX * by)),
    f322(f322(Math.abs(edgeY) * boxX) + f322(Math.abs(edgeX) * boxY))
  );
}
function dotF32(x, y, z, otherX, otherY, otherZ) {
  return f322(f322(f322(x * otherX) + f322(y * otherY)) + f322(z * otherZ));
}
function projectedTriangleIntersectsBox(ax, ay, az, bx, by, bz, cx, cy, cz, halfX, halfY, halfZ) {
  const edgeAbX = f322(bx - ax), edgeAbY = f322(by - ay), edgeAbZ = f322(bz - az);
  const edgeBcX = f322(cx - bx), edgeBcY = f322(cy - by), edgeBcZ = f322(cz - bz);
  const edgeCaX = f322(ax - cx), edgeCaY = f322(ay - cy), edgeCaZ = f322(az - cz);
  if (edgeAgainstX(edgeAbY, edgeAbZ, ay, az, cy, cz, halfY, halfZ) || edgeAgainstY(edgeAbX, edgeAbZ, ax, az, cx, cz, halfX, halfZ) || edgeAgainstZ(edgeAbX, edgeAbY, bx, by, cx, cy, halfX, halfY) || edgeAgainstX(edgeBcY, edgeBcZ, ay, az, cy, cz, halfY, halfZ) || edgeAgainstY(edgeBcX, edgeBcZ, ax, az, cx, cz, halfX, halfZ) || edgeAgainstZ(edgeBcX, edgeBcY, ax, ay, bx, by, halfX, halfY) || edgeAgainstX(edgeCaY, edgeCaZ, ay, az, by, bz, halfY, halfZ) || edgeAgainstY(edgeCaX, edgeCaZ, ax, az, bx, bz, halfX, halfZ) || edgeAgainstZ(edgeCaX, edgeCaY, bx, by, cx, cy, halfX, halfY) || Math.min(ax, bx, cx) > halfX || -halfX > Math.max(ax, bx, cx) || Math.min(ay, by, cy) > halfY || -halfY > Math.max(ay, by, cy) || Math.min(az, bz, cz) > halfZ || -halfZ > Math.max(az, bz, cz)) return false;
  const normalX = f322(f322(edgeAbY * edgeBcZ) - f322(edgeAbZ * edgeBcY));
  const normalY = f322(f322(edgeAbZ * edgeBcX) - f322(edgeAbX * edgeBcZ));
  const normalZ = f322(f322(edgeAbX * edgeBcY) - f322(edgeAbY * edgeBcX));
  const planeOffset = -dotF32(normalX, normalY, normalZ, ax, ay, az);
  const nearX = normalX > 0 ? -halfX : halfX;
  const nearY = normalY > 0 ? -halfY : halfY;
  const nearZ = normalZ > 0 ? -halfZ : halfZ;
  return f322(dotF32(normalX, normalY, normalZ, nearX, nearY, nearZ) + planeOffset) > 0 ? false : f322(dotF32(normalX, normalY, normalZ, -nearX, -nearY, -nearZ) + planeOffset) >= 0;
}
function triangleIntersectsOrientedBox(triangle, box) {
  const [firstAxis, secondAxis, thirdAxis] = box.axes;
  const vertices = [triangle.a, triangle.b, triangle.c];
  const projected = vertices.flatMap((vertex) => {
    const x = f322(f322(vertex.x) - f322(box.center.x));
    const z = f322(f322(-vertex.z) - f322(-box.center.z));
    const y = f322(f322(vertex.y) - f322(box.center.y));
    return [
      projectVertex(x, z, y, firstAxis, false),
      projectVertex(x, z, y, secondAxis, true),
      projectVertex(x, z, y, thirdAxis, false)
    ];
  });
  return projectedTriangleIntersectsBox(
    projected[0],
    projected[1],
    projected[2],
    projected[3],
    projected[4],
    projected[5],
    projected[6],
    projected[7],
    projected[8],
    f322(box.halfExtents[0]),
    f322(box.halfExtents[1]),
    f322(box.halfExtents[2])
  );
}
function transformedCoordinate(a, b, c, x, y, z, offset) {
  return f322(f322(f322(f322(a * x) + f322(b * y)) + f322(c * z)) + offset);
}
function orientedBoxBounds(box, bounds) {
  const [axisX, axisY, axisZ] = box.axes;
  const halfX = f322(box.halfExtents[0]);
  const halfY = f322(box.halfExtents[1]);
  const halfZ = f322(box.halfExtents[2]);
  const centerX = f322(box.center.x);
  const centerY = f322(-box.center.z);
  const centerZ = f322(box.center.y);
  const xX = f322(axisX.x), xY = f322(-axisY.x), xZ = f322(axisZ.x);
  const yX = f322(-axisX.z), yY = f322(axisY.z), yZ = f322(-axisZ.z);
  const zX = f322(axisX.y), zY = f322(-axisY.y), zZ = f322(axisZ.y);
  for (let corner = 0; corner < 8; corner++) {
    const x = corner & 4 ? halfX : -halfX;
    const y = corner & 2 ? halfY : -halfY;
    const z = corner & 1 ? halfZ : -halfZ;
    const worldX = transformedCoordinate(xX, xY, xZ, x, y, z, centerX);
    const worldY = transformedCoordinate(yX, yY, yZ, x, y, z, centerY);
    const worldZ = transformedCoordinate(zX, zY, zZ, x, y, z, centerZ);
    if (corner === 0) {
      bounds[0] = bounds[3] = worldX;
      bounds[1] = bounds[4] = worldY;
      bounds[2] = bounds[5] = worldZ;
    } else {
      if (bounds[0] > worldX) bounds[0] = worldX;
      if (bounds[1] > worldY) bounds[1] = worldY;
      if (bounds[2] > worldZ) bounds[2] = worldZ;
      if (worldX > bounds[3]) bounds[3] = worldX;
      if (worldY > bounds[4]) bounds[4] = worldY;
      if (worldZ > bounds[5]) bounds[5] = worldZ;
    }
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/construct-vehicle.ts
function initializeVehicle(vehicle, tuning, dimensions, teamBooster, teamBoosterDirect, externalTeamGauge, speedRaceMode, lteMotion, giant, checkClientFramerate, validateRaceMode) {
  vehicle.externalTeamGauge = externalTeamGauge;
  vehicle.speedRaceMode = speedRaceMode;
  vehicle.lteMotion = lteMotion;
  vehicle.giant = giant;
  vehicle.checkClientFramerate = checkClientFramerate;
  if (speedRaceMode?.kind === "lte" !== !!lteMotion) {
    throw new Error("LTE \u73A9\u6CD5\u4E0E\u8FD0\u52A8 consumer \u4E0D\u4E00\u81F4\u3002");
  }
  if (speedRaceMode?.kind === "giant" !== !!giant) {
    throw new Error("\u5DE8\u4EBA\u73A9\u6CD5\u4E0E\u89C4\u5219 owner \u4E0D\u4E00\u81F4\u3002");
  }
  const itemMode = speedRaceMode?.kind === "item";
  if (itemMode) vehicle.itemMode = true;
  if (speedRaceMode) {
    validateRaceMode(speedRaceMode);
    if (speedRaceMode.team !== teamBooster) {
      throw new Error("\u73A9\u6CD5\u4E0E\u7EC4\u961F\u6C14\u91CF\u53C2\u6570\u4E0D\u4E00\u81F4\u3002");
    }
  }
  vehicle.tuning = { ...tuning };
  vehicle.teamBooster = teamBooster;
  vehicle.teamBoosterDirect = teamBoosterDirect;
  vehicle.body = vehicle.createBody();
  vehicle.state = vehicle.createState();
  vehicle.wheels = vehicle.createWheelRuntime();
  vehicle.runtime = vehicle.createRuntime();
  vehicle.collisionShape = {
    rawHalfWidth: dimensions.rawHalfWidth,
    rawHalfLength: dimensions.rawHalfLength,
    get scaleX() {
      return vehicle.runtime.eventScalePrimary.x;
    },
    get scaleY() {
      return vehicle.runtime.eventScalePrimary.y;
    },
    get rawHeight() {
      return vehicle.runtime.eventScalePrimary.z;
    }
  };
  vehicle.runtime.eventScalePrimary = {
    x: Math.fround(dimensions.scaleX),
    y: Math.fround(dimensions.scaleY),
    z: Math.fround(dimensions.rawHeight)
  };
  if (checkClientFramerate) vehicle.clock.enableRhythmCheck();
  if (itemMode) installVehicleItemMode(vehicle);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/vehicle-commands.ts
var float = Math.fround;
function synchronizeVehicleClock(vehicle, nowMs) {
  vehicle.clock.synchronize(nowMs, vehicle.checkClientFramerate);
}
function updateVehicleLockedClock(vehicle, nowMs) {
  if (vehicle.checkClientFramerate) vehicle.clock.advance(nowMs);
  else vehicle.clock.synchronize(nowMs);
}
function setVehicleDualBoostAuto(vehicle, enabled, kartId) {
  vehicle.dualBoostAuto = enabled;
  vehicle.dualBoostAutoArm = kartId === 1096 || kartId === 1106 || kartId !== 1097 && enabled;
}
function handleVehicleDrivingCommand(vehicle, command, input) {
  const { runtime, tuning, state } = vehicle;
  switch (command.kind) {
    case "drift-start":
      if (vehicle.speedRaceMode?.kind === "grip") return;
      if (runtime.driftDecay <= 0) {
        runtime.activeDrift = true;
        runtime.triggerPhase = true;
        runtime.driftTailLatch = runtime.localForwardSpeed > 0;
        if (!runtime.contactWorking) runtime.delayedDriftRequest = true;
      }
      state.driftDirection = command.direction;
      return;
    case "drift-stop":
      if (vehicle.speedRaceMode?.kind === "grip") return;
      void command.active;
      vehicle.stopDrift();
      return;
    case "use-item-or-booster":
      if (vehicle.itemMode) return;
      vehicle.startNormalBooster(input);
      vehicle.armDualBooster();
      return;
    case "reorder-items":
      if (vehicle.itemMode) return;
      vehicle.reorderSpeedSlots();
      return;
    case "instant-acceleration":
      if (tuning.instAccelGaugeLength > 0 && runtime.instantGauge >= tuning.instAccelGaugeMinUsable)
        runtime.instantAccelerationActive = true;
      return;
    case "forward-down":
      runtime.forwardOneShot = true;
      if (runtime.driftLifecycleB50 > 0 && vehicle.speedRaceMode?.kind !== "grip") {
        startDriftInstantBoost(vehicle);
      } else if (vehicle.itemEffects?.consumeEscapeBoost()) {
        startDriftInstantBoost(vehicle);
      }
      return;
    case "forward-up":
      if (runtime.physicsState < 13 || runtime.physicsState > 16) {
        runtime.physicsState = 0;
        runtime.stateRemainingMs = 0;
        state.boostTime = 0;
      }
      return;
    case "reverse-down":
    case "reverse-up":
    case "reset":
    case "unsupported-action":
      return;
  }
}
function startDriftInstantBoost(vehicle) {
  const { runtime, tuning, state } = vehicle;
  runtime.driftLifecycleB50 = 0;
  runtime.driftLifecycleB44 = tuning.driftBoostTick ? float(float(tuning.driftBoostTick) / float(1e3)) : float(0.5);
  runtime.physicsState = 2;
  runtime.stateRemainingMs = 0;
  state.boostTime = 0;
}
function tryConsumeVehicleNormalBooster(vehicle, input) {
  const used = vehicle.startNormalBooster(input);
  if (used) vehicle.armDualBooster();
  return used;
}
function queueVehicleNitroSeamless(vehicle) {
  vehicle.nitroSeamlessRequest = true;
}
function cancelVehicleNitroSeamless(vehicle) {
  vehicle.nitroSeamlessRequest = false;
}
function canHandleVehicleRouteSurfaceTag(tag, surfaces) {
  return surfaces.surfaceKind(surfaces.parseRouteTag(tag)) !== "unclosed";
}
function handleVehicleRouteSurfaceTag(vehicle, tag, surfaces) {
  if (!vehicle.canHandleRouteSurfaceTag(tag)) return false;
  const kind = surfaces.surfaceKind(surfaces.parseRouteTag(tag));
  if (kind === "rail" || kind === "rail-rain") {
    if (tag.includes("out:next")) vehicle.requestMotionMode(true, 6);
    if (tag.includes("in:next")) vehicle.enterRailMode();
  }
  return true;
}
function prepareVehicleRailCheckpointReentry(vehicle) {
  if (vehicle.runtime.motionMode === 2 || vehicle.runtime.motionMode === 3) vehicle.runtime.motionMode = 0;
  vehicle.runtime.railFrame = void 0;
}
function vehicleContactRailId(vehicle, surfaces) {
  const descriptor = vehicle.wheels.railContactDescriptor;
  return descriptor ? surfaces.railId(descriptor) : void 0;
}
function consumeVehicleRailResetRequest(vehicle) {
  const requested = vehicle.runtime.railResetRequest;
  vehicle.runtime.railResetRequest = false;
  return requested;
}
function consumeVehicleCollisionAudioStrength(vehicle) {
  const strength = vehicle.runtime.collisionAudioStrength;
  vehicle.runtime.collisionAudioStrength = 0;
  return strength;
}
function consumeVehicleCrashEffectRequest(vehicle) {
  const requested = vehicle.runtime.strongLateralCollision;
  vehicle.runtime.strongLateralCollision = false;
  return requested;
}
function consumeVehicleShockWaveRequest(vehicle) {
  const requested = vehicle.runtime.shockWaveRequest;
  vehicle.runtime.shockWaveRequest = false;
  return requested;
}
function consumeVehicleTrackEventEffectRequests(vehicle) {
  const requests = vehicle.trackEventEffectRequests;
  vehicle.trackEventEffectRequests = [];
  return requests;
}
function consumeVehicleSteeringCollisionAudioGain(vehicle) {
  const gain = vehicle.runtime.steeringCollisionAudioGain;
  vehicle.runtime.steeringCollisionAudioGain = 0;
  return gain;
}
function consumeVehicleAutomaticResetRequest(vehicle) {
  const requested = vehicle.runtime.automaticResetRequest;
  vehicle.runtime.automaticResetRequest = false;
  return requested;
}
function vehicleAudioState(vehicle) {
  return vehicle.runtime.physicsState;
}
function vehicleDualBoosterMode(vehicle) {
  return vehicle.runtime.dualBoosterMode;
}
function vehicleDualBoosterState(vehicle) {
  return vehicle.runtime.dualBoosterState;
}
function vehicleDualBoosterReadyRemainingMs(vehicle) {
  return Math.max(0, Math.trunc(vehicle.runtime.dualReadyRemainingMs));
}
function vehicleDualBoosterTeam(vehicle) {
  const { runtime } = vehicle;
  return runtime.physicsState === 4 || runtime.physicsState === 10 && runtime.dualBoosterTeam;
}
function vehicleDisplaySpeedKmh(vehicle) {
  return vehicle.runtime.cachedDisplaySpeedKmh;
}
function vehicleNetworkMotionMode(vehicle) {
  return vehicle.runtime.motionMode;
}
function copyVehicleNetworkWrench(vehicle, output) {
  Object.assign(output.force, vehicle.scratch.force);
  Object.assign(output.torque, vehicle.scratch.torque);
}
function vehicleNetworkCollisionState(vehicle) {
  return {
    active: vehicle.runtime.automaticResetInteractionActive,
    scaleX: vehicle.collisionShape.scaleX,
    scaleY: vehicle.collisionShape.scaleY
  };
}
function vehicleNetworkCollisionScheduled(vehicle) {
  return vehicle.clock.getRhythmState().tick;
}
function applyVehicleKartPairResponse(vehicle, linearImpulse, angularImpulse, strength) {
  for (const axis of ["x", "y", "z"]) {
    vehicle.body.linearVelocity[axis] = float(vehicle.body.linearVelocity[axis] + linearImpulse[axis]);
    vehicle.body.angularVelocity[axis] = float(vehicle.body.angularVelocity[axis] + angularImpulse[axis]);
  }
  vehicle.runtime.collisionMotionHit = true;
  vehicle.runtime.collisionMotionStrength = Math.max(vehicle.runtime.collisionMotionStrength, strength);
}
function startVehicleRaceBooster(vehicle) {
  const { runtime, tuning } = vehicle;
  if (runtime.physicsState !== 0) return;
  const duration = Math.max(0, Math.trunc(vehicle.itemMode ? tuning.startBoosterTimeItem ?? tuning.startBoosterTimeSpeed : tuning.startBoosterTimeSpeed));
  runtime.physicsState = 1;
  runtime.stateRemainingMs = duration;
  vehicle.state.boostTime = duration * 1e-3;
}
function setVehicleRaceMotionLocked(vehicle, locked) {
  vehicle.runtime.raceMotionLocked = locked;
}
function startVehiclePlayBooster(vehicle, input) {
  const { runtime } = vehicle;
  if (!runtime.raceMotionLocked || !input.rawDriftHeld) return;
  runtime.physicsState = 18;
  runtime.stateRemainingMs = 1e3;
  vehicle.state.boostTime = 0;
}
function restoreVehicleResetInteraction(vehicle) {
  vehicle.runtime.automaticResetInteractionActive = true;
  vehicle.runtime.interactionActive = true;
}
var isNitroSlot = (slot) => slot === 6 || slot === 14;
function updateVehicleModeInventory(vehicle) {
  if (vehicle.itemMode) return false;
  const gaugeMax = float(Math.max(vehicle.tuning.driftMaxGauge, 1));
  if (vehicle.runtime.committedGauge !== gaugeMax) return false;
  vehicle.clearResetGaugeRefill();
  vehicle.runtime.committedGauge = float(vehicle.runtime.committedGauge - gaugeMax);
  const emptySlot = vehicle.runtime.speedSlots.findIndex((slot) => slot === -1);
  if (emptySlot >= 0) vehicle.runtime.speedSlots[emptySlot] = 6;
  vehicle.state.nitro = vehicle.runtime.speedSlots.filter(isNitroSlot).length;
  vehicle.updatePublicGauge();
  return true;
}
function isVehicleLowSpeedAutomaticResetActive(vehicle, input) {
  if (!(float(input.forward) > 0 || float(input.reverse) > 0) || !vehicle.runtime.automaticResetInteractionActive || vehicle.runtime.fullPhysicsBypass) return false;
  const velocity = vehicle.body.linearVelocity;
  const speedSquared = float(float(float(velocity.x * velocity.x) + float(velocity.z * velocity.z)) + float(velocity.y * velocity.y));
  return !(speedSquared > float(1));
}
function cancelVehicleControls(vehicle) {
  vehicle.stopDrift();
  vehicle.nitroSeamlessRequest = false;
}
function hardCancelVehicleControls(vehicle) {
  vehicle.cancelControls();
  vehicle.runtime.triggerPhase = false;
  vehicle.runtime.oneSubstepDrift = false;
  vehicle.state.drifting = false;
  vehicle.state.driftDirection = 0;
}
function stopVehicleDrift(vehicle, surfaces) {
  const { runtime } = vehicle;
  if (vehicle.wheels.roadDescriptor && surfaces.roadSurface(vehicle.wheels.roadDescriptor) === "dirt" && runtime.activeDrift && runtime.roadTransient <= 0) {
    const speedFraction = float(runtime.bodySpeed / float(120));
    runtime.roadTransient = float(float(10) * float(speedFraction * speedFraction));
  }
  runtime.activeDrift = false;
  runtime.delayedDriftRequest = false;
}
function setVehicleDriveSteeringSuppressed(vehicle, suppressed) {
  vehicle.runtime.driveSteeringSuppressed = suppressed;
}
function isVehicleDriveSteeringSuppressed(vehicle) {
  return vehicle.runtime.driveSteeringSuppressed;
}
function setVehicleFullPhysicsBypass(vehicle, bypass) {
  vehicle.runtime.fullPhysicsBypass = bypass;
}
function setVehicleWarpPresentationActive(vehicle, active) {
  vehicle.runtime.automaticResetInteractionActive = !active;
  vehicle.runtime.interactionActive = !active;
}
function isVehicleWarpPresentationActive(vehicle) {
  return !vehicle.runtime.interactionActive;
}
function setVehicleWarpPressProtected(vehicle, protectedPress) {
  vehicle.runtime.pressProtected1C0 = protectedPress;
}
function setVehicleRuntimeScales(vehicle, scales) {
  if (scales.drive !== void 0) vehicle.runtime.driveScale = float(scales.drive);
  if (scales.steering !== void 0) vehicle.runtime.steeringExponentialScale = float(scales.steering);
  if (scales.drag !== void 0) vehicle.runtime.dragScale = float(scales.drag);
}
function setVehicleMultiplayerDrivingScales(vehicle, scales) {
  if (!Number.isFinite(scales.catchupDrag) || scales.catchupDrag < float(0.85) || scales.catchupDrag > 1 || !Number.isFinite(scales.catchupSteering) || scales.catchupSteering < float(0.95) || scales.catchupSteering > 1 || !Number.isFinite(scales.draftAcceleration) || scales.draftAcceleration < 1 || scales.draftAcceleration > 4 || scales.chargerDuration !== void 0 && ![1, float(1.2), float(1.4), float(1.8)].includes(scales.chargerDuration))
    throw new Error("Invalid multiplayer driving scales");
  if (scales.chargerDuration !== void 0) vehicle.runtime.chargerDurationScale = float(scales.chargerDuration);
  vehicle.runtime.catchupDragScale = float(scales.catchupDrag);
  vehicle.runtime.catchupSteeringScale = float(scales.catchupSteering);
  vehicle.runtime.draftAccelerationScale = float(scales.draftAcceleration);
}
function triggerVehicleEventScale(vehicle, percentage) {
  if (![60, 100, 180, 320].includes(percentage)) return false;
  const scale5 = float(float(percentage) / float(100));
  vehicle.runtime.eventScaleTarget = { x: scale5, y: scale5, z: scale5 };
  vehicle.runtime.eventScaleAnchorMs = 0;
  vehicle.runtime.eventScaleMode = 1;
  return true;
}
function triggerVehicleEventGravity(vehicle, divisor) {
  if (![1, 1.5, 2, 3, 3.2, 5, 9].includes(divisor)) return false;
  for (const axis of ["x", "y", "z"]) {
    vehicle.body.linearVelocity[axis] = float(float(vehicle.body.linearVelocity[axis]) / float(4));
    vehicle.body.angularVelocity[axis] = float(float(vehicle.body.angularVelocity[axis]) / float(5));
  }
  vehicle.runtime.gravityDivisor = float(divisor);
  return true;
}
function setVehicleAnimationSlot(vehicle, slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 6) throw new Error("ReKart \u52A8\u753B\u69FD\u5FC5\u987B\u4F4D\u4E8E 0..6\u3002");
  vehicle.runtime.animationSlot = slot;
}
function consumeVehicleKartAnimationInput(vehicle) {
  const input = vehicle.runtime.animationInput;
  vehicle.runtime.animationInput = void 0;
  return input;
}
function addVehicleFlyingPetListener(vehicle, listener) {
  vehicle.flyingPetListeners.add(listener);
  return () => vehicle.flyingPetListeners.delete(listener);
}
function vehicleLteDodgeAvailable(vehicle) {
  const { runtime } = vehicle;
  return !!vehicle.lteMotion && !runtime.raceMotionLocked && !runtime.fullPhysicsBypass && !runtime.pressProtected1C0 && runtime.motionMode === 0;
}
function vehicleGiantSourceProtected(vehicle) {
  return vehicle.runtime.pressProtected1C0;
}
function compensateVehicleGiantBooster(vehicle) {
  if (!vehicle.giant) return;
  const { runtime } = vehicle;
  const emptySlot = runtime.speedSlots.findIndex((slot, index) => slot === -1 && !runtime.speedSlotDisabled[index]);
  if (emptySlot >= 0) runtime.speedSlots[emptySlot] = 6;
  vehicle.state.nitro = runtime.speedSlots.filter(isNitroSlot).length;
}
function clearVehicleGiantRaceEffects(vehicle) {
  if (!vehicle.giant) return;
  vehicle.giant.reset();
  const { runtime } = vehicle;
  runtime.eventScalePrimary = { x: 1, y: 1, z: 1 };
  runtime.eventScaleSecondary = { x: 1, y: 1, z: 1 };
  runtime.visualScaleA = { x: 1, y: 1, z: 1 };
  runtime.visualScaleRestorePending = false;
  runtime.visualScaleTransitionAnchorMs = void 0;
  runtime.obstacleSuppressionRemainingMs = 0;
  runtime.obstacleSuppressionLatch = false;
  runtime.pressState = 0;
  runtime.pressProtected1C0 = false;
  vehicle.flyingPetListeners.forEach((listener) => listener(true));
  vehicle.syncPresentationFields();
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/tachometer.ts
var f323 = Math.fround;
var SLOT_REORDER_COOLDOWN_MS = 350;
function vehicleTachometerSpeed(vehicle) {
  return {
    displaySpeed: vehicle.runtime.cachedDisplaySpeedKmh,
    layerThreshold: vehicle.tuning.autoChargeLowSpeed
  };
}
function vehicleTachometerGauges(vehicle) {
  const instantCapacity = f323(vehicle.tuning.instAccelGaugeLength);
  const unlimitedBooster = vehicle.timeAttackBoosterUnlimited();
  return {
    mainRatio: vehicle.mainGaugeRatio(),
    instantRatio: instantCapacity === 0 ? 0 : f323(f323(vehicle.runtime.instantGauge) / instantCapacity),
    wallCompensationEventId: vehicle.runtime.instantWallCooldownAnchorMs >>> 0,
    instantInterpolationMs: 500,
    teamRatio: unlimitedBooster ? 0 : vehicle.runtime.teamGaugeValue,
    teamBooster: unlimitedBooster ? false : vehicle.teamBooster
  };
}
function vehicleSpeedSlots(vehicle) {
  return vehicle.runtime.speedSlots;
}
function canReorderVehicleSpeedSlots(vehicle) {
  const slots = vehicle.runtime.speedSlots;
  if (!vehicle.teamBooster || slots.length < 2) return false;
  const lastReordered = vehicle.runtime.speedSlotReorderedAtMs;
  if (lastReordered >= 0 && vehicle.runtime.currentUpdateMs - lastReordered <= SLOT_REORDER_COOLDOWN_MS) {
    return false;
  }
  const [first, second] = slots;
  return first !== -1 && second !== -1 && first !== second;
}
function vehicleSlotChangerActive(vehicle) {
  return vehicle.teamBooster;
}
function reorderVehicleSpeedSlots(vehicle) {
  if (!vehicle.canReorderSpeedSlots()) return false;
  const runtime = vehicle.runtime;
  [runtime.speedSlots[0], runtime.speedSlots[1]] = [runtime.speedSlots[1], runtime.speedSlots[0]];
  [runtime.speedSlotDisabled[0], runtime.speedSlotDisabled[1]] = [
    runtime.speedSlotDisabled[1],
    runtime.speedSlotDisabled[0]
  ];
  runtime.speedSlotReorderedEdge = true;
  runtime.speedSlotReorderedAtMs = runtime.currentUpdateMs;
  return true;
}
function consumeVehicleSpeedSlotReordered(vehicle) {
  const reordered = vehicle.runtime.speedSlotReorderedEdge;
  vehicle.runtime.speedSlotReorderedEdge = false;
  return reordered;
}
function vehicleTachometerExceed(vehicle) {
  const charge = f323(vehicle.runtime.instantGauge);
  const capacity = f323(vehicle.tuning.instAccelGaugeLength);
  const usableCharge = f323(vehicle.tuning.instAccelGaugeMinUsable);
  return {
    active: vehicle.runtime.instantAccelerationActive,
    usable: charge >= usableCharge,
    usableThresholdRatio: capacity === 0 ? 0 : Math.min(1, Math.max(0, f323(f323(usableCharge / capacity)))),
    full: charge === f323(vehicle.tuning.instAccelGaugeLength)
  };
}
function vehicleBoosterUnlimited(vehicle) {
  return f323(Math.max(f323(vehicle.tuning.driftMaxGauge), f323(1))) === f323(1);
}
function vehicleDriftMaxGauge(vehicle) {
  return vehicle.tuning.driftMaxGauge;
}
function vehicleTachometerIncGauge(vehicle) {
  return vehicle.runtime.tachometerIncGauge;
}
function vehicleTachometerCharger(vehicle) {
  return {
    count: vehicle.runtime.chargerPendingUses >>> 0,
    capacity: vehicle.tuning.chargerSystemBoosterUseCount >>> 0,
    active: vehicle.runtime.chargerActive,
    durationMs: vehicle.chargerDurationMs()
  };
}
function vehicleTachometerCollision(vehicle) {
  const speed2 = f323(vehicle.runtime.cachedDisplaySpeedKmh);
  const minimumSpeed = f323(vehicle.tuning.wallCollGaugeMinVelBound);
  return {
    crash: !Number.isNaN(speed2) && !Number.isNaN(minimumSpeed) && speed2 >= minimumSpeed,
    charging: vehicle.runtime.wallCollisionAnchorMs !== 0 && vehicle.runtime.resetRefillAnchorMs === 0,
    timerEnabled: f323(vehicle.runtime.resetRefillRemaining) > 0,
    collisionAnchorMs: vehicle.runtime.wallCollisionAnchorMs >>> 0,
    refillAnchorMs: vehicle.runtime.resetRefillAnchorMs >>> 0,
    cooldownMs: vehicle.tuning.wallCollGaugeCooldownTime >>> 0
  };
}
function consumeVehicleNormalBoosterDuration(vehicle) {
  const duration = vehicle.runtime.tachometerNormalBoosterDuration;
  vehicle.runtime.tachometerNormalBoosterDuration = void 0;
  return duration;
}
function consumeVehicleGaugePreserveMarker(vehicle) {
  const marker = vehicle.runtime.tachometerGaugePreserveMarker;
  vehicle.runtime.tachometerGaugePreserveMarker = false;
  return marker;
}
function vehicleTimeAttackResultCounts(vehicle) {
  return {
    crashCount: vehicle.runtime.resultCrashCount,
    boosterCount: vehicle.runtime.resultBoosterCount
  };
}
function vehicleTachometerAnimationState(vehicle) {
  return vehicle.runtime.animationSlot;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/initial-state.ts
var vector = (x = 0, y = 0, z = 0) => ({ x, y, z });
var unitScale = () => ({ x: 1, y: 1, z: 1 });
function createVehicleBody() {
  return {
    position: vector(),
    linearVelocity: vector(),
    angularVelocity: vector(),
    right: vector(1, 0, 0),
    forward: vector(0, 0, 1),
    up: vector(0, 1, 0)
  };
}
function createVehicleWheelRuntime() {
  return {
    hit: [false, false, false, false],
    normals: [vector(), vector(), vector(), vector()],
    compression: [0.5, 0.5, 0.5, 0.5],
    compressionDelta: [0, 0, 0, 0],
    averageNormal: vector(),
    surfaceVelocity: vector(),
    roadDescriptor: void 0,
    auxiliaryDirection: vector(0, 1, 0),
    grounded: false,
    obstacleRayHit: false
  };
}
var numberIndex = {
  triggerTimer: 0,
  driftGaugeElapsed: 1,
  pendingGauge: 2,
  committedGauge: 3,
  teamGaugeValue: 4,
  teamGaugeTickMs: 5,
  teamGaugeCharge: 6,
  instantGauge: 7,
  instantWallPreSpeedKmh: 8,
  instantWallCollisionAnchorMs: 9,
  instantWallCooldownAnchorMs: 10,
  resetRefillInitial: 11,
  resetRefillRemaining: 12,
  resetRefillAnchorMs: 13,
  wallCollisionPreSpeedKmh: 14,
  wallCollisionAnchorMs: 15,
  resultCrashAnchorMs: 16,
  resultCrashCount: 17,
  resultBoosterCount: 18,
  currentUpdateMs: 19,
  currentReverseSnapshot: 20,
  lastCommittedPending: 21,
  reverseAccumulator: 22,
  steeringEnvelope: 23,
  steeringAngle: 24,
  tireTransient: 25,
  motorcycleDriftTimestampMs: 26,
  motorcycleTransientTorque: 27,
  triggerRawSteer: 28,
  roadTransient: 29,
  driftDecay: 30,
  tireEnvelope: 31,
  tireEnvelopeRate: 32,
  driftLifecycleB44: 33,
  driftLifecycleB50: 34,
  physicsState: 35,
  stateRemainingMs: 36,
  dualBoosterMode: 37,
  dualBoosterState: 38,
  driveScale: 39,
  liveForwardAccel: 40,
  liveDragFactor: 41,
  steeringExponentialScale: 42,
  dragScale: 43,
  catchupDragScale: 86,
  catchupSteeringScale: 87,
  chargerDurationScale: 89,
  draftAccelerationScale: 88,
  gravityDivisor: 44,
  gravityAnchorMs: 45,
  chargerBoosterUses: 46,
  chargerActivations: 47,
  chargerPendingUses: 48,
  chargerExpiryMs: 49,
  animationSlot: 50,
  teamSlotWindowEndMs: 51,
  localForwardSpeed: 52,
  localRightSpeed: 53,
  localUpSpeed: 54,
  bodySpeed: 55,
  massGravityForce: 56,
  cachedDisplaySpeedKmh: 57,
  landingShockAudioStrength: 58,
  collisionMotionStrength: 59,
  collisionAudioStrength: 60,
  steeringCollisionAudioGain: 61,
  roadCooldown: 62,
  motionMode: 63,
  railCaptureTimeout: 64,
  railCaptureDelay: 65,
  railEntryTimerA: 66,
  railEntryTimerB: 67,
  railReturnTimer: 68,
  railBadGeometryTimer: 69,
  railScalar0: 70,
  railScalar1: 71,
  railScalar2: 72,
  railEntryMarker: 73,
  obstacleSuppressionRemainingMs: 74,
  pressState: 75,
  automaticResetLowCollisionTime: 76,
  automaticResetHighCollisionTime: 77,
  automaticResetObstacleTime: 78,
  collisionResponseMagnitudeB6C: 79,
  eventScaleAnchorMs: 80,
  eventScaleDurationMs: 81,
  eventScaleMode: 82,
  teamGaugeSettledAtMs: 83,
  dualReadyRemainingMs: 84,
  speedSlotReorderedAtMs: 85
};
var flagIndex = {
  activeDrift: 0,
  triggerPhase: 1,
  oneSubstepDrift: 2,
  delayedDriftRequest: 3,
  driftGaugeWindow: 4,
  teamGaugeFullPending: 5,
  instantAccelerationActive: 6,
  tachometerIncGauge: 7,
  tachometerGaugePreserveMarker: 8,
  driftTailLatch: 9,
  forwardOneShot: 10,
  dualBoosterTeam: 11,
  dualActiveSpeedLocked: 33,
  raceMotionLocked: 12,
  driveSteeringSuppressed: 13,
  fullPhysicsBypass: 14,
  interactionActive: 15,
  chargerEnabled: 16,
  chargerActive: 17,
  mrContact: 18,
  hwContact: 19,
  contactWorking: 20,
  contactRisingEdge: 21,
  landingMotionTrigger: 22,
  shockWaveRequest: 23,
  freeOrientationLatch: 24,
  collisionMotionHit: 25,
  strongLateralCollision: 26,
  railResetRequest: 27,
  obstacleSuppressionLatch: 28,
  pressProtected1C0: 29,
  automaticResetRequest: 30,
  visualScaleRestorePending: 31,
  speedSlotReorderedEdge: 32
};
var RuntimeStorage = class {
  numbers = new Float64Array(90);
  flags = new Uint8Array(34);
  teamGaugeQueue = [];
  tachometerNormalBoosterDuration = void 0;
  suspensionSpring = void 0;
  suspensionPositiveDamping = void 0;
  suspensionNegativeDamping = void 0;
  animationInput = void 0;
  speedSlots = [];
  speedSlotDisabled = [];
  railConfig = void 0;
  gravity = vector();
  specialNormal = vector(0, 0, -0);
  railPoint = vector();
  railFrame = void 0;
  railRelativeOrientation = [vector(), vector(), vector()];
  stagedExternalForce = vector();
  stagedExternalTorque = vector();
  integrationExtraForce = vector();
  visualScaleA = vector();
  visualScaleTransitionAnchorMs = void 0;
  eventScalePrimary = vector();
  eventScaleSecondary = vector();
  eventScaleTarget = vector();
  eventScaleStart = vector();
  automaticResetInteractionActive = true;
};
for (const [name, index] of Object.entries(numberIndex)) {
  Object.defineProperty(RuntimeStorage.prototype, name, {
    get() {
      return this.numbers[index];
    },
    set(value) {
      this.numbers[index] = value;
    },
    configurable: true
  });
}
for (const [name, index] of Object.entries(flagIndex)) {
  Object.defineProperty(RuntimeStorage.prototype, name, {
    get() {
      return this.flags[index] !== 0;
    },
    set(value) {
      this.flags[index] = value ? 1 : 0;
    },
    configurable: true
  });
}
function createVehicleRuntime(vehicle) {
  const runtime = new RuntimeStorage();
  const { tuning } = vehicle;
  runtime.teamGaugeTickMs = -1;
  runtime.speedSlotReorderedAtMs = -1;
  runtime.resultCrashAnchorMs = 4294967295;
  runtime.interactionActive = true;
  runtime.driveScale = 1;
  runtime.liveForwardAccel = tuning.forwardAccel;
  runtime.liveDragFactor = tuning.dragFactor;
  runtime.suspensionSpring = tuning.suspensionSpring === void 0 ? void 0 : Math.fround(tuning.suspensionSpring);
  runtime.suspensionPositiveDamping = tuning.suspensionPositiveDamping === void 0 ? void 0 : Math.fround(tuning.suspensionPositiveDamping);
  runtime.suspensionNegativeDamping = tuning.suspensionNegativeDamping === void 0 ? void 0 : Math.fround(tuning.suspensionNegativeDamping);
  runtime.steeringExponentialScale = 1;
  runtime.dragScale = 1;
  runtime.catchupDragScale = 1;
  runtime.catchupSteeringScale = 1;
  runtime.draftAccelerationScale = 1;
  runtime.chargerDurationScale = 1;
  runtime.gravityDivisor = 1;
  runtime.chargerEnabled = tuning.chargerEnabled;
  const slotCapacity = vehicle.itemMode ? itemSlotCapacityFor(tuning) : tuning.speedSlotCapacity;
  runtime.speedSlots = Array.from({ length: slotCapacity }, () => -1);
  runtime.speedSlotDisabled = Array.from({ length: slotCapacity }, () => false);
  runtime.massGravityForce = Math.fround(Math.fround(tuning.mass) * Math.fround(9.8));
  runtime.gravity = vector(0, Math.fround(-58.80000305175781), 0);
  runtime.contactWorking = true;
  runtime.automaticResetHighCollisionTime = 0;
  runtime.visualScaleA = unitScale();
  runtime.eventScalePrimary = unitScale();
  runtime.eventScaleSecondary = unitScale();
  runtime.eventScaleTarget = unitScale();
  runtime.eventScaleStart = unitScale();
  runtime.railRelativeOrientation = [vector(1, 0, 0), vector(0, 1, 0), vector(0, 0, 1)];
  return runtime;
}
function createVehicleState() {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    heading: 0,
    yawRate: 0,
    right: vector(1, 0, 0),
    forward: vector(0, 0, 1),
    up: vector(0, 1, 0),
    visualScale: unitScale(),
    motorcyclePresentation: 0,
    wheelCompression: [0.5, 0.5, 0.5, 0.5],
    steering: 0,
    drifting: false,
    driftDirection: 0,
    driftTime: 0,
    driftEnergy: 0,
    boostGauge: 0,
    nitro: 0,
    boostTime: 0,
    trackProgress: 0,
    slipAngle: 0,
    forwardSpeed: 0,
    lateralSpeed: 0
  };
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/presentation-view.ts
var f324 = Math.fround;
function copyVector(target, source) {
  target.x = source.x;
  target.y = source.y;
  target.z = source.z;
}
function float32Multiply(left, right) {
  return Number.isNaN(right) ? f324(right) : Number.isNaN(left) ? f324(left) : f324(left * right);
}
function float32Add(left, right) {
  return Number.isNaN(right) ? f324(right) : Number.isNaN(left) ? f324(left) : f324(left + right);
}
function vectorLength(vector4) {
  const square = float32Add(
    float32Add(float32Multiply(vector4.x, vector4.x), float32Multiply(vector4.z, vector4.z)),
    float32Multiply(vector4.y, vector4.y)
  );
  return f324(Math.sqrt(square));
}
function normalizeInto(target, source) {
  const length7 = vectorLength(source);
  if (length7 === 0) {
    copyVector(target, source);
    return;
  }
  target.x = f324(source.x / length7);
  target.y = f324(source.y / length7);
  target.z = f324(source.z / length7);
}
function roadCrossInto(target, left, right) {
  const leftX = left.x, leftY = f324(-left.z), leftZ = left.y;
  const rightX = right.x, rightY = f324(-right.z), rightZ = right.y;
  const x = f324(f324(leftY * rightZ) - f324(leftZ * rightY));
  const y = f324(f324(leftZ * rightX) - f324(leftX * rightZ));
  const z = f324(f324(leftX * rightY) - f324(leftY * rightX));
  target.x = x;
  target.y = z;
  target.z = f324(-y);
}
function updateCameraRuntimeView(vehicle) {
  const view = vehicle.cameraRuntimeView;
  const { runtime, wheels } = vehicle;
  view.wheelContact = wheels.grounded;
  copyVector(view.averageWheelHitNormal, wheels.averageNormal);
  copyVector(view.eventScaleSecondary, runtime.eventScaleSecondary);
  view.stateCode = runtime.physicsState;
  view.motionMode = runtime.motionMode;
  view.action8 = runtime.instantAccelerationActive;
  view.mrContact = runtime.mrContact;
  view.hwContact = runtime.hwContact;
  view.motorcycleType = vehicle.tuning.motorcycleType;
  view.tireTransient = runtime.tireTransient;
  view.effectiveReverseScalar = runtime.currentReverseSnapshot;
  view.landingMotionTrigger = runtime.landingMotionTrigger;
  view.landingShockAudioStrength = runtime.landingShockAudioStrength;
  view.collisionMotionHit = runtime.collisionMotionHit;
  view.collisionMotionStrength = runtime.collisionMotionStrength;
  view.visualScaleMode = vehicle.visualScaleMode();
  return view;
}
function updateDriftVisualView(vehicle) {
  const view = vehicle.driftVisualView;
  const scratch = vehicle.driftVisualScratch;
  const { body, wheels, runtime } = vehicle;
  copyVector(view.presentationUp, body.up);
  if (vectorLength(body.linearVelocity) === 0) {
    copyVector(view.presentationForward, body.forward);
    copyVector(view.presentationRight, body.right);
  } else {
    normalizeInto(view.presentationForward, body.linearVelocity);
    scratch.x = f324(view.presentationForward.x * -1);
    scratch.y = f324(view.presentationForward.y * -1);
    scratch.z = f324(view.presentationForward.z * -1);
    roadCrossInto(view.presentationRight, scratch, view.presentationUp);
  }
  view.active = vehicle.state.drifting;
  view.contact = runtime.contactWorking;
  view.speedKmh = runtime.cachedDisplaySpeedKmh;
  view.forwardSpeed = runtime.localForwardSpeed;
  view.motionMode = runtime.motionMode;
  view.roadSurface = wheels.roadDescriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value;
  view.rearWheelCompression[0] = wheels.compression[2];
  view.rearWheelCompression[1] = wheels.compression[3];
  view.wheelCompressionBaseline = f324(0.5);
  view.obstacleWheelHit = wheels.obstacleRayHit;
  view.fullPhysicsBypass = runtime.fullPhysicsBypass;
  if (vehicle.state.visualScale) {
    view.visualScale ??= { x: 1, y: 1, z: 1 };
    copyVector(view.visualScale, vehicle.state.visualScale);
  } else {
    delete view.visualScale;
  }
  copyVector(view.position, body.position);
  copyVector(view.right, body.right);
  copyVector(view.forward, body.forward);
  copyVector(view.up, body.up);
  return view;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/orientation-math.ts
var float2 = Math.fround;
function floatFromBits(bits) {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, bits, true);
  return view.getFloat32(0, true);
}
var interpolationShape = floatFromBits(1062380241);
var interpolationScale = floatFromBits(1058398929);
var normOffset = floatFromBits(1064666457);
var normSlope = floatFromBits(3204993777);
var normBias = floatFromBits(1065533027);
var normFirstThreshold = floatFromBits(1063930709);
var normSecondThreshold = floatFromBits(1059516753);
function bodyBasisMatrix(body) {
  const { right, forward, up } = body;
  return [
    { x: right.x, y: float2(-forward.x), z: up.x },
    { x: float2(-right.z), y: forward.z, z: float2(-up.z) },
    { x: right.y, y: float2(-forward.y), z: up.y }
  ];
}
function setBodyBasis(body, matrix) {
  body.right = { x: matrix[0].x, y: matrix[2].x, z: float2(-matrix[1].x) };
  body.forward = { x: float2(-matrix[0].y), y: float2(-matrix[2].y), z: matrix[1].y };
  body.up = { x: matrix[0].z, y: matrix[2].z, z: float2(-matrix[1].z) };
}
function angularVelocityInRouteBasis(velocity) {
  return { x: velocity.x, y: float2(-velocity.z), z: velocity.y };
}
function transposeMatrix(matrix) {
  return [
    { x: matrix[0].x, y: matrix[1].x, z: matrix[2].x },
    { x: matrix[0].y, y: matrix[1].y, z: matrix[2].y },
    { x: matrix[0].z, y: matrix[1].z, z: matrix[2].z }
  ];
}
function multiplyMatrices(left, right) {
  const row = (vector4) => ({
    x: float2(float2(float2(vector4.x * right[0].x) + float2(vector4.y * right[1].x)) + float2(vector4.z * right[2].x)),
    y: float2(float2(float2(vector4.x * right[0].y) + float2(vector4.y * right[1].y)) + float2(vector4.z * right[2].y)),
    z: float2(float2(float2(vector4.x * right[0].z) + float2(vector4.y * right[1].z)) + float2(vector4.z * right[2].z))
  });
  return [row(left[0]), row(left[1]), row(left[2])];
}
function quaternionFromMatrix(matrix) {
  const [first, second, third] = matrix;
  const diagonal = [first.x, second.y, third.z];
  const trace = float2(float2(first.x + second.y) + third.z);
  if (trace > 0) {
    const root2 = float2(Math.sqrt(float2(trace + float2(1))));
    const reciprocal2 = float2(float2(0.5) / root2);
    return {
      w: float2(root2 * float2(0.5)),
      x: float2(float2(third.y - second.z) * reciprocal2),
      y: float2(float2(first.z - third.x) * reciprocal2),
      z: float2(float2(second.x - first.y) * reciprocal2)
    };
  }
  let largest = 0;
  if (diagonal[1] > diagonal[largest]) largest = 1;
  if (diagonal[2] > diagonal[largest]) largest = 2;
  const next = (largest + 1) % 3;
  const last = (next + 1) % 3;
  const entries = [
    [first.x, first.y, first.z],
    [second.x, second.y, second.z],
    [third.x, third.y, third.z]
  ];
  const root = float2(Math.sqrt(float2(float2(float2(diagonal[largest] - diagonal[next]) - diagonal[last]) + float2(1))));
  const reciprocal = float2(float2(0.5) / root);
  const imaginary = [0, 0, 0];
  imaginary[largest] = float2(root * float2(0.5));
  imaginary[next] = float2(float2(entries[next][largest] + entries[largest][next]) * reciprocal);
  imaginary[last] = float2(float2(entries[last][largest] + entries[largest][last]) * reciprocal);
  return {
    w: float2(float2(entries[last][next] - entries[next][last]) * reciprocal),
    x: imaginary[0],
    y: imaginary[1],
    z: imaginary[2]
  };
}
function matrixFromQuaternion(quaternion) {
  const { w, x, y, z } = quaternion;
  const xx = float2(x * x), yy = float2(y * y), zz = float2(z * z);
  const xy = float2(x * y), xz = float2(x * z), yz = float2(y * z);
  const wx = float2(w * x), wy = float2(w * y), wz = float2(w * z);
  const two = float2(2);
  return [
    {
      x: float2(float2(1) - float2(two * float2(yy + zz))),
      y: float2(two * float2(xy - wz)),
      z: float2(two * float2(xz + wy))
    },
    {
      x: float2(two * float2(xy + wz)),
      y: float2(float2(1) - float2(two * float2(xx + zz))),
      z: float2(two * float2(yz - wx))
    },
    {
      x: float2(two * float2(xz - wy)),
      y: float2(two * float2(yz + wx)),
      z: float2(float2(1) - float2(two * float2(xx + yy)))
    }
  ];
}
function quaternionDot(left, right) {
  return float2(float2(float2(float2(left.x * right.x) + float2(left.w * right.w)) + float2(left.y * right.y)) + float2(left.z * right.z));
}
function scaleQuaternion(quaternion, scale5) {
  return {
    w: float2(quaternion.w * scale5),
    x: float2(quaternion.x * scale5),
    y: float2(quaternion.y * scale5),
    z: float2(quaternion.z * scale5)
  };
}
function blendQuaternions(from, to, proportion) {
  const alignment = quaternionDot(to, from);
  const shape = float2(float2(1) - float2(alignment * interpolationShape));
  const curve = float2(float2(shape * shape) * interpolationScale);
  const ease = (position) => float2(float2(float2(float2(float2(float2(
    position + position
  ) - float2(3)) * float2(curve * position)) + float2(1)) + curve) * position);
  const weight = proportion > float2(0.5) ? float2(float2(1) - ease(float2(float2(1) - proportion))) : float2(ease(proportion));
  const mixed = {
    w: float2(float2(float2(to.w - from.w) * weight) + from.w),
    x: float2(float2(float2(to.x - from.x) * weight) + from.x),
    y: float2(float2(float2(to.y - from.y) * weight) + from.y),
    z: float2(float2(float2(to.z - from.z) * weight) + from.z)
  };
  const squaredLength = float2(float2(float2(float2(mixed.w * mixed.w) + float2(mixed.x * mixed.x)) + float2(mixed.y * mixed.y)) + float2(mixed.z * mixed.z));
  const improveNorm = (estimate) => float2(float2(float2(float2(float2(estimate * estimate) * squaredLength) - normOffset) * normSlope) + normBias);
  let reciprocalLength = float2(float2(float2(squaredLength - normOffset) * normSlope) + normBias);
  if (squaredLength <= normFirstThreshold) {
    reciprocalLength = float2(reciprocalLength * improveNorm(reciprocalLength));
    if (squaredLength <= normSecondThreshold) {
      reciprocalLength = float2(reciprocalLength * improveNorm(reciprocalLength));
    }
  }
  return scaleQuaternion(mixed, reciprocalLength);
}
function relaxMatrixTowardIdentity(matrix, proportion) {
  let current = quaternionFromMatrix(matrix);
  const identity = { w: 1, x: 0, y: 0, z: 0 };
  if (quaternionDot(identity, current) < 0) current = scaleQuaternion(current, float2(-1));
  return matrixFromQuaternion(blendQuaternions(current, identity, proportion));
}
function integrateOrientation(matrix, angularVelocity, seconds) {
  const quaternion = quaternionFromMatrix(matrix);
  let derivativeW = float2(0);
  derivativeW = float2(derivativeW - float2(quaternion.x * angularVelocity.x));
  derivativeW = float2(derivativeW - float2(quaternion.y * angularVelocity.y));
  derivativeW = float2(derivativeW - float2(quaternion.z * angularVelocity.z));
  let derivativeX = float2(quaternion.w * angularVelocity.x);
  derivativeX = float2(derivativeX + float2(quaternion.y * angularVelocity.z));
  derivativeX = float2(derivativeX - float2(quaternion.z * angularVelocity.y));
  let derivativeY = float2(quaternion.w * angularVelocity.y);
  derivativeY = float2(derivativeY + float2(quaternion.z * angularVelocity.x));
  derivativeY = float2(derivativeY - float2(quaternion.x * angularVelocity.z));
  let derivativeZ = float2(quaternion.w * angularVelocity.z);
  derivativeZ = float2(derivativeZ + float2(quaternion.x * angularVelocity.y));
  derivativeZ = float2(derivativeZ - float2(quaternion.y * angularVelocity.x));
  const halfSlice = float2(seconds * float2(0.5));
  const next = {
    w: float2(quaternion.w + float2(derivativeW * halfSlice)),
    x: float2(quaternion.x + float2(derivativeX * halfSlice)),
    y: float2(quaternion.y + float2(derivativeY * halfSlice)),
    z: float2(quaternion.z + float2(derivativeZ * halfSlice))
  };
  const length7 = float2(Math.sqrt(float2(float2(float2(float2(next.w * next.w) + float2(next.x * next.x)) + float2(next.y * next.y)) + float2(next.z * next.z))));
  return matrixFromQuaternion({
    w: float2(next.w / length7),
    x: float2(next.x / length7),
    y: float2(next.y / length7),
    z: float2(next.z / length7)
  });
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/reset-runtime.ts
var f325 = Math.fround;
function cloneVector(vector4) {
  return { x: vector4.x, y: vector4.y, z: vector4.z };
}
function zeroVector(vector4) {
  vector4.x = 0;
  vector4.y = 0;
  vector4.z = 0;
}
function cross(left, right) {
  return {
    x: f325(f325(left.y * right.z) - f325(left.z * right.y)),
    y: f325(f325(left.z * right.x) - f325(left.x * right.z)),
    z: f325(f325(left.x * right.y) - f325(left.y * right.x))
  };
}
function normalize(vector4) {
  const lengthSquared = f325(f325(f325(vector4.x * vector4.x) + f325(vector4.y * vector4.y)) + f325(vector4.z * vector4.z));
  const length7 = f325(Math.sqrt(lengthSquared));
  return length7 === 0 ? { x: 1, y: 1, z: 1 } : { x: f325(vector4.x / length7), y: f325(vector4.y / length7), z: f325(vector4.z / length7) };
}
function resetVehicle(vehicle, x, y, z, heading) {
  Object.assign(vehicle.body, vehicle.createBody());
  vehicle.body.position = { x, y, z };
  vehicle.body.right = { x: Math.cos(heading), y: 0, z: -Math.sin(heading) };
  vehicle.body.forward = { x: Math.sin(heading), y: 0, z: Math.cos(heading) };
  vehicle.body.up = { x: 0, y: 1, z: 0 };
  Object.assign(vehicle.state, vehicle.createState());
  Object.assign(vehicle.wheels, vehicle.createWheelRuntime());
  vehicle.runtime = vehicle.createRuntime();
  vehicle.itemEffects?.resetState();
  zeroVector(vehicle.scratch.force);
  zeroVector(vehicle.scratch.torque);
  vehicle.trackEventEffectRequests = [];
  vehicle.nitroSeamlessRequest = false;
  vehicle.clock.reset(vehicle.checkClientFramerate);
  vehicle.syncPresentationFields();
}
function resetVehicleFromRoute(vehicle, frame) {
  vehicle.reset(frame.position.x, frame.position.y, frame.position.z, 0);
  const forward = { x: frame.forward.x, y: f325(-frame.forward.z), z: frame.forward.y };
  const reverse = { x: f325(-forward.x), y: f325(-forward.y), z: f325(-forward.z) };
  const right = normalize(cross(reverse, { x: 0, y: 0, z: 1 }));
  const up = normalize(cross(right, reverse));
  setBodyBasis(vehicle.body, [
    { x: right.x, y: reverse.x, z: up.x },
    { x: right.y, y: reverse.y, z: up.y },
    { x: right.z, y: reverse.z, z: up.z }
  ]);
  vehicle.syncPresentationFields();
}
function beginVehicleReset(vehicle, immediate) {
  const runtime = vehicle.runtime;
  if (immediate && runtime.fullPhysicsBypass) return false;
  vehicle.itemEffects?.clear();
  runtime.fullPhysicsBypass = true;
  runtime.automaticResetInteractionActive = false;
  runtime.interactionActive = false;
  if (!(vehicle.tuning.wallCollGaugeCooldownTime >>> 0)) return true;
  runtime.wallCollisionAnchorMs = 0;
  if (immediate) {
    vehicle.clearResetGaugeRefill();
    return true;
  }
  if (runtime.driftGaugeWindow) vehicle.commitDriftGauge();
  runtime.resetRefillAnchorMs = runtime.currentUpdateMs;
  if (runtime.committedGauge !== f325(vehicle.tuning.driftMaxGauge)) {
    runtime.resetRefillInitial = f325(1.01);
    runtime.resetRefillRemaining = f325(1.01);
  } else {
    vehicle.clearResetGaugeRefill();
  }
  return true;
}
function prepareVehicleLowHeightReset(vehicle) {
  vehicle.body.position.y = 0;
  zeroVector(vehicle.body.linearVelocity);
  zeroVector(vehicle.body.angularVelocity);
  vehicle.syncPresentationFields();
}
function placeVehicleAtCheckpoint(vehicle, frame, clearMotion) {
  const body = vehicle.body;
  body.position = cloneVector(frame.position);
  body.forward = cloneVector(frame.forward);
  body.up = cloneVector(frame.up);
  const forward = { x: frame.forward.x, y: f325(-frame.forward.z), z: frame.forward.y };
  const up = { x: frame.up.x, y: f325(-frame.up.z), z: frame.up.y };
  const side = cross(forward, up);
  const reverseSide = { x: f325(-side.x), y: f325(-side.y), z: f325(-side.z) };
  body.right = { x: reverseSide.x, y: reverseSide.z, z: f325(-reverseSide.y) };
  if (clearMotion) {
    zeroVector(body.linearVelocity);
    zeroVector(body.angularVelocity);
  }
  vehicle.syncPresentationFields();
}
function warpVehiclePosition(vehicle, position) {
  vehicle.body.position = cloneVector(position);
  vehicle.syncPresentationFields();
}
function settleVehicle(vehicle, seconds, track, neutralInput) {
  vehicle.stepSubstep(seconds, neutralInput, track);
  vehicle.updateCachedDisplaySpeed();
  vehicle.syncPresentationFields();
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/debug-state.ts
var cloneVector2 = (value) => ({ x: value.x, y: value.y, z: value.z });
var cloneMatrix = (value) => [
  cloneVector2(value[0]),
  cloneVector2(value[1]),
  cloneVector2(value[2])
];
function snapshotVehicleDebugState(vehicle) {
  const state = vehicle.runtime;
  return {
    reverseAccumulator: state.reverseAccumulator,
    steeringAngle: state.steeringAngle,
    steeringEnvelope: state.steeringEnvelope,
    activeDrift: state.activeDrift,
    triggerPhase: state.triggerPhase,
    oneSubstepDrift: state.oneSubstepDrift,
    driftGaugeWindow: state.driftGaugeWindow,
    pendingGauge: state.pendingGauge,
    committedGauge: state.committedGauge,
    instantGauge: state.instantGauge,
    instantAccelerationActive: state.instantAccelerationActive,
    instantWallCollisionAnchorMs: state.instantWallCollisionAnchorMs,
    instantWallCooldownAnchorMs: state.instantWallCooldownAnchorMs,
    chargerEnabled: state.chargerEnabled,
    chargerActive: state.chargerActive,
    chargerBoosterUses: state.chargerBoosterUses,
    chargerActivations: state.chargerActivations,
    chargerPendingUses: state.chargerPendingUses,
    chargerExpiryMs: state.chargerExpiryMs,
    physicsState: state.physicsState,
    stateRemainingMs: state.stateRemainingMs,
    animationSlot: state.animationSlot,
    cachedDisplaySpeedKmh: state.cachedDisplaySpeedKmh,
    mrContact: state.mrContact,
    hwContact: state.hwContact,
    contactRisingEdge: state.contactRisingEdge,
    landingMotionTrigger: state.landingMotionTrigger,
    collisionMotionHit: state.collisionMotionHit,
    collisionMotionStrength: state.collisionMotionStrength,
    roadCooldown: state.roadCooldown,
    motionMode: state.motionMode,
    railCaptureTimeout: state.railCaptureTimeout,
    railCaptureDelay: state.railCaptureDelay,
    railEntryTimerA: state.railEntryTimerA,
    railEntryTimerB: state.railEntryTimerB,
    railReturnTimer: state.railReturnTimer,
    railBadGeometryTimer: state.railBadGeometryTimer,
    railConfig: state.railConfig ? { ...state.railConfig } : void 0,
    railFrame: state.railFrame ? cloneMatrix(state.railFrame) : void 0,
    railRelativeOrientation: cloneMatrix(state.railRelativeOrientation),
    railResetRequest: state.railResetRequest,
    fullPhysicsBypass: state.fullPhysicsBypass,
    interactionActive: state.interactionActive,
    resetRefillInitial: state.resetRefillInitial,
    resetRefillRemaining: state.resetRefillRemaining,
    resetRefillAnchorMs: state.resetRefillAnchorMs,
    wallCollisionPreSpeedKmh: state.wallCollisionPreSpeedKmh,
    wallCollisionAnchorMs: state.wallCollisionAnchorMs,
    obstacleSuppressionRemainingMs: state.obstacleSuppressionRemainingMs,
    obstacleSuppressionLatch: state.obstacleSuppressionLatch,
    pressState: state.pressState,
    pressProtected1C0: state.pressProtected1C0,
    automaticResetLowCollisionTime: state.automaticResetLowCollisionTime,
    automaticResetHighCollisionTime: state.automaticResetHighCollisionTime,
    automaticResetObstacleTime: state.automaticResetObstacleTime,
    automaticResetRequest: state.automaticResetRequest,
    collisionResponseMagnitudeB6C: state.collisionResponseMagnitudeB6C,
    visualScaleA: cloneVector2(state.visualScaleA),
    visualScaleRestorePending: state.visualScaleRestorePending,
    eventScalePrimary: cloneVector2(state.eventScalePrimary),
    eventScaleSecondary: cloneVector2(state.eventScaleSecondary),
    eventScaleTarget: cloneVector2(state.eventScaleTarget),
    eventScaleStart: cloneVector2(state.eventScaleStart),
    eventScaleAnchorMs: state.eventScaleAnchorMs,
    eventScaleDurationMs: state.eventScaleDurationMs,
    eventScaleMode: state.eventScaleMode,
    gravityDivisor: state.gravityDivisor,
    gravityAnchorMs: state.gravityAnchorMs,
    liveForwardAccel: state.liveForwardAccel,
    liveDragFactor: state.liveDragFactor,
    motorcycleDriftTimestampMs: state.motorcycleDriftTimestampMs,
    motorcycleTransientTorque: state.motorcycleTransientTorque
  };
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/continuous-motion.ts
var f326 = Math.fround;
function clear(vector4) {
  vector4.x = 0;
  vector4.y = 0;
  vector4.z = 0;
}
function setScaled(target, source, scalar) {
  target.x = f326(source.x * scalar);
  target.y = f326(source.y * scalar);
  target.z = f326(source.z * scalar);
}
function scale(vector4, scalar) {
  vector4.x = f326(vector4.x * scalar);
  vector4.y = f326(vector4.y * scalar);
  vector4.z = f326(vector4.z * scalar);
}
function add(target, source) {
  target.x = f326(target.x + source.x);
  target.y = f326(target.y + source.y);
  target.z = f326(target.z + source.z);
}
function subtract(target, source) {
  target.x = f326(target.x - source.x);
  target.y = f326(target.y - source.y);
  target.z = f326(target.z - source.z);
}
function dot(a, b) {
  const product9 = (left, right) => Number.isNaN(right) ? f326(right) : Number.isNaN(left) ? f326(left) : f326(left * right);
  const sum9 = (left, right) => Number.isNaN(right) ? f326(right) : Number.isNaN(left) ? f326(left) : f326(left + right);
  return sum9(sum9(product9(a.x, b.x), product9(a.z, b.z)), product9(a.y, b.y));
}
function length(vector4) {
  return f326(Math.sqrt(dot(vector4, vector4)));
}
function normalizeInto2(target, source) {
  const magnitude = length(source);
  if (magnitude > 0) {
    target.x = f326(source.x / magnitude);
    target.y = f326(source.y / magnitude);
    target.z = f326(source.z / magnitude);
  } else {
    target.x = 1;
    target.y = 1;
    target.z = 1;
  }
}
function crossRoadSpace(target, left, right) {
  const leftVertical = f326(-left.z);
  const rightVertical = f326(-right.z);
  const x = f326(f326(leftVertical * right.y) - f326(left.y * rightVertical));
  const vertical = f326(f326(left.y * right.x) - f326(left.x * right.y));
  const y = f326(f326(left.x * rightVertical) - f326(leftVertical * right.x));
  target.x = x;
  target.y = y;
  target.z = f326(-vertical);
}
function crossInto(target, left, right) {
  const x = f326(f326(left.y * right.z) - f326(left.z * right.y));
  const y = f326(f326(left.z * right.x) - f326(left.x * right.z));
  const z = f326(f326(left.x * right.y) - f326(left.y * right.x));
  target.x = x;
  target.y = y;
  target.z = z;
}
function surfaceTag(descriptor) {
  return descriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value;
}
function applyLongitudinalForce(context, seconds, input, force) {
  const { body, wheels, runtime, tuning, scratch } = context;
  const forwardSpeed = runtime.localForwardSpeed;
  const rightSpeed = runtime.localRightSpeed;
  const forwardAxis = scratch.v0;
  if (runtime.hwContact && !wheels.grounded) {
    setScaled(forwardAxis, runtime.specialNormal, f326(-10));
  } else {
    crossRoadSpace(forwardAxis, body.right, wheels.averageNormal);
  }
  const controlsLocked = runtime.raceMotionLocked || runtime.pressProtected1C0;
  if (input.forward > 0 && !controlsLocked) {
    let driveForce = f326(f326(runtime.liveForwardAccel + (context.giant?.forceBonus ?? 0)) * f326(runtime.driveScale));
    if (runtime.physicsState === 1) driveForce = f326(context.itemMode ? tuning.startForwardAccelItem ?? tuning.startForwardAccelSpeed : tuning.startForwardAccelSpeed);
    let boosterFactor = f326(1);
    if (runtime.physicsState >= 1 && runtime.physicsState <= 11) {
      const transformAnimation = runtime.physicsState !== 2 && [2, 4, 5, 6].includes(runtime.animationSlot);
      boosterFactor = tuning.useTransformBooster && transformAnimation ? f326(tuning.transAccelFactor) : f326(context.itemMode ? tuning.boostAccelFactorOnlyItem ?? tuning.boostAccelFactor : tuning.boostAccelFactor);
    }
    if (runtime.physicsState === 2 && context.speedRaceMode?.kind !== "grip") {
      boosterFactor = f326(boosterFactor * f326(tuning.driftBoostMulAccelFactor));
    }
    boosterFactor = f326(boosterFactor * f326(runtime.draftAccelerationScale));
    if (runtime.physicsState === 10) {
      boosterFactor = f326(boosterFactor * f326(tuning.dualMulAccelFactor));
    }
    if (runtime.instantAccelerationActive) {
      let instantFactor = f326(tuning.instAccelFactor);
      if (f326(tuning.wallCollGaugeMinVelBound) > runtime.cachedDisplaySpeedKmh) {
        instantFactor = f326(instantFactor * f326(2));
      }
      boosterFactor = f326(boosterFactor * instantFactor);
    }
    if (runtime.oneSubstepDrift) driveForce = f326(tuning.driftEscapeForce);
    const driveVector = scratch.v1;
    setScaled(driveVector, forwardAxis, driveForce);
    scale(driveVector, input.forward);
    scale(driveVector, boosterFactor);
    add(force, driveVector);
    if (forwardSpeed < 0) {
      const recoverySpeed = runtime.activeDrift || runtime.oneSubstepDrift ? runtime.bodySpeed : Math.min(f326(5), runtime.bodySpeed);
      setScaled(driveVector, body.forward, recoverySpeed);
      scale(driveVector, runtime.massGravityForce);
      add(force, driveVector);
    }
    runtime.reverseAccumulator = 0;
    return;
  }
  let braking = controlsLocked;
  if (input.reverse > 0 || controlsLocked) {
    braking = true;
    if (forwardSpeed < 0.5) {
      runtime.reverseAccumulator = f326(runtime.reverseAccumulator + seconds);
      if (forwardSpeed < -0.5) runtime.reverseAccumulator = 1;
      if (runtime.reverseAccumulator > 0.2 && !controlsLocked) {
        const reverseVector = scratch.v1;
        setScaled(reverseVector, forwardAxis, f326(-f326(
          f326(tuning.backwardAccel + (context.giant?.forceBonus ?? 0)) * f326(runtime.driveScale)
        )));
        scale(reverseVector, input.reverse);
        add(force, reverseVector);
        braking = false;
      }
      const reverseReady = runtime.reverseAccumulator > 0.2;
      if (braking && (!reverseReady && Math.abs(rightSpeed) < 0.2 || reverseReady && controlsLocked && forwardSpeed >= -0.5)) {
        clear(body.linearVelocity);
        braking = false;
      }
    }
  } else if (forwardSpeed >= -0.5 && forwardSpeed <= 0.5) {
    runtime.reverseAccumulator = f326(runtime.reverseAccumulator + seconds);
  }
  if (!braking) return;
  const travelDirection = scratch.v2;
  normalizeInto2(travelDirection, body.linearVelocity);
  setScaled(scratch.v3, body.up, dot(travelDirection, body.up));
  subtract(travelDirection, scratch.v3);
  const brakeForce = dot(travelDirection, forwardAxis) > f326(0.800000011920929) ? f326(tuning.gripBrake) : f326(tuning.slipBrake);
  setScaled(scratch.v3, travelDirection, brakeForce);
  subtract(force, scratch.v3);
}
function applyVelocityDrag(context, force, torque, full3DRail) {
  const { body, wheels, runtime, tuning, scratch } = context;
  const airFriction = f326(tuning.airFriction);
  const linearDrag = scratch.v0;
  const angularDrag = scratch.v1;
  const scaled2 = scratch.v2;
  clear(linearDrag);
  clear(angularDrag);
  setScaled(scaled2, body.linearVelocity, airFriction);
  subtract(linearDrag, scaled2);
  setScaled(scaled2, body.angularVelocity, airFriction);
  subtract(angularDrag, scaled2);
  if (full3DRail || wheels.grounded) {
    const surface3 = surfaceTag(wheels.roadDescriptor) ?? "";
    const roadFactor = surface3.length === 5 && surface3.slice(0, 2) === "DF" && surface3[3] === "." ? f326(f326(surface3.charCodeAt(2) - 48) + f326(f326(surface3.charCodeAt(4) - 48) * f326(0.1))) : f326(1);
    setScaled(scaled2, body.linearVelocity, length(body.linearVelocity));
    scale(scaled2, f326(runtime.liveDragFactor));
    scale(scaled2, f326(runtime.dragScale));
    scale(scaled2, f326(runtime.catchupDragScale));
    scale(scaled2, roadFactor);
    subtract(linearDrag, scaled2);
  }
  add(force, linearDrag);
  add(torque, angularDrag);
}
function integrateVehicleVelocity(context, seconds, force, torque, extraForce) {
  const { body, scratch, tuning } = context;
  add(force, extraForce);
  if (![force.x, force.y, force.z].every(Number.isFinite)) clear(body.linearVelocity);
  const mass = f326(tuning.mass);
  body.linearVelocity.x = f326(body.linearVelocity.x + f326(f326(force.x / mass) * seconds));
  body.linearVelocity.y = f326(body.linearVelocity.y + f326(f326(force.y / mass) * seconds));
  body.linearVelocity.z = f326(body.linearVelocity.z + f326(f326(force.z / mass) * seconds));
  const inverseInertia = f326(f326(12) / mass);
  const inertiaVelocity = scratch.v0;
  const gyroscopicTorque = scratch.v1;
  const angularChange = scratch.v2;
  inertiaVelocity.x = f326(f326(f326(inverseInertia * body.angularVelocity.x) + f326(0 * body.angularVelocity.y)) + f326(0 * body.angularVelocity.z));
  inertiaVelocity.y = f326(f326(f326(0 * body.angularVelocity.x) + f326(inverseInertia * body.angularVelocity.y)) + f326(0 * body.angularVelocity.z));
  inertiaVelocity.z = f326(f326(f326(0 * body.angularVelocity.x) + f326(0 * body.angularVelocity.y)) + f326(inverseInertia * body.angularVelocity.z));
  crossInto(gyroscopicTorque, body.angularVelocity, inertiaVelocity);
  angularChange.x = f326(torque.x - gyroscopicTorque.x);
  angularChange.y = f326(torque.y - gyroscopicTorque.y);
  angularChange.z = f326(torque.z - gyroscopicTorque.z);
  const deltaX = f326(f326(f326(inverseInertia * angularChange.x) + f326(0 * angularChange.y)) + f326(0 * angularChange.z));
  const deltaY = f326(f326(f326(0 * angularChange.x) + f326(inverseInertia * angularChange.y)) + f326(0 * angularChange.z));
  const deltaZ = f326(f326(f326(0 * angularChange.x) + f326(0 * angularChange.y)) + f326(inverseInertia * angularChange.z));
  angularChange.x = deltaX;
  angularChange.y = deltaY;
  angularChange.z = deltaZ;
  scale(angularChange, seconds);
  add(body.angularVelocity, angularChange);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/frame-update.ts
function clear2(vector4) {
  vector4.x = 0;
  vector4.y = 0;
  vector4.z = 0;
}
function advanceVehicleFrame(vehicle, elapsedMilliseconds, input, track) {
  const clock = vehicle.clock.advance(elapsedMilliseconds);
  const runtime = vehicle.runtime;
  runtime.currentUpdateMs = clock.nowMs;
  runtime.currentReverseSnapshot = Math.fround(input.reverse);
  const forwardAcceleration = runtime.liveForwardAccel;
  const dragFactor = runtime.liveDragFactor;
  vehicle.applyJumpSurfaceTuning();
  runtime.collisionMotionHit = false;
  runtime.collisionMotionStrength = 0;
  runtime.landingMotionTrigger = false;
  runtime.landingShockAudioStrength = 0;
  vehicle.updateEventGravity(clock.nowMs);
  vehicle.updateInstantWallCharge(clock.nowMs);
  if (runtime.fullPhysicsBypass || vehicle.giant?.frozen) {
    clear2(vehicle.body.linearVelocity);
    clear2(vehicle.body.angularVelocity);
    clear2(vehicle.scratch.force);
    clear2(vehicle.scratch.torque);
    clear2(runtime.stagedExternalForce);
    clear2(runtime.stagedExternalTorque);
    vehicle.updateStateTimerMilliseconds(clock.elapsedMs);
    if (runtime.fullPhysicsBypass) {
      for (const sliceMs of clock.slicesMs)
        vehicle.updateResetGaugeRefill(Math.fround(Math.fround(sliceMs) * Math.fround(1e-3)), clock.nowMs);
    }
    runtime.liveForwardAccel = forwardAcceleration;
    runtime.liveDragFactor = dragFactor;
    vehicle.updateModeScale(clock.nowMs);
    vehicle.updatePublicGauge();
    vehicle.itemEffects?.advanceWithoutPhysics(clock.elapsedMs);
  } else {
    vehicle.updateObstacleSuppressionTimer(clock.elapsedMs);
    for (const sliceMs of clock.slicesMs) {
      const seconds = Math.fround(Math.fround(sliceMs) * Math.fround(1e-3));
      if (vehicle.itemEffects?.holdsBody) vehicle.itemEffects.stepHeldSlice(seconds);
      else vehicle.stepSubstep(seconds, input, track);
      runtime.landingShockAudioStrength = Math.max(
        runtime.landingShockAudioStrength,
        runtime.collisionResponseMagnitudeB6C
      );
    }
    runtime.liveForwardAccel = forwardAcceleration;
    runtime.liveDragFactor = dragFactor;
    vehicle.updateModeScale(clock.nowMs);
  }
  vehicle.updateChargerExpiry(clock.nowMs);
  vehicle.updateCachedDisplaySpeed();
  vehicle.updateDualBooster();
  vehicle.updateTeamGauge(clock.nowMs);
  vehicle.updateTeamSlotWindow(clock.nowMs);
  vehicle.settleWallCollision(clock.nowMs);
  vehicle.syncPresentationFields();
  return clock;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/frame-pipeline.ts
var float3 = Math.fround;
var MAX_SUBSTEP_SECONDS = float3(0.0020000000949949026);
function addVector(target, value) {
  target.x = float3(target.x + value.x);
  target.y = float3(target.y + value.y);
  target.z = float3(target.z + value.z);
}
function subtractVector(target, value) {
  target.x = float3(target.x - value.x);
  target.y = float3(target.y - value.y);
  target.z = float3(target.z - value.z);
}
function advancePhysicsSubstep(vehicle, seconds, input, track) {
  seconds = float3(seconds);
  if (!(seconds > 0) || seconds > MAX_SUBSTEP_SECONDS)
    throw new Error("\u8F66\u8F86\u7269\u7406\u5B50\u6B65\u5FC5\u987B\u4F4D\u4E8E (0, f32(0.002)] \u79D2\u3002");
  const full3DRail = vehicle.runtime.motionMode === 2 || vehicle.runtime.motionMode === 3;
  const force = vehicle.scratch.force;
  const torque = vehicle.scratch.torque;
  vehicle.updateStateTimer(seconds);
  vehicle.updateDriftLifecycleTimers(seconds);
  vehicle.itemEffects?.beginSubstep(seconds);
  const itemSpin = vehicle.itemEffects?.suppressesDrive === true;
  if (vehicle.nitroSeamlessRequest && vehicle.tryConsumeNormalBooster(input))
    vehicle.nitroSeamlessRequest = false;
  vehicle.scanSpecialRoad(track);
  vehicle.rebuildBodyState(force, torque);
  vehicle.probeWheels(track, full3DRail);
  if (vehicle.runtime.motionMode === 0 && vehicle.wheels.railContactDescriptor)
    vehicle.enterRailMode();
  vehicle.applyResetSurfaceRequest();
  if (full3DRail) vehicle.applyFull3DRail(seconds, input, track, force, torque);
  if (vehicle.wheels.grounded || vehicle.runtime.mrContact || vehicle.runtime.hwContact) {
    if (!full3DRail) {
      if (vehicle.runtime.hwContact && !vehicle.wheels.grounded) {
        const normal = vehicle.runtime.specialNormal;
        const hoverForce = {
          x: float3(normal.x * float3(-10)),
          y: float3(normal.y * float3(-10)),
          z: float3(normal.z * float3(-10))
        };
        for (const factor of [vehicle.runtime.liveForwardAccel, vehicle.runtime.driveScale, float3(1.5)]) {
          hoverForce.x = float3(hoverForce.x * factor);
          hoverForce.y = float3(hoverForce.y * factor);
          hoverForce.z = float3(hoverForce.z * factor);
        }
        addVector(force, hoverForce);
      }
      vehicle.applySuspension(seconds, force, torque);
      if (!vehicle.runtime.driveSteeringSuppressed && !itemSpin)
        vehicle.applyLongitudinal(seconds, input, force);
      if (vehicle.runtime.delayedDriftRequest && vehicle.speedRaceMode?.kind !== "grip") {
        vehicle.runtime.delayedDriftRequest = false;
        if (vehicle.runtime.driftDecay <= 0) {
          vehicle.runtime.activeDrift = true;
          vehicle.runtime.triggerPhase = true;
          vehicle.runtime.driftTailLatch = vehicle.runtime.localForwardSpeed > 0;
        }
      }
      if (!vehicle.runtime.driveSteeringSuppressed && !itemSpin)
        vehicle.applySteeringAndTires(seconds, input, force, torque);
    }
    vehicle.applyRoadConsumers(seconds, force);
    vehicle.applyBoosterChargeSurface();
  } else if (!full3DRail) {
    vehicle.applyAirState(force, torque);
    vehicle.runtime.activeDrift = false;
    vehicle.runtime.oneSubstepDrift = false;
    vehicle.runtime.triggerPhase = false;
    vehicle.runtime.steeringEnvelope = 0;
  }
  vehicle.updateTachometerIncGauge(full3DRail);
  vehicle.applyDrag(force, torque, full3DRail);
  if (!full3DRail) {
    vehicle.captureRail(seconds, track);
    vehicle.returnToStandard(seconds, track);
  }
  if (vehicle.lteMotion) {
    if (full3DRail || vehicle.runtime.motionMode !== 0 || vehicle.runtime.raceMotionLocked || vehicle.runtime.fullPhysicsBypass || vehicle.runtime.pressProtected1C0)
      vehicle.lteMotion.interrupt();
    else
      vehicle.lteMotion.step(
        seconds,
        vehicle.body.right,
        vehicle.runtime.liveForwardAccel,
        vehicle.runtime.driveScale,
        vehicle.state.drifting,
        force
      );
  }
  vehicle.integrateVelocity(seconds, force, torque, vehicle.runtime.integrationExtraForce);
  vehicle.updateInstantAccelerationGauge(seconds);
  vehicle.accumulateDriftGauge(seconds, full3DRail);
  vehicle.accumulateSpeedGauge(seconds, full3DRail);
  vehicle.updateResetGaugeRefill(seconds, vehicle.runtime.currentUpdateMs);
  if (full3DRail) {
    vehicle.integrateFull3D(seconds);
  } else {
    addVector(vehicle.body.linearVelocity, vehicle.wheels.surfaceVelocity);
    const primaryCollision = vehicle.resolvePrimaryCollision(track, input);
    vehicle.updatePrimaryAutomaticResetTimers(primaryCollision, seconds);
    const obstacleCollision = vehicle.resolveStaticObstacles(track);
    vehicle.updateObstacleAutomaticResetTimer(obstacleCollision, seconds);
    if (vehicle.giant && (primaryCollision.lowHit || vehicle.giantObstacleLowHit))
      vehicle.giant.processWallCollision(
        vehicle.runtime.currentUpdateMs,
        vehicle.runtime.physicsState,
        vehicle.runtime.pressProtected1C0
      );
    vehicle.resolveTrackEvents(track);
    vehicle.applySupplementalWheelRecovery(track);
    vehicle.applySlipAlignment();
    vehicle.integrateStandardOrientation(seconds);
    vehicle.updateCollisionGaugeOwners(obstacleCollision);
    subtractVector(vehicle.body.linearVelocity, vehicle.wheels.surfaceVelocity);
  }
  const drifting = vehicle.runtime.activeDrift || vehicle.runtime.driftDecay > 0 || vehicle.runtime.oneSubstepDrift;
  vehicle.state.drifting = drifting;
  vehicle.state.driftTime = drifting ? float3(vehicle.state.driftTime + seconds) : 0;
  if (!drifting) vehicle.state.driftDirection = 0;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/surface-forces.ts
var float4 = Math.fround;
var WHEEL_OFFSETS = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1]
];
function scaleInto(target, value, factor) {
  target.x = float4(value.x * factor);
  target.y = float4(value.y * factor);
  target.z = float4(value.z * factor);
}
function addInto(target, value) {
  target.x = float4(target.x + value.x);
  target.y = float4(target.y + value.y);
  target.z = float4(target.z + value.z);
}
function subtractInto(target, value) {
  target.x = float4(target.x - value.x);
  target.y = float4(target.y - value.y);
  target.z = float4(target.z - value.z);
}
function dot2(left, right) {
  return float4(float4(float4(left.x * right.x) + float4(left.y * right.y)) + float4(left.z * right.z));
}
function crossInto2(target, left, right) {
  const x = float4(float4(left.y * right.z) - float4(left.z * right.y));
  const y = float4(float4(left.z * right.x) - float4(left.x * right.z));
  const z = float4(float4(left.x * right.y) - float4(left.y * right.x));
  target.x = x;
  target.y = y;
  target.z = z;
}
function applySuspensionForce(context, seconds, force, torque) {
  const spring = context.runtime.suspensionSpring;
  const positiveDamping = context.runtime.suspensionPositiveDamping;
  const negativeDamping = context.runtime.suspensionNegativeDamping;
  if (spring === void 0 || positiveDamping === void 0 || negativeDamping === void 0)
    throw new Error("P3528 suspension \u7CFB\u6570 producer \u5C1A\u672A\u7531\u51BB\u7ED3\u8FD0\u884C\u65F6\u8BC1\u636E\u95ED\u5408\u3002");
  const worldForce = context.scratch.v0;
  const worldTorque = context.scratch.v1;
  const worldUp = context.scratch.v2;
  worldForce.x = force.x;
  worldForce.y = float4(-force.z);
  worldForce.z = force.y;
  worldTorque.x = torque.x;
  worldTorque.y = float4(-torque.z);
  worldTorque.z = torque.y;
  worldUp.x = context.body.up.x;
  worldUp.y = float4(-context.body.up.z);
  worldUp.z = context.body.up.y;
  const normal = context.scratch.v3;
  const projectedForce = context.scratch.v4;
  const wheelOffset = context.scratch.v5;
  const wheelForce = context.scratch.v6;
  const torqueContribution = context.scratch.v7;
  for (let wheel = 0; wheel < 4; wheel += 1) {
    let springForce = float4(0);
    if (context.wheels.hit[wheel]) {
      const compressionDelta = context.wheels.compressionDelta[wheel];
      const damping = compressionDelta > 0 ? positiveDamping : negativeDamping;
      springForce = float4(float4(spring * context.wheels.compression[wheel]) + float4(float4(compressionDelta / seconds) * damping));
    }
    let verticalForce = float4(0);
    if (springForce > 0) {
      const wheelNormal = context.wheels.normals[wheel];
      normal.x = wheelNormal.x;
      normal.y = float4(-wheelNormal.z);
      normal.z = wheelNormal.y;
      verticalForce = float4(dot2(normal, worldUp) * springForce);
    }
    scaleInto(projectedForce, worldUp, verticalForce);
    addInto(worldForce, projectedForce);
    const [side, front] = WHEEL_OFFSETS[wheel];
    wheelOffset.x = float4(context.collisionShape.rawHalfWidth * side);
    wheelOffset.y = float4(float4(-context.collisionShape.rawHalfLength) * front);
    wheelOffset.z = float4(0);
    wheelForce.x = float4(0);
    wheelForce.y = float4(0);
    wheelForce.z = verticalForce;
    crossInto2(torqueContribution, wheelOffset, wheelForce);
    const leverage = float4(0.10000000149011612);
    torqueContribution.x = float4(torqueContribution.x * leverage);
    torqueContribution.y = float4(torqueContribution.y * leverage);
    torqueContribution.z = float4(torqueContribution.z * leverage);
    addInto(worldTorque, torqueContribution);
  }
  const gravity = context.runtime.gravity;
  wheelForce.x = gravity.x;
  wheelForce.y = float4(-gravity.z);
  wheelForce.z = gravity.y;
  scaleInto(torqueContribution, wheelForce, float4(context.tuning.mass));
  addInto(worldForce, torqueContribution);
  force.x = worldForce.x;
  force.y = worldForce.z;
  force.z = float4(-worldForce.y);
  torque.x = worldTorque.x;
  torque.y = worldTorque.z;
  torque.z = float4(-worldTorque.y);
}
function applyAirborneForces(context, force, torque) {
  const mass = float4(context.tuning.mass);
  for (const axis of ["x", "y", "z"]) {
    const gravityForce = float4(context.runtime.gravity[axis] * mass);
    force[axis] = float4(force[axis] + float4(gravityForce / context.runtime.gravityDivisor));
  }
  scaleInto(context.scratch.v0, context.body.angularVelocity, float4(30));
  subtractInto(torque, context.scratch.v0);
  if (!context.runtime.freeOrientationLatch && context.runtime.motionMode !== 4 && context.runtime.motionMode !== 6) return;
  const upY = float4(context.body.up.y);
  if (upY < float4(0.5)) {
    const correction = float4(float4(float4(1) - upY) * (context.body.right.y > 0 ? float4(90) : float4(-90)));
    torque.z = float4(torque.z - correction);
  }
  const forwardY = float4(context.body.forward.y);
  if (forwardY > float4(0.5))
    torque.x = float4(torque.x + float4(float4(forwardY + float4(1)) * float4(90)));
  else if (forwardY < float4(-0.5))
    torque.x = float4(torque.x - float4(float4(float4(1) - forwardY) * float4(90)));
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/drift-gauge.ts
var float5 = Math.fround;
function accumulateDriftCharge(context, seconds, full3DRail) {
  const { runtime, tuning } = context;
  if (context.itemMode || context.speedRaceMode?.kind === "grip" || !context.wheels.grounded && !full3DRail || !runtime.driftGaugeWindow || runtime.localForwardSpeed < 0) return;
  if (tuning.driftMaxGauge === 1) {
    runtime.pendingGauge = 1;
    return;
  }
  let charge = float5(float5(runtime.localRightSpeed * runtime.localRightSpeed) * seconds);
  if (full3DRail) charge = float5(charge * float5(2));
  runtime.driftGaugeElapsed = float5(runtime.driftGaugeElapsed + seconds);
  let weightedCharge;
  if (runtime.driftGaugeElapsed < 0.2)
    weightedCharge = float5(3 * charge);
  else if (runtime.driftGaugeElapsed < 0.5)
    weightedCharge = float5(1.5 * charge);
  else
    weightedCharge = float5(charge / float5(2 * runtime.driftGaugeElapsed));
  if (runtime.chargerEnabled && runtime.chargerActive)
    weightedCharge = float5(weightedCharge * tuning.driftGaugeFactor);
  runtime.pendingGauge = float5(runtime.pendingGauge + weightedCharge);
}
function commitDriftCharge(context) {
  const { runtime, tuning } = context;
  const charge = float5(runtime.committedGauge + runtime.pendingGauge);
  const max = float5(tuning.driftMaxGauge);
  runtime.committedGauge = charge < max ? charge : max;
  runtime.driftGaugeWindow = false;
  runtime.driftGaugeElapsed = 0;
  context.accumulateTeamGauge(runtime.pendingGauge);
  runtime.lastCommittedPending = runtime.pendingGauge;
  runtime.pendingGauge = 0;
}
function updateDriftWindows(context, seconds) {
  const { runtime } = context;
  if (runtime.driftLifecycleB50 > 0) {
    const remaining = float5(runtime.driftLifecycleB50 - seconds);
    runtime.driftLifecycleB50 = float5(0) < remaining ? remaining : float5(0);
  }
  if (runtime.driftLifecycleB44 > 0 || runtime.physicsState === 2) {
    runtime.driftLifecycleB44 = float5(runtime.driftLifecycleB44 - seconds);
    if (runtime.driftLifecycleB44 <= 0) {
      runtime.driftLifecycleB44 = 0;
      if (runtime.physicsState === 2) runtime.physicsState = 0;
    }
  }
}
function preserveDriftChargeAfterCollision(context, chargerCollision) {
  const { runtime, tuning } = context;
  if (!tuning.driftGaugeReset) return;
  const preserve = float5(tuning.driftGaguePreservePercent);
  if (preserve === 0) {
    runtime.driftTailLatch = false;
    runtime.driftGaugeWindow = false;
    runtime.driftGaugeElapsed = 0;
  }
  if (preserve !== 0)
    runtime.tachometerGaugePreserveMarker = runtime.pendingGauge > 0;
  const factor = chargerCollision && runtime.chargerEnabled && runtime.chargerActive ? float5(100) : preserve;
  runtime.pendingGauge = float5(runtime.pendingGauge * factor);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/track-collision.ts
var float6 = Math.fround;
var vector2 = (x = 0, y = 0, z = 0) => ({ x, y, z });
function product(left, right) {
  return Number.isNaN(right) ? float6(right) : Number.isNaN(left) ? float6(left) : float6(left * right);
}
function sum(left, right) {
  return Number.isNaN(right) ? float6(right) : Number.isNaN(left) ? float6(left) : float6(left + right);
}
function dot3(left, right) {
  return sum(
    sum(product(left.x, right.x), product(left.z, right.z)),
    product(left.y, right.y)
  );
}
function length2(value) {
  return float6(Math.sqrt(dot3(value, value)));
}
function scale2(value, factor) {
  return vector2(float6(value.x * factor), float6(value.y * factor), float6(value.z * factor));
}
function subtract2(left, right) {
  return vector2(float6(left.x - right.x), float6(left.y - right.y), float6(left.z - right.z));
}
function addInto2(target, value) {
  target.x = float6(target.x + value.x);
  target.y = float6(target.y + value.y);
  target.z = float6(target.z + value.z);
}
function subtractInto2(target, value) {
  target.x = float6(target.x - value.x);
  target.y = float6(target.y - value.y);
  target.z = float6(target.z - value.z);
}
function resolveVehicleTrackCollision(context, track, input) {
  let responseHit = false;
  let lowHit = false;
  const { body, collisionShape, runtime, scratch } = context;
  const verticalOffset = collisionShape.rawHeight > 1 ? float6(float6(0.4) * collisionShape.rawHeight) : collisionShape.rawHeight;
  const box = scratch.obb;
  scratch.v0.x = float6(body.up.x * verticalOffset);
  scratch.v0.y = float6(body.up.y * verticalOffset);
  scratch.v0.z = float6(body.up.z * verticalOffset);
  box.center.x = float6(body.position.x + scratch.v0.x);
  box.center.y = float6(body.position.y + scratch.v0.y);
  box.center.z = float6(body.position.z + scratch.v0.z);
  box.axes[0] = body.right;
  box.axes[1] = body.forward;
  box.axes[2] = body.up;
  box.halfExtents[0] = float6(collisionShape.rawHalfWidth * collisionShape.scaleX);
  box.halfExtents[1] = float6(collisionShape.rawHalfLength * collisionShape.scaleY);
  box.halfExtents[2] = float6(float6(0.699999988079071) * verticalOffset);
  for (const hit of track.queryObb(box)) {
    const normal = scale2(hit.normal, 1);
    const incidentSpeed = dot3(normal, body.linearVelocity);
    if (incidentSpeed >= 0) continue;
    const incoming = scale2(normal, incidentSpeed);
    const lateralVelocity = subtract2(body.linearVelocity, incoming);
    responseHit = true;
    runtime.steeringEnvelope = 0;
    if (normal.y > float6(0.65) || runtime.mrContact || runtime.hwContact) {
      const rebound = float6(float6(0.699999988079071) * Math.abs(dot3(body.forward, normal)));
      body.linearVelocity = subtract2(lateralVelocity, scale2(incoming, rebound));
      runtime.collisionResponseMagnitudeB6C = length2(incoming);
      context.applyHighObstacleAngularResponse(normal);
      context.captureRail(0, track);
      continue;
    }
    lowHit = true;
    context.countOrdinaryResultCrash();
    context.applyCollisionDriftGaugePreserve(true);
    const impact = length2(incoming);
    if (impact > float6(10)) runtime.strongLateralCollision = true;
    runtime.collisionMotionHit = true;
    runtime.collisionMotionStrength = Math.max(runtime.collisionMotionStrength, impact);
    runtime.collisionAudioStrength = Math.max(runtime.collisionAudioStrength, impact);
    const slideSpeed = length2(lateralVelocity);
    const lateralRecoil = Math.min(
      float6(float6(1.5) * impact),
      float6(float6(0.6000000238418579) * slideSpeed)
    );
    const slideDirection = slideSpeed > 0 ? vector2(
      float6(lateralVelocity.x / slideSpeed),
      float6(lateralVelocity.y / slideSpeed),
      float6(lateralVelocity.z / slideSpeed)
    ) : vector2();
    const recoil = subtract2(scale2(incoming, float6(-1.5)), scale2(slideDirection, lateralRecoil));
    recoil.y = 0;
    if (dot3(body.linearVelocity, body.linearVelocity) < float6(100) && !runtime.activeDrift && context.wheels.grounded && input.forward === 1 && (input.rawSteer === 1 || input.rawSteer === -1)) {
      const backward = scale2(body.forward, -1);
      const backwardLength = length2(backward);
      const backwardDirection = vector2(
        float6(backward.x / backwardLength),
        float6(backward.y / backwardLength),
        float6(backward.z / backwardLength)
      );
      let alignment = dot3(normal, backwardDirection);
      const turnAmplifier = dot3(normal, scale2(body.right, input.rawSteer)) >= 0 ? float6(float6(alignment * alignment) * alignment) : Math.max(alignment = float6(2 - alignment), float6(1.5));
      const steeringScale = float6(float6(float6(3) * alignment) + float6(1));
      const incomingDirection = vector2(
        float6(incoming.x / impact),
        float6(incoming.y / impact),
        float6(incoming.z / impact)
      );
      subtractInto2(recoil, scale2(incomingDirection, steeringScale));
      const steer = input.rawSteer * (input.steeringInverted ? -1 : 1);
      addInto2(recoil, scale2(scale2(body.right, steeringScale), steer));
      body.angularVelocity.y = float6(body.angularVelocity.y + float6(float6(float6(float6(6) * turnAmplifier) + float6(2)) * steer));
      runtime.steeringCollisionAudioGain = float6(
        float6(Math.max(alignment, float6(1)) * float6(0.30000001192092896)) + float6(0.10000000149011612)
      );
    }
    addInto2(body.linearVelocity, recoil);
    context.applyWallObstacleAngularResponse(normal);
  }
  const result = scratch.primaryResult;
  result.responseHit = responseHit;
  result.lowHit = lowHit;
  return result;
}
function resolveVehicleObstacleCollisions(context, track) {
  context.giantObstacleLowHit = false;
  if (!track.queryObstacleObb || context.runtime.obstacleSuppressionLatch) return false;
  const box = context.secondaryCollisionBox();
  let responseHit = false;
  let positiveDirection = false;
  let negativeDirection = false;
  for (const obstacle of track.queryObstacleObb(box)) {
    const normal = scale2(obstacle.normal, 1);
    const motion = scale2(obstacle.motion, float6(obstacle.velFactor));
    const drivenIntoSurface = float6(float6(motion.x * normal.x) + float6(motion.z * normal.z)) < -0.7;
    const velocity = context.body.linearVelocity;
    let incoming;
    let lateralVelocity;
    if (drivenIntoSurface) {
      if (dot3(normal, velocity) < 0) {
        const halfVelocity = scale2(velocity, 0.5);
        incoming = scale2(normal, dot3(normal, halfVelocity));
        lateralVelocity = subtract2(halfVelocity, incoming);
      }
    } else {
      const relativeVelocity = subtract2(velocity, scale2(motion, 1.6180000305175781));
      if (dot3(normal, relativeVelocity) < 0) {
        incoming = scale2(normal, dot3(normal, relativeVelocity));
        lateralVelocity = subtract2(velocity, incoming);
      }
    }
    if (incoming && lateralVelocity) {
      responseHit = true;
      if (normal.y > 0.6499999761581421) {
        const rebound = float6(float6(0.699999988079071) * Math.abs(dot3(normal, context.body.forward)));
        context.body.linearVelocity = subtract2(lateralVelocity, scale2(incoming, rebound));
        context.runtime.collisionResponseMagnitudeB6C = length2(incoming);
        context.applyHighObstacleAngularResponse(normal);
        context.captureRail(0, track);
      } else {
        context.giantObstacleLowHit = true;
        context.applyCollisionDriftGaugePreserve(false);
        const impact = length2(incoming);
        if (impact > float6(10)) context.runtime.strongLateralCollision = true;
        context.runtime.collisionMotionHit = true;
        context.runtime.collisionMotionStrength = Math.max(
          context.runtime.collisionMotionStrength,
          impact
        );
        context.runtime.collisionAudioStrength = Math.max(
          context.runtime.collisionAudioStrength,
          impact
        );
        const slideSpeed = length2(lateralVelocity);
        const lateralRecoil = Math.min(
          float6(float6(1.5) * impact),
          float6(float6(0.6000000238418579) * slideSpeed)
        );
        const slideDirection = slideSpeed > 0 ? vector2(
          float6(lateralVelocity.x / slideSpeed),
          float6(lateralVelocity.y / slideSpeed),
          float6(lateralVelocity.z / slideSpeed)
        ) : vector2();
        const recoil = subtract2(
          scale2(incoming, float6(-1.5)),
          scale2(slideDirection, lateralRecoil)
        );
        recoil.y = 0;
        addInto2(context.body.linearVelocity, recoil);
        context.applyWallObstacleAngularResponse(normal);
      }
      context.runtime.steeringEnvelope = 0;
    }
    if (obstacle.pressMode === "hard-stop") {
      context.activateHardPress();
      continue;
    }
    if (obstacle.pressMode === "directional") {
      if (motion.z > 0 && motion.x === 0 && motion.y === 0 || motion.x < 0 && motion.z === 0 && motion.y === 0) positiveDirection = true;
      if (motion.z < 0 && motion.x === 0 && motion.y === 0 || motion.x > 0 && motion.z === 0 && motion.y === 0) negativeDirection = true;
      if (motion.y < -50 && motion.x < float6(0.01) && motion.z === 0) {
        if (context.visualScaleMode() === 0) context.activateDirectionalPress(1);
      } else if ((Math.abs(motion.x) > 0 || Math.abs(motion.z) > 0) && positiveDirection && negativeDirection && context.visualScaleMode() === 0) {
        context.activateDirectionalPress(2);
      }
    }
  }
  return responseHit;
}
function applyHighContactAngularResponse(context, normal) {
  const up = context.body.up;
  const axis = vector2(
    float6(float6(normal.y * up.z) - float6(normal.z * up.y)),
    float6(float6(normal.z * up.x) - float6(normal.x * up.z)),
    float6(float6(normal.x * up.y) - float6(normal.y * up.x))
  );
  context.body.angularVelocity.x = float6(context.body.angularVelocity.x - float6(dot3(axis, context.body.right) * float6(0.1)));
  context.body.angularVelocity.z = float6(context.body.angularVelocity.z - float6(dot3(axis, context.body.forward) * float6(0.1)));
}
function applyWallContactAngularResponse(context, normal) {
  const forwardContact = dot3(normal, context.body.forward);
  const rightContact = dot3(normal, context.body.right);
  const halfImpact = Math.abs(float6(dot3(normal, context.body.linearVelocity) * float6(0.5)));
  const impulseScale = Math.min(float6(30), Math.max(float6(1), halfImpact));
  const yaw = Math.abs(float6(forwardContact * float6(0.8))) <= Math.abs(rightContact) ? float6(float6(forwardContact * (rightContact <= 0 ? float6(1) : float6(-1))) * impulseScale) : float6(float6(rightContact * (forwardContact <= 0 ? float6(-1) : float6(1))) * impulseScale);
  const impulse = vector2(0, yaw, 0);
  if (dot3(impulse, context.body.angularVelocity) <= 1)
    addInto2(context.body.angularVelocity, impulse);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/steering-tires.ts
var float7 = Math.fround;
var HALF_WHEELBASE = float7(0.5);
var PI = float7(3.141592025756836);
var PHYSICS_SUBSTEP = float7(0.0020000000949949026);
var ROAD_BLEND = [float7(2), float7(0.5)];
var TIRE_ROAD_TABLE = [
  [120, 0, 0, 1, 0, 0, 1, 1, 1, 1, 1],
  [120, 0, 0, 1, 0, 0, 1, 1, 1, 1, 1],
  [340, -1, -1, 1, 0, 0, 1, 0.6, 1, 1, 1],
  [120, 0, 0, 1, 0, 0, 1, 0.85, 1, 1, 1],
  [180, 0, 0, 0.5, 0, 0, 1, 0.6, 1, 1, 1],
  [120, -2, -2, 1, 0, 0, 1, 1, 1, 1, 1]
];
var minimum = (limit, value) => value < limit ? value : limit;
var maximum = (limit, value) => limit < value ? value : limit;
function surfaceKind(descriptor) {
  return descriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value;
}
function applySteeringTireForces(context, seconds, input, force, torque) {
  const { runtime, tuning, body } = context;
  if (runtime.driveSteeringSuppressed) return;
  const motorcycle = tuning.motorcycleType;
  const gravityForce = runtime.massGravityForce;
  const forwardSpeed = runtime.localForwardSpeed;
  const lateralSpeed = runtime.localRightSpeed;
  const groundSpeed = float7(Math.sqrt(float7(float7(forwardSpeed * forwardSpeed) + float7(lateralSpeed * lateralSpeed))));
  const direction = forwardSpeed > 0 ? float7(1) : float7(-1);
  const rawSteer = float7(input.rawSteer);
  const steer = float7(rawSteer * (input.steeringInverted ? float7(-1) : float7(1)));
  const maxSteerRadians = float7(float7(PI * float7(tuning.maxSteerDeg)) / float7(180));
  let steeringAngle = float7(steer * maxSteerRadians);
  const speedConstraint = float7(Math.abs(float7(float7(
    float7(forwardSpeed / float7(tuning.steerConstraint)) * float7(runtime.steeringExponentialScale)
  ) * float7(runtime.catchupSteeringScale))));
  steeringAngle = float7(float7(Math.exp(float7(-speedConstraint))) * steeringAngle);
  if (input.forward !== 0 && float7(runtime.steeringEnvelope * steeringAngle) > 0 && Math.abs(runtime.steeringEnvelope) < Math.abs(steeringAngle))
    steeringAngle = runtime.steeringEnvelope;
  else
    runtime.steeringEnvelope = steeringAngle;
  runtime.steeringAngle = steeringAngle;
  let frontGrip = float7(0);
  let rearGrip = float7(0);
  let leanTorque = float7(0);
  let ordinaryTurn = false;
  let road = surfaceKind(context.wheels.roadDescriptor) === "dirt" ? 1 : surfaceKind(context.wheels.roadDescriptor) === "slip" ? 2 : 0;
  const firstDriftSlice = runtime.oneSubstepDrift;
  const driftingAtEntry = runtime.activeDrift || firstDriftSlice;
  runtime.oneSubstepDrift = false;
  if (groundSpeed > float7(5)) {
    const frontYaw = float7(float7(body.angularVelocity.y * HALF_WHEELBASE) / groundSpeed);
    const rearYaw = float7(float7(body.angularVelocity.y * HALF_WHEELBASE) / groundSpeed);
    let lateralRatio = float7(lateralSpeed / groundSpeed);
    if (motorcycle) {
      const transient = minimum(
        float7(Math.abs(runtime.tireTransient) * float7(2)),
        float7(0.9900000095367432)
      );
      lateralRatio = float7(lateralRatio / float7(float7(float7(0.9000000357627869) * transient) + float7(1.1399999856948853)));
    }
    if (road > 0 && runtime.forwardOneShot) {
      const roadValues = TIRE_ROAD_TABLE[road * 2];
      if (Math.abs(lateralRatio) > float7(roadValues[7]) && !(runtime.driftLifecycleB44 > 0) && context.speedRaceMode?.kind !== "grip") {
        road = 0;
        runtime.driftLifecycleB50 = 0;
        runtime.driftLifecycleB44 = float7(0.5);
        runtime.physicsState = 2;
        runtime.stateRemainingMs = 0;
      }
    }
    if (!runtime.activeDrift && !runtime.triggerPhase && Math.abs(lateralSpeed) > float7(Math.abs(forwardSpeed) * float7(1.2)) && groundSpeed > float7(15)) runtime.oneSubstepDrift = true;
    if (runtime.triggerPhase) {
      runtime.tireEnvelope = 0;
      runtime.tireEnvelopeRate = 0;
      frontGrip = 0;
      rearGrip = float7(float7(-gravityForce * float7(tuning.frontGripFactor)) * float7(float7(tuning.driftTrigFactor) * float7(steer * maxSteerRadians)));
      if (motorcycle) rearGrip = float7(rearGrip * float7(1.0800000429153442));
      const timerActive = runtime.triggerTimer > 0;
      if (timerActive) {
        runtime.triggerTimer = float7(runtime.triggerTimer - seconds);
        if (!(runtime.triggerTimer > 0)) {
          runtime.triggerTimer = 0;
          runtime.triggerPhase = false;
          if (!runtime.driftGaugeWindow) {
            runtime.driftGaugeWindow = true;
            runtime.driftGaugeElapsed = 0;
            runtime.pendingGauge = 0;
          }
        }
      } else {
        runtime.triggerTimer = float7(tuning.driftTrigTime);
        runtime.driftDecay = float7(runtime.triggerTimer * float7(2));
        runtime.triggerRawSteer = rawSteer;
      }
      if (motorcycle && timerActive && Math.abs(runtime.tireTransient) < float7(float7(6) * float7(0.10999999940395355)))
        runtime.tireTransient = float7(runtime.tireTransient + float7(PHYSICS_SUBSTEP * runtime.triggerRawSteer));
    } else if (runtime.activeDrift || runtime.driftDecay > 0 || runtime.oneSubstepDrift || runtime.roadTransient > 0) {
      runtime.motorcycleDriftTimestampMs = runtime.currentUpdateMs >>> 0;
      if (road === 1) {
        const roadValues = TIRE_ROAD_TABLE[3];
        const speedFraction = float7(groundSpeed / float7(roadValues[0]));
        const blend = minimum(float7(speedFraction * speedFraction), float7(1));
        if (runtime.activeDrift) {
          runtime.tireEnvelope = float7(float7(float7(float7(float7(1) - runtime.tireEnvelope) * float7(1e-6)) * blend) + runtime.tireEnvelope);
          runtime.tireEnvelopeRate = float7(float7(float7(float7(1) - runtime.tireEnvelopeRate) * float7(5e-3)) + runtime.tireEnvelopeRate);
          force.x = float7(force.x * float7(float7(1) - runtime.tireEnvelopeRate));
          force.y = float7(force.y * float7(float7(1) - runtime.tireEnvelopeRate));
          force.z = float7(force.z * float7(float7(1) - runtime.tireEnvelopeRate));
          if (runtime.tireEnvelope > float7(1)) runtime.tireEnvelope = float7(1);
          const frontAngle = float7(float7(steer * maxSteerRadians) * float7(roadValues[9]));
          const frontFactor = float7(float7(tuning.frontGripFactor) + float7(roadValues[1]));
          const rearFactor = float7(float7(tuning.rearGripFactor) + float7(roadValues[2]) - runtime.tireEnvelopeRate);
          frontGrip = float7(float7(gravityForce * frontFactor) * float7(float7(float7(frontAngle * direction) - lateralRatio) - frontYaw));
          rearGrip = float7(float7(gravityForce * rearFactor) * float7(float7(-lateralRatio) + rearYaw));
          frontGrip = float7(float7(float7(tuning.driftSlipFactor) * runtime.tireEnvelope) * frontGrip);
          rearGrip = float7(float7(float7(tuning.driftSlipFactor) * runtime.tireEnvelope) * rearGrip);
        } else {
          runtime.tireEnvelope = float7(float7(float7(1) - runtime.tireEnvelope) * float7(1e-3) + runtime.tireEnvelope);
          runtime.tireEnvelopeRate = 0;
          const frontAngle = float7(steeringAngle * float7(roadValues[10]));
          frontGrip = float7(float7(gravityForce * float7(float7(tuning.frontGripFactor) + float7(roadValues[4]))) * float7(float7(float7(frontAngle * direction) - lateralRatio) - frontYaw));
          rearGrip = float7(float7(gravityForce * float7(float7(tuning.rearGripFactor) + float7(roadValues[5]))) * float7(float7(-lateralRatio) + rearYaw));
          frontGrip = float7(float7(float7(tuning.driftSlipFactor) * float7(roadValues[6])) * frontGrip);
          rearGrip = float7(float7(float7(tuning.driftSlipFactor) * float7(roadValues[6])) * rearGrip);
        }
        runtime.roadTransient = maximum(float7(runtime.roadTransient - seconds), float7(0));
      } else if (runtime.activeDrift) {
        const roadValues = TIRE_ROAD_TABLE[road * 2 + 1];
        frontGrip = float7(float7(gravityForce * float7(float7(tuning.frontGripFactor) + float7(roadValues[1]))) * float7(float7(float7(float7(steer * maxSteerRadians) * direction) - lateralRatio) - frontYaw));
        rearGrip = float7(float7(gravityForce * float7(float7(tuning.rearGripFactor) + float7(roadValues[2]))) * float7(float7(-lateralRatio) + rearYaw));
        frontGrip = float7(float7(float7(tuning.driftSlipFactor) * float7(roadValues[3])) * frontGrip);
        rearGrip = float7(float7(float7(tuning.driftSlipFactor) * float7(roadValues[3])) * rearGrip);
      } else {
        frontGrip = float7(float7(gravityForce * float7(tuning.frontGripFactor)) * float7(float7(float7(steeringAngle * direction) - lateralRatio) - frontYaw));
        rearGrip = float7(float7(gravityForce * float7(tuning.rearGripFactor)) * float7(float7(-lateralRatio) + rearYaw));
        frontGrip = float7(float7(tuning.driftSlipFactor) * frontGrip);
        rearGrip = float7(float7(tuning.driftSlipFactor) * rearGrip);
      }
      leanTorque = float7(float7(-float7(frontGrip + rearGrip)) * float7(tuning.driftLeanFactor));
      if (!(runtime.bodySpeed > float7(10))) leanTorque = float7(leanTorque * float7(0.5));
      if (motorcycle) {
        if (Math.abs(runtime.tireTransient) < float7(float7(6) * float7(0.10999999940395355)))
          runtime.tireTransient = float7(runtime.tireTransient + float7(PHYSICS_SUBSTEP * runtime.triggerRawSteer));
        leanTorque = float7(leanTorque * float7(-0.3499999940395355));
        runtime.motorcycleTransientTorque = float7(Math.abs(leanTorque));
      }
      runtime.driftDecay = maximum(float7(runtime.driftDecay - seconds), float7(0));
    } else {
      ordinaryTurn = true;
      if (runtime.tireTransient > 0)
        runtime.tireTransient = maximum(float7(0), float7(runtime.tireTransient - float7(2e-3)));
      else if (runtime.tireTransient < 0)
        runtime.tireTransient = minimum(float7(0), float7(runtime.tireTransient + float7(2e-3)));
      if (road > 0) {
        const roadValues = TIRE_ROAD_TABLE[road * 2];
        const speedFraction = float7(groundSpeed / float7(roadValues[0]));
        const blend = minimum(float7(float7(float7(ROAD_BLEND[0] * speedFraction) * speedFraction) + ROAD_BLEND[1]), float7(1));
        const surfaceAngle = float7(road === 2 ? float7(steer * maxSteerRadians) * blend : float7(float7(1) + blend) * steeringAngle);
        frontGrip = float7(float7(gravityForce * float7(tuning.frontGripFactor)) * float7(float7(float7(surfaceAngle * direction) - lateralRatio) - frontYaw));
        rearGrip = float7(float7(gravityForce * float7(tuning.rearGripFactor)) * float7(float7(-lateralRatio) + rearYaw));
        frontGrip = float7(float7(float7(tuning.driftSlipFactor) * float7(roadValues[3])) * frontGrip);
        rearGrip = float7(float7(float7(tuning.driftSlipFactor) * float7(roadValues[3])) * rearGrip);
      } else {
        frontGrip = float7(float7(gravityForce * float7(tuning.frontGripFactor)) * float7(float7(float7(steeringAngle * direction) - lateralRatio) - frontYaw));
        rearGrip = float7(float7(gravityForce * float7(tuning.rearGripFactor)) * float7(float7(-lateralRatio) + rearYaw));
      }
      leanTorque = float7(float7(-float7(frontGrip + rearGrip)) * float7(tuning.steerLeanFactor));
      if (motorcycle) {
        const elapsed = (runtime.currentUpdateMs >>> 0) - runtime.motorcycleDriftTimestampMs >>> 0;
        leanTorque = elapsed > 700 ? float7(leanTorque * float7(-4)) : float7(0);
        runtime.motorcycleTransientTorque = 0;
      }
      if (runtime.driftGaugeWindow) context.commitDriftGauge();
    }
  } else {
    if (runtime.tireTransient > 0)
      runtime.tireTransient = maximum(float7(0), float7(runtime.tireTransient - float7(4e-3)));
    else if (runtime.tireTransient < 0)
      runtime.tireTransient = minimum(float7(0), float7(runtime.tireTransient + float7(4e-3)));
    runtime.activeDrift = false;
    runtime.triggerTimer = 0;
    runtime.driftDecay = 0;
    runtime.triggerPhase = false;
    runtime.driftTailLatch = false;
    runtime.motorcycleTransientTorque = 0;
    if (runtime.driftGaugeWindow) context.commitDriftGauge();
    const frontYaw = float7(float7(body.angularVelocity.y * HALF_WHEELBASE) / float7(5));
    const rearYaw = float7(float7(body.angularVelocity.y * HALF_WHEELBASE) / float7(5));
    const lateralRatio = float7(lateralSpeed / float7(5));
    const nearStopAngle = groundSpeed < float7(0.5) ? 0 : float7(steeringAngle * direction);
    frontGrip = float7(float7(gravityForce * float7(tuning.frontGripFactor)) * float7(float7(nearStopAngle - lateralRatio) - frontYaw));
    rearGrip = float7(float7(gravityForce * float7(tuning.rearGripFactor)) * float7(float7(-lateralRatio) + rearYaw));
  }
  const totalGrip = float7(frontGrip + rearGrip);
  const yawTorque = float7(float7(HALF_WHEELBASE * frontGrip) - float7(HALF_WHEELBASE * rearGrip));
  const cornerDrag = float7(ordinaryTurn ? float7(-Math.abs(totalGrip)) * float7(tuning.cornerDrawFactor) : 0);
  const transverseForce = context.scratch.v0;
  for (const axis of ["x", "y", "z"]) {
    transverseForce[axis] = float7(
      float7(float7(body.right[axis] * totalGrip) + float7(float7(-body.forward[axis]) * cornerDrag)) + float7(body.up[axis] * float7(0))
    );
    force[axis] = float7(force[axis] + transverseForce[axis]);
  }
  torque.y = float7(torque.y + yawTorque);
  torque.z = float7(torque.z - leanTorque);
  if (motorcycle)
    context.state.motorcyclePresentation = float7(float7(runtime.tireTransient * float7(-0.5)) * float7(6));
  if (runtime.driftTailLatch && driftingAtEntry && !runtime.activeDrift && !runtime.oneSubstepDrift && runtime.driftLifecycleB50 === 0) {
    runtime.driftTailLatch = forwardSpeed > 0;
    runtime.driftLifecycleB50 = float7(0.5);
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/road-consumers.ts
var float8 = Math.fround;
var JUMP_COOLDOWN = float8(0.30000001192092896);
var UP = { x: 0, y: 1, z: 0 };
function surface(descriptor) {
  return descriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value ?? "";
}
function parseFloat32(value) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? float8(parsed) : 0;
}
function pairMagnitude(text, tensIndex, unitsIndex) {
  const tens = float8(float8(text.charCodeAt(tensIndex) - 48) * float8(20));
  const units = float8(float8(text.charCodeAt(unitsIndex) - 48) * float8(2));
  return float8(tens + units);
}
function copyScaled(target, source, scalar) {
  target.x = float8(source.x * scalar);
  target.y = float8(source.y * scalar);
  target.z = float8(source.z * scalar);
}
function add2(target, source) {
  target.x = float8(target.x + source.x);
  target.y = float8(target.y + source.y);
  target.z = float8(target.z + source.z);
}
function subtractInto3(target, left, right) {
  target.x = float8(left.x - right.x);
  target.y = float8(left.y - right.y);
  target.z = float8(left.z - right.z);
}
function length3(value) {
  const multiply = (left, right) => Number.isNaN(right) ? float8(right) : Number.isNaN(left) ? float8(left) : float8(left * right);
  const sum9 = (left, right) => Number.isNaN(right) ? float8(right) : Number.isNaN(left) ? float8(left) : float8(left + right);
  return float8(Math.sqrt(sum9(sum9(
    multiply(value.x, value.x),
    multiply(value.z, value.z)
  ), multiply(value.y, value.y))));
}
function applyRoadSurfaceConsumers(context, seconds, force) {
  const tag = surface(context.wheels.roadDescriptor);
  const { body, scratch, runtime } = context;
  if (tag.slice(0, 2) === "BH" && tag[4] === ".") {
    const strength = parseFloat32(tag.slice(3, 6));
    const target = scratch.v0;
    target.x = parseFloat32(tag.slice(7, 10));
    target.y = parseFloat32(tag.slice(15, 18));
    target.z = float8(-parseFloat32(tag.slice(11, 14)));
    const offset = scratch.v1;
    subtractInto3(offset, target, body.position);
    const distance2 = length3(offset);
    const unit = scratch.v2;
    if (distance2 !== 0) {
      unit.x = float8(offset.x / distance2);
      unit.y = float8(offset.y / distance2);
      unit.z = float8(offset.z / distance2);
    } else {
      unit.x = offset.x;
      unit.y = offset.y;
      unit.z = offset.z;
    }
    const inverseDistance = scratch.v3;
    inverseDistance.x = float8(unit.x / distance2);
    inverseDistance.y = float8(unit.y / distance2);
    inverseDistance.z = float8(unit.z / distance2);
    const acceleration = scratch.v4;
    copyScaled(acceleration, inverseDistance, float8(strength * float8(25)));
    acceleration.y = 0;
    add2(body.linearVelocity, acceleration);
  }
  if (tag.slice(0, 2) === "MZ" && tag[4] === ".") {
    const strength = parseFloat32(tag.slice(3, 6));
    const target = {
      x: parseFloat32(tag.slice(7, 10)),
      y: 0,
      z: float8(-parseFloat32(tag.slice(11, 14)))
    };
    const offset = {
      x: float8(target.x - body.position.x),
      y: float8(target.y - body.position.y),
      z: float8(target.z - body.position.z)
    };
    offset.y = 0;
    body.linearVelocity = {
      x: float8(offset.x * strength),
      y: float8(offset.y * strength),
      z: float8(offset.z * strength)
    };
    context.setRoadActionState(16, 3e3);
  }
  if (tag.length === 5 && tag.slice(0, 2) === "BS" && tag[3] === ".") {
    const high = float8(float8(tag.charCodeAt(2) - 48) * float8(1e4));
    const low = float8(float8(tag.charCodeAt(4) - 48) * float8(1e3));
    const strength = float8(float8(high + low) * float8(3));
    const speed2 = length3(body.linearVelocity);
    const currentDirection = scratch.v0;
    if (speed2 > 0) {
      currentDirection.x = float8(body.linearVelocity.x / speed2);
      currentDirection.y = float8(body.linearVelocity.y / speed2);
      currentDirection.z = float8(body.linearVelocity.z / speed2);
    } else {
      currentDirection.x = 0;
      currentDirection.y = 0;
      currentDirection.z = 0;
    }
    const wanted = scratch.v1;
    copyScaled(wanted, context.wheels.auxiliaryDirection, strength);
    const current = scratch.v2;
    copyScaled(current, currentDirection, strength);
    const retention = float8(0.699999988079071);
    current.x = float8(current.x * retention);
    current.y = float8(current.y * retention);
    current.z = float8(current.z * retention);
    const difference = scratch.v3;
    subtractInto3(difference, wanted, current);
    force.x = difference.x;
    force.y = difference.y;
    force.z = difference.z;
    context.setRoadActionState(13, 1e3);
  }
  const elapsed = float8(seconds);
  runtime.roadCooldown = elapsed <= runtime.roadCooldown ? float8(runtime.roadCooldown - elapsed) : 0;
  if (runtime.roadCooldown !== 0) return;
  if (tag.length >= 5 && tag.slice(0, 2) === "JM") {
    let vertical;
    let directional;
    if (tag.length === 9 && tag[3] === "." && tag[5] === "/" && tag[7] === ".") {
      vertical = pairMagnitude(tag, 2, 4);
      directional = pairMagnitude(tag, 6, 8);
    } else if (tag[3] === ".") {
      vertical = pairMagnitude(tag, 2, 4);
      directional = vertical;
    }
    if (vertical !== void 0 && directional !== void 0) {
      copyScaled(scratch.v0, UP, vertical);
      copyScaled(scratch.v1, context.wheels.auxiliaryDirection, directional);
      add2(scratch.v0, scratch.v1);
      add2(body.linearVelocity, scratch.v0);
      runtime.roadCooldown = JUMP_COOLDOWN;
      context.setRoadActionState(14, 1e3);
      context.requestMotionMode(false, 6);
    }
    return;
  }
  if (tag.slice(0, 2) === "DJ") {
    const parts = tag.slice(2).split("/");
    if (parts.length < 3) return;
    const values = parts.slice(0, 3).map(parseFloat32);
    body.linearVelocity = { x: values[0], y: values[2], z: float8(-values[1]) };
    runtime.roadCooldown = JUMP_COOLDOWN;
    context.setRoadActionState(15, 1e3);
    context.requestMotionMode(false, 6);
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/wheel-probe.ts
var float9 = Math.fround;
var wheelCorners = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1]
];
var wheelHeight = float9(0.5);
function scaleInto2(target, source, amount) {
  target.x = float9(source.x * amount);
  target.y = float9(source.y * amount);
  target.z = float9(source.z * amount);
}
function add3(target, source) {
  target.x = float9(target.x + source.x);
  target.y = float9(target.y + source.y);
  target.z = float9(target.z + source.z);
}
var product2 = (left, right) => Number.isNaN(right) ? float9(right) : Number.isNaN(left) ? float9(left) : float9(left * right);
var sum2 = (left, right) => Number.isNaN(right) ? float9(right) : Number.isNaN(left) ? float9(left) : float9(left + right);
function roadDot(left, right) {
  return sum2(
    sum2(product2(left.x, right.x), product2(left.z, right.z)),
    product2(left.y, right.y)
  );
}
function probeVehicleWheels(vehicle, track, roadOnly) {
  const { runtime, wheels, scratch, body, collisionShape } = vehicle;
  const wasWorkingContact = runtime.contactWorking;
  for (let wheel = 0; wheel < 4; wheel += 1) {
    scratch.oldCompression[wheel] = wheels.compression[wheel];
  }
  runtime.contactWorking = false;
  wheels.grounded = false;
  wheels.hit.fill(false);
  wheels.averageNormal.x = 0;
  wheels.averageNormal.y = 0;
  wheels.averageNormal.z = 0;
  wheels.roadDescriptor = void 0;
  wheels.railContactDescriptor = void 0;
  wheels.auxiliaryDirection = { x: 0, y: 1, z: 0 };
  wheels.obstacleRayHit = false;
  let contacts = 0;
  const unscaledShape = collisionShape.scaleX === 1 && collisionShape.scaleY === 1 && collisionShape.rawHeight === 1;
  const wheelPosition = float9(unscaledShape ? vehicle.tuning.wheelPosition : float9(vehicle.tuning.wheelPosition) * float9(collisionShape.scaleY));
  const side = scratch.v0;
  scaleInto2(scratch.v4, body.right, float9(collisionShape.rawHalfWidth));
  scaleInto2(side, scratch.v4, wheelPosition);
  const forward = scratch.v1;
  scaleInto2(scratch.v4, body.forward, float9(collisionShape.rawHalfLength));
  scaleInto2(forward, scratch.v4, wheelPosition);
  for (let wheel = 0; wheel < 4; wheel += 1) {
    const [sideSign, forwardSign] = wheelCorners[wheel];
    const origin = scratch.v2;
    scaleInto2(scratch.v4, body.up, wheelHeight);
    origin.x = float9(body.position.x + scratch.v4.x);
    origin.y = float9(body.position.y + scratch.v4.y);
    origin.z = float9(body.position.z + scratch.v4.z);
    scaleInto2(scratch.v4, side, sideSign);
    add3(origin, scratch.v4);
    scaleInto2(scratch.v4, forward, forwardSign);
    add3(origin, scratch.v4);
    const direction = scratch.v3;
    scaleInto2(direction, body.up, float9(-2 * wheelHeight));
    const specialContact = runtime.mrContact || runtime.hwContact;
    const hit = track.rayQuery(origin, direction, specialContact ? !roadOnly : roadOnly);
    if (!hit) {
      wheels.compression[wheel] = 0;
      wheels.compressionDelta[wheel] = 0;
      const emptyNormal = scratch.zeroNormals[wheel];
      emptyNormal.x = 0;
      emptyNormal.y = 0;
      emptyNormal.z = 0;
      wheels.normals[wheel] = emptyNormal;
      continue;
    }
    wheels.hit[wheel] = true;
    wheels.grounded = true;
    runtime.contactWorking = true;
    wheels.obstacleRayHit = hit.obstacleSource === true;
    contacts += 1;
    wheels.normals[wheel] = { ...hit.normal };
    add3(wheels.averageNormal, hit.normal);
    if (!wheels.railContactDescriptor && hit.roadDescriptor?.road && hit.roadDescriptor.road.attributes.find((attribute) => attribute.name === "rail")?.value) {
      wheels.railContactDescriptor = hit.roadDescriptor;
    }
    if (!wheels.roadDescriptor) {
      wheels.roadDescriptor = hit.roadDescriptor;
      wheels.auxiliaryDirection = { ...hit.auxiliaryDirection };
    }
    const penetration = float9(roadDot(hit.point, body.up) - float9(roadDot(body.position, body.up) - wheelHeight));
    const adjusted = vehicle.visualScaleMode() === 1 ? float9(penetration + float9(1e-3)) : penetration;
    const compression = Math.min(float9(2 * wheelHeight), Math.max(0, adjusted));
    wheels.compression[wheel] = compression;
    wheels.compressionDelta[wheel] = float9(compression - scratch.oldCompression[wheel]);
    if (wheel === 0) add3(wheels.surfaceVelocity, hit.surfaceVelocity);
  }
  if (contacts > 0) {
    wheels.averageNormal.x = float9(wheels.averageNormal.x / float9(contacts));
    wheels.averageNormal.y = float9(wheels.averageNormal.y / float9(contacts));
    wheels.averageNormal.z = float9(wheels.averageNormal.z / float9(contacts));
  }
  runtime.contactRisingEdge = wheels.grounded && !wasWorkingContact;
  runtime.landingMotionTrigger ||= runtime.contactRisingEdge;
  runtime.shockWaveRequest ||= runtime.contactRisingEdge;
  if (contacts > 2) runtime.freeOrientationLatch = false;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/wheel-recovery.ts
var float10 = Math.fround;
var wheelCorners2 = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1]
];
var widthInset = float10(0.800000011920929);
var originLift = float10(0.5);
var restoredVerticalSpeed = float10(0.18000000715255737);
function setScaled2(target, source, scalar) {
  target.x = float10(source.x * scalar);
  target.y = float10(source.y * scalar);
  target.z = float10(source.z * scalar);
}
function scale3(target, scalar) {
  target.x = float10(target.x * scalar);
  target.y = float10(target.y * scalar);
  target.z = float10(target.z * scalar);
}
function add4(target, value) {
  target.x = float10(target.x + value.x);
  target.y = float10(target.y + value.y);
  target.z = float10(target.z + value.z);
}
function recoverUnconfirmedWheelContacts(vehicle, track) {
  if (!vehicle.wheels.grounded) return;
  let contacts = 0;
  for (let wheel = 0; wheel < 4; wheel += 1) {
    if (vehicle.wheels.hit[wheel]) contacts += 1;
  }
  if (contacts === 0 || contacts === 4) return;
  const origin = vehicle.scratch.v0;
  const offset = vehicle.scratch.v1;
  const direction = vehicle.scratch.v2;
  direction.x = 0;
  direction.y = float10(-2);
  direction.z = -0;
  for (let wheel = 0; wheel < 4; wheel += 1) {
    if (vehicle.wheels.hit[wheel]) continue;
    const [widthSign, lengthSign] = wheelCorners2[wheel];
    origin.x = vehicle.body.position.x;
    origin.y = vehicle.body.position.y;
    origin.z = vehicle.body.position.z;
    setScaled2(offset, vehicle.body.right, vehicle.collisionShape.rawHalfWidth);
    scale3(offset, widthSign);
    scale3(offset, widthInset);
    add4(origin, offset);
    setScaled2(offset, vehicle.body.forward, vehicle.collisionShape.rawHalfLength);
    scale3(offset, lengthSign);
    scale3(offset, widthInset);
    add4(origin, offset);
    setScaled2(offset, vehicle.body.up, originLift);
    add4(origin, offset);
    origin.y = float10(origin.y + float10(1));
    if (track.rayQuery(origin, direction, false)) contacts += 1;
  }
  if (contacts === 4) {
    vehicle.body.linearVelocity.y = float10(
      vehicle.body.linearVelocity.y + restoredVerticalSpeed
    );
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/slip-alignment.ts
var float11 = Math.fround;
var product3 = (left, right) => Number.isNaN(right) ? float11(right) : Number.isNaN(left) ? float11(left) : float11(left * right);
var sum3 = (left, right) => Number.isNaN(right) ? float11(right) : Number.isNaN(left) ? float11(left) : float11(left + right);
function speed(value) {
  return float11(Math.sqrt(sum3(sum3(
    product3(value.x, value.x),
    product3(value.z, value.z)
  ), product3(value.y, value.y))));
}
function applySlipSurfaceAlignment(context) {
  const { runtime, wheels, body } = context;
  const surface3 = wheels.roadDescriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value;
  if (runtime.forwardOneShot && surface3 === "slip" && runtime.driftLifecycleB44 > 0) {
    const tangent = context.scratch.v0;
    const right = body.right;
    const normal = wheels.averageNormal;
    const rightX = right.x, rightY = float11(-right.z), rightZ = right.y;
    const normalX = normal.x, normalY = float11(-normal.z), normalZ = normal.y;
    tangent.x = float11(float11(rightY * normalZ) - float11(rightZ * normalY));
    tangent.y = float11(float11(rightX * normalY) - float11(rightY * normalX));
    tangent.z = float11(-float11(float11(rightZ * normalX) - float11(rightX * normalZ)));
    const magnitude = speed(body.linearVelocity);
    for (const axis of ["x", "y", "z"]) {
      tangent[axis] = float11(tangent[axis] * magnitude);
      tangent[axis] = float11(tangent[axis] * float11(0.5));
      body.linearVelocity[axis] = float11(body.linearVelocity[axis] * float11(0.5));
      body.linearVelocity[axis] = float11(body.linearVelocity[axis] + tangent[axis]);
    }
  }
  runtime.forwardOneShot = false;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/motion-state.ts
var float12 = Math.fround;
function beginRoadAction(vehicle, physicsState, milliseconds) {
  const current = vehicle.runtime.physicsState;
  if (current >= 13 && current <= 16) return;
  vehicle.runtime.physicsState = physicsState;
  vehicle.runtime.stateRemainingMs = milliseconds;
  vehicle.state.boostTime = 0;
}
function advanceStateTimerSeconds(vehicle, seconds) {
  vehicle.updateStateTimerMilliseconds(Math.round(seconds * 1e3));
}
function advanceStateTimerMilliseconds(vehicle, milliseconds) {
  const runtime = vehicle.runtime;
  if (runtime.stateRemainingMs <= 0) {
    if (runtime.physicsState !== 0 && runtime.physicsState !== 2) {
      runtime.physicsState = 0;
    }
    return;
  }
  runtime.stateRemainingMs = Math.max(0, runtime.stateRemainingMs - milliseconds);
  if (runtime.stateRemainingMs === 0) runtime.physicsState = 0;
  vehicle.state.boostTime = runtime.physicsState >= 1 && runtime.physicsState <= 11 ? runtime.stateRemainingMs * 1e-3 : 0;
}
function accumulateSpeedCharge(vehicle, seconds, full3DRail) {
  const { runtime, tuning } = vehicle;
  if (!runtime.tachometerIncGauge || vehicle.itemMode) return;
  runtime.driftGaugeElapsed = float12(runtime.driftGaugeElapsed + seconds);
  let chargeRate = float12(tuning.chargeBoostBySpeed);
  if (runtime.chargerEnabled && runtime.chargerActive) {
    chargeRate = float12(chargeRate + float12(tuning.chargeBoostBySpeedAdded));
  }
  let gain = float12(seconds * chargeRate);
  if (full3DRail) gain = float12(gain * float12(2));
  const updated = float12(runtime.committedGauge + gain);
  const cap = float12(Math.max(float12(tuning.driftMaxGauge), float12(1)));
  runtime.committedGauge = updated >= cap ? cap : updated;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/contact-preparation.ts
var float13 = Math.fround;
var product4 = (left, right) => Number.isNaN(right) ? float13(right) : Number.isNaN(left) ? float13(left) : float13(left * right);
var sum4 = (left, right) => Number.isNaN(right) ? float13(right) : Number.isNaN(left) ? float13(left) : float13(left + right);
function roadDot2(left, right) {
  return sum4(
    sum4(product4(left.x, right.x), product4(left.z, right.z)),
    product4(left.y, right.y)
  );
}
function clear3(vector4) {
  vector4.x = 0;
  vector4.y = 0;
  vector4.z = 0;
}
function surface2(vehicle) {
  return vehicle.wheels.roadDescriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value;
}
function rebuildVehicleBodyState(vehicle, force, torque) {
  const { body, wheels, runtime } = vehicle;
  Object.assign(force, runtime.stagedExternalForce);
  Object.assign(torque, runtime.stagedExternalTorque);
  clear3(runtime.stagedExternalForce);
  clear3(runtime.stagedExternalTorque);
  clear3(wheels.surfaceVelocity);
  runtime.localForwardSpeed = roadDot2(body.linearVelocity, body.forward);
  runtime.localRightSpeed = roadDot2(body.linearVelocity, body.right);
  runtime.localUpSpeed = roadDot2(body.linearVelocity, body.up);
  runtime.bodySpeed = float13(Math.sqrt(roadDot2(body.linearVelocity, body.linearVelocity)));
}
function applyBoosterChargeRoad(vehicle) {
  if (surface2(vehicle) !== "bcharge") return;
  const limit = float13(Math.max(vehicle.tuning.driftMaxGauge, 1));
  vehicle.runtime.committedGauge = float13(Math.min(
    limit,
    float13(vehicle.runtime.committedGauge + float13(1.6))
  ));
}
function updateSpeedChargeEligibility(vehicle, full3DRail) {
  const { runtime, tuning } = vehicle;
  const maximum2 = float13(Math.max(float13(tuning.driftMaxGauge), float13(1)));
  runtime.tachometerIncGauge = float13(tuning.chargeBoostBySpeed) !== 0 && maximum2 !== float13(1) && (full3DRail || runtime.contactWorking) && runtime.physicsState === 0 && !runtime.driftGaugeWindow && float13(runtime.cachedDisplaySpeedKmh) >= float13(tuning.autoChargeLowSpeed);
}
function applyJumpRoadTuning(vehicle) {
  if (!vehicle.wheels.grounded || surface2(vehicle) !== "\uC810\uD504") return;
  vehicle.runtime.liveForwardAccel = float13(6e3);
  vehicle.runtime.liveDragFactor = float13(0.5);
}
function requestResetRoad(vehicle) {
  if (surface2(vehicle) === "\uB9AC\uC14B") vehicle.runtime.railResetRequest = true;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/automatic-reset.ts
var float14 = Math.fround;
function updatePrimaryCollisionResetTimers(vehicle, collision, seconds) {
  vehicle.runtime.automaticResetLowCollisionTime = vehicle.advanceAutomaticResetTimer(
    vehicle.runtime.automaticResetLowCollisionTime,
    !collision.responseHit || !collision.lowHit,
    seconds,
    float14(1)
  );
  vehicle.runtime.automaticResetHighCollisionTime = vehicle.advanceAutomaticResetTimer(
    vehicle.runtime.automaticResetHighCollisionTime,
    !collision.responseHit || collision.lowHit,
    seconds,
    float14(1)
  );
}
function updateObstacleCollisionResetTimer(vehicle, collided, seconds) {
  vehicle.runtime.automaticResetObstacleTime = vehicle.advanceAutomaticResetTimer(
    vehicle.runtime.automaticResetObstacleTime,
    !collided,
    seconds,
    float14(0.4)
  );
}
function advanceCollisionResetTimer(vehicle, elapsed, interrupted, seconds, threshold) {
  if (interrupted) return 0;
  const next = float14(elapsed + seconds);
  if (next > threshold) vehicle.runtime.automaticResetRequest = true;
  return next;
}
function activateDirectionalCollisionPress(vehicle, mode) {
  vehicle.runtime.pressState = mode;
  vehicle.setVisualScaleMode(mode);
  vehicle.flyingPetListeners.forEach((listener) => listener(false));
  vehicle.runtime.obstacleSuppressionRemainingMs = 2e3;
  vehicle.runtime.automaticResetRequest = true;
  vehicle.itemEffects?.requestCrushReset();
}
function activateHardCollisionPress(vehicle) {
  vehicle.runtime.pressState = 1;
  vehicle.setVisualScaleMode(1);
  vehicle.flyingPetListeners.forEach((listener) => listener(false));
  vehicle.runtime.obstacleSuppressionRemainingMs = 500;
  vehicle.runtime.pressProtected1C0 = true;
  vehicle.body.linearVelocity.x = 0;
  vehicle.body.linearVelocity.y = 0;
  vehicle.body.linearVelocity.z = 0;
  vehicle.body.angularVelocity.x = 0;
  vehicle.body.angularVelocity.y = 0;
  vehicle.body.angularVelocity.z = 0;
  vehicle.runtime.collisionResponseMagnitudeB6C = 0;
  vehicle.runtime.obstacleSuppressionLatch = true;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/special-road.ts
var float15 = Math.fround;
var bodyHalfHeight = float15(0.5);
var rayWidth = float15(0.800000011920929);
var standardGravity = float15(-58.80000305175781);
var roadGravity = float15(-9.800000190734863);
function copyInto(target, source) {
  target.x = source.x;
  target.y = source.y;
  target.z = source.z;
}
function scaledInto(target, source, amount) {
  target.x = float15(source.x * amount);
  target.y = float15(source.y * amount);
  target.z = float15(source.z * amount);
}
function sumInto(target, left, right) {
  target.x = float15(left.x + right.x);
  target.y = float15(left.y + right.y);
  target.z = float15(left.z + right.z);
}
function add5(target, source) {
  target.x = float15(target.x + source.x);
  target.y = float15(target.y + source.y);
  target.z = float15(target.z + source.z);
}
function cross2(left, right) {
  return {
    x: float15(float15(left.y * right.z) - float15(left.z * right.y)),
    y: float15(float15(left.z * right.x) - float15(left.x * right.z)),
    z: float15(float15(left.x * right.y) - float15(left.y * right.x))
  };
}
var product5 = (left, right) => Number.isNaN(right) ? float15(right) : Number.isNaN(left) ? float15(left) : float15(left * right);
var sum5 = (left, right) => Number.isNaN(right) ? float15(right) : Number.isNaN(left) ? float15(left) : float15(left + right);
function length4(value) {
  return float15(Math.sqrt(sum5(
    sum5(product5(value.x, value.x), product5(value.z, value.z)),
    product5(value.y, value.y)
  )));
}
function normalized(value) {
  const magnitude = length4(value);
  return magnitude === 0 ? { x: 1, y: 1, z: 1 } : {
    x: float15(value.x / magnitude),
    y: float15(value.y / magnitude),
    z: float15(value.z / magnitude)
  };
}
function scanSpecialRoadSurfaces(vehicle, track) {
  vehicle.scanSpecialRoadPrefix(track, "MR", float15(-2)) || vehicle.scanSpecialRoadPrefix(track, "HW", float15(-10));
}
function scanSpecialRoadStrip(vehicle, track, prefix, rayLength) {
  const { body, wheels, runtime, scratch, collisionShape } = vehicle;
  const right = scratch.v0, forward = scratch.v1, up = scratch.v2;
  copyInto(right, body.right);
  copyInto(forward, body.forward);
  copyInto(up, body.up);
  const halfUp = scratch.v3;
  scaledInto(halfUp, up, bodyHalfHeight);
  const probeOrigin = scratch.v4;
  scaledInto(scratch.v11, forward, collisionShape.rawHalfLength);
  scaledInto(scratch.v11, scratch.v11, rayWidth);
  sumInto(probeOrigin, body.position, scratch.v11);
  add5(probeOrigin, halfUp);
  const initialRay = scratch.v10;
  scaledInto(initialRay, halfUp, float15(-2));
  const initialHit = track.rayQuery(probeOrigin, initialRay, true);
  if (initialHit) wheels.roadDescriptor = initialHit.roadDescriptor;
  const surface3 = wheels.roadDescriptor?.road.attributes.find((attribute) => attribute.name === "surface")?.value;
  if (surface3?.slice(0, 2) !== prefix) {
    if (prefix === "MR") runtime.mrContact = false;
    else runtime.hwContact = false;
    runtime.gravity = { x: 0, y: standardGravity, z: -0 };
    return false;
  }
  runtime.contactWorking = true;
  if (prefix === "MR") runtime.mrContact = true;
  else runtime.hwContact = true;
  runtime.specialNormal = { x: 0, y: 0, z: -0 };
  const sampleCount = runtime.cachedDisplaySpeedKmh <= 50 ? 25 : runtime.cachedDisplaySpeedKmh <= 100 ? 18 : runtime.cachedDisplaySpeedKmh <= 180 ? 14 : 10;
  const halfWidth = scratch.v5;
  scaledInto(halfWidth, right, collisionShape.rawHalfWidth);
  scaledInto(halfWidth, halfWidth, rayWidth);
  const halfLength = scratch.v6;
  scaledInto(halfLength, forward, collisionShape.rawHalfLength);
  scaledInto(halfLength, halfLength, rayWidth);
  const center = scratch.v7;
  sumInto(center, body.position, halfUp);
  const samplingRay = scratch.v8;
  scaledInto(samplingRay, halfUp, rayLength);
  const increment = float15(float15(2) / float15(sampleCount - 1));
  let hits = 0;
  for (let sample = 0; sample < sampleCount; sample += 1) {
    const along = float15(increment * float15(sample));
    const forwardWeight = float15(float15(along * float15(-1)) + float15(1));
    const sideWeight = sample % 2 === 0 ? float15(along - float15(1)) : forwardWeight;
    const sampleOrigin = scratch.v9;
    scaledInto(scratch.v10, halfLength, forwardWeight);
    sumInto(sampleOrigin, center, scratch.v10);
    scaledInto(scratch.v11, halfWidth, sideWeight);
    add5(sampleOrigin, scratch.v11);
    const hit = track.rayQuery(sampleOrigin, samplingRay, true);
    if (hit) {
      add5(runtime.specialNormal, hit.normal);
      hits += 1;
    }
  }
  if (hits !== 0) {
    runtime.specialNormal.x = float15(runtime.specialNormal.x / float15(hits));
    runtime.specialNormal.y = float15(runtime.specialNormal.y / float15(hits));
    runtime.specialNormal.z = float15(runtime.specialNormal.z / float15(hits));
    body.up = { ...runtime.specialNormal };
    body.forward = cross2(right, runtime.specialNormal);
    if (prefix === "HW") body.right = normalized(cross2(runtime.specialNormal, body.forward));
    runtime.gravity = {
      x: float15(float15(runtime.specialNormal.x * roadGravity) * float15(6)),
      y: float15(float15(runtime.specialNormal.y * roadGravity) * float15(6)),
      z: float15(float15(runtime.specialNormal.z * roadGravity) * float15(6))
    };
  }
  return true;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/rail-transitions.ts
var float16 = Math.fround;
var halfHeight = float16(0.5);
function enterVehicleRailMode(vehicle) {
  const { runtime } = vehicle;
  if (runtime.motionMode === 2 || runtime.motionMode === 3) return;
  runtime.motionMode = 1;
  runtime.railCaptureDelay = float16(0.009999999776482582);
  runtime.railCaptureTimeout = float16(1.6180000305175781);
  const speedKmh = float16(runtime.bodySpeed * float16(3.5999999046325684));
  if (speedKmh < 100) {
    const difference = float16(float16(100) - speedKmh);
    runtime.railCaptureTimeout = float16(runtime.railCaptureTimeout + float16(float16(difference * difference) / float16(1e3)));
  }
  runtime.railRelativeOrientation = [
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 1 }
  ];
  runtime.railScalar0 = 0;
  runtime.railScalar1 = 0;
  runtime.railScalar2 = 0;
  runtime.railBadGeometryTimer = 0;
}
function requestVehicleMotionMode(vehicle, liftFromRail, nextMode) {
  const { runtime } = vehicle;
  const previousMode = runtime.motionMode;
  if (liftFromRail && (previousMode === 2 || previousMode === 3)) {
    runtime.stagedExternalForce = {
      x: float16(vehicle.body.up.x * float16(6e5)),
      y: float16(vehicle.body.up.y * float16(6e5)),
      z: float16(vehicle.body.up.z * float16(6e5))
    };
  }
  if (previousMode !== 0) {
    runtime.railReturnTimer = float16(nextMode === 5 ? 1 : 0.10000000149011612);
    runtime.motionMode = nextMode;
  }
}
function returnVehicleToRoad(vehicle, seconds, track) {
  const { runtime, wheels, body } = vehicle;
  if (runtime.motionMode !== 4 && runtime.motionMode !== 5 && runtime.motionMode !== 6) return;
  let road = wheels.roadDescriptor;
  if (!wheels.grounded) {
    const halfUp = {
      x: float16(body.up.x * halfHeight),
      y: float16(body.up.y * halfHeight),
      z: float16(body.up.z * halfHeight)
    };
    road = track.rayQuery({
      x: float16(body.position.x + halfUp.x),
      y: float16(body.position.y + halfUp.y),
      z: float16(body.position.z + halfUp.z)
    }, {
      x: float16(halfUp.x * float16(-2)),
      y: float16(halfUp.y * float16(-2)),
      z: float16(halfUp.z * float16(-2))
    }, false)?.roadDescriptor;
  }
  const rail = road?.road.attributes.find((attribute) => attribute.name === "rail")?.value;
  if (!road || rail) return;
  runtime.railReturnTimer = float16(runtime.railReturnTimer - seconds);
  if (runtime.railReturnTimer < 0) {
    if (runtime.motionMode === 4 || runtime.motionMode === 5 && (!track.associateRoute || !track.associateRoute(vehicle, body.position))) {
      runtime.railResetRequest = true;
    }
    runtime.motionMode = 0;
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/rail-capture.ts
var float17 = Math.fround;
var halfHeight2 = float17(0.5);
var product6 = (left, right) => Number.isNaN(right) ? float17(right) : Number.isNaN(left) ? float17(left) : float17(left * right);
var sum6 = (left, right) => Number.isNaN(right) ? float17(right) : Number.isNaN(left) ? float17(left) : float17(left + right);
function distance(left, right) {
  const dx = float17(left.x - right.x);
  const dy = float17(left.y - right.y);
  const dz = float17(left.z - right.z);
  return float17(Math.sqrt(sum6(sum6(product6(dx, dx), product6(dz, dz)), product6(dy, dy))));
}
function captureVehicleRail(vehicle, seconds, track) {
  const { runtime, wheels, body } = vehicle;
  if (runtime.motionMode !== 1) return;
  let road;
  if (wheels.grounded) {
    road = wheels.railContactDescriptor ?? wheels.roadDescriptor;
  } else {
    const halfUp = {
      x: float17(body.up.x * halfHeight2),
      y: float17(body.up.y * halfHeight2),
      z: float17(body.up.z * halfHeight2)
    };
    road = track.rayQuery({
      x: float17(body.position.x + halfUp.x),
      y: float17(body.position.y + halfUp.y),
      z: float17(body.position.z + halfUp.z)
    }, {
      x: float17(halfUp.x * float17(-2)),
      y: float17(halfUp.y * float17(-2)),
      z: float17(halfUp.z * float17(-2))
    }, true)?.roadDescriptor;
  }
  const railId = road?.road.attributes.find((attribute) => attribute.name === "rail")?.value;
  if (!railId) {
    runtime.railCaptureTimeout = float17(runtime.railCaptureTimeout - seconds);
    if (runtime.railCaptureTimeout < 0) vehicle.requestMotionMode(false, 5);
    return;
  }
  runtime.railCaptureDelay = float17(runtime.railCaptureDelay - seconds);
  if (!(runtime.railCaptureDelay < 0)) return;
  const sample = track.sampleRoute?.(vehicle, 0, 0);
  const captureDistance = track.railCaptureDistance?.();
  if (!sample || captureDistance === void 0) {
    throw new Error("rail capture \u7F3A\u5C11\u539F\u7248 route sampler \u6216 theme distance\u3002");
  }
  if (sample.sampled && distance(body.position, sample.point) < captureDistance && sample.point.y < float17(body.position.y + float17(1))) {
    if (!track.lookupRailConfig) throw new Error("rail capture \u7F3A\u5C11 rail.bml lookup\u3002");
    if (vehicle.produceRailFrame(0, track)) {
      runtime.railConfig = { ...track.lookupRailConfig(railId) };
      runtime.railEntryTimerA = float17(float17(vehicle.tuning.driftTrigTime * runtime.bodySpeed) / float17(20));
      runtime.railEntryTimerB = float17(vehicle.tuning.driftTrigTime * float17(0.5));
      const unfinishedDrift = !!runtime.driftTailLatch && !!(runtime.activeDrift || runtime.oneSubstepDrift || runtime.driftGaugeWindow) && !((runtime.driftLifecycleB50 ?? 0) > 0) && !((runtime.driftLifecycleB44 ?? 0) > 0);
      if (unfinishedDrift) runtime.railDriftBoostPending = true;
      else delete runtime.railDriftBoostPending;
      runtime.motionMode = 2;
    }
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/rail-frame.ts
var float18 = Math.fround;
var product7 = (left, right) => Number.isNaN(right) ? float18(right) : Number.isNaN(left) ? float18(left) : float18(left * right);
var sum7 = (left, right) => Number.isNaN(right) ? float18(right) : Number.isNaN(left) ? float18(left) : float18(left + right);
function dot4(left, right) {
  return sum7(sum7(product7(left.x, right.x), product7(left.z, right.z)), product7(left.y, right.y));
}
function length5(vector4) {
  return float18(Math.sqrt(dot4(vector4, vector4)));
}
function cross3(left, right) {
  return {
    x: float18(float18(left.y * right.z) - float18(left.z * right.y)),
    y: float18(float18(left.z * right.x) - float18(left.x * right.z)),
    z: float18(float18(left.x * right.y) - float18(left.y * right.x))
  };
}
function produceVehicleRailFrame(vehicle, seconds, track) {
  if (!track.refreshRouteProjection || !track.sampleRoute) {
    throw new Error("full3D rail \u7F3A\u5C11\u539F\u7248 route projection/sampler\u3002");
  }
  track.refreshRouteProjection(vehicle, vehicle.body.position);
  const sample = track.sampleRoute(vehicle, 1, 0);
  if (!sample.sampled) throw new Error("full3D rail route sample \u6CA1\u6709\u76F8\u90BB frame\u3002");
  vehicle.runtime.railPoint = { ...sample.point };
  if (!sample.surface.includes("rail")) {
    vehicle.requestMotionMode(true, 6);
    return false;
  }
  const displacement = {
    x: float18(sample.point.x - vehicle.body.position.x),
    y: float18(sample.point.y - vehicle.body.position.y),
    z: float18(sample.point.z - vehicle.body.position.z)
  };
  if (length5(displacement) < float18(0.30000001192092896) || dot4(displacement, sample.direction) < 0) {
    vehicle.runtime.railBadGeometryTimer = float18(vehicle.runtime.railBadGeometryTimer + seconds);
    if (vehicle.runtime.railBadGeometryTimer > float18(0.5)) vehicle.runtime.railResetRequest = true;
    return false;
  }
  vehicle.runtime.railBadGeometryTimer = 0;
  const reverse = {
    x: float18(sample.direction.x * float18(-1)),
    y: float18(sample.direction.y * float18(-1)),
    z: float18(sample.direction.z * float18(-1))
  };
  const railRight = cross3(reverse, sample.up);
  const railUp = cross3(railRight, reverse);
  vehicle.runtime.railFrame = [
    { x: railRight.x, y: float18(-sample.direction.x), z: railUp.x },
    { x: float18(-railRight.z), y: sample.direction.z, z: float18(-railUp.z) },
    { x: railRight.y, y: float18(-sample.direction.y), z: railUp.y }
  ];
  return true;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/rail-dynamics.ts
var float19 = Math.fround;
var releasePi = float19(3.141592025756836);
var product8 = (left, right) => Number.isNaN(right) ? float19(right) : Number.isNaN(left) ? float19(left) : float19(left * right);
var sum8 = (left, right) => Number.isNaN(right) ? float19(right) : Number.isNaN(left) ? float19(left) : float19(left + right);
function dot5(left, right) {
  return sum8(sum8(product8(left.x, right.x), product8(left.z, right.z)), product8(left.y, right.y));
}
function length6(vector4) {
  return float19(Math.sqrt(dot5(vector4, vector4)));
}
function scaled(vector4, factor) {
  return { x: float19(vector4.x * factor), y: float19(vector4.y * factor), z: float19(vector4.z * factor) };
}
function add6(target, other) {
  target.x = float19(target.x + other.x);
  target.y = float19(target.y + other.y);
  target.z = float19(target.z + other.z);
}
function subtract3(target, other) {
  target.x = float19(target.x - other.x);
  target.y = float19(target.y - other.y);
  target.z = float19(target.z - other.z);
}
function scale4(target, factor) {
  target.x = float19(target.x * factor);
  target.y = float19(target.y * factor);
  target.z = float19(target.z * factor);
}
function applyVehicleRailDynamics(vehicle, seconds, input, track, force, torque) {
  const { body, runtime, tuning } = vehicle;
  if (!vehicle.produceRailFrame(seconds, track)) {
    if (!runtime.railFrame) throw new Error("full3D rail \u9996\u6B21 frame \u65E0\u6548\uFF0C\u62D2\u7EDD\u4F7F\u7528\u672A\u521D\u59CB\u5316 BF8\u3002");
    return;
  }
  const config = runtime.railConfig;
  if (!config) throw new Error("full3D rail \u5C1A\u672A\u5B89\u88C5 rail.bml config\u3002");
  const target = {
    x: float19(runtime.railPoint.x + float19(body.up.x * runtime.railScalar0)),
    y: float19(runtime.railPoint.y + float19(body.up.y * runtime.railScalar0)),
    z: float19(runtime.railPoint.z + float19(body.up.z * runtime.railScalar0))
  };
  const displacement = {
    x: float19(target.x - body.position.x),
    y: float19(target.y - body.position.y),
    z: float19(target.z - body.position.z)
  };
  const lengthSquared = dot5(displacement, displacement);
  const distance2 = length6(displacement);
  const direction = lengthSquared > 0 ? {
    x: float19(displacement.x / distance2),
    y: float19(displacement.y / distance2),
    z: float19(displacement.z / distance2)
  } : { ...body.forward };
  const speed2 = length6(body.linearVelocity);
  const boundedSpeed = speed2 < config.minVelocity ? config.minVelocity : speed2 > config.maxVelocity ? config.maxVelocity : speed2;
  body.linearVelocity = scaled(direction, boundedSpeed);
  if (runtime.motionMode === 3 && !runtime.raceMotionLocked && !runtime.pressProtected1C0) {
    if (input.forward > 0) {
      let boostFactor;
      if (runtime.physicsState >= 1 && runtime.physicsState <= 11) {
        const transformed = tuning.useTransformBooster && [2, 4, 5, 6].includes(runtime.animationSlot);
        boostFactor = float19(transformed ? tuning.transAccelFactor : vehicle.itemMode ? tuning.boostAccelFactorOnlyItem ?? tuning.boostAccelFactor : tuning.boostAccelFactor);
      }
      const driveForce = scaled(direction, input.forward);
      scale4(driveForce, config.accelFactor);
      scale4(driveForce, runtime.liveForwardAccel);
      if (boostFactor !== void 0) scale4(driveForce, boostFactor);
      add6(force, driveForce);
    } else if (input.reverse !== 0) {
      const brakeForce = scaled(direction, config.accelFactor);
      scale4(brakeForce, tuning.gripBrake);
      subtract3(force, brakeForce);
    }
  }
  if (float19(runtime.railScalar0 + runtime.railScalar1) < 0) {
    runtime.railScalar0 = 0;
    runtime.railScalar1 = 0;
  } else if (runtime.railScalar2 < 0) {
    const pull = float19(float19(runtime.railScalar0 * runtime.railScalar0) * float19(-9999999747378752e-21));
    runtime.railScalar1 = float19(runtime.railScalar1 + pull);
    runtime.railScalar0 = float19(runtime.railScalar0 + runtime.railScalar1);
  } else {
    runtime.railScalar2 = float19(runtime.railScalar2 - seconds);
  }
  const maximumSteerRadians = float19(float19(releasePi * float19(tuning.maxSteerDeg)) / float19(180));
  if (runtime.motionMode === 2) {
    if (!runtime.driftGaugeWindow) {
      runtime.driftGaugeWindow = true;
      runtime.driftGaugeElapsed = 0;
      runtime.pendingGauge = 0;
    }
    torque.y = float19(torque.y + float19(float19(input.steer * maximumSteerRadians) * float19(600)));
    runtime.railEntryTimerA = float19(runtime.railEntryTimerA - seconds);
    if (float19(runtime.localForwardSpeed * float19(0.2)) > Math.abs(runtime.localRightSpeed)) {
      runtime.railEntryTimerB = float19(runtime.railEntryTimerB - seconds);
      if (runtime.railEntryTimerA < 0 && runtime.railEntryTimerB < 0) {
        runtime.motionMode = 3;
        runtime.railEntryMarker = float19(0.5);
        vehicle.commitDriftGauge();
        if (runtime.railDriftBoostPending) {
          delete runtime.railDriftBoostPending;
          if (runtime.driftTailLatch && vehicle.speedRaceMode?.kind !== "grip" && !((runtime.driftLifecycleB50 ?? 0) > 0) && !((runtime.driftLifecycleB44 ?? 0) > 0) && runtime.physicsState !== 2 && runtime.localForwardSpeed > 0 && !runtime.raceMotionLocked && !runtime.pressProtected1C0) {
            runtime.driftLifecycleB50 = float19(0.5);
          }
          runtime.activeDrift = false;
          runtime.oneSubstepDrift = false;
          runtime.triggerPhase = false;
          runtime.delayedDriftRequest = false;
          runtime.driftTailLatch = false;
        }
      }
    } else {
      torque.y = float19(torque.y + float19(runtime.localRightSpeed * float19(1.6)));
      torque.x = float19(torque.x + float19(runtime.localUpSpeed * (runtime.localForwardSpeed > 0 ? float19(-2) : float19(2))));
      subtract3(torque, scaled(body.angularVelocity, float19(20)));
    }
  } else if (runtime.motionMode === 3) {
    torque.z = float19(torque.z - float19(float19(input.steer * maximumSteerRadians) * float19(200)));
    subtract3(torque, scaled(body.angularVelocity, float19(30)));
    runtime.railRelativeOrientation = relaxMatrixTowardIdentity(
      runtime.railRelativeOrientation,
      Math.min(float19(seconds * float19(3)), float19(1))
    );
  }
  const gravityForce = scaled(runtime.gravity, tuning.mass);
  scale4(gravityForce, config.gravityFactor);
  add6(force, gravityForce);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/orientation-integration.ts
var float20 = Math.fround;
function integratePosition(body, seconds) {
  body.position.x = float20(body.position.x + float20(body.linearVelocity.x * seconds));
  body.position.y = float20(body.position.y + float20(body.linearVelocity.y * seconds));
  body.position.z = float20(body.position.z + float20(body.linearVelocity.z * seconds));
}
function integrateVehicleRailOrientation(vehicle, seconds) {
  integratePosition(vehicle.body, seconds);
  const { runtime, body } = vehicle;
  const railFrame = runtime.railFrame;
  if (!railFrame) throw new Error("full3D integration \u7F3A\u5C11\u6709\u6548 BF8 rail frame\u3002");
  const angularVelocity = angularVelocityInRouteBasis(body.angularVelocity);
  if (runtime.motionMode === 3) {
    runtime.railRelativeOrientation = integrateOrientation(runtime.railRelativeOrientation, angularVelocity, seconds);
    setBodyBasis(body, multiplyMatrices(railFrame, runtime.railRelativeOrientation));
    return;
  }
  const worldOrientation = integrateOrientation(bodyBasisMatrix(body), angularVelocity, seconds);
  setBodyBasis(body, worldOrientation);
  runtime.railRelativeOrientation = multiplyMatrices(transposeMatrix(railFrame), worldOrientation);
}
function integrateVehicleRoadOrientation(vehicle, seconds) {
  const { runtime, body } = vehicle;
  integratePosition(body, seconds);
  if (vehicle.visualScaleMode() === 1) {
    body.angularVelocity.x = 0;
    body.angularVelocity.z = -0;
  }
  const freeOrientation = runtime.freeOrientationLatch || runtime.motionMode === 4 || runtime.motionMode === 6;
  const originalBasis = bodyBasisMatrix(body);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = integrateOrientation(originalBasis, angularVelocityInRouteBasis(body.angularVelocity), seconds);
    if (freeOrientation || candidate[2].z >= float20(0.5) || attempt === 4) {
      setBodyBasis(body, candidate);
      return;
    }
    if (attempt < 3) {
      body.angularVelocity.x = float20(body.angularVelocity.x * float20(0.1));
      body.angularVelocity.z = float20(body.angularVelocity.z * float20(0.1));
    } else {
      body.angularVelocity.x = 0;
      body.angularVelocity.z = -0;
    }
  }
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/collision-events.ts
var float21 = Math.fround;
function countVehicleResultCrash(vehicle) {
  const runtime = vehicle.runtime;
  if (runtime.raceMotionLocked) return;
  const now = runtime.currentUpdateMs >>> 0;
  if (runtime.resultCrashAnchorMs !== 4294967295 && now - runtime.resultCrashAnchorMs >>> 0 <= 2e3) return;
  runtime.resultCrashCount = runtime.resultCrashCount + 1 >>> 0;
  runtime.resultCrashAnchorMs = now;
}
function resolveVehicleTrackEvents(vehicle, track) {
  if (!track.queryEventObb) return;
  const now = Math.trunc(vehicle.runtime.currentUpdateMs) >>> 0;
  for (const event of track.queryEventObb(vehicle.secondaryCollisionBox(), now)) {
    if (event.scalePercent !== void 0 && !vehicle.triggerEventScale(event.scalePercent)) {
      throw new Error(`event scale ${event.scalePercent} \u4E0D\u5728\u5DF2\u8BC1 P3528 \u8BED\u6599\u3002`);
    }
    if (event.gravity !== void 0 && !vehicle.triggerEventGravity(event.gravity)) {
      throw new Error(`event gravity ${event.gravity} \u4E0D\u5728\u5DF2\u8BC1 P3528 \u8BED\u6599\u3002`);
    }
    if (event.effect) vehicle.trackEventEffectRequests.push({ effect: event.effect, atMs: now });
  }
}
function makeSecondaryCollisionBox(vehicle) {
  const height = float21(vehicle.collisionShape.rawHeight);
  const { body, scratch } = vehicle;
  scratch.v0.x = float21(body.up.x * height);
  scratch.v0.y = float21(body.up.y * height);
  scratch.v0.z = float21(body.up.z * height);
  const box = scratch.obb;
  box.center.x = float21(body.position.x + scratch.v0.x);
  box.center.y = float21(body.position.y + scratch.v0.y);
  box.center.z = float21(body.position.z + scratch.v0.z);
  box.axes[0] = body.right;
  box.axes[1] = body.forward;
  box.axes[2] = body.up;
  box.halfExtents[0] = float21(vehicle.collisionShape.rawHalfWidth * vehicle.collisionShape.scaleX);
  box.halfExtents[1] = float21(vehicle.collisionShape.rawHalfLength * vehicle.collisionShape.scaleY);
  box.halfExtents[2] = float21(float21(0.699999988079071) * height);
  return box;
}
function updateVehicleCollisionGaugeOwners(vehicle, contactHit) {
  if (!vehicle.runtime.collisionMotionHit && !contactHit) return;
  vehicle.beginWallCollision();
  vehicle.beginInstantWallCharge(vehicle.runtime.currentUpdateMs);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/collision-gauges.ts
var float22 = Math.fround;
function publishVehicleGauge(vehicle) {
  vehicle.state.boostGauge = vehicle.mainGaugeRatio();
  vehicle.state.driftEnergy = vehicle.runtime.pendingGauge;
}
function mainVehicleGaugeRatio(vehicle) {
  const capacity = float22(Math.max(vehicle.tuning.driftMaxGauge, 1));
  return float22(Math.min(
    capacity,
    float22(vehicle.runtime.committedGauge + vehicle.runtime.pendingGauge)
  ) / capacity);
}
function updateInstantAccelerationCharge(vehicle, seconds) {
  const { runtime, tuning } = vehicle;
  const capacity = float22(tuning.instAccelGaugeLength);
  if (!(capacity > 0)) return;
  if (runtime.instantAccelerationActive) {
    runtime.instantGauge = float22(Math.max(
      0,
      float22(runtime.instantGauge - float22(float22(1e3) * seconds))
    ));
    if (!(runtime.instantGauge > 0)) runtime.instantAccelerationActive = false;
    return;
  }
  if (!(float22(runtime.cachedDisplaySpeedKmh) >= float22(tuning.autoChargeLowSpeed))) return;
  let rate = runtime.physicsState === 0 ? tuning.chargeInstAccelGaugeByGrip : tuning.chargeInstAccelGaugeByBoost;
  if (runtime.physicsState !== 0 && runtime.chargerEnabled && runtime.chargerActive) {
    rate = float22(rate + tuning.chargeInstAccelGaugeByBoostAdded);
  }
  const charge = float22(float22(float22(rate) * seconds) * capacity);
  runtime.instantGauge = float22(Math.min(capacity, float22(runtime.instantGauge + charge)));
}
function settleInstantWallCharge(vehicle, nowMs) {
  const { runtime, tuning } = vehicle;
  const cooldown = tuning.instAccelGaugeCooldownTime >>> 0;
  const capacity = float22(tuning.instAccelGaugeLength);
  if (cooldown === 0 || !(capacity > 0)) return;
  const now = nowMs >>> 0;
  const anchor = runtime.instantWallCollisionAnchorMs >>> 0;
  if (anchor === 0) {
    runtime.instantWallPreSpeedKmh = runtime.cachedDisplaySpeedKmh;
    return;
  }
  if (runtime.instantWallCooldownAnchorMs !== 0 || now < anchor + 500 >>> 0) return;
  runtime.instantWallCollisionAnchorMs = 0;
  runtime.instantWallCooldownAnchorMs = now;
  if (float22(runtime.instantWallPreSpeedKmh - runtime.cachedDisplaySpeedKmh) < tuning.instAccelGaugeMinVelLoss) {
    runtime.instantWallCooldownAnchorMs = 0;
    return;
  }
  const rate = runtime.chargerEnabled && runtime.chargerActive ? float22(tuning.chargeInstAccelGaugeByWall + tuning.chargeInstAccelGaugeByWallAdded) : tuning.chargeInstAccelGaugeByWall;
  const charge = float22(float22(rate) * capacity);
  runtime.instantGauge = float22(Math.min(capacity, float22(runtime.instantGauge + charge)));
}
function beginInstantWallChargeWindow(vehicle, nowMs) {
  const { runtime, tuning } = vehicle;
  const cooldown = tuning.instAccelGaugeCooldownTime >>> 0;
  if (cooldown === 0 || !(tuning.instAccelGaugeLength > 0) || !(float22(runtime.cachedDisplaySpeedKmh) >= float22(tuning.instAccelGaugeMinVelBound)) || runtime.instantWallCollisionAnchorMs !== 0) return;
  const now = nowMs >>> 0;
  if (now <= runtime.instantWallCooldownAnchorMs + cooldown >>> 0) return;
  runtime.instantWallCooldownAnchorMs = 0;
  runtime.instantWallCollisionAnchorMs = now;
}
function advanceResetGaugeRefill(vehicle, seconds, nowMs) {
  const { runtime, tuning } = vehicle;
  const cooldown = tuning.wallCollGaugeCooldownTime >>> 0;
  if (cooldown === 0 || !(runtime.resetRefillRemaining > 0)) return;
  const now = nowMs >>> 0;
  const anchor = runtime.resetRefillAnchorMs >>> 0;
  if (!(now < anchor + cooldown >>> 0)) {
    vehicle.clearResetGaugeRefill();
    return;
  }
  const capacity = float22(Math.max(tuning.driftMaxGauge, 1));
  let amount;
  if (!(now < anchor + 500 >>> 0)) {
    amount = float22(runtime.resetRefillRemaining * capacity);
    vehicle.clearResetGaugeRefill();
  } else {
    const fraction = float22(float22(runtime.resetRefillInitial * seconds) * float22(2));
    const remaining = runtime.resetRefillRemaining;
    if (fraction < remaining) {
      amount = float22(fraction * capacity);
      runtime.resetRefillRemaining = float22(remaining - fraction);
    } else {
      amount = float22(remaining * capacity);
      vehicle.clearResetGaugeRefill();
    }
  }
  runtime.committedGauge = float22(Math.min(capacity, float22(runtime.committedGauge + amount)));
}
function beginWallGaugeWindow(vehicle) {
  const { runtime, tuning } = vehicle;
  const cooldown = tuning.wallCollGaugeCooldownTime >>> 0;
  const capacity = float22(Math.max(float22(tuning.driftMaxGauge), float22(1)));
  if (cooldown === 0 || !vehicle.timeAttackTachometerCollision().crash || capacity === float22(1) || runtime.wallCollisionAnchorMs !== 0) return;
  const now = runtime.currentUpdateMs >>> 0;
  if (now <= runtime.resetRefillAnchorMs + cooldown >>> 0) return;
  runtime.resetRefillAnchorMs = 0;
  runtime.wallCollisionAnchorMs = now;
}
function settleWallGaugeWindow(vehicle, nowMs) {
  const { runtime, tuning } = vehicle;
  if (!(tuning.wallCollGaugeCooldownTime >>> 0)) return;
  const anchor = runtime.wallCollisionAnchorMs >>> 0;
  if (anchor === 0) {
    runtime.wallCollisionPreSpeedKmh = runtime.cachedDisplaySpeedKmh;
    return;
  }
  if (runtime.resetRefillAnchorMs !== 0 || nowMs >>> 0 < anchor + 500 >>> 0) return;
  runtime.wallCollisionAnchorMs = 0;
  runtime.resetRefillAnchorMs = nowMs >>> 0;
  const loss = float22(runtime.wallCollisionPreSpeedKmh - runtime.cachedDisplaySpeedKmh);
  const maxLoss = float22(tuning.wallCollGaugeMaxVelLoss);
  const minLoss = float22(tuning.wallCollGaugeMinVelLoss);
  if (Number.isNaN(loss) || Number.isNaN(minLoss)) {
    runtime.resetRefillAnchorMs = 0;
    return;
  }
  if (loss >= maxLoss) vehicle.setWallGaugeRefill(float22(1.01));
  else if (loss < minLoss) runtime.resetRefillAnchorMs = 0;
  else vehicle.setWallGaugeRefill(float22(float22(loss - minLoss) / float22(maxLoss - minLoss)));
}
function setWallGaugeRefund(vehicle, fraction) {
  vehicle.runtime.resetRefillInitial = float22(fraction);
  vehicle.runtime.resetRefillRemaining = float22(fraction);
}
function clearWallGaugeRefund(vehicle) {
  vehicle.runtime.resetRefillInitial = 0;
  vehicle.runtime.resetRefillRemaining = 0;
}
function cacheDisplaySpeed(vehicle) {
  const { x, y, z } = vehicle.body.linearVelocity;
  const add7 = (left, right) => Number.isNaN(right) ? float22(right) : Number.isNaN(left) ? float22(left) : float22(left + right);
  const multiply = (left, right) => Number.isNaN(right) ? float22(right) : Number.isNaN(left) ? float22(left) : float22(left * right);
  const squared = add7(add7(multiply(x, x), multiply(z, z)), multiply(y, y));
  const speed2 = float22(Math.sqrt(float22(squared)));
  vehicle.runtime.cachedDisplaySpeedKmh = float22(speed2 * float22(3.5999999046325684));
}
function syncVehiclePresentation(vehicle) {
  const { runtime, body, state, wheels, collisionShape } = vehicle;
  const forwardSpeed = runtime.localForwardSpeed;
  const lateralSpeed = runtime.localRightSpeed;
  state.x = body.position.x;
  state.y = body.position.y;
  state.z = body.position.z;
  state.vx = body.linearVelocity.x;
  state.vy = body.linearVelocity.y;
  state.vz = body.linearVelocity.z;
  state.heading = Math.atan2(body.forward.x, body.forward.z);
  state.yawRate = body.angularVelocity.y;
  state.right = { ...body.right };
  state.forward = { ...body.forward };
  state.up = { ...body.up };
  state.visualScale = {
    x: float22(runtime.visualScaleA.x * collisionShape.scaleX),
    y: float22(runtime.visualScaleA.z * collisionShape.rawHeight),
    z: float22(runtime.visualScaleA.y * collisionShape.scaleY)
  };
  state.forwardSpeed = forwardSpeed;
  state.lateralSpeed = lateralSpeed;
  state.slipAngle = Math.atan2(lateralSpeed, Math.abs(forwardSpeed) + 1e-4);
  state.steering = runtime.steeringAngle;
  state.wheelCompression = [...wheels.compression];
  vehicle.updatePublicGauge();
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/booster-state.ts
var float23 = Math.fround;
var ordinaryBoosterSlot = 6;
var teamBoosterSlot = 14;
var isBoosterSlot = (slot) => slot === ordinaryBoosterSlot || slot === teamBoosterSlot;
function startVehicleNormalBooster(vehicle, input) {
  const { runtime, tuning, state } = vehicle;
  if (vehicle.itemMode) return false;
  if (runtime.physicsState !== 0 && runtime.physicsState !== 18 || input.forward <= 0) return false;
  const firstSlot = runtime.speedSlots[0];
  if (runtime.speedSlotDisabled[0]) return false;
  const teamBoost = firstSlot === teamBoosterSlot && vehicle.teamBooster;
  if (firstSlot !== ordinaryBoosterSlot && !teamBoost) return false;
  runtime.speedSlots.shift();
  runtime.speedSlots.push(-1);
  runtime.speedSlotDisabled.shift();
  runtime.speedSlotDisabled.push(false);
  state.nitro = runtime.speedSlots.filter(isBoosterSlot).length;
  const duration = Math.max(0, Math.trunc(teamBoost ? tuning.teamBoosterTime : tuning.normalBoosterTime));
  runtime.tachometerNormalBoosterDuration = duration;
  runtime.physicsState = teamBoost ? 4 : 3;
  runtime.dualActiveSpeedLocked = false;
  runtime.stateRemainingMs = duration;
  state.boostTime = duration * 1e-3;
  if (!runtime.raceMotionLocked) {
    runtime.resultBoosterCount = runtime.resultBoosterCount + 1 >>> 0;
    runtime.chargerBoosterUses += 1;
    if (runtime.chargerEnabled && !runtime.chargerActive) runtime.chargerPendingUses += 1;
    vehicle.activateChargerIfReady();
  }
  return true;
}
function activateVehicleCharger(vehicle) {
  const { runtime, tuning } = vehicle;
  const usesPerCharge = tuning.chargerSystemBoosterUseCount >>> 0;
  if (!runtime.chargerEnabled || usesPerCharge === 0 || runtime.chargerBoosterUses === 0 || Math.trunc(runtime.chargerBoosterUses / usesPerCharge) <= runtime.chargerActivations || runtime.chargerExpiryMs > runtime.currentUpdateMs || runtime.chargerActive || runtime.chargerPendingUses !== usesPerCharge) return;
  runtime.chargerActive = true;
  runtime.chargerActivations += 1;
  runtime.chargerPendingUses = 0;
  const duration = vehicle.chargerDurationMs();
  runtime.chargerExpiryMs = runtime.currentUpdateMs + duration >>> 0;
}
function vehicleChargerDurationMs(vehicle) {
  return Math.trunc(Math.max(
    1,
    float23(float23(vehicle.tuning.chargerSystemUseTime) * vehicle.runtime.chargerDurationScale)
  ));
}
function expireVehicleCharger(vehicle, nowMs) {
  const runtime = vehicle.runtime;
  if (runtime.chargerExpiryMs === 0 || !runtime.chargerActive || !runtime.chargerEnabled || nowMs <= runtime.chargerExpiryMs) return;
  runtime.chargerActive = false;
  runtime.chargerExpiryMs = 0;
  runtime.chargerPendingUses = 0;
}
function updateVehicleDualBooster(vehicle) {
  const { runtime, tuning } = vehicle;
  runtime.animationInput = {
    physicsState: runtime.physicsState,
    displaySpeedKmh: runtime.cachedDisplaySpeedKmh,
    dualMode: runtime.dualBoosterMode,
    dualBoosterState: runtime.dualBoosterState,
    dualReadyRemainingMs: vehicle.dualBoosterReadyRemainingMs()
  };
  if (runtime.physicsState === 10) {
    if (float23(tuning.dualTransLowSpeed) > runtime.cachedDisplaySpeedKmh) {
      runtime.physicsState = runtime.dualBoosterTeam ? 4 : 3;
      runtime.dualBoosterState = 4;
      runtime.dualBoosterMode = 0;
      runtime.dualReadyRemainingMs = 0;
      runtime.dualActiveSpeedLocked = true;
      return;
    }
    runtime.dualBoosterMode = 3;
    runtime.dualReadyRemainingMs = 0;
    return;
  }
  const remaining = vehicle.refreshDualBoosterReady();
  if (remaining !== void 0) {
    if (vehicle.dualBoostAutoArm) runtime.dualBoosterState = 6;
    if (runtime.dualBoosterState === 6 && remaining <= 0) {
      runtime.dualBoosterTeam = runtime.physicsState === 4;
      runtime.physicsState = 10;
      runtime.dualBoosterState = 5;
      runtime.dualBoosterMode = 3;
      runtime.dualReadyRemainingMs = 0;
    }
  }
}
function armVehicleDualBooster(vehicle) {
  if (vehicle.runtime.physicsState !== 3 && vehicle.runtime.physicsState !== 4) return;
  if (vehicle.refreshDualBoosterReady() !== void 0) vehicle.runtime.dualBoosterState = 6;
}
function refreshVehicleDualBoosterReady(vehicle) {
  const { runtime, tuning } = vehicle;
  if (!tuning.dualBoosterEnabled || vehicle.itemMode) {
    runtime.dualReadyRemainingMs = 0;
    return;
  }
  if (runtime.dualActiveSpeedLocked && (runtime.physicsState === 3 || runtime.physicsState === 4)) {
    runtime.dualBoosterState = 4;
    runtime.dualBoosterMode = 0;
    runtime.dualReadyRemainingMs = 0;
    return;
  }
  const teamBoost = runtime.physicsState === 4;
  if (runtime.physicsState !== 3 && !teamBoost) {
    runtime.dualReadyRemainingMs = 0;
    vehicle.clearDualBoosterReady(runtime.physicsState === 0 ? 0 : 1);
    return;
  }
  const duration = Math.max(0, Math.trunc(teamBoost ? tuning.teamBoosterTime : tuning.normalBoosterTime));
  const elapsed = duration - runtime.stateRemainingMs;
  const tick = float23(float23(duration) / float23(100));
  const minimum2 = Math.trunc(float23(tick * float23(tuning.dualBoosterTickMin)));
  const maximum2 = Math.trunc(float23(tick * float23(tuning.dualBoosterTickMax)));
  runtime.dualBoosterState = vehicle.classifyDualBoosterReady(elapsed, minimum2, maximum2);
  if (runtime.dualBoosterState < 6) {
    runtime.dualReadyRemainingMs = 0;
    vehicle.clearDualBoosterReady(runtime.dualBoosterState);
    return;
  }
  runtime.dualBoosterMode = 1;
  runtime.dualReadyRemainingMs = Math.max(0, maximum2 - elapsed);
  return maximum2 - elapsed;
}
function classifyVehicleDualBoosterReady(vehicle, elapsed, minimum2, maximum2) {
  if (elapsed > maximum2 + 50) return 3;
  if (elapsed < minimum2) return 2;
  if (float23(vehicle.tuning.dualTransLowSpeed) > vehicle.runtime.cachedDisplaySpeedKmh) return 4;
  if (vehicle.runtime.dualBoosterState === 6) return 6;
  return vehicle.dualBoostAuto ? 7 : 8;
}
function clearVehicleDualBoosterReady(vehicle, state) {
  vehicle.runtime.dualBoosterState = state;
  if (vehicle.runtime.dualBoosterMode === 1) vehicle.runtime.dualBoosterMode = 0;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/visual-scale.ts
var float24 = Math.fround;
var visualPulseKeyframes = [
  [0, 0.8999999761581421, 0.8999999761581421, 1.399999976158142],
  [100, 1.399999976158142, 1, 0.6000000238418579],
  [200, 0.699999988079071, 1, 1.2999999523162842],
  [300, 1.100000023841858, 1, 0.8999999761581421],
  [400, 0.800000011920929, 1, 1.2000000476837158],
  [500, 1.2000000476837158, 1, 0.800000011920929],
  [600, 1.2000000476837158, 1.2000000476837158, 1.2000000476837158]
];
var eventScaleKeyframes = [
  [0, 1, 1, 1],
  [400, 7, 7, 7],
  [500, 9, 7, 5],
  [600, 5, 7, 9],
  [700, 8, 7, 6],
  [800, 6, 7, 8],
  [850, 7.5, 7, 6.5],
  [900, 7, 7, 7]
];
function advanceObstacleSuppression(vehicle, elapsedMs) {
  const runtime = vehicle.runtime;
  if (runtime.obstacleSuppressionRemainingMs <= 0) return;
  runtime.obstacleSuppressionRemainingMs = Math.max(
    0,
    runtime.obstacleSuppressionRemainingMs - Math.max(0, Math.trunc(elapsedMs))
  );
  if (runtime.obstacleSuppressionRemainingMs !== 0) return;
  if (!runtime.raceMotionLocked) runtime.pressProtected1C0 = false;
  runtime.pressState = 0;
  runtime.obstacleSuppressionLatch = false;
  if (vehicle.visualScaleMode() !== 0) runtime.visualScaleRestorePending = true;
  vehicle.flyingPetListeners.forEach((listener) => listener(true));
}
function vehicleVisualScaleMode(vehicle) {
  const scale5 = vehicle.runtime.visualScaleA;
  return scale5.y === float24(0.2) ? 3 : scale5.x === float24(0.2) ? 2 : scale5.z === float24(0.2) ? 1 : 0;
}
function setVehicleVisualScaleMode(vehicle, mode) {
  vehicle.runtime.visualScaleA = mode === 1 ? { x: float24(1.2), y: float24(1.2), z: float24(0.2) } : { x: float24(0.2), y: float24(1.2), z: float24(1.2) };
  vehicle.giant?.nativeFlattenWritten(vehicle.runtime.visualScaleA);
}
function updateVehicleVisualScale(vehicle, nowMs) {
  const runtime = vehicle.runtime;
  if (runtime.visualScaleRestorePending || runtime.visualScaleTransitionAnchorMs === 0) {
    runtime.visualScaleRestorePending = false;
    runtime.visualScaleTransitionAnchorMs = nowMs >>> 0;
  }
  const anchor = runtime.visualScaleTransitionAnchorMs;
  if (anchor === void 0) return;
  const elapsed = Math.min(600, Math.max(0, (nowMs >>> 0) - anchor));
  let index = 0;
  while (index + 1 < visualPulseKeyframes.length && elapsed > visualPulseKeyframes[index + 1][0]) index += 1;
  const start = visualPulseKeyframes[index];
  const end = visualPulseKeyframes[Math.min(index + 1, visualPulseKeyframes.length - 1)];
  const duration = end[0] - start[0];
  const progress = duration === 0 ? 0 : float24(float24(elapsed - start[0]) / float24(duration));
  const remaining = float24(1 - progress);
  runtime.visualScaleA = {
    x: float24(float24(end[1] * progress) + float24(start[1] * remaining)),
    y: float24(float24(end[2] * progress) + float24(start[2] * remaining)),
    z: float24(float24(end[3] * progress) + float24(start[3] * remaining))
  };
  if (runtime.visualScaleA.x >= 1 && runtime.visualScaleA.y >= 1 && runtime.visualScaleA.z >= 1) {
    runtime.visualScaleA = { x: 1, y: 1, z: 1 };
    runtime.visualScaleTransitionAnchorMs = void 0;
  }
}
function updateVehicleScaleMode(vehicle, nowMs) {
  const runtime = vehicle.runtime;
  if (vehicle.giant) {
    if (runtime.visualScaleRestorePending) {
      runtime.visualScaleRestorePending = false;
      vehicle.giant.nativeRestoreRequested();
    }
    vehicle.giant.updateVehicle(nowMs, (primary, secondary, visual) => {
      runtime.eventScalePrimary = { ...primary };
      runtime.eventScaleSecondary = { ...secondary };
      runtime.visualScaleA = { ...visual };
    });
  } else {
    vehicle.updateEventScale(nowMs);
    vehicle.updateVisualScale(nowMs);
  }
}
function eventScaleBlend(from, to, firstWeight, secondWeight, progress, remaining) {
  const seventh = float24(float24(to - from) / float24(7));
  const first = float24(float24(seventh * float24(firstWeight)) + from);
  const second = float24(float24(seventh * float24(secondWeight)) + from);
  return float24(float24(second * progress) + float24(first * remaining));
}
function updateVehicleEventScale(vehicle, nowMs) {
  const runtime = vehicle.runtime;
  if (runtime.eventScaleMode !== 1) return;
  const now = nowMs >>> 0;
  if (runtime.eventScaleAnchorMs === 0) {
    runtime.eventScaleAnchorMs = now;
    runtime.eventScaleDurationMs = 950;
    runtime.eventScaleStart = { ...runtime.eventScalePrimary };
    runtime.eventScaleSecondary = { ...runtime.eventScaleStart };
  }
  const unsignedElapsed = now - runtime.eventScaleAnchorMs >>> 0;
  const elapsed = unsignedElapsed > 950 ? 950 : Math.max(0, now - runtime.eventScaleAnchorMs);
  const target = runtime.eventScaleTarget;
  const start = runtime.eventScaleStart;
  if (elapsed >= 950) {
    runtime.eventScalePrimary = { ...target };
  } else {
    let index = 0;
    while (index + 1 < eventScaleKeyframes.length && elapsed > eventScaleKeyframes[index + 1][0]) index += 1;
    const first = eventScaleKeyframes[index];
    const second = eventScaleKeyframes[index + 1] ?? [950, 7, 7, 7];
    const progress = float24(float24(elapsed - first[0]) / float24(second[0] - first[0]));
    const remaining = float24(float24(1) - progress);
    runtime.eventScalePrimary = {
      x: eventScaleBlend(start.x, target.x, first[1], second[1], progress, remaining),
      y: eventScaleBlend(start.y, target.y, first[2], second[2], progress, remaining),
      z: eventScaleBlend(start.z, target.z, first[3], second[3], progress, remaining)
    };
  }
  const secondaryElapsed = Math.min(elapsed, 600);
  const secondaryProgress = float24(float24(secondaryElapsed) / float24(600));
  const secondaryRemaining = float24(float24(1) - secondaryProgress);
  runtime.eventScaleSecondary = {
    x: float24(float24(target.x * secondaryProgress) + float24(start.x * secondaryRemaining)),
    y: float24(float24(target.y * secondaryProgress) + float24(start.y * secondaryRemaining)),
    z: float24(float24(target.z * secondaryProgress) + float24(start.z * secondaryRemaining))
  };
  if (!(unsignedElapsed <= 950)) {
    runtime.eventScaleAnchorMs = 0;
    runtime.eventScaleMode = 0;
  }
}
function updateVehicleEventGravity(vehicle, nowMs) {
  const runtime = vehicle.runtime;
  const now = nowMs >>> 0;
  if (runtime.gravityDivisor !== 1 && runtime.gravityAnchorMs === 0) {
    runtime.gravityAnchorMs = now;
    return;
  }
  if (now - runtime.gravityAnchorMs >>> 0 <= 1e3 || runtime.gravityDivisor === 1 || !vehicle.wheels.grounded) return;
  runtime.gravityDivisor = 1;
  runtime.gravityAnchorMs = 0;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/team-gauge.ts
var float25 = Math.fround;
var ordinaryBoosterSlot2 = 6;
var teamBoosterSlot2 = 14;
var isBoosterSlot2 = (slot) => slot === ordinaryBoosterSlot2 || slot === teamBoosterSlot2;
var gaugeChargeDivisor = float25(8e3);
var gaugeTravelRate = float25(0.1);
function accumulateVehicleTeamGauge(vehicle, amount) {
  if (vehicle.teamBooster && amount > 0) vehicle.runtime.teamGaugeCharge = amount;
}
function consumeVehicleTeamGaugeCharge(vehicle) {
  if (!vehicle.externalTeamGauge) return 0;
  const amount = vehicle.runtime.teamGaugeCharge;
  vehicle.runtime.teamGaugeCharge = 0;
  return amount;
}
function enqueueVehicleTeamGaugeTarget(vehicle, fraction) {
  if (vehicle.itemMode || !vehicle.externalTeamGauge || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return;
  vehicle.runtime.teamGaugeQueue.push(float25(fraction));
}
function updateVehicleTeamGauge(vehicle, nowMs) {
  const { runtime } = vehicle;
  const gripRace = vehicle.speedRaceMode?.kind === "grip";
  if (vehicle.itemMode || !vehicle.teamBooster || vehicle.teamBoosterDirect && (vehicle.convertTeamBoosterSlots(nowMs, false), !gripRace)) return;
  if (gripRace && !vehicle.teamBoosterDirect) vehicle.convertTeamBoosterSlots(nowMs, false);
  const charge = runtime.teamGaugeCharge;
  if (charge > 0 && !vehicle.externalTeamGauge && !gripRace) {
    const target2 = Math.min(1, float25(float25(charge / gaugeChargeDivisor) + runtime.teamGaugeValue));
    runtime.teamGaugeQueue.push(target2);
    runtime.teamGaugeCharge = 0;
  }
  const queue = runtime.teamGaugeQueue;
  if (queue.length === 0) return;
  if (runtime.teamGaugeTickMs < 0) {
    runtime.teamGaugeTickMs = nowMs;
    return;
  }
  const increment = float25(float25(float25(nowMs - runtime.teamGaugeTickMs) / 1e3) * gaugeTravelRate);
  const target = queue[0];
  const next = float25(runtime.teamGaugeValue + increment);
  if (target >= next) {
    runtime.teamGaugeValue = next;
    return;
  }
  runtime.teamGaugeValue = target;
  runtime.teamGaugeTickMs = -1;
  queue.shift();
  if (target >= 1) {
    runtime.teamGaugeFullPending = true;
    runtime.teamGaugeSettledAtMs = nowMs >>> 0;
    vehicle.convertTeamBoosterSlots(nowMs, true);
    runtime.teamGaugeValue = 0;
  }
}
function consumeVehicleTeamGaugeFullAnimation(vehicle) {
  if (!vehicle.runtime.teamGaugeFullPending) return false;
  vehicle.runtime.teamGaugeFullPending = false;
  return true;
}
function teamGaugeSettledAtMs(vehicle) {
  return vehicle.runtime.teamGaugeSettledAtMs >>> 0;
}
function convertVehicleTeamBoosterSlots(vehicle, nowMs, temporary) {
  const { runtime } = vehicle;
  const slots = runtime.speedSlots;
  let converted = false;
  for (let index = 0; index < slots.length; index += 1) {
    if (slots[index] === ordinaryBoosterSlot2) {
      slots[index] = teamBoosterSlot2;
      if (temporary) runtime.speedSlotDisabled[index] = true;
      converted = true;
    }
  }
  if (converted) {
    vehicle.state.nitro = slots.filter(isBoosterSlot2).length;
    if (temporary) runtime.teamSlotWindowEndMs = nowMs + 1e3;
  }
}
function expireVehicleTeamSlotWindow(vehicle, nowMs) {
  const { runtime } = vehicle;
  const end = runtime.teamSlotWindowEndMs;
  if (end === 0 || nowMs < end) return;
  runtime.teamSlotWindowEndMs = 0;
  runtime.speedSlotDisabled.fill(false);
}
function vehicleSpeedSlotDisabled(vehicle) {
  return vehicle.runtime.speedSlotDisabled;
}
function teamSlotWindowStartMs(vehicle) {
  const end = vehicle.runtime.teamSlotWindowEndMs;
  return end === 0 ? -1 : end - 1e3;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/resources/track-road-descriptor.ts
var supportedSurfaceFamilies = /* @__PURE__ */ new Set([
  "BH",
  "MZ",
  "BS",
  "JM",
  "DJ",
  "DF",
  "MR",
  "HW"
]);
var standaloneSurfaces = /* @__PURE__ */ new Set([
  "bcharge",
  "bcharget",
  "dirt",
  "pit",
  "retire",
  "slip",
  "\uB9AC\uC14B",
  "\uC810\uD504",
  "\uCD0B"
]);
var supportedRoadAttributes = /* @__PURE__ */ new Set([
  "alphaBias",
  "dust",
  "dustVel",
  "sound",
  "soung",
  "rail"
]);
function roadAttribute(descriptor, name) {
  return descriptor.road.attributes.find((attribute) => attribute.name === name)?.value;
}
function roadSurface(descriptor) {
  return roadAttribute(descriptor, "surface");
}
function roadRail(descriptor) {
  return roadAttribute(descriptor, "rail");
}
function validNumberToken(text) {
  return text === "" || Number.isFinite(Number.parseFloat(text));
}
function roadSurfaceIssue(surface3) {
  if (standaloneSurfaces.has(surface3)) return void 0;
  const family = surface3.slice(0, 2);
  if (!supportedSurfaceFamilies.has(family))
    return `road surface=${surface3} \u5C1A\u672A\u63A5\u5165\u5DF2\u8BC1 consumer`;
  if (family === "DJ") {
    const tokens = surface3.slice(2).split("/");
    if (tokens.length < 3 || tokens.slice(0, 3).some((token) => !validNumberToken(token)))
      return `road surface=${surface3} \u7684 DJ token \u65E0\u6CD5\u5B89\u5168\u590D\u73B0`;
  }
  if ((family === "BH" || family === "MZ") && surface3[4] === "." && (family === "BH" ? [3, 7, 11, 15] : [3, 7, 11]).some((index) => !validNumberToken(surface3.slice(index, index + 3))))
    return `road surface=${surface3} \u7684\u56FA\u5B9A\u5BBD\u5EA6 float token \u65E0\u6CD5\u5B89\u5168\u590D\u73B0`;
  return void 0;
}
function roadDescriptorIssue(descriptor, permitMovable = false) {
  const road = descriptor.road;
  if (road.text !== "") return "road text \u975E\u7A7A";
  if (road.children.length !== 0) return "road \u542B\u5B50\u8282\u70B9";
  const seen = /* @__PURE__ */ new Set();
  for (const attribute of road.attributes) {
    if (seen.has(attribute.name)) return `road \u91CD\u590D\u5C5E\u6027 ${attribute.name}`;
    seen.add(attribute.name);
    if (attribute.name === "surface") {
      const issue = roadSurfaceIssue(attribute.value);
      if (issue) return issue;
    } else {
      if (permitMovable && attribute.name === "movable" && attribute.value === "true") continue;
      if (!supportedRoadAttributes.has(attribute.name))
        return `road \u5C5E\u6027 ${attribute.name}=${attribute.value} \u5C1A\u672A\u63A5\u5165\u5DF2\u8BC1 consumer`;
    }
  }
  return void 0;
}
function staticRoadIssue(descriptor) {
  return roadDescriptorIssue(descriptor, false);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/generated/formats.js
function VG(descriptor) {
  return roadSurface(descriptor);
}
function Ri(descriptor) {
  return roadRail(descriptor);
}
function j0(n, e) {
  return n.attributes.find((t) => t.name === e)?.value;
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/multiplayer/brawl-tracks.ts
var BRAWL_TRACK_IDS = [
  "village_R01",
  // 城镇 高速公路
  "village_I03",
  // 城镇 环道
  "village_R08",
  // 城镇 申城环道
  "village_I04",
  // 城镇 运河
  "desert_I01",
  // 沙漠 地狱沙丘
  "desert_I08",
  // 沙漠 战场II
  "forest_I01",
  // 森林 木桶
  "forest_I03",
  // 森林 山谷
  "forest_I07",
  // 森林 熊猫乐园
  "ice_I03",
  // 冰河 冰雪企鹅岛
  "ice_I07",
  // 冰河 冬季训练场
  "tomb_I01",
  // 墓地 幽灵峡谷
  "china_I01",
  // 龙行华夏 龙之宫殿
  "china_I04",
  // 龙行华夏 龙之竞技场
  "china_R08",
  // 龙行华夏 龙之西湖
  "beach_I02",
  // 滨海大道 游轮
  "factory_I04",
  // 工厂 神秘之门
  "mabi_I01",
  // 洛奇 迪尔科内尔
  "maple_I01",
  // 冒险岛 射手村小道
  "maple_R01",
  // 冒险岛 射手村公园
  "world_I02",
  // 环游世界 伦敦夜色
  "northeu_I02",
  // 太空 危险捷径
  "gold_I01",
  // 黄金文明 古老神殿
  "brodi_R02"
  // 未来工厂 危险工厂
];

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/multiplayer/lobby-brawl-mode.ts
var BRAWL_GAME_TYPE = 101;
var brawlTracks = new Set(BRAWL_TRACK_IDS);

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/generated/library.js
var Pn = Symbol("speed-race-mode");
function vI(n) {
  switch (n) {
    case 1:
    case 3:
      return Object.freeze({
        [Pn]: true,
        modeId: n,
        kind: "ordinary",
        team: n === 3
      });
    case 29:
    case 30:
      return Object.freeze({ [Pn]: true, modeId: n, kind: "rp", team: n === 30 });
    case 38:
    case 39:
      return Object.freeze({
        [Pn]: true,
        modeId: n,
        kind: "shadow",
        team: n === 39
      });
    case 48:
    case 49:
      return Object.freeze({
        [Pn]: true,
        modeId: n,
        kind: "grip",
        team: n === 49
      });
    case 55:
      return Object.freeze({
        [Pn]: true,
        modeId: n,
        kind: "roadblock",
        team: false
      });
    case 32:
      return Object.freeze({ [Pn]: true, modeId: n, kind: "giant", team: false });
    case 46:
    case 47:
      return Object.freeze({
        [Pn]: true,
        modeId: n,
        kind: "lte",
        team: n === 47
      });
    case 2:
    // item-mode(lobby)
    case 4:
      return Object.freeze({ [Pn]: true, modeId: n, kind: "item", team: n === 4 });
    case 58:
      return Object.freeze({ [Pn]: true, modeId: n, kind: "deathmatch", team: true });
    case 31:
      return Object.freeze({ [Pn]: true, modeId: n, kind: "brave", team: true });
    case BRAWL_GAME_TYPE:
      return Object.freeze({ [Pn]: true, modeId: n, kind: "brawl", team: false });
    default:
      throw new Error(`\u7ADE\u901F\u73A9\u6CD5 ${n} \u5C1A\u672A\u51C6\u5165\u3002`);
  }
}
function Q00(n) {
  if (n[Pn] !== true || !Object.isFrozen(n))
    throw new Error("\u7F3A\u5C11\u51BB\u7ED3\u7684\u7ADE\u901F\u73A9\u6CD5\u53C2\u6570\u3002");
  const e = vI(n.modeId);
  if (n.kind !== e.kind || n.team !== e.team)
    throw new Error("\u7ADE\u901F\u73A9\u6CD5\u8EAB\u4EFD\u4E0D\u4E00\u81F4\u3002");
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/physics/release-math.ts
var float32 = Math.fround;
function vector3(x = 0, y = 0, z = 0) {
  return { x, y, z };
}
var averageWeight = float32(0.3333300054);

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/vehicle/frame-clock.ts
function normalizeVehicleTime(value) {
  if (!Number.isFinite(value)) throw new Error("\u8F66\u8F86\u66F4\u65B0\u65F6\u95F4\u5FC5\u987B\u662F\u6709\u9650\u6BEB\u79D2\u503C\u3002");
  return Math.max(0, Math.trunc(value)) >>> 0;
}
var VehicleFrameClock = class {
  lastMs = 0;
  rhythmAccumulator = 0;
  rhythmEnabled = false;
  rhythmTick = true;
  pendingRhythmPreviousMs;
  slicesBuffer = [];
  advance(inputMs) {
    const now = normalizeVehicleTime(inputMs);
    const rhythmPrevious = this.pendingRhythmPreviousMs ?? this.lastMs;
    this.pendingRhythmPreviousMs = void 0;
    if (this.rhythmEnabled && rhythmPrevious !== 0) {
      const elapsed = now - rhythmPrevious >>> 0;
      const seconds = Math.fround(Math.fround(elapsed) * Math.fround(0.0010000000474974513));
      this.rhythmAccumulator = Math.fround(this.rhythmAccumulator + seconds);
      if (this.rhythmAccumulator < 0) this.rhythmTick = false;
      else {
        this.rhythmAccumulator = Math.fround(
          this.rhythmAccumulator - Math.fround(0.01666666753590107)
        );
        this.rhythmTick = true;
      }
    }
    const elapsedMs = this.lastMs !== 0 && now > this.lastMs ? Math.min(now - this.lastMs, 500) : 0;
    this.lastMs = now;
    const slices = this.slicesBuffer;
    slices.length = 0;
    let remaining = elapsedMs;
    while (remaining !== 0) {
      const slice = Math.min(remaining, 2);
      slices.push(slice);
      remaining -= slice;
    }
    return { nowMs: now, elapsedMs, slicesMs: slices, rhythmTick: this.rhythmTick };
  }
  synchronize(inputMs, preserveRhythm = false) {
    if (preserveRhythm && this.rhythmEnabled)
      this.pendingRhythmPreviousMs ??= this.lastMs;
    else this.pendingRhythmPreviousMs = void 0;
    this.lastMs = normalizeVehicleTime(inputMs);
  }
  reset(preserveRhythm = false) {
    this.lastMs = 0;
    this.pendingRhythmPreviousMs = void 0;
    if (!preserveRhythm) {
      this.rhythmAccumulator = 0;
      this.rhythmEnabled = false;
      this.rhythmTick = true;
    }
  }
  enableRhythmCheck() {
    this.rhythmEnabled = true;
  }
  getRhythmState() {
    return {
      enabled: this.rhythmEnabled,
      tick: this.rhythmTick,
      accumulator: this.rhythmAccumulator
    };
  }
};

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/world/route-tag.ts
function routeSurfaceKind(label) {
  if (label === "") return "empty";
  if (label === "rail") return "rail";
  if (label === "norain") return "rain";
  if (label === "nosnow") return "snow";
  if (label === "rail, norain") return "rail-rain";
  if (label === "warpnext") return "warpnext";
  if (/^shake\d+,\d+$/.test(label)) return "shake";
  if (/^wave\d+,\d+,\d+,\d+\s*$/.test(label)) return "wave";
  if (/^zoom(?:Out|In)\d{2}.\d{3}$/.test(label) || label === "zoom20.100" || label === "zoom20.050") return "zoom";
  if (label === "lensflare") return "lensflare";
  if (label === "flash") return "flash";
  if (/^event:\w+$/.test(label)) return "rider-school";
  if (label === "petSuccess" || label === "flyingPetDisable" || label === "flyingPetEnable" || label.startsWith("event") || label.startsWith("shake") || label.startsWith("wave") || label.includes("rail")) return "unclosed";
  return "noop";
}
function routeTagFamily(tag) {
  return tag.replace(/:(?:in|out):(?:next|prev)$/, "");
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/generated/vehicle.js
function cv(n) {
  const e = n.body, t = (y, b = "") => j0(e, y) ?? b, i = (y, b) => $h(e, y, b), r = (y, b) => Math.fround(i(y, b)), s = (y, b) => Xt0(e, y, b), o = (y, b) => {
    const A = j0(e, y);
    return A || b;
  }, a = t("BoosterType", "default"), c = [
    o("Port0", "port0"),
    o("Port1", "port1"),
    o("FirePort0", "fire0"),
    o("FirePort1", "fire1"),
    o("FirePort2", "fire2"),
    o("FirePort3", "fire3"),
    o("FirePort4", "fire4"),
    o("FirePort5", "fire5"),
    o("ExtWheel0", "extwheel0"),
    o("ExtWheel1", "extwheel1"),
    o("ExtSteer0", "extsteer0"),
    o("ExtSteer1", "extsteer1"),
    o("Lamp0", "lamp0"),
    o("Lamp1", "lamp1"),
    o("Lamp2", "lamp2"),
    o("Lamp3", "lamp3"),
    o("BalloonPort", "balloon")
  ], l = n.shortTrail, u = n.tailLampTeam, h = (y) => l ? j0(l, y) : void 0, d = (y, b) => Math.fround(l ? $h(l, y, b) : b), f = r("TailLampSize", 0), p = j0(e, "TailLampColor"), v = t("EnvMap", "false"), w = v === "prism" ? -1 : v === "true" || v === "1" ? 1 : 0, g = Array.from({ length: 17 }, (y, b) => h(`trailPort${b}`)).flatMap(
    (y) => y === void 0 ? [] : c.flatMap((b, A) => b === y ? [A] : [])
  );
  return {
    engineSound: t("EngineSound"),
    boosterBlur: s("BoosterBlur", false),
    boosterTypes: Array.from({ length: 8 }, (y, b) => t(`BoosterType${b}`, a)),
    boosterWaveType: t("BoosterWaveType"),
    driftBoostEffectType: t("driftBoostEffectType"),
    boostBlurColorSource: j0(e, "BoostBlurColor"),
    waveEffect: s("WaveEffect", false),
    dualBoosterWaveType: t("dualBoosterWaveType"),
    exceedWaveType: t("ExceedWaveType"),
    defaultExceedType: Wh(i("defaultExceedType", 0), "defaultExceedType"),
    attachments: c,
    envMap: w,
    envMapSource: v,
    partsCoatingLock: s("PartsCoatingLock", false),
    lampFlareType: t("LampFlareType", "default"),
    extWheelType: Wh(i("ExtWheelType", 0), "ExtWheelType"),
    extWheelSpeed: r("ExtWheelSpeed", 0),
    wheelFixed: s("WheelFixed", false),
    wheelPosition: r("WheelPosition", 0.8),
    ignoreWheelSteer: s("ignoreWheelSteer", false),
    reverse: s("Reverse", false),
    tachometerType: t("TachometerType"),
    tachometerName: t("TachometerName"),
    tailLampSize: f,
    tailLampColorSource: p,
    teamTailLampSize: u ? Math.fround($h(u, "TailLampSize", f)) : f,
    teamTailLampColorSource: u ? j0(u, "TailLampColor") ?? p : p,
    shortTrailAttachmentSlots: g,
    shortTrailTailLampSize: d("TailLampSize", 0),
    shortTrailTailLampColorSource: h("TailLampColor"),
    secondColorSource: j0(e, "secondColor"),
    secondHighColorSource: j0(e, "secondHighColor"),
    onCharacterSize: r("OnCharacterSize", 1),
    driftGaugeReset: s("DriftGaugeReset", true),
    transformTime: Wh(i("TransformTime", 0), "TransformTime"),
    itemSlotName: t("itemSlotName"),
    autoChargeLowSpeed: r("autoChargeLowSpeed", 999999),
    isTransformAutoCharge: s("isTransformAutoCharge", true),
    isWheelOutline: s("isWheelOutline", false)
  };
}
function $h(n, e, t) {
  const i = j0(n, e);
  if (i === void 0 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(i.trim()))
    return t;
  const r = Number(i);
  return Number.isFinite(r) ? r : t;
}
function Xt0(n, e, t) {
  const i = j0(n, e);
  return i === "true" || i === "1" ? true : i === "false" || i === "0" ? false : t;
}
function Wh(n, e) {
  if (!Number.isInteger(n))
    throw new Error(`${e}=${n} \u7684\u975E\u6574\u6570\u8F6C\u6362\u5C1A\u672A\u7531 KARTDATA \u95ED\u5408\uFF0C\u5DF2\u505C\u6B62\u5408\u6210\u3002`);
  return n;
}
var W40 = {
  forward: 0,
  reverse: 0,
  steer: 0,
  rawSteer: 0,
  steeringInverted: false,
  rawDriftHeld: false,
  derivedDriftHeld: false,
  actionMarkerWord: 0
};

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/generated/driving.js
var vehicleSurfaces = { parseRouteTag: routeTagFamily, surfaceKind: routeSurfaceKind, railId: Ri, roadSurface: Mt };
var AL = class {
  constructor(e, t, i = false, r = false, s = false, o, a, c, l = false) {
    initializeVehicle(this, e, t, i, r, s, o, a, c, l, Q00);
  }
  externalTeamGauge;
  speedRaceMode;
  lteMotion;
  giant;
  checkClientFramerate;
  state;
  body;
  tuning;
  collisionShape;
  teamBooster;
  teamBoosterDirect;
  wheels;
  clock = new VehicleFrameClock();
  flyingPetListeners = /* @__PURE__ */ new Set();
  trackEventEffectRequests = [];
  dualBoostAuto = true;
  dualBoostAutoArm = true;
  nitroSeamlessRequest = false;
  runtime;
  scratch = ni0();
  cameraRuntimeView = {
    wheelContact: false,
    averageWheelHitNormal: vector3(),
    eventScaleSecondary: vector3(),
    stateCode: 0,
    motionMode: 0,
    action8: false,
    mrContact: false,
    hwContact: false,
    motorcycleType: false,
    tireTransient: 0,
    effectiveReverseScalar: 0,
    landingMotionTrigger: false,
    landingShockAudioStrength: 0,
    collisionMotionHit: false,
    collisionMotionStrength: 0,
    visualScaleMode: 0
  };
  driftVisualView = {
    active: false,
    contact: false,
    speedKmh: 0,
    forwardSpeed: 0,
    motionMode: 0,
    roadSurface: void 0,
    rearWheelCompression: [0, 0],
    wheelCompressionBaseline: 0,
    obstacleWheelHit: false,
    fullPhysicsBypass: false,
    position: vector3(),
    right: vector3(),
    forward: vector3(),
    up: vector3(),
    presentationRight: vector3(),
    presentationForward: vector3(),
    presentationUp: vector3()
  };
  driftVisualScratch = vector3();
  update(milliseconds, input, track) {
    return advanceVehicleFrame(this, milliseconds, input, track);
  }
  synchronizeClock(e) {
    return synchronizeVehicleClock(this, e);
  }
  updateLockedIngameClock(e) {
    return updateVehicleLockedClock(this, e);
  }
  setDualBoostAuto(e, t) {
    return setVehicleDualBoostAuto(this, e, t);
  }
  driveCameraRuntime() {
    return updateCameraRuntimeView(this);
  }
  driftVisualRuntime() {
    return updateDriftVisualView(this);
  }
  reset(e, t, i, r) {
    return resetVehicle(this, e, t, i, r);
  }
  resetFromRouteFrame(e) {
    return resetVehicleFromRoute(this, e);
  }
  handleDrivingCommand(e, t) {
    return handleVehicleDrivingCommand(this, e, t);
  }
  tryConsumeNormalBooster(e) {
    return tryConsumeVehicleNormalBooster(this, e);
  }
  queueNitroSeamless() {
    return queueVehicleNitroSeamless(this);
  }
  cancelNitroSeamless() {
    return cancelVehicleNitroSeamless(this);
  }
  canHandleRouteSurfaceTag(e) {
    return canHandleVehicleRouteSurfaceTag(e, vehicleSurfaces);
  }
  handleRouteSurfaceTag(e) {
    return handleVehicleRouteSurfaceTag(this, e, vehicleSurfaces);
  }
  prepareRailCheckpointReentry() {
    return prepareVehicleRailCheckpointReentry(this);
  }
  contactRailId() {
    return vehicleContactRailId(this, vehicleSurfaces);
  }
  consumeRailResetRequest() {
    return consumeVehicleRailResetRequest(this);
  }
  consumeCollisionAudioStrength() {
    return consumeVehicleCollisionAudioStrength(this);
  }
  consumeCrashEffectRequest() {
    return consumeVehicleCrashEffectRequest(this);
  }
  consumeShockWaveRequest() {
    return consumeVehicleShockWaveRequest(this);
  }
  consumeTrackEventEffectRequests() {
    return consumeVehicleTrackEventEffectRequests(this);
  }
  consumeSteeringCollisionAudioGain() {
    return consumeVehicleSteeringCollisionAudioGain(this);
  }
  consumeAutomaticResetRequest() {
    return consumeVehicleAutomaticResetRequest(this);
  }
  audioState() {
    return vehicleAudioState(this);
  }
  dualBoosterMode() {
    return vehicleDualBoosterMode(this);
  }
  dualBoosterState() {
    return vehicleDualBoosterState(this);
  }
  dualBoosterReadyRemainingMs() {
    return vehicleDualBoosterReadyRemainingMs(this);
  }
  dualBoosterTeam() {
    return vehicleDualBoosterTeam(this);
  }
  displaySpeedKmh() {
    return vehicleDisplaySpeedKmh(this);
  }
  copyNetworkWrench(e) {
    return copyVehicleNetworkWrench(this, e);
  }
  get networkMotionMode() {
    return vehicleNetworkMotionMode(this);
  }
  networkCollisionState() {
    return vehicleNetworkCollisionState(this);
  }
  applyKartPairResponse(e, t, i) {
    return applyVehicleKartPairResponse(this, e, t, i);
  }
  timeAttackTachometerSpeed() {
    return vehicleTachometerSpeed(this);
  }
  timeAttackTachometerGauges() {
    return vehicleTachometerGauges(this);
  }
  timeAttackSpeedSlots() {
    return vehicleSpeedSlots(this);
  }
  canReorderSpeedSlots() {
    return canReorderVehicleSpeedSlots(this);
  }
  timeAttackSlotChangerActive() {
    return vehicleSlotChangerActive(this);
  }
  reorderSpeedSlots() {
    return reorderVehicleSpeedSlots(this);
  }
  consumeSpeedSlotReordered() {
    return consumeVehicleSpeedSlotReordered(this);
  }
  timeAttackTachometerExceed() {
    return vehicleTachometerExceed(this);
  }
  timeAttackBoosterUnlimited() {
    return vehicleBoosterUnlimited(this);
  }
  timeAttackTachometerDriftMaxGauge() {
    return vehicleDriftMaxGauge(this);
  }
  timeAttackTachometerIncGauge() {
    return vehicleTachometerIncGauge(this);
  }
  timeAttackTachometerCharger() {
    return vehicleTachometerCharger(this);
  }
  timeAttackTachometerCollision() {
    return vehicleTachometerCollision(this);
  }
  consumeTimeAttackTachometerNormalBooster() {
    return consumeVehicleNormalBoosterDuration(this);
  }
  consumeTimeAttackTachometerGaugePreserve() {
    return consumeVehicleGaugePreserveMarker(this);
  }
  timeAttackResultCounts() {
    return vehicleTimeAttackResultCounts(this);
  }
  timeAttackTachometerAnimationState() {
    return vehicleTachometerAnimationState(this);
  }
  startRaceBooster() {
    return startVehicleRaceBooster(this);
  }
  setRaceMotionLocked(e) {
    return setVehicleRaceMotionLocked(this, e);
  }
  startPlayBooster(e) {
    return startVehiclePlayBooster(this, e);
  }
  lowSpeedAutomaticResetActive(e) {
    return isVehicleLowSpeedAutomaticResetActive(this, e);
  }
  beginResetInitiation(e) {
    return beginVehicleReset(this, e);
  }
  prepareLowHeightResetPose() {
    return prepareVehicleLowHeightReset(this);
  }
  completeCheckpointPose(e, t) {
    return placeVehicleAtCheckpoint(this, e, t);
  }
  warpPosition(e) {
    return warpVehiclePosition(this, e);
  }
  restoreResetInteraction() {
    return restoreVehicleResetInteraction(this);
  }
  updateModeInventory() {
    return updateVehicleModeInventory(this);
  }
  cancelControls() {
    return cancelVehicleControls(this);
  }
  stopDrift() {
    return stopVehicleDrift(this, vehicleSurfaces);
  }
  hardCancelControls() {
    return hardCancelVehicleControls(this);
  }
  setDriveSteeringSuppressed(e) {
    return setVehicleDriveSteeringSuppressed(this, e);
  }
  isDriveSteeringSuppressed() {
    return isVehicleDriveSteeringSuppressed(this);
  }
  setFullPhysicsBypass(e) {
    return setVehicleFullPhysicsBypass(this, e);
  }
  setWarpPresentationActive(e) {
    return setVehicleWarpPresentationActive(this, e);
  }
  isWarpPresentationActive() {
    return isVehicleWarpPresentationActive(this);
  }
  setWarpPressProtected(e) {
    return setVehicleWarpPressProtected(this, e);
  }
  setRuntimeScales(e) {
    return setVehicleRuntimeScales(this, e);
  }
  setMultiplayerDrivingScales(e) {
    return setVehicleMultiplayerDrivingScales(this, e);
  }
  triggerEventScale(e) {
    return triggerVehicleEventScale(this, e);
  }
  triggerEventGravity(e) {
    return triggerVehicleEventGravity(this, e);
  }
  setAnimationSlot(e) {
    return setVehicleAnimationSlot(this, e);
  }
  consumeKartAnimationInput() {
    return consumeVehicleKartAnimationInput(this);
  }
  addFlyingPetListener(e) {
    return addVehicleFlyingPetListener(this, e);
  }
  getDebugState() {
    return snapshotVehicleDebugState(this);
  }
  settle(e, t) {
    return settleVehicle(this, e, t, W40);
  }
  lteDodgeAvailable() {
    return vehicleLteDodgeAvailable(this);
  }
  get networkCollisionScheduled() {
    return vehicleNetworkCollisionScheduled(this);
  }
  giantSourceProtected() {
    return vehicleGiantSourceProtected(this);
  }
  compensateGiantBooster() {
    return compensateVehicleGiantBooster(this);
  }
  clearGiantRaceEffects() {
    return clearVehicleGiantRaceEffects(this);
  }
  stepSubstep(seconds, input, track) {
    return advancePhysicsSubstep(this, seconds, input, track);
  }
  applyBoosterChargeSurface() {
    return applyBoosterChargeRoad(this);
  }
  updateTachometerIncGauge(full3DRail) {
    return updateSpeedChargeEligibility(this, full3DRail);
  }
  applyJumpSurfaceTuning() {
    return applyJumpRoadTuning(this);
  }
  applyResetSurfaceRequest() {
    return requestResetRoad(this);
  }
  rebuildBodyState(force, torque) {
    return rebuildVehicleBodyState(this, force, torque);
  }
  scanSpecialRoad(track) {
    return scanSpecialRoadSurfaces(this, track);
  }
  scanSpecialRoadPrefix(track, prefix, rayLength) {
    return scanSpecialRoadStrip(this, track, prefix, rayLength);
  }
  probeWheels(track, roadOnly) {
    return probeVehicleWheels(this, track, roadOnly);
  }
  applySupplementalWheelRecovery(track) {
    return recoverUnconfirmedWheelContacts(this, track);
  }
  enterRailMode() {
    return enterVehicleRailMode(this);
  }
  requestMotionMode(lift, nextMode) {
    return requestVehicleMotionMode(this, lift, nextMode);
  }
  captureRail(seconds, track) {
    return captureVehicleRail(this, seconds, track);
  }
  produceRailFrame(seconds, track) {
    return produceVehicleRailFrame(this, seconds, track);
  }
  applyFull3DRail(seconds, input, track, force, torque) {
    return applyVehicleRailDynamics(this, seconds, input, track, force, torque);
  }
  returnToStandard(seconds, track) {
    return returnVehicleToRoad(this, seconds, track);
  }
  integrateFull3D(seconds) {
    return integrateVehicleRailOrientation(this, seconds);
  }
  applySuspension(seconds, force, torque) {
    return applySuspensionForce(this, seconds, force, torque);
  }
  applyAirState(force, torque) {
    return applyAirborneForces(this, force, torque);
  }
  applyLongitudinal(seconds, input, force) {
    return applyLongitudinalForce(this, seconds, input, force);
  }
  applySteeringAndTires(seconds, input, force, torque) {
    return applySteeringTireForces(this, seconds, input, force, torque);
  }
  applyRoadConsumers(seconds, force) {
    return applyRoadSurfaceConsumers(this, seconds, force);
  }
  applySlipAlignment() {
    return applySlipSurfaceAlignment(this);
  }
  integrateStandardOrientation(seconds) {
    return integrateVehicleRoadOrientation(this, seconds);
  }
  setRoadActionState(state, milliseconds) {
    return beginRoadAction(this, state, milliseconds);
  }
  applyDrag(force, torque, full3DRail) {
    return applyVelocityDrag(this, force, torque, full3DRail);
  }
  integrateVelocity(seconds, force, torque, extraForce) {
    return integrateVehicleVelocity(this, seconds, force, torque, extraForce);
  }
  accumulateDriftGauge(seconds, full3DRail) {
    return accumulateDriftCharge(this, seconds, full3DRail);
  }
  accumulateTeamGauge(amount) {
    return accumulateVehicleTeamGauge(this, amount);
  }
  accumulateSpeedGauge(seconds, full3DRail) {
    return accumulateSpeedCharge(this, seconds, full3DRail);
  }
  commitDriftGauge() {
    return commitDriftCharge(this);
  }
  consumeMultiplayerTeamCharge() {
    return consumeVehicleTeamGaugeCharge(this);
  }
  enqueueMultiplayerTeamTarget(fraction) {
    return enqueueVehicleTeamGaugeTarget(this, fraction);
  }
  updateTeamGauge(nowMs) {
    return updateVehicleTeamGauge(this, nowMs);
  }
  consumeTeamGaugeFullAnimation() {
    return consumeVehicleTeamGaugeFullAnimation(this);
  }
  timeAttackTeamGaugeSettledAtMs() {
    return teamGaugeSettledAtMs(this);
  }
  convertTeamBoosterSlots(nowMs, temporary) {
    return convertVehicleTeamBoosterSlots(this, nowMs, temporary);
  }
  updateTeamSlotWindow(nowMs) {
    return expireVehicleTeamSlotWindow(this, nowMs);
  }
  timeAttackSpeedSlotDisabled() {
    return vehicleSpeedSlotDisabled(this);
  }
  timeAttackSpeedSlotWindowStartMs() {
    return teamSlotWindowStartMs(this);
  }
  startNormalBooster(input) {
    return startVehicleNormalBooster(this, input);
  }
  activateChargerIfReady() {
    return activateVehicleCharger(this);
  }
  chargerDurationMs() {
    return vehicleChargerDurationMs(this);
  }
  updateChargerExpiry(nowMs) {
    return expireVehicleCharger(this, nowMs);
  }
  updateStateTimer(seconds) {
    return advanceStateTimerSeconds(this, seconds);
  }
  updateDriftLifecycleTimers(seconds) {
    return updateDriftWindows(this, seconds);
  }
  updateStateTimerMilliseconds(milliseconds) {
    return advanceStateTimerMilliseconds(this, milliseconds);
  }
  updateDualBooster() {
    return updateVehicleDualBooster(this);
  }
  armDualBooster() {
    return armVehicleDualBooster(this);
  }
  refreshDualBoosterReady() {
    return refreshVehicleDualBoosterReady(this);
  }
  classifyDualBoosterReady(mode, state, elapsed) {
    return classifyVehicleDualBoosterReady(this, mode, state, elapsed);
  }
  clearDualBoosterReady(state) {
    return clearVehicleDualBoosterReady(this, state);
  }
  updateObstacleSuppressionTimer(elapsedMs) {
    return advanceObstacleSuppression(this, elapsedMs);
  }
  visualScaleMode() {
    return vehicleVisualScaleMode(this);
  }
  setVisualScaleMode(mode) {
    return setVehicleVisualScaleMode(this, mode);
  }
  updateVisualScale(nowMs) {
    return updateVehicleVisualScale(this, nowMs);
  }
  updateModeScale(nowMs) {
    return updateVehicleScaleMode(this, nowMs);
  }
  updateEventScale(nowMs) {
    return updateVehicleEventScale(this, nowMs);
  }
  updateEventGravity(nowMs) {
    return updateVehicleEventGravity(this, nowMs);
  }
  resolvePrimaryCollision(track, input) {
    return resolveVehicleTrackCollision(this, track, input);
  }
  countOrdinaryResultCrash() {
    return countVehicleResultCrash(this);
  }
  giantObstacleLowHit = false;
  resolveStaticObstacles(track) {
    return resolveVehicleObstacleCollisions(this, track);
  }
  resolveTrackEvents(track) {
    return resolveVehicleTrackEvents(this, track);
  }
  secondaryCollisionBox() {
    return makeSecondaryCollisionBox(this);
  }
  updateCollisionGaugeOwners(contactHit) {
    return updateVehicleCollisionGaugeOwners(this, contactHit);
  }
  updatePrimaryAutomaticResetTimers(collision, seconds) {
    return updatePrimaryCollisionResetTimers(this, collision, seconds);
  }
  updateObstacleAutomaticResetTimer(collided, seconds) {
    return updateObstacleCollisionResetTimer(this, collided, seconds);
  }
  advanceAutomaticResetTimer(elapsed, interrupted, seconds, threshold) {
    return advanceCollisionResetTimer(this, elapsed, interrupted, seconds, threshold);
  }
  activateDirectionalPress(mode) {
    return activateDirectionalCollisionPress(this, mode);
  }
  activateHardPress() {
    return activateHardCollisionPress(this);
  }
  applyHighObstacleAngularResponse(normal) {
    return applyHighContactAngularResponse(this, normal);
  }
  applyWallObstacleAngularResponse(normal) {
    return applyWallContactAngularResponse(this, normal);
  }
  applyCollisionDriftGaugePreserve(chargerCollision) {
    return preserveDriftChargeAfterCollision(this, chargerCollision);
  }
  updatePublicGauge() {
    return publishVehicleGauge(this);
  }
  mainGaugeRatio() {
    return mainVehicleGaugeRatio(this);
  }
  updateInstantAccelerationGauge(seconds) {
    return updateInstantAccelerationCharge(this, seconds);
  }
  updateInstantWallCharge(nowMs) {
    return settleInstantWallCharge(this, nowMs);
  }
  beginInstantWallCharge(nowMs) {
    return beginInstantWallChargeWindow(this, nowMs);
  }
  updateResetGaugeRefill(seconds, nowMs) {
    return advanceResetGaugeRefill(this, seconds, nowMs);
  }
  beginWallCollision() {
    return beginWallGaugeWindow(this);
  }
  settleWallCollision(nowMs) {
    return settleWallGaugeWindow(this, nowMs);
  }
  setWallGaugeRefill(fraction) {
    return setWallGaugeRefund(this, fraction);
  }
  clearResetGaugeRefill() {
    return clearWallGaugeRefund(this);
  }
  updateCachedDisplaySpeed() {
    return cacheDisplaySpeed(this);
  }
  syncPresentationFields() {
    return syncVehiclePresentation(this);
  }
  createBody() {
    return createVehicleBody();
  }
  createWheelRuntime() {
    return createVehicleWheelRuntime();
  }
  createRuntime() {
    return createVehicleRuntime(this);
  }
  createState() {
    return createVehicleState();
  }
  itemMode = false;
  itemEffects;
  get itemSlotCapacity() {
    return vehicleItemSlotCapacity(this);
  }
  setItemSlots(slots) {
    return setVehicleItemSlots(this, slots);
  }
  itemSlots() {
    return vehicleItemSlots(this);
  }
  startItemBooster(kind, options) {
    return startVehicleItemBooster(this, kind, options);
  }
  cancelItemBooster() {
    return cancelVehicleItemBooster(this);
  }
};
function ni0() {
  return createVehicleCollisionScratch(vector3);
}
function Mt(road) {
  return optionalRoadSurface(road, VG);
}
var Bg = float32(1e-4);
var xd = float32(0.10000000149011612);
var rc = float32(0.20000000298023224);

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/world/collision-routing.ts
function queryTrackRay(world, origin, movement, includeWalls) {
  const moving = world.movingSurface;
  const movingFraction = moving === void 0 ? Number.POSITIVE_INFINITY : moving.queryBest(origin, movement, includeWalls);
  const staticFraction = world.surface.queryBest(origin, movement, includeWalls);
  const staticWins = moving === void 0 || staticFraction < movingFraction;
  const roadFraction = staticWins ? staticFraction : movingFraction;
  const obstacle = world.obstacleSurface;
  const obstacleFraction = obstacle === void 0 ? Number.POSITIVE_INFINITY : obstacle.queryBest(origin, movement, includeWalls);
  if (roadFraction === Number.POSITIVE_INFINITY || obstacleFraction < roadFraction) {
    return obstacle === void 0 || obstacleFraction === Number.POSITIVE_INFINITY ? void 0 : obstacle.buildHit(origin, movement, obstacleFraction);
  }
  return staticWins ? world.surface.buildHit(origin, movement, staticFraction) : moving.buildHit(origin, movement, movingFraction);
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/input/driving-input.ts
var DrivingAction = {
  SteerLeft: 0,
  SteerRight: 1,
  Forward: 2,
  Reverse: 3,
  Drift: 4,
  UseItemOrBooster: 5,
  ReorderItems: 6,
  SecondaryItem: 7,
  GaugeState: 8,
  DisplayMode: 9,
  Help: 10,
  Reset: 11,
  ModeImpulsePositive: 25,
  ModeImpulseNegative: 26
};
function setActionBits(word, onBit, offBit, enabled) {
  return enabled ? word & ~offBit | onBit : word & ~onBit | offBit;
}
var DrivingInputAccumulator = class {
  leftHeld = false;
  rightHeld = false;
  rawDriftHeld = false;
  derivedDriftHeld = false;
  driftStartedThisHold = false;
  forwardSource = 0;
  reverseSource = 0;
  rawSteer = 0;
  swapForwardReverse = false;
  invertSteering = false;
  actionMarkerWord = 0;
  forwardBatchGate = false;
  forwardBatchDown = false;
  driftPressCount = 0;
  driftReleaseMarker = false;
  snapshotView = {
    forward: 0,
    reverse: 0,
    steer: 0,
    rawSteer: 0,
    steeringInverted: false,
    rawDriftHeld: false,
    derivedDriftHeld: false,
    actionMarkerWord: 0
  };
  dispatch(events, report = () => {
  }) {
    let consumed = 0;
    for (const event of events) {
      consumed += 1;
      if (event.action === DrivingAction.Forward) {
        this.forwardBatchDown = event.down;
        if (this.forwardBatchGate) {
          if (event.down) this.forwardBatchGate = false;
          else this.forwardBatchDown = true;
          break;
        }
      }
      this.dispatchOne(event, report);
    }
    return consumed;
  }
  cancel() {
    this.leftHeld = false;
    this.rightHeld = false;
    this.rawDriftHeld = false;
    this.derivedDriftHeld = false;
    this.driftStartedThisHold = false;
    this.forwardSource = 0;
    this.reverseSource = 0;
    this.actionMarkerWord = setActionBits(this.actionMarkerWord, 1, 2, false);
    this.actionMarkerWord = setActionBits(this.actionMarkerWord, 4, 8, false);
    this.setRawSteer(0);
  }
  snapshot() {
    const view = this.snapshotView;
    view.forward = this.swapForwardReverse ? this.reverseSource : this.forwardSource;
    view.reverse = this.swapForwardReverse ? this.forwardSource : this.reverseSource;
    view.steer = this.rawSteer * (this.invertSteering ? -1 : 1);
    view.rawSteer = this.rawSteer;
    view.steeringInverted = this.invertSteering;
    view.rawDriftHeld = this.rawDriftHeld;
    view.derivedDriftHeld = this.derivedDriftHeld;
    view.actionMarkerWord = this.actionMarkerWord;
    return view;
  }
  setForwardReverseSwap(enabled) {
    this.swapForwardReverse = enabled;
  }
  setSteeringInverted(enabled) {
    this.invertSteering = enabled;
  }
  setForwardBatchGate(enabled) {
    this.forwardBatchGate = enabled;
  }
  getForwardBatchState() {
    return { gate: this.forwardBatchGate, down: this.forwardBatchDown };
  }
  getDriftEdgeMetadata() {
    return { pressCount: this.driftPressCount, released: this.driftReleaseMarker };
  }
  dispatchOne(event, report) {
    switch (event.action) {
      case DrivingAction.SteerLeft:
        if (event.down) {
          this.setRawSteer(1);
          this.leftHeld = true;
        } else {
          this.leftHeld = false;
          this.setRawSteer(this.rightHeld ? -1 : 0);
        }
        this.updateDriftChord(event.down, report, event);
        return;
      case DrivingAction.SteerRight:
        if (event.down) {
          this.setRawSteer(-1);
          this.rightHeld = true;
        } else {
          this.rightHeld = false;
          this.setRawSteer(this.leftHeld ? 1 : 0);
        }
        this.updateDriftChord(event.down, report, event);
        return;
      case DrivingAction.Forward:
        this.forwardSource = event.down ? 1 : 0;
        this.actionMarkerWord = setActionBits(this.actionMarkerWord, 1, 2, event.down);
        report({ kind: event.down ? "forward-down" : "forward-up" }, event);
        return;
      case DrivingAction.Reverse:
        this.reverseSource = event.down ? 1 : 0;
        this.actionMarkerWord = setActionBits(this.actionMarkerWord, 4, 8, event.down);
        report({ kind: event.down ? "reverse-down" : "reverse-up" }, event);
        return;
      case DrivingAction.Drift:
        this.rawDriftHeld = event.down;
        if (event.down) {
          this.driftPressCount = this.driftPressCount + 1 & 65535;
          this.driftReleaseMarker = false;
        } else {
          this.driftReleaseMarker = true;
          this.driftStartedThisHold = false;
        }
        this.updateDriftChord(event.down, report, event);
        return;
      case DrivingAction.UseItemOrBooster:
        if (event.down) report({ kind: "use-item-or-booster" }, event);
        return;
      case DrivingAction.ReorderItems:
        if (event.down) report({ kind: "reorder-items" }, event);
        return;
      case DrivingAction.Reset:
        if (event.down) report({ kind: "reset" }, event);
        return;
      case DrivingAction.GaugeState:
        if (event.down) report({ kind: "instant-acceleration" }, event);
        return;
      default:
        report({ kind: "unsupported-action", action: event.action, down: event.down }, event);
    }
  }
  updateDriftChord(pressed, report, source) {
    if (pressed) {
      if (!this.rawDriftHeld || this.rawSteer === 0 || this.driftStartedThisHold) return;
      this.driftStartedThisHold = true;
      this.derivedDriftHeld = true;
      report({ kind: "drift-start", direction: this.rawSteer > 0 ? 1 : -1 }, source);
      return;
    }
    this.derivedDriftHeld = this.rawDriftHeld;
    report({ kind: "drift-stop", active: this.rawDriftHeld }, source);
  }
  setRawSteer(direction) {
    this.rawSteer = direction;
    if (direction > 0) {
      this.actionMarkerWord = setActionBits(this.actionMarkerWord, 16, 32, true);
      this.actionMarkerWord = setActionBits(this.actionMarkerWord, 64, 128, false);
    } else if (direction < 0) {
      this.actionMarkerWord = setActionBits(this.actionMarkerWord, 64, 128, true);
      this.actionMarkerWord = setActionBits(this.actionMarkerWord, 16, 32, false);
    } else {
      this.actionMarkerWord = setActionBits(this.actionMarkerWord, 16, 32, false);
      this.actionMarkerWord = setActionBits(this.actionMarkerWord, 64, 128, false);
    }
  }
};

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/driving/physics-parameters.ts
var f327 = Math.fround;
function vehiclePhysicsParameters(spec, visual, engineGrade) {
  const suspensionSpring = f327(f327(f327(spec.mass) * f327(58.80000305175781)) * 0.5);
  return {
    draftMulAccelFactor: spec.draftMulAccelFactor,
    draftTick: spec.draftTick,
    chargerEnabled: engineGrade === 9,
    chargerSystemBoosterUseCount: spec.chargerSystemBoosterUseCount,
    chargerSystemUseTime: spec.chargerSystemUseTime,
    dualBoosterEnabled: engineGrade > 6,
    dualBoosterTickMin: spec.dualBoosterTickMin,
    dualBoosterTickMax: spec.dualBoosterTickMax,
    dualMulAccelFactor: spec.dualMulAccelFactor,
    dualTransLowSpeed: spec.dualTransLowSpeed,
    mass: spec.mass,
    suspensionSpring,
    suspensionPositiveDamping: 0,
    suspensionNegativeDamping: f327(suspensionSpring * 0.20000000298023224),
    airFriction: spec.airFriction,
    dragFactor: spec.dragFactor,
    forwardAccel: spec.forwardAccel,
    backwardAccel: spec.backwardAccel,
    gripBrake: spec.gripBrake,
    slipBrake: spec.slipBrake,
    maxSteerDeg: spec.maxSteerDeg,
    steerConstraint: spec.steerConstraint,
    frontGripFactor: spec.frontGripFactor,
    rearGripFactor: spec.rearGripFactor,
    driftTrigFactor: spec.driftTrigFactor,
    driftTrigTime: spec.driftTrigTime,
    driftSlipFactor: spec.driftSlipFactor,
    driftEscapeForce: spec.driftEscapeForce,
    cornerDrawFactor: spec.cornerDrawFactor,
    driftLeanFactor: spec.driftLeanFactor,
    steerLeanFactor: spec.steerLeanFactor,
    driftMaxGauge: spec.driftMaxGauge,
    driftGaguePreservePercent: spec.driftGaguePreservePercent,
    wallCollGaugeCooldownTime: spec.wallCollGaugeCooldownTime,
    wallCollGaugeMaxVelLoss: spec.wallCollGaugeMaxVelLoss,
    chargeInstAccelGaugeByBoost: spec.chargeInstAccelGaugeByBoost,
    chargeInstAccelGaugeByGrip: spec.chargeInstAccelGaugeByGrip,
    chargeInstAccelGaugeByWall: spec.chargeInstAccelGaugeByWall,
    chargeInstAccelGaugeByBoostAdded: spec.chargeInstAccelGaugeByBoostAdded,
    chargeInstAccelGaugeByWallAdded: spec.chargeInstAccelGaugeByWallAdded,
    instAccelFactor: spec.instAccelFactor,
    instAccelGaugeCooldownTime: spec.instAccelGaugeCooldownTime,
    instAccelGaugeLength: spec.instAccelGaugeLength,
    instAccelGaugeMinUsable: spec.instAccelGaugeMinUsable,
    instAccelGaugeMinVelBound: spec.instAccelGaugeMinVelBound,
    instAccelGaugeMinVelLoss: spec.instAccelGaugeMinVelLoss,
    wallCollGaugeMinVelBound: spec.wallCollGaugeMinVelBound,
    wallCollGaugeMinVelLoss: spec.wallCollGaugeMinVelLoss,
    normalBoosterTime: spec.normalBoosterTime,
    teamBoosterTime: spec.teamBoosterTime,
    startBoosterTimeSpeed: spec.startBoosterTimeSpeed,
    startForwardAccelSpeed: spec.startForwardAccelSpeed,
    transAccelFactor: spec.transAccelFactor,
    boostAccelFactor: spec.boostAccelFactor,
    driftBoostMulAccelFactor: spec.driftBoostMulAccelFactor,
    driftBoostTick: spec.driftBoostTick,
    useTransformBooster: spec.useTransformBooster !== 0,
    chargeBoostBySpeed: spec.chargeBoostBySpeed,
    chargeBoostBySpeedAdded: spec.chargeBoostBySpeedAdded,
    driftGaugeFactor: spec.driftGaugeFactor,
    motorcycleType: spec.motorcycleType !== 0,
    speedSlotCapacity: spec.speedSlotCapacity,
    autoChargeLowSpeed: visual.autoChargeLowSpeed,
    driftGaugeReset: visual.driftGaugeReset,
    wheelPosition: visual.wheelPosition,
    // Item-race fields, absent from the release record.
    itemSlotCapacity: spec.itemSlotCapacity,
    itemBoosterTime: spec.itemBoosterTime,
    startBoosterTimeItem: spec.startBoosterTimeItem,
    startForwardAccelItem: spec.startForwardAccelItem,
    boostAccelFactorOnlyItem: spec.boostAccelFactorOnlyItem,
    useExtendedAfterBooster: spec.useExtendedAfterBooster !== 0,
    useExtendedAfterBoosterMore: spec.useExtendedAfterBoosterMore !== 0,
    // The special booster (31) and the super shield (18) boost times.
    animalBoosterTime: spec.animalBoosterTime,
    superBoosterTime: spec.superBoosterTime
  };
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/physics/speed-baseline.ts
var CN_STANDARD = {
  addSteerConstraint: 1.95,
  addDriftEscapeForce: 400,
  addTransAccelFactor: 0.2005,
  mass: 100,
  airFriction: 3,
  dragFactor: 0.75,
  forwardAccel: 2150,
  backwardAccel: 1725,
  gripBrake: 2070,
  slipBrake: 1415,
  maxSteerDeg: 10,
  steerConstraint: 22.25,
  frontGripFactor: 5,
  rearGripFactor: 5,
  driftTrigFactor: 0.2,
  driftTrigTime: 0.2,
  driftSlipFactor: 0.2,
  driftEscapeForce: 2600,
  cornerDrawFactor: 0.18,
  steerLeanFactor: 0,
  driftMaxGauge: 4300,
  transAccelFactor: -45e-4,
  boostAccelFactor: -6e-3,
  normalBoosterTime: 0,
  teamBoosterTime: 0
};
var CN = {
  0: {
    ...CN_STANDARD,
    addSteerConstraint: 1.7,
    addDriftEscapeForce: 150,
    addTransAccelFactor: 0.199,
    dragFactor: 0.735,
    forwardAccel: 1950,
    backwardAccel: 1500,
    gripBrake: 1800,
    slipBrake: 1250,
    steerConstraint: 22,
    driftEscapeForce: 2350,
    cornerDrawFactor: 0.15,
    driftMaxGauge: 3970,
    transAccelFactor: -6e-3,
    boostAccelFactor: 0
  },
  1: {
    ...CN_STANDARD,
    addSteerConstraint: 2.2,
    addDriftEscapeForce: 1100,
    addTransAccelFactor: 0.202,
    dragFactor: 0.7621,
    forwardAccel: 2350,
    backwardAccel: 1950,
    gripBrake: 2340,
    slipBrake: 1580,
    steerConstraint: 22.5,
    driftEscapeForce: 3300,
    driftMaxGauge: 4880,
    transAccelFactor: -3e-3,
    boostAccelFactor: 0
  },
  2: {
    ...CN_STANDARD,
    addSteerConstraint: 2.7,
    addDriftEscapeForce: 1500,
    addTransAccelFactor: 0.2,
    dragFactor: 0.79,
    forwardAccel: 2900,
    backwardAccel: 2175,
    gripBrake: 2610,
    slipBrake: 1740,
    steerConstraint: 23,
    driftEscapeForce: 3700,
    cornerDrawFactor: 0.16,
    driftMaxGauge: 6e3,
    transAccelFactor: -5e-3,
    boostAccelFactor: 0
  },
  3: {
    ...CN_STANDARD,
    addSteerConstraint: -0.3,
    addDriftEscapeForce: -350,
    addTransAccelFactor: -0.015,
    dragFactor: 0.7,
    forwardAccel: 1620,
    backwardAccel: 1500,
    gripBrake: 1500,
    slipBrake: 1200,
    steerConstraint: 20,
    driftEscapeForce: 1850,
    cornerDrawFactor: 0.13,
    driftMaxGauge: 5050,
    transAccelFactor: -0.22,
    boostAccelFactor: 0
  },
  4: { ...CN_STANDARD, driftMaxGauge: 1 },
  5: {
    ...CN_STANDARD,
    addSteerConstraint: 2.7,
    addDriftEscapeForce: 1500,
    addTransAccelFactor: 0.2,
    airFriction: 2.7,
    dragFactor: 0.15,
    forwardAccel: 1700,
    backwardAccel: 300,
    gripBrake: 2e3,
    slipBrake: 1300,
    maxSteerDeg: 12.5,
    steerConstraint: 25.5,
    frontGripFactor: 10,
    rearGripFactor: 10,
    driftEscapeForce: 2350,
    cornerDrawFactor: 0.1,
    steerLeanFactor: 15e-4,
    driftMaxGauge: 3970,
    transAccelFactor: -0.5,
    boostAccelFactor: 0
  },
  6: {
    ...CN_STANDARD,
    addSteerConstraint: 1.7,
    addDriftEscapeForce: 150,
    addTransAccelFactor: 0.199,
    dragFactor: 0.735,
    forwardAccel: 1950,
    backwardAccel: 1500,
    gripBrake: 1800,
    slipBrake: 1250,
    steerConstraint: 22,
    driftEscapeForce: 2300,
    cornerDrawFactor: 0.15,
    driftMaxGauge: 1,
    transAccelFactor: 0.4,
    boostAccelFactor: 0,
    normalBoosterTime: 2e6,
    teamBoosterTime: 2e6
  },
  7: CN_STANDARD,
  8: { ...CN_STANDARD, dragFactor: 0.74 }
};
var RETRO_STANDARD = {
  addSteerConstraint: 0,
  addDriftEscapeForce: 0,
  addTransAccelFactor: 0,
  mass: 100,
  airFriction: 3,
  dragFactor: 0.74,
  forwardAccel: 2e3,
  backwardAccel: 1500,
  gripBrake: 1800,
  slipBrake: 1200,
  maxSteerDeg: 10,
  steerConstraint: 22,
  frontGripFactor: 5,
  rearGripFactor: 5,
  driftTrigFactor: 0.2,
  driftTrigTime: 0.2,
  driftSlipFactor: 0.2,
  driftEscapeForce: 2500,
  cornerDrawFactor: 0.2,
  steerLeanFactor: 0,
  driftMaxGauge: 4e3,
  transAccelFactor: 0,
  boostAccelFactor: 0,
  normalBoosterTime: 0,
  teamBoosterTime: 0
};
var RETRO_CN = {
  0: RETRO_STANDARD,
  1: RETRO_STANDARD,
  2: {
    ...RETRO_STANDARD,
    dragFactor: 0.763,
    forwardAccel: 2400,
    backwardAccel: 1950,
    gripBrake: 2340,
    slipBrake: 1560,
    steerConstraint: 22.8,
    driftEscapeForce: 3300,
    driftMaxGauge: 5e3
  },
  3: {
    ...RETRO_STANDARD,
    dragFactor: 0.743,
    forwardAccel: 2500,
    backwardAccel: 2100,
    gripBrake: 2400,
    slipBrake: 1610,
    steerConstraint: 22.82,
    driftEscapeForce: 3400,
    driftMaxGauge: 5100
  },
  4: {
    ...RETRO_STANDARD,
    dragFactor: 0.772,
    forwardAccel: 2700,
    backwardAccel: 2137,
    gripBrake: 2510,
    slipBrake: 1680,
    steerConstraint: 23,
    driftEscapeForce: 3550,
    driftMaxGauge: 5550
  },
  5: {
    ...RETRO_STANDARD,
    dragFactor: 0.81,
    forwardAccel: 3800,
    backwardAccel: 2850,
    gripBrake: 3420,
    slipBrake: 2280,
    steerConstraint: 23.4,
    driftEscapeForce: 4700,
    driftMaxGauge: 8e3
  }
};
var RETRO_KR_OVERRIDES = {
  3: {
    dragFactor: 0.801,
    forwardAccel: 2900,
    backwardAccel: 2175,
    gripBrake: 2610,
    slipBrake: 1740,
    steerConstraint: 23,
    driftEscapeForce: 3700,
    cornerDrawFactor: 0.2,
    driftMaxGauge: 6e3
  },
  4: {
    dragFactor: 0.794,
    forwardAccel: 2900,
    backwardAccel: 2175,
    gripBrake: 2610,
    slipBrake: 1740,
    steerConstraint: 23,
    driftEscapeForce: 3700,
    cornerDrawFactor: 0.2,
    driftMaxGauge: 6e3
  }
};
function speedBaseline(version, speed2) {
  if (version === "\u56FD\u670D") {
    const fields = CN[speed2];
    if (fields) return fields;
  } else if (version === "\u56FD\u670D\u590D\u53E4" || version === "\u97E9\u670D\u590D\u53E4") {
    const fields = RETRO_CN[speed2];
    if (fields) {
      if (version === "\u56FD\u670D\u590D\u53E4") return fields;
      const base = { ...fields, ...RETRO_KR_OVERRIDES[speed2] };
      const add7 = (value, amount) => Math.fround(Math.fround(value) + Math.fround(amount));
      return {
        ...base,
        dragFactor: add7(base.dragFactor, -5e-3),
        forwardAccel: add7(base.forwardAccel, -5),
        steerConstraint: add7(base.steerConstraint, 0.05),
        driftEscapeForce: add7(base.driftEscapeForce, 150),
        cornerDrawFactor: add7(base.cornerDrawFactor, 5e-3),
        transAccelFactor: add7(base.transAccelFactor, 0.18)
      };
    }
  }
  throw new Error(`SpeedType table has no version ${version}, speed ${speed2}`);
}
var DISPLAY_NAMES = {
  \u56FD\u670D: { 0: "\u666E\u901AS1", 1: "\u5FEB\u901FS2", 2: "\u9AD8\u901FS3", 3: "\u6162\u901FS0", 6: "\u771F\u65E0\u9650", 7: "\u6807\u51C6" },
  \u56FD\u670D\u590D\u53E4: { 0: "\u65B0\u624B", 1: "\u521D\u7EA7", 2: "L3", 3: "L2", 4: "L1", 5: "Pro" },
  \u97E9\u670D\u590D\u53E4: { 0: "\u65B0\u624B", 1: "\u521D\u7EA7", 2: "L3", 3: "L2", 4: "L1", 5: "Pro" }
};
var CN_SOURCE_LINES = {
  0: [81, 108],
  1: [109, 136],
  2: [137, 164],
  3: [53, 80],
  4: [165, 170],
  5: [171, 199],
  6: [200, 227],
  7: [228, 232],
  8: [233, 260]
};
var RETRO_CN_SOURCE_LINES = {
  0: [268, 272],
  1: [268, 272],
  2: [273, 277],
  3: [278, 305],
  4: [306, 333],
  5: [334, 338]
};
var RETRO_KR_SOURCE_LINES = {
  0: [346, 350],
  1: [346, 350],
  2: [351, 355],
  3: [356, 383],
  4: [384, 411],
  5: [412, 416]
};
function speedTypeEntry(version, speed2) {
  let fields;
  try {
    fields = speedBaseline(version, speed2);
  } catch {
    throw new Error(`SpeedType \u8868\u672A\u6536\u5F55\u7248\u672C ${version} \u901F\u5EA6 ${speed2}\u3002`);
  }
  const lines = (version === "\u56FD\u670D" ? CN_SOURCE_LINES : version === "\u56FD\u670D\u590D\u53E4" ? RETRO_CN_SOURCE_LINES : RETRO_KR_SOURCE_LINES)[speed2];
  return {
    version,
    speedType: speed2,
    displayName: DISPLAY_NAMES[version][speed2] ?? "",
    fields,
    driftMaxGaugeFromSpeedTypeOnly: fields.driftMaxGauge === 1,
    source: { file: "KartRider.Data/ExcData/SpeedType.cs", lines }
  };
}
var speedTypeTable = /* @__PURE__ */ new Map();
for (const [version, speeds] of [
  ["\u56FD\u670D", [0, 1, 2, 3, 4, 5, 6, 7, 8]],
  ["\u56FD\u670D\u590D\u53E4", [0, 1, 2, 3, 4, 5]],
  ["\u97E9\u670D\u590D\u53E4", [0, 1, 2, 3, 4, 5]]
]) {
  for (const speed2 of speeds)
    speedTypeTable.set(`${version}:${speed2}`, speedTypeEntry(version, speed2));
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/physics/body-param.ts
function attributes(input) {
  if ("body" in input && typeof input.body === "object" && input.body !== null) {
    const result = {};
    for (const attribute of input.body.attributes) {
      if (!(attribute.name in result)) result[attribute.name] = attribute.value;
    }
    return result;
  }
  return input;
}
function startAcceleration(factor, forwardAccel) {
  if (factor === 0) return forwardAccel;
  const tuned = /* @__PURE__ */ new Map([
    [1.65, -158.679],
    [1.7, -171.212],
    [1.8, -191.644],
    [1.85, -204.276],
    [1.9, -211.547],
    [2.1, -240.324]
  ]);
  return Math.fround(forwardAccel * factor + (tuned.get(factor) ?? -58.8 * factor * factor));
}
function createBodyParamSpec(input, speed2, version = "\u56FD\u670D") {
  const body = attributes(input);
  const baseline = speedBaseline(version, speed2);
  const number = (name, fallback) => {
    const raw = body[name];
    if (raw === void 0 || !raw.trim()) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`BodyParam ${name}=${raw} is not finite`);
    return value;
  };
  const boolean = (name, fallback) => {
    const raw = body[name];
    return raw === "true" ? 1 : raw === "false" ? 0 : fallback;
  };
  const f3210 = Math.fround;
  const forwardAccel = f3210(baseline.forwardAccel + number("ForwardAccelForce", 0));
  const driftGauge = baseline.driftMaxGauge === 1 ? 0 : number("DriftMaxGauge", 0);
  return {
    draftMulAccelFactor: f3210(number("draftMulAccelFactor", 1)),
    draftTick: number("draftTick", 0),
    driftBoostMulAccelFactor: f3210(number("driftBoostMulAccelFactor", 1)),
    driftBoostTick: number("driftBoostTick", 0),
    chargeBoostBySpeed: f3210(number("chargeBoostBySpeed", 0)),
    speedSlotCapacity: number("SpeedSlotCapacity", 2),
    itemSlotCapacity: number("ItemSlotCapacity", 2),
    specialSlotCapacity: number("SpecialSlotCapacity", 1),
    useTransformBooster: boolean("UseTransformBooster", 0),
    motorcycleType: boolean("motorcycleType", 0),
    effectSetupSelectorByte: boolean("BikeRearWheel", 1),
    mass: f3210(baseline.mass + number("Mass", 0)),
    airFriction: f3210(baseline.airFriction + number("AirFriction", 0)),
    dragFactor: f3210(baseline.dragFactor + number("DragFactor", 0)),
    forwardAccel,
    backwardAccel: f3210(baseline.backwardAccel + number("BackwardAccelForce", 0)),
    gripBrake: f3210(baseline.gripBrake + number("GripBrakeForce", 0)),
    slipBrake: f3210(baseline.slipBrake + number("SlipBrakeForce", 0)),
    maxSteerDeg: f3210(baseline.maxSteerDeg + number("MaxSteerAngle", 0)),
    steerConstraint: f3210(baseline.steerConstraint + number("SteerConstraint", 0)),
    frontGripFactor: f3210(baseline.frontGripFactor + number("FrontGripFactor", 0)),
    rearGripFactor: f3210(baseline.rearGripFactor + number("RearGripFactor", 0)),
    driftTrigFactor: f3210(baseline.driftTrigFactor + number("DriftTriggerFactor", 0)),
    driftTrigTime: f3210(baseline.driftTrigTime + number("DriftTriggerTime", 0)),
    driftSlipFactor: f3210(baseline.driftSlipFactor + number("DriftSlipFactor", 0)),
    driftEscapeForce: f3210(baseline.driftEscapeForce + number("DriftEscapeForce", 0)),
    cornerDrawFactor: f3210(baseline.cornerDrawFactor + number("CornerDrawFactor", 0)),
    driftLeanFactor: f3210(0.07 + number("DriftLeanFactor", 0)),
    steerLeanFactor: f3210(0.01 + number("SteerLeanFactor", 0)),
    driftMaxGauge: f3210(baseline.driftMaxGauge + driftGauge),
    normalBoosterTime: f3210(baseline.normalBoosterTime === 2e6 ? 2e6 : 3e3 + number("NormalBoosterTime", 0)),
    itemBoosterTime: f3210(number("ItemBoosterTime", 3e3)),
    teamBoosterTime: f3210(baseline.teamBoosterTime === 2e6 ? 2e6 : 4500 + number("TeamBoosterTime", 0)),
    animalBoosterTime: f3210(number("AnimalBoosterTime", 4e3)),
    superBoosterTime: f3210(number("SuperBoosterTime", 3500)),
    transAccelFactor: f3210(baseline.transAccelFactor + number("TransAccelFactor", 1.5)),
    boostAccelFactor: f3210(baseline.boostAccelFactor + number("BoostAccelFactor", 1.5)),
    // Older kart XML gives one StartBoosterTime for both race kinds; the release
    // parser read only the two split names. The 15 catalog karts whose files
    // carry it (1200) have 1200 in both columns of the parameter tables.
    startBoosterTimeItem: f3210(number("StartBoosterTimeItem", number("StartBoosterTime", 1e3))),
    startBoosterTimeSpeed: f3210(number("StartBoosterTimeSpeed", number("StartBoosterTime", 1e3))),
    startForwardAccelItem: startAcceleration(number("StartForwardAccelFactorItem", 0), forwardAccel),
    startForwardAccelSpeed: startAcceleration(number("StartForwardAccelFactorSpeed", 0), forwardAccel),
    driftGaguePreservePercent: f3210(number("DriftGaguePreservePercent", 0)),
    useExtendedAfterBooster: boolean("UseExtendedAfterBooster", 0),
    // Kart XML spells the item booster factor BoosterAccelFactorItem; the release
    // parser only read BoostAccelFactorOnlyItem, which no BodyParam file contains.
    boostAccelFactorOnlyItem: f3210(number(
      "BoostAccelFactorOnlyItem",
      number("BoosterAccelFactorItem", 1.5)
    )),
    antiCollideBalance: f3210(number("antiCollideBalance", 1)),
    dualBoosterSetAuto: boolean("dualBoosterSetAuto", 0),
    dualBoosterTickMin: number("dualBoosterTickMin", 40),
    dualBoosterTickMax: number("dualBoosterTickMax", 60),
    dualMulAccelFactor: f3210(number("dualMulAccelFactor", 1.1)),
    dualTransLowSpeed: f3210(number("dualTransLowSpeed", 100)),
    partsLocks: [
      boolean("PartsEngineLock", 0),
      boolean("PartsWheelLock", 0),
      boolean("PartsSteeringLock", 0),
      boolean("PartsBoosterLock", 0),
      boolean("PartsCoatingLock", 0),
      boolean("PartsTailLampLock", 0)
    ],
    chargeInstAccelGaugeByBoost: f3210(number("chargeInstAccelGaugeByBoost", 0.02)),
    chargeInstAccelGaugeByGrip: f3210(number("chargeInstAccelGaugeByGrip", 0.02)),
    chargeInstAccelGaugeByWall: f3210(number("chargeInstAccelGaugeByWall", 0.2)),
    instAccelFactor: f3210(number("instAccelFactor", 1.25)),
    instAccelGaugeCooldownTime: number("instAccelGaugeCooldownTime", 0) * 1e3,
    instAccelGaugeLength: f3210(number("instAccelGaugeLength", 0) * 1e3),
    instAccelGaugeMinUsable: f3210(number("instAccelGaugeMinUsable", 0) * number("instAccelGaugeLength", 0) * 1e3),
    instAccelGaugeMinVelBound: f3210(number("instAccelGaugeMinVelBound", 200)),
    instAccelGaugeMinVelLoss: f3210(number("instAccelGaugeMinVelLoss", 50)),
    useExtendedAfterBoosterMore: boolean("useExtendedAfterBoosterMore", 0),
    wallCollGaugeCooldownTime: number("wallCollGaugeCooldownTime", 0) * 1e3,
    wallCollGaugeMaxVelLoss: f3210(number("wallCollGaugeMaxVelLoss", 200)),
    wallCollGaugeMinVelBound: f3210(number("wallCollGaugeMinVelBound", 200)),
    wallCollGaugeMinVelLoss: f3210(number("wallCollGaugeMinVelLoss", 50)),
    footprintExtent0: 0,
    footprintExtent1: 0,
    defaultExceedType: number("defaultExceedType", 0),
    defaultEngineType: number("defaultEngineType", 0),
    defaultHandleType: number("defaultHandleType", 0),
    defaultWheelType: number("defaultWheelType", 0),
    defaultBoosterType: number("defaultBoosterType", 0),
    chargeInstAccelGaugeByWallAdded: f3210(number("chargeInstAccelGaugeByWallAdded", 0)),
    chargeInstAccelGaugeByBoostAdded: f3210(number("chargeInstAccelGaugeByBoostAdded", 0)),
    chargerSystemBoosterUseCount: number("chargerSystemboosterUseCount", 0),
    chargerSystemUseTime: f3210(number("chargerSystemUseTime", 0)),
    vehicleFunctionChargerBranchValue: number("chargerSystemboosterUseCount", 0),
    vehicleFunctionWallCollisionGaugeValue: f3210(number("wallCollGaugeMaxVelLoss", 0)),
    chargeBoostBySpeedAdded: f3210(number("chargeBoostBySpeedAdded", 0)),
    driftGaugeFactor: f3210(number("driftGaugeFactor", 0)),
    chargeAntiCollideBalance: f3210(number("chargeAntiCollideBalance", 1)),
    startItemTableId: 0,
    startItemId: 0,
    startItemUid: 0,
    partsBoosterEffectLock: 0
  };
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/world/obstacle-surface.ts
var f328 = Math.fround;
var PARALLEL_EPSILON = f328(1e-4);
var LEGACY_CENTROID_SCALE = f328(0.3333300054);
function rayTriangleFraction(triangle, origin, movement) {
  const edgeAB = {
    x: f328(triangle.b.x - triangle.a.x),
    y: f328(triangle.b.y - triangle.a.y),
    z: f328(triangle.b.z - triangle.a.z)
  };
  const edgeAC = {
    x: f328(triangle.c.x - triangle.a.x),
    y: f328(triangle.c.y - triangle.a.y),
    z: f328(triangle.c.z - triangle.a.z)
  };
  const perpendicular = {
    x: f328(f328(movement.y * edgeAC.z) - f328(movement.z * edgeAC.y)),
    y: f328(f328(movement.z * edgeAC.x) - f328(movement.x * edgeAC.z)),
    z: f328(f328(movement.x * edgeAC.y) - f328(movement.y * edgeAC.x))
  };
  const determinant = f328(f328(f328(edgeAB.x * perpendicular.x) + f328(edgeAB.y * perpendicular.y)) + f328(edgeAB.z * perpendicular.z));
  if (determinant > -PARALLEL_EPSILON && determinant < PARALLEL_EPSILON) return void 0;
  const inverseDeterminant = f328(1 / determinant);
  const offset = {
    x: f328(origin.x - triangle.a.x),
    y: f328(origin.y - triangle.a.y),
    z: f328(origin.z - triangle.a.z)
  };
  const barycentricU = f328(f328(f328(f328(offset.x * perpendicular.x) + f328(offset.y * perpendicular.y)) + f328(offset.z * perpendicular.z)) * inverseDeterminant);
  if (barycentricU < 0 || barycentricU > 1) return void 0;
  const cross4 = {
    x: f328(f328(offset.y * edgeAB.z) - f328(offset.z * edgeAB.y)),
    y: f328(f328(offset.z * edgeAB.x) - f328(offset.x * edgeAB.z)),
    z: f328(f328(offset.x * edgeAB.y) - f328(offset.y * edgeAB.x))
  };
  const barycentricV = f328(f328(f328(f328(movement.x * cross4.x) + f328(movement.y * cross4.y)) + f328(movement.z * cross4.z)) * inverseDeterminant);
  if (barycentricV < 0 || f328(barycentricU + barycentricV) > 1) return void 0;
  const fraction = f328(f328(f328(f328(edgeAC.x * cross4.x) + f328(edgeAC.y * cross4.y)) + f328(edgeAC.z * cross4.z)) * inverseDeterminant);
  return fraction >= 0 && fraction <= 1 ? fraction : void 0;
}
function p3553TriangleCentroid(triangle) {
  const scale5 = f328(0.3333300054073334);
  return {
    x: f328(f328(f328(f328(triangle.a.x) + f328(triangle.b.x)) + f328(triangle.c.x)) * scale5),
    y: f328(f328(f328(f328(triangle.a.y) + f328(triangle.b.y)) + f328(triangle.c.y)) * scale5),
    z: f328(-f328(f328(f328(f328(-triangle.a.z) + f328(-triangle.b.z)) + f328(-triangle.c.z)) * scale5))
  };
}

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/world/static-track-surface.ts
var f329 = Math.fround;
var CELL_FACTOR = 67108864;
var CELL_SIZE = 4;
var LEGACY_CENTROID_SCALE2 = 0.3333300054;
function cellCoordinate(value) {
  return Math.trunc(f329(value * f329(0.25)));
}
function cellStart(value) {
  return cellCoordinate(value) * CELL_SIZE;
}
function cellKey(x, y) {
  return x * CELL_FACTOR + y;
}
function min3(a, b, c) {
  let result = a;
  if (b < result) result = b;
  if (c < result) result = c;
  return result;
}
function max3(a, b, c) {
  let result = a;
  if (b > result) result = b;
  if (c > result) result = c;
  return result;
}
function classifyAgainstEdge(points, start, end) {
  const dx = f329(end.x - start.x);
  const dy = f329(end.y - start.y);
  const negativeDx = f329(-dx);
  let positive = false;
  let negative = false;
  for (const point of points) {
    const relativeY = f329(point.y - end.y);
    const relativeX = f329(point.x - end.x);
    const cross4 = f329(f329(relativeY * negativeDx) + f329(relativeX * dy));
    if (cross4 === 0) return 0;
    if (cross4 > 0) positive = true;
    if (cross4 < 0) negative = true;
    if (positive && negative) return 0;
  }
  return positive ? 1 : -1;
}
function separatedByEdge(first, second) {
  let previous = first[first.length - 1];
  for (const point of first) {
    if (classifyAgainstEdge(second, previous, point) > 0) return true;
    previous = point;
  }
  return false;
}
function intersectsCell(cell, triangle) {
  return !separatedByEdge(cell, triangle) && !separatedByEdge(triangle, cell);
}
var StaticTrackSurface = class {
  constructor(triangles, triangleObbQuery, dependencies) {
    this.dependencies = dependencies;
    this.triangleObbQuery = triangleObbQuery;
    if (triangles.length === 0) throw new Error("\u5BFC\u5165\u8D5B\u9053\u4E0D\u542B\u53EF\u7528\u78B0\u649E\u8DEF\u9762\u3002");
    this.triangles = triangles.map((triangle) => ({
      ...triangle,
      minX: Math.min(triangle.a.x, triangle.b.x, triangle.c.x),
      maxX: Math.max(triangle.a.x, triangle.b.x, triangle.c.x),
      minZ: Math.min(triangle.a.z, triangle.b.z, triangle.c.z),
      maxZ: Math.max(triangle.a.z, triangle.b.z, triangle.c.z)
    }));
    this.triangles.forEach((triangle, index) => {
      const issue = dependencies.roadDescriptorIssue(triangle.roadDescriptor);
      if (issue) throw new Error(`\u9759\u6001\u7F51\u683C\u62D2\u7EDD road descriptor\uFF1A${issue}\u3002`);
      const projected = [triangle.a, triangle.b, triangle.c].map((point) => ({ x: point.x, y: -point.z }));
      const firstX = cellStart(min3(projected[0].x, projected[1].x, projected[2].x));
      const firstY = cellStart(min3(projected[0].y, projected[1].y, projected[2].y));
      const lastX = cellStart(max3(projected[0].x, projected[1].x, projected[2].x));
      const lastY = cellStart(max3(projected[0].y, projected[1].y, projected[2].y));
      const oriented = triangle.normal.y < 0 ? [projected[0], projected[2], projected[1]] : projected;
      for (let x = firstX; x <= lastX; x += CELL_SIZE) {
        for (let y = firstY; y <= lastY; y += CELL_SIZE) {
          const square = [
            { x, y },
            { x: x + CELL_SIZE, y },
            { x: x + CELL_SIZE, y: y + CELL_SIZE },
            { x, y: y + CELL_SIZE }
          ];
          if (!intersectsCell(square, oriented)) continue;
          const key = cellKey(x >> 2, y >> 2);
          const occupants = this.cells.get(key);
          if (occupants) occupants.push(index);
          else this.cells.set(key, [index]);
        }
      }
    });
  }
  triangleObbQuery;
  triangles;
  cells = /* @__PURE__ */ new Map();
  rayCandidates = /* @__PURE__ */ new Set();
  obbCandidates = [];
  obbVisited = /* @__PURE__ */ new Set();
  /**
   * Triangles the kart's collision box passes through (1 = ignored), while
   * rays still see them: 卡丁城's kerb faces, so half-size karts climb a
   * kerb on their wheels instead of hitting it (city-kerbs.ts). Races leave
   * it unset.
   */
  obbIgnored;
  obbClientBounds = [0, 0, 0, 0, 0, 0];
  bestTriangle;
  hit = {
    point: { x: 0, y: 0, z: 0 },
    normal: { x: 0, y: 0, z: 0 },
    fraction: 0,
    roadDescriptor: void 0,
    auxiliaryDirection: { x: 0, y: 0, z: 0 },
    surfaceVelocity: { x: 0, y: 0, z: 0 }
  };
  queryBest(origin, movement, includeWalls) {
    this.bestTriangle = void 0;
    const endX = f329(origin.x + movement.x);
    const endZ = f329(origin.z + movement.z);
    const minX = cellCoordinate(Math.min(origin.x, endX));
    const maxX = cellCoordinate(Math.max(origin.x, endX));
    const minY = cellCoordinate(-Math.max(origin.z, endZ));
    const maxY = cellCoordinate(-Math.min(origin.z, endZ));
    const candidates = this.rayCandidates;
    candidates.clear();
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const occupants = this.cells.get(cellKey(x, y));
        if (occupants) for (const index of occupants) candidates.add(index);
      }
    }
    let bestFraction = Number.POSITIVE_INFINITY;
    for (const index of candidates) {
      const triangle = this.triangles[index];
      if (!includeWalls && Math.abs(triangle.normal.y) < 0.6499999761581421) continue;
      const fraction = rayTriangleFraction(triangle, origin, movement);
      if (fraction === void 0 || fraction > bestFraction) continue;
      this.bestTriangle = triangle;
      bestFraction = fraction;
    }
    return bestFraction;
  }
  buildHit(origin, movement, fraction) {
    const triangle = this.bestTriangle;
    if (!triangle) throw new Error("TrackSurface.buildHit \u7F3A\u5C11 best triangle\u3002");
    const hit = this.hit;
    hit.point.x = f329(origin.x + f329(movement.x * fraction));
    hit.point.y = f329(origin.y + f329(movement.y * fraction));
    hit.point.z = f329(origin.z + f329(movement.z * fraction));
    hit.normal.x = triangle.normal.x;
    hit.normal.y = triangle.normal.y;
    hit.normal.z = triangle.normal.z;
    hit.fraction = fraction;
    hit.roadDescriptor = triangle.roadDescriptor;
    hit.auxiliaryDirection.x = triangle.auxiliaryDirection.x;
    hit.auxiliaryDirection.y = triangle.auxiliaryDirection.y;
    hit.auxiliaryDirection.z = triangle.auxiliaryDirection.z;
    hit.surfaceVelocity.x = 0;
    hit.surfaceVelocity.y = 0;
    hit.surfaceVelocity.z = 0;
    return hit;
  }
  queryObb(box) {
    const p3553 = this.triangleObbQuery === this.dependencies.p3553ObbQuery;
    let minX, maxX, minY, maxY;
    if (p3553) {
      this.dependencies.p3553ObbBounds(box, this.obbClientBounds);
      minX = cellCoordinate(this.obbClientBounds[0]);
      maxX = cellCoordinate(this.obbClientBounds[3]);
      minY = cellCoordinate(this.obbClientBounds[1]);
      maxY = cellCoordinate(this.obbClientBounds[4]);
    } else {
      const halfX = box.halfExtents.reduce((sum9, half, index) => sum9 + half * Math.abs(box.axes[index].x), 0);
      const halfZ = box.halfExtents.reduce((sum9, half, index) => sum9 + half * Math.abs(box.axes[index].z), 0);
      minX = cellCoordinate(box.center.x - halfX);
      maxX = cellCoordinate(box.center.x + halfX);
      minY = cellCoordinate(-(box.center.z + halfZ));
      maxY = cellCoordinate(-(box.center.z - halfZ));
    }
    const candidates = this.obbCandidates;
    const visited = this.obbVisited;
    candidates.length = 0;
    visited.clear();
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const occupants = this.cells.get(cellKey(x, y));
        if (!occupants) continue;
        for (const index of occupants) {
          if (visited.has(index) || this.obbIgnored?.[index]) continue;
          if (p3553) {
            const triangle = this.triangles[index];
            if (max3(triangle.a.y, triangle.b.y, triangle.c.y) < this.obbClientBounds[2] || this.obbClientBounds[5] < min3(triangle.a.y, triangle.b.y, triangle.c.y)) continue;
          }
          visited.add(index);
          candidates.push(index);
        }
      }
    }
    const matches = [];
    for (const index of candidates) {
      const triangle = this.triangles[index];
      if (!this.triangleObbQuery(triangle, box)) continue;
      matches.push({
        point: p3553 ? p3553TriangleCentroid(triangle) : {
          x: (triangle.a.x + triangle.b.x + triangle.c.x) * LEGACY_CENTROID_SCALE2,
          y: (triangle.a.y + triangle.b.y + triangle.c.y) * LEGACY_CENTROID_SCALE2,
          z: (triangle.a.z + triangle.b.z + triangle.c.z) * LEGACY_CENTROID_SCALE2
        },
        normal: { ...triangle.normal },
        roadDescriptor: triangle.roadDescriptor
      });
    }
    return matches;
  }
};

// packages/kartsim-physics/.cache/6c631c8ca1c8ad5986823602b1b5da181052a9e4/client/src/physics-entry.ts
var staticRoadIssue2 = staticRoadIssue;
var queryTrackRay2 = queryTrackRay;
var AL2 = AL;
var vehicleVisualParameters = cv;
export {
  AL2 as AL,
  DrivingAction,
  DrivingInputAccumulator,
  StaticTrackSurface,
  createBodyParamSpec,
  orientedBoxBounds,
  quaternionFromMatrix,
  queryTrackRay2 as queryTrackRay,
  staticRoadIssue2 as staticRoadIssue,
  triangleIntersectsOrientedBox,
  vehiclePhysicsParameters,
  vehicleVisualParameters
};
