import { type VehicleDisplaySettings } from '../resources/vehicle-display-settings';
import type { SpeedVersion, VehicleIdentity, VehicleSpecResult } from './catalog';
export declare function managedVehicleOverrides(vehicle: VehicleIdentity, settings?: VehicleDisplaySettings): import("../resources/vehicle-display-settings").ManagedVehicleOverrides | undefined;
export declare const managedPhysicsFields: unique symbol;
export declare function applyManagedVehicleSpec(result: VehicleSpecResult, vehicle: VehicleIdentity, speed: number, version: SpeedVersion, settings?: VehicleDisplaySettings): VehicleSpecResult;
/** Catalogs are cached; getters reflect a refreshed snapshot and allow cloning. */
export declare function managedVehicleMetadata<T extends VehicleIdentity>(vehicle: T): T;
