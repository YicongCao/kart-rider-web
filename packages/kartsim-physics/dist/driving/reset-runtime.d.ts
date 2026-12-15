import type { Vector3 } from "./continuous-motion";
import type { VehicleRuntime } from "./initial-state";
type VehicleBody = {
    position: Vector3;
    linearVelocity: Vector3;
    angularVelocity: Vector3;
    right: Vector3;
    forward: Vector3;
    up: Vector3;
};
export interface VehicleResetContext {
    body: VehicleBody;
    state: object;
    wheels: object;
    runtime: VehicleRuntime;
    scratch: {
        force: Vector3;
        torque: Vector3;
    };
    trackEventEffectRequests: unknown[];
    nitroSeamlessRequest: boolean;
    checkClientFramerate: boolean;
    clock: {
        reset(checkClientFramerate: boolean): void;
    };
    tuning: {
        wallCollGaugeCooldownTime: number;
        driftMaxGauge: number;
    };
    /** Item races: victim effects end with every reset. */
    itemEffects?: {
        clear(): void;
        resetState(): void;
    };
    createBody(): VehicleBody;
    createState(): object;
    createWheelRuntime(): object;
    createRuntime(): VehicleRuntime;
    syncPresentationFields(): void;
    reset(x: number, y: number, z: number, heading: number): void;
    clearResetGaugeRefill(): void;
    commitDriftGauge(): void;
    stepSubstep(seconds: number, input: unknown, track: unknown): void;
    updateCachedDisplaySpeed(): void;
}
export interface RoutePose {
    position: Vector3;
    forward: Vector3;
    up: Vector3;
}
/** Reinitialize all simulation state while retaining public body/state/wheel object references. */
export declare function resetVehicle(vehicle: VehicleResetContext, x: number, y: number, z: number, heading: number): void;
/** Align a fresh vehicle to a route sample after clearing its old motion. */
export declare function resetVehicleFromRoute(vehicle: VehicleResetContext, frame: Pick<RoutePose, "position" | "forward">): void;
/** Enter a checkpoint reset and schedule gauge refund only when eligible. */
export declare function beginVehicleReset(vehicle: VehicleResetContext, immediate: boolean): boolean;
export declare function prepareVehicleLowHeightReset(vehicle: VehicleResetContext): void;
/** Copy a checkpoint pose; optionally clear the previous linear and angular velocity. */
export declare function placeVehicleAtCheckpoint(vehicle: VehicleResetContext, frame: RoutePose, clearMotion: boolean): void;
export declare function warpVehiclePosition(vehicle: VehicleResetContext, position: Vector3): void;
/** Run one neutral physics substep to settle a newly placed kart. */
export declare function settleVehicle(vehicle: VehicleResetContext, seconds: number, track: unknown, neutralInput: unknown): void;
export {};
