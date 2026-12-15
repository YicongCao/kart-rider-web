import type { Vector3 } from "./continuous-motion";
export interface VehicleCollisionDimensions {
    rawHalfWidth: number;
    rawHalfLength: number;
    scaleX: number;
    scaleY: number;
    rawHeight: number;
}
export interface VehicleRaceMode {
    kind: string;
    team: boolean;
}
export interface VehicleConstructionContext {
    externalTeamGauge: boolean;
    itemMode?: boolean;
    speedRaceMode?: VehicleRaceMode;
    lteMotion?: unknown;
    giant?: unknown;
    checkClientFramerate: boolean;
    tuning: Record<string, unknown>;
    teamBooster: boolean;
    teamBoosterDirect: boolean;
    body: object;
    state: object;
    wheels: object;
    runtime: {
        eventScalePrimary: Vector3;
    };
    collisionShape: {
        rawHalfWidth: number;
        rawHalfLength: number;
        readonly scaleX: number;
        readonly scaleY: number;
        readonly rawHeight: number;
    };
    clock: {
        enableRhythmCheck(): void;
    };
    createBody(): object;
    createState(): object;
    createWheelRuntime(): object;
    createRuntime(): {
        eventScalePrimary: Vector3;
    };
}
/** Body of the released AL constructor, after JavaScript field initializers run. */
export declare function initializeVehicle(vehicle: VehicleConstructionContext, tuning: Record<string, unknown>, dimensions: VehicleCollisionDimensions, teamBooster: boolean, teamBoosterDirect: boolean, externalTeamGauge: boolean, speedRaceMode: VehicleRaceMode | undefined, lteMotion: unknown, giant: unknown, checkClientFramerate: boolean, validateRaceMode: (mode: VehicleRaceMode) => void): void;
