import type { VehicleSpec } from "./catalog";
import type { SpeedVersion } from "./catalog";
export interface BodyParamDocument {
    body: {
        attributes: Array<{
            name: string;
            value: string;
        }>;
    };
}
/** A plain attribute dictionary is convenient for editing and tests. */
export type BodyParamInput = BodyParamDocument | Record<string, string>;
/** How far a CN speed level's forward force is from the standard level's; 0 when the start boost is unaffected. */
export declare function speedLevelForwardDelta(version: SpeedVersion, speed: number): number;
/**
 * The start boost of a speed level other than the standard one.
 *
 * The client builds a kart's start force from the level's own forward force
 * (factor × forwardAccel + constant, as above), so against a standard-speed
 * spec it moves by factor × the level's forward-force difference; a kart file
 * without a factor starts with its plain forward force. The release's speed
 * step left both start forces at their standard-speed values. Official
 * recordings made at S1 and S0 follow the level: about 35 karts at S1 are
 * within 1 % of this rule and 9–10 % below the unadjusted value.
 * Only the CN levels are adjusted; nothing changes at speed 4 or 7.
 */
export declare function speedLevelStartForces<T extends {
    startForwardAccelItem: number;
    startForwardAccelSpeed: number;
}>(spec: T, input: BodyParamInput | undefined, version: SpeedVersion, speed: number): T;
/** Combine a BodyParam resource with a SpeedType baseline (`pS`). */
export declare function createBodyParamSpec(input: BodyParamInput, speed: number, version?: SpeedVersion): VehicleSpec;
