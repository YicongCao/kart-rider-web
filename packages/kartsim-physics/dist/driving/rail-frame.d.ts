import type { Vector3 } from "./continuous-motion";
export type RailMatrix = [Vector3, Vector3, Vector3];
export interface RailFrameSample {
    sampled: boolean;
    point: Vector3;
    direction: Vector3;
    up: Vector3;
    surface: string;
}
export interface RailFrameTrack {
    refreshRouteProjection?(vehicle: RailFrameContext, position: Vector3): void;
    sampleRoute?(vehicle: RailFrameContext, lookAhead: number, lane: number): RailFrameSample;
}
export interface RailFrameContext {
    body: {
        position: Vector3;
    };
    runtime: {
        railPoint?: Vector3;
        railFrame?: RailMatrix;
        railBadGeometryTimer: number;
        railResetRequest: boolean;
    };
    requestMotionMode(lift: boolean, nextMode: number): void;
}
/** Project onto the rail and build the full 3D road frame used by rail dynamics. */
export declare function produceVehicleRailFrame(vehicle: RailFrameContext, seconds: number, track: RailFrameTrack): boolean;
