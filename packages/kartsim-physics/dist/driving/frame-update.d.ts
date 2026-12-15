import type { DrivingInput, Vector3 } from "./continuous-motion";
import type { VehicleStepContext } from "./frame-pipeline";
export interface ClockSlices {
    nowMs: number;
    elapsedMs: number;
    slicesMs: number[];
}
/** The AL collaborators used to advance one browser or network frame. */
export interface VehicleFrameContext extends VehicleStepContext {
    clock: {
        advance(milliseconds: number): ClockSlices;
    };
    runtime: VehicleStepContext["runtime"] & {
        currentReverseSnapshot: number;
        collisionMotionHit: boolean;
        collisionMotionStrength: number;
        landingMotionTrigger: boolean;
        landingShockAudioStrength: number;
        collisionResponseMagnitudeB6C: number;
        liveDragFactor: number;
        stagedExternalForce: Vector3;
        stagedExternalTorque: Vector3;
    };
    body: VehicleStepContext["body"] & {
        angularVelocity: Vector3;
    };
    scratch: VehicleStepContext["scratch"] & {
        force: Vector3;
        torque: Vector3;
    };
    giant?: NonNullable<VehicleStepContext["giant"]> & {
        frozen?: boolean;
    };
    itemEffects?: NonNullable<VehicleStepContext["itemEffects"]> & {
        readonly holdsBody: boolean;
        stepHeldSlice(seconds: number): void;
        advanceWithoutPhysics(elapsedMs: number): void;
    };
    applyJumpSurfaceTuning(): void;
    updateEventGravity(nowMs: number): void;
    updateInstantWallCharge(nowMs: number): void;
    updateStateTimerMilliseconds(elapsedMs: number): void;
    stepSubstep(seconds: number, input: DrivingInput, track: unknown): void;
    updateObstacleSuppressionTimer(elapsedMs: number): void;
    updateModeScale(nowMs: number): void;
    updatePublicGauge(): void;
    updateChargerExpiry(nowMs: number): void;
    updateCachedDisplaySpeed(): void;
    updateDualBooster(): void;
    updateTeamGauge(nowMs: number): void;
    updateTeamSlotWindow(nowMs: number): void;
    settleWallCollision(nowMs: number): void;
    syncPresentationFields(): void;
}
/** Advance the game frame and distribute elapsed time into fixed physics slices. */
export declare function advanceVehicleFrame(vehicle: VehicleFrameContext, elapsedMilliseconds: number, input: DrivingInput, track: unknown): ClockSlices;
