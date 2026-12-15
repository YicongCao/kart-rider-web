/**
 * Victim-side item effects that act on the local kart in item races (道具赛).
 *
 * The owner is created only for `drivingMode.kind === "item"`. It is advanced
 * once per physics slice: `beginSubstep` from the ordinary substep, or
 * `stepHeldSlice` instead of the substep while an effect holds the body
 * kinematically (trapped, launched, stopped by a barricade, held by a
 * talisman or a lockdown field). Timelines use the physics clock, so a
 * 2000 ms effect lasts exactly 1000 slices of 2 ms.
 *
 * The pose changes are real body changes (position, basis, velocities), so the
 * motion frames that other clients receive already show the spin, the floating
 * bubble, the flip and the stop. Durations come from the caller (`item.bml`
 * `Affect` lives); the shapes below are reconstruction constants ([还原]).
 */
import type { Vector3 } from "./continuous-motion";
export type ItemEffectKind = "spin" | "trap" | "launch" | "reverse" | "slow" | "shrink" | "barrier" | "pull" | "knockback" | "hold";
export declare const ITEM_EFFECT_KINDS: readonly ItemEffectKind[];
/**
 * Which keys a reverse effect swaps: left/right (devil 大魔王), forward/back
 * (newDevil 恶魔阿哥, "暂时颠倒对方的前后键"), or all four (drrMine R博士,
 * "暂时颠倒对手的所有方向键"; itemDescList.xml:253,258,408).
 */
