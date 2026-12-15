import { type KartField } from './fields';
import type { SpeedVersion, VehicleSpec, VehicleSpecResult } from './catalog';
export interface PcVehicleRecord {
    webId: number;
    nativeIds: number[];
    model: string;
    texture: string;
    values: number[];
}
export interface PcVehicleData {
    schemaVersion: number;
    provenance: {
        label: string;
        launcherSha256: string;
        scope: string;
    };
    fields: KartField[];
    records: PcVehicleRecord[];
    speedProfiles: Record<string, {
        additions: Partial<Record<KartField, number>>;
        partOffsets: Record<string, number>;
    }>;
    special: {
        infiniteGauge: number;
        infiniteBoosterTime: number;
    };
    conflicts: Array<{
        webId: number;
        nativeIds: number[];
        reason: string;
    }>;
}
export declare function pcVehicleData(): PcVehicleData;
export declare function hasPcVehicleParameters(spec: object): boolean;
/** Only explicitly selected TW variants receive the audited launcher table. */
export declare function restorePcVehicleParameters(result: VehicleSpecResult, itemId: number, speed: number, version: SpeedVersion): VehicleSpecResult;
/** Native SpeedTypeData deltas, applied once after parts/upgrade modifiers. */
export declare function finalizePcVehicleSpeed(spec: VehicleSpec, version: SpeedVersion, speed: number): VehicleSpec | undefined;
/** PC PrStartTimeAttack adds flying-pet start forces to its transmitted base. */
export declare function pcFlyingPetStartForces<T extends {
    startForwardAccelItem: number;
    startForwardAccelSpeed: number;
}>(spec: T, pet: {
    startForwardAccelItem: number;
    startForwardAccelSpeed: number;
}): T | undefined;
