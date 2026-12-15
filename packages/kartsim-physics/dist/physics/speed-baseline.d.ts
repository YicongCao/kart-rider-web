import type { SpeedVersion } from "./catalog";
/** Fields read by BodyParam combination in the captured SpeedType.cs table. */
export interface SpeedBaseline {
    addSteerConstraint: number;
    addDriftEscapeForce: number;
    addTransAccelFactor: number;
    mass: number;
    airFriction: number;
    dragFactor: number;
    forwardAccel: number;
    backwardAccel: number;
    gripBrake: number;
    slipBrake: number;
    maxSteerDeg: number;
    steerConstraint: number;
    frontGripFactor: number;
    rearGripFactor: number;
    driftTrigFactor: number;
    driftTrigTime: number;
    driftSlipFactor: number;
    driftEscapeForce: number;
    cornerDrawFactor: number;
    driftMaxGauge: number;
    steerLeanFactor: number;
    transAccelFactor: number;
    boostAccelFactor: number;
    normalBoosterTime: number;
    teamBoosterTime: number;
}
/** Standard Chinese speed profile also used as the vehicle assembly fallback. */
export declare const defaultCnSpeedType: SpeedBaseline;
/** Recreates `r7` for BodyParam merging, including the Korean retro f32 offsets. */
export declare function speedBaseline(version: SpeedVersion, speed: number): SpeedBaseline;
export interface SpeedTypeEntry {
    version: SpeedVersion;
    speedType: number;
    displayName: string;
    fields: SpeedBaseline;
    driftMaxGaugeFromSpeedTypeOnly: boolean;
    source: {
        file: "KartRider.Data/ExcData/SpeedType.cs";
        lines: [number, number];
    };
}
/** Complete `r7` result, including the metadata used by the driving runtime. */
export declare function speedTypeEntry(version: SpeedVersion, speed: number): SpeedTypeEntry;
export declare function findSpeedTypeEntry(version: unknown, speed: unknown): SpeedTypeEntry | undefined;