export type ItemReverseMode = "steering" | "forwardBack" | "all";
export declare const ITEM_REVERSE_MODES: readonly ItemReverseMode[];
/** A physical arrow key pressed while a hold lasts (the talisman 符咒 QTE). */
export type ItemEffectDirection = "left" | "right" | "up" | "down";
export interface ItemDirectionPress {
    direction: ItemEffectDirection;
    atMs: number;
}
/** Reconstructed shapes and scales; item lifetimes are passed to `apply`. */
export declare const ITEM_EFFECT_TUNING: Readonly<{
    /**
     * Banana: yaw turns over the effect, with the rate falling linearly to zero.
     * 0: the kart only loses grip and speed here; the eight turns of the
     * original's 당함 are drawn by the hit's kart motion (item-kart-motion.ts).
     */
    spinTurns: 0;
    /** Banana: horizontal speed decay while the tires have no grip, per second. */
    spinSpeedDecayPerSecond: 1.5;
    /**
     * Water bubble: float height, rise time and bob. 0: the bubble model lifts
     * the drawn kart into itself (its firedkart, 2.2–3.65 m, item-kart-motion.ts).
     */
    trapFloatHeight: 0;
    trapRiseMs: 400;
    trapBobHeight: 0;
    trapBobPeriodMs: 1200;
    /** Escape mashing: each left/right press shortens the trap, never below the minimum. */
    escapePressMs: 120;
    escapeMinimumMs: 500;
    /** Blue shield (파란방패) after leaving a bubble; `EscapeAffect.life`. */
    escapeImmunityMs: 2000;
    /** waterAngel fast escape (`EnchanterWaterEscape`): the bubble ends 500 ms after it formed. */
    quickTrapMs: 500;
    /**
     * Escape boost (UseExtendedAfterBooster / useExtendedAfterBoosterMore): a
     * forward press this long after a water bubble ends starts the drift instant
     * boost (ITEM_MODE.md C.5).
     */
    escapeBoostWindowMs: 1000;
    /** Spring trap (弹性陷阱 forceZone): pushed back along the reverse heading, no control. */
    knockbackRestitution: 0.5;
    knockbackMinimumSpeed: 8;
    knockbackMaximumSpeed: 25;
    knockbackSpeedDecayPerSecond: 2;
    /**
     * Missile and mine: airborne arc with full rolls, then a stop until the
     * effect ends. 0: the kart is held where it was hit and the explosion's
     * firedkart throws the drawn kart (~11 m, three flips, item-kart-motion.ts).
     */
    launchHeight: 0;
    launchAirMs: 1000;
    launchTurns: 0;
    /** UFO and thunderbolt scales (Appendix B). */
    slowDriveScale: 0.4;
    slowDragScale: 2;
    shrinkDriveScale: 0.5;
    shrinkPercent: 60;
    /** Magnet: horizontal velocity steered at the target and raised toward a cap. */
    pullMinimumSpeed: 30;
    pullAcceleration: 30;
    pullMaximumSpeed: 60;
    pullArrivalDistance: 6;
    /** Magnet: the kart turns to face the target (yaw rate per radian of error, and its cap). */
    pullTurnGain: 8;
    pullTurnMaximumRate: 3;
    /** Character hit motions: above 30 plays the strong crash clip, 15..30 the medium one. */
    launchImpactStrength: 40;
    barrierImpactStrength: 35;
    spinImpactStrength: 20;
    knockbackImpactStrength: 25;
    maximumDurationMs: 60000;
    /** Unconsumed QTE presses beyond this many are dropped oldest first. */
    maximumDirectionPresses: 32;
}>;
export interface ItemEffectOptions {
    /** Time already elapsed on the shared `startAt` timeline when the effect is applied. */
    elapsedMs?: number;
    /** Spin yaw or launch roll direction. */
    direction?: 1 | -1;
    /** Spin or launch rotations. */
    turns?: number;
    /**
     * Trap: blue-shield immunity after release (`EscapeAffect.life`, default
     * 2000). Hold: the same immunity after it ends (default 0).
     */
    escapeImmunityMs?: number;
    /** Trap: the waterAngel fast escape; the bubble lasts `quickTrapMs` (500 ms). */
    quick?: boolean;
    /**
     * Trap: whether the bubble is from the water-bomb / water-fly families, so
     * its end opens the escape boost window on karts with UseExtendedAfterBooster
     * (default true: every trap source is a water bubble).
     */
    afterBoost?: boolean;
    /** Reverse: the keys that are swapped (default "steering", the devil). */
    mode?: ItemReverseMode;
    /**
     * Reverse, slow, shrink: the cause of this effect (for example the item idx).
     * Each source keeps its own end and `end(kind, source)` removes only that
     * one, so EMP lifts a UFO slow without ending a tiger rocket slow.
     */
    source?: string | number;
    /** Knockback: push-back speed in m/s (default from the entry speed). */
    speed?: number;
    /** Launch: peak height in metres and airborne time. */
    height?: number;
    airMs?: number;
    /** Pull: target in physics coordinates (same space as `body.position`), read every slice. */
    target?: () => Vector3 | undefined;
    /** Pull: acceleration toward the target and the speed cap, in m/s² and m/s. */
    acceleration?: number;
    maximumSpeed?: number;
}
export type ItemEffectEndReason = "expired" | "escaped" | "cleared" | "replaced" | "cancelled" | "arrived" | "target-lost";
export interface ItemEffectEvent {
    kind: ItemEffectKind;
    phase: "start" | "end";
    /** Physics clock of the owner when the event happened. */
    atMs: number;
    reason?: ItemEffectEndReason;
}
export interface ItemEffectBasis {
    right: Vector3;
    forward: Vector3;
    up: Vector3;
}
/** The AL members an item effect owner reads and drives. */
export interface ItemEffectVehicle {
    body: ItemEffectBasis & {
        position: Vector3;
        linearVelocity: Vector3;
        angularVelocity: Vector3;
    };
    runtime: {
        physicsState: number;
        stateRemainingMs: number;
        fullPhysicsBypass: boolean;
        collisionMotionHit: boolean;
        collisionMotionStrength: number;
        collisionAudioStrength: number;
        localForwardSpeed: number;
        localRightSpeed: number;
        bodySpeed: number;
        stagedExternalForce: Vector3;
        stagedExternalTorque: Vector3;
    };
    scratch: {
        force: Vector3;
        torque: Vector3;
    };
    state: {
        boostTime: number;
    };
    tuning: {
        mass: number;
        /** Escape boost after a water bubble (old engines / V1 and 迅 item karts). */
        useExtendedAfterBooster?: boolean | number;
        useExtendedAfterBoosterMore?: boolean | number;
    };
    setRuntimeScales(scales: {
        drive?: number;
        steering?: number;
        drag?: number;
    }): void;
    triggerEventScale(percentage: number): boolean;
    hardCancelControls(): void;
    updateStateTimer(seconds: number): void;
    updateDriftLifecycleTimers(seconds: number): void;
}
/** One cause of a timed effect: its own end and, for reverse, the keys it swaps. */
interface TimedSource {
    endMs: number;
    mode: ItemReverseMode;
}
interface ActiveEffect {
    kind: ItemEffectKind;
    startMs: number;
    endMs: number;
    direction: number;
    turns: number;
    height: number;
    airMs: number;
    escapeImmunityMs: number;
    escaped: boolean;
    afterBoost: boolean;
    anchor: Vector3;
    basis: ItemEffectBasis;
    target?: () => Vector3 | undefined;
    acceleration: number;
    maximumSpeed: number;
    speed?: number;
    /** Reverse, slow and shrink: every source's end; the effect lasts until the last. */
    sources: Map<string, TimedSource>;
}
/**
 * Timed spin, trap, launch, reverse, slow, shrink, barrier, pull, knockback
 * and hold effects. Hit authority (shield, angel, EMP, immunity, equipment
 * passives) belongs to the item controller; `apply` only refuses effects the
 * kart cannot take in its current state.
 */
