export interface ManagedVehicleOverrides {
    metadata: Record<string, string | number | boolean>;
    profiles: Record<string, Record<string, number>>;
}
export interface VehicleDisplaySettings {
    readonly vehicleOverrides?: Readonly<Record<string, ManagedVehicleOverrides>>;
    readonly disabledVehicleIds: ReadonlySet<string>;
    readonly version: string;
    readonly updatedAt: number;
}
export interface VehicleSettingsResponse {
    readonly ok: boolean;
    readonly status: number;
    json(): Promise<unknown>;
}
export type VehicleSettingsFetch = (url: string, init: RequestInit) => Promise<VehicleSettingsResponse>;
export declare function parseVehicleDisplaySettings(value: unknown): VehicleDisplaySettings;
/** A failed/old endpoint never replaces the last successful policy with an empty one. */
export declare class VehicleDisplaySettingsClient {
    readonly endpoint: string;
    readonly fetcher: VehicleSettingsFetch;
    readonly now: () => number;
    readonly ttlMs: number;
    readonly timeoutMs: number;
    private value;
    private lastAttempt;
    private pending?;
    lastError: unknown;
    constructor(endpoint: string, fetcher: VehicleSettingsFetch, now?: () => number, ttlMs?: number, timeoutMs?: number);
    current(): VehicleDisplaySettings;
    refresh(force?: boolean): Promise<VehicleDisplaySettings>;
}
export declare function refreshVehicleDisplaySettings(force?: boolean): Promise<VehicleDisplaySettings>;
export declare function currentVehicleDisplaySettings(): VehicleDisplaySettings;
export declare function vehicleDisplayEnabled(id: string, settings?: VehicleDisplaySettings): boolean;
/** Stable catalog IDs are independent of model paths, variants and translated names. */
export declare function vehicleCatalogDisplayEnabled(vehicle: {
    itemId: number;
    systemKey?: string;
}, settings?: VehicleDisplaySettings): boolean;
export declare function garageItemDisplayEnabled(item: {
    kind: string;
    itemId: number;
    systemKey?: string;
}, settings?: VehicleDisplaySettings): boolean;
