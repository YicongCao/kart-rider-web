import { type KartSpecRow } from "./csv";
import { type KartField, type PartLockField } from "./fields";
import { type BodyParamInput } from "./body-param";
export type VehicleSpec = Omit<Record<KartField, number>, PartLockField> & {
    partsLocks: [number, number, number, number, number, number];
    vehicleFunctionChargerBranchValue: number;
    vehicleFunctionWallCollisionGaugeValue: number;
};
export interface VehicleSpecResult {
    spec: VehicleSpec;
    source: string;
}
export interface VehicleIdentity {
    itemId: number;
    systemKey?: string;
}
export type SpeedVersion = "国服" | "国服复古" | "韩服复古";
export type VehicleOverrides = Record<string, Record<string, number>>;
export declare class VehicleSpecCatalog {
    private readonly restoreLocalPc;
    readonly captured: Map<string, KartSpecRow>;
    readonly supplemental: Map<string, KartSpecRow>;
    readonly overrides: VehicleOverrides;
    constructor(capturedCsv: string | Map<string, KartSpecRow>, supplementalCsv: string | Map<string, KartSpecRow>, overrides?: VehicleOverrides | Map<string, Record<string, number>>, restoreLocalPc?: boolean);
    private find;
    private applyLauncherOverride;
    private result;
    /** `ek`: exact 国服 4/7 row, then standard-speed row 7 plus version suffix. */
    lookup(itemId: number | string, speed: number, version?: SpeedVersion): VehicleSpecResult;
    private withPcBase;
    private lookupBase;
    /** `JI`: ordinary cars use CSV; system cars use their own BodyParam resource. */
    createVehicleParameters(vehicle: VehicleIdentity, speed: number, body?: BodyParamInput, version?: SpeedVersion): VehicleSpecResult;
    private createBaseParameters;
}