export declare class VehicleItemEffects {
    readonly vehicle: ItemEffectVehicle;
    readonly kinds: Set<ItemEffectKind>;
    readonly effects: Map<ItemEffectKind, ActiveEffect>;
    clockMs: number;
    escapeShieldEndMs: number;
    /** Escape boost window end (physics clock); 0 when closed. */
    escapeBoostEndMs: number;
    /** Arrow keys pressed while a hold lasts, for the talisman QTE. */
    directionPresses: ItemDirectionPress[];
    pendingImpact: {
        strength: number;
        audio: boolean;
    } | undefined;
    appliedDriveScale: number;
    appliedDragScale: number;
    events: ItemEffectEvent[];
    /**
     * A crush (directional press) asked for a reset. Unlike the wall timers it
     * asks only once, so the race owner keeps it until no effect suppresses resets.
     */
    crushResetRequested: boolean;
    constructor(vehicle: ItemEffectVehicle);
    /** Kinds that are currently running. The set is live; do not mutate it. */
    get active(): ReadonlySet<ItemEffectKind>;
    /** Trapped, or inside the blue-shield window after leaving a bubble. */
    get immune(): boolean;
    get escapeShieldRemainingMs(): number;
    /** Items cannot be used while trapped, launched, stopped or held. */
    get canUseItem(): boolean;
    /** The body follows a kinematic path and the physics substep is skipped. */
    get holdsBody(): boolean;
    /** Drive and tire grip are suppressed while spinning or knocked back. */
    get suppressesDrive(): boolean;
    get suppressesAutomaticReset(): boolean;
    /** Left and right are swapped (devil, drrMine). */
    get steeringInverted(): boolean;
    /** Forward and back are swapped (newDevil, drrMine). */
    get forwardBackSwapped(): boolean;
    /** The keys a running reverse swaps, or undefined without one. */
    get reverseMode(): ItemReverseMode | undefined;
    /** A forward press now starts the escape boost (a water bubble ended moments ago). */
    get escapeBoostReady(): boolean;
    get escapeBoostRemainingMs(): number;
    /**
     * Called on a forward press: true (and the window closes) when the press
     * should start the drift instant boost after an escape. The vehicle command
     * enters physics state 2 exactly like a forward press after a drift.
     */
    consumeEscapeBoost(): boolean;
    /** Called by the directional press next to its automatic reset request. */
    requestCrushReset(): void;
    consumeCrushReset(): boolean;
    /**
     * A stable basis for the chase camera while the body spins or flips, so the
     * camera keeps looking down the road instead of turning with the kart.
     */
    get cameraBasis(): ItemEffectBasis | undefined;
    remainingMs(kind: ItemEffectKind): number;
    consumeEvents(): ItemEffectEvent[];
    /** Start an effect. Returns false when the kart cannot take it right now. */
    apply(kind: ItemEffectKind, durationMs: number, options?: ItemEffectOptions): boolean;
    /**
     * End one effect early (EMP removing a UFO, a booster replacing a magnet
     * pull). With a `source`, a reverse, slow or shrink loses only that cause and
     * keeps running while another one lasts; false when that source is not running.
     */
    end(kind: ItemEffectKind, source?: string | number): boolean;
    /** Whether `source` currently causes `kind` (reverse, slow, shrink). */
    hasSource(kind: ItemEffectKind, source: string | number): boolean;
    /** A left or right press while trapped shortens the bubble. */
    escapePress(): boolean;
    /**
     * An arrow key pressed while a hold lasts (the talisman QTE). The presses
     * are queued for the item controller, which judges the sequence and calls
     * `escapeHold`; false (nothing queued) without a hold.
     */
    directionPress(direction: ItemEffectDirection): boolean;
    consumeDirectionPresses(): ItemDirectionPress[];
    /**
     * End a hold early (the talisman QTE succeeded): it ends `delayMs` from now
     * (the original `EscapeAffect.life`, 500 ms, plays meanwhile), never later
     * than its own end, and reports `escaped`.
     */
    escapeHold(delayMs?: number): boolean;
    /** End every effect and restore the kart (reset, warp, finish, dispose). */
    clear(): void;
    /** Forget all effects after the physics runtime was rebuilt by a full reset. */
    resetState(): void;
    /** Advance timers while the whole vehicle is bypassed (checkpoint reset, giant freeze). */
    advanceWithoutPhysics(elapsedMs: number): void;
    /** Called at the start of every ordinary physics substep. */
    beginSubstep(seconds: number): void;
    /** Replaces the physics substep while an effect holds the body. */
    stepHeldSlice(seconds: number): void;
    private heldEffect;
    private reverseActive;
    /** The escape boost is a property of the kart (both spellings, ITEM_MODE.md C.5). */
    private get escapeBoostEnabled();
    private createEffect;
    private begin;
    private record;
    /** A hostile hit cancels drift, boosters, a running magnet pull and an escape boost window. */
    private interrupt;
    /** End the sliding effects (spin, knockback) a new hit replaces. */
    private replaceSliding;
    private startHeld;
    private startSpin;
    /**
     * Spring trap: the horizontal velocity turns to the reverse heading (half the
     * forward speed, within the minimum and maximum, or `speed`); drive and tire
     * grip stay off and the speed bleeds away until the effect ends. Collisions
     * keep running, so the kart cannot be pushed through a wall.
     */
    private startKnockback;
    private startPull;
    private startTimed;
    private advance;
    private finish;
    private refreshScales;
    private applyPendingImpact;
    /** Banana: yaw about the kart's up axis with a falling rate, and bleed off speed. */
    private applySpin;
    /** Spring trap: the push-back bleeds off; the heading stays put. */
    private applyKnockback;
    /** Magnet: aim the horizontal velocity at the target, like the `MZ` road, and speed up. */
    private applyPull;
    /** Replace the angular velocity about the kart's up axis, keeping pitch and roll. */
    private setYawRate;
    /** Water bubble: rise off the ground, bob, and stay in place. */
    private holdTrapped;
    /** Missile or mine: thrown up in a parabola while rolling, then held until the effect ends. */
    private holdLaunched;
    /** Stand still on the pose where the effect started (barricade, end of a launch). */
    private placeOnAnchor;
}
export {};
