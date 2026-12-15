import type { DrivingInput, Vector3 } from "./continuous-motion";
/** The collaborators read or called by one AL physics substep. */
export interface VehicleStepContext {
    runtime: {
        motionMode: number;
        mrContact: boolean;
        hwContact: boolean;
        specialNormal: Vector3;
        liveForwardAccel: number;
        driveScale: number;
        driveSteeringSuppressed: boolean;
        delayedDriftRequest: boolean;
        driftDecay: number;
        activeDrift: boolean;
        triggerPhase: boolean;
        driftTailLatch: boolean;
        localForwardSpeed: number;
        oneSubstepDrift: boolean;
        steeringEnvelope: number;
        raceMotionLocked: boolean;
        fullPhysicsBypass: boolean;
        pressProtected1C0: boolean;
        integrationExtraForce: Vector3;
        currentUpdateMs: number;
        physicsState: number;
    };
    scratch: {
        force: Vector3;
        torque: Vector3;
    };
    wheels: {
        grounded: boolean;
        railContactDescriptor?: unknown;
        surfaceVelocity: Vector3;
    };
    body: {
        linearVelocity: Vector3;
        right: Vector3;
    };
    state: {
        drifting: boolean;
        driftTime: number;
        driftDirection: number;
    };
    nitroSeamlessRequest: boolean;
    speedRaceMode?: {
        kind: string;
    };
    lteMotion?: {
        interrupt(): void;
        step(seconds: number, right: Vector3, acceleration: number, driveScale: number, drifting: boolean, force: Vector3): void;
    };
    giant?: {
        processWallCollision(nowMs: number, physicsState: number, protectedPress: boolean): void;
    };
    giantObstacleLowHit: boolean;
    /** Item races: victim effects advanced once per slice; a spin removes drive and grip. */
    itemEffects?: {
        readonly suppressesDrive: boolean;
        beginSubstep(seconds: number): void;
    };
    updateStateTimer(seconds: number): void;
    updateDriftLifecycleTimers(seconds: number): void;
    tryConsumeNormalBooster(input: DrivingInput): boolean;
    scanSpecialRoad(track: unknown): void;
    rebuildBodyState(force: Vector3, torque: Vector3): void;
    probeWheels(track: unknown, onRail: boolean): void;
    enterRailMode(): void;
    applyResetSurfaceRequest(): void;
    applyFull3DRail(seconds: number, input: DrivingInput, track: unknown, force: Vector3, torque: Vector3): void;
    applySuspension(seconds: number, force: Vector3, torque: Vector3): void;
    applyLongitudinal(seconds: number, input: DrivingInput, force: Vector3): void;
    applySteeringAndTires(seconds: number, input: DrivingInput, force: Vector3, torque: Vector3): void;
    applyRoadConsumers(seconds: number, force: Vector3): void;
    applyBoosterChargeSurface(): void;
    applyAirState(force: Vector3, torque: Vector3): void;
    updateTachometerIncGauge(onRail: boolean): void;
    applyDrag(force: Vector3, torque: Vector3, onRail: boolean): void;
    captureRail(seconds: number, track: unknown): void;
    returnToStandard(seconds: number, track: unknown): void;
    integrateVelocity(seconds: number, force: Vector3, torque: Vector3, extraForce: Vector3): void;
    updateInstantAccelerationGauge(seconds: number): void;
    accumulateDriftGauge(seconds: number, onRail: boolean): void;
    accumulateSpeedGauge(seconds: number, onRail: boolean): void;
    updateResetGaugeRefill(seconds: number, nowMs: number): void;
    integrateFull3D(seconds: number): void;
    resolvePrimaryCollision(track: unknown, input: DrivingInput): {
        lowHit: boolean;
    };
    updatePrimaryAutomaticResetTimers(collision: {
        lowHit: boolean;
    }, seconds: number): void;
    resolveStaticObstacles(track: unknown): unknown;
    updateObstacleAutomaticResetTimer(collision: unknown, seconds: number): void;
    resolveTrackEvents(track: unknown): void;
    applySupplementalWheelRecovery(track: unknown): void;
    applySlipAlignment(): void;
    integrateStandardOrientation(seconds: number): void;
    updateCollisionGaugeOwners(collision: unknown): void;
}
/** Advance one continuous physics slice; collision and wheel policies remain collaborators. */
export declare function advancePhysicsSubstep(vehicle: VehicleStepContext, seconds: number, input: DrivingInput, track: unknown): void;
