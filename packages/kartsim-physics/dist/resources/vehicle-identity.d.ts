import type { ResourceEntry } from "./resource-lookup";
export interface VehicleResource extends ResourceEntry {
    name: string;
    extension: string;
}
export interface VehicleTitle {
    title?: string;
    itemId?: string;
    ambiguous?: boolean;
    textureKey?: string;
    textureAmbiguous?: boolean;
}
export interface VehicleDefinition {
    kind: string;
    internalId: string;
    itemId: number;
    identityClass?: string;
    engineGrade?: number;
    linkCharacterId?: number;
}
export interface VehicleIdentityLibrary {
    files: VehicleResource[];
    vehicleEngineGradePromise?: Promise<Map<string, number | "ambiguous">>;
    vehicleItemIdPromise?: Promise<Map<string, number | "ambiguous">>;
    vehicleLinkCharacterIdPromise?: Promise<Map<string, number | "ambiguous">>;
    findSibling(path: string, names: string[]): VehicleResource | undefined;
    vehicleAssets(): VehicleResource[];
    vehicleTitles(): Promise<Map<string, VehicleTitle>>;
    itemTableGarageDefinitions(): Promise<VehicleDefinition[]>;
    loadVehicleEngineGrades(): Promise<Map<string, number | "ambiguous">>;
    loadVehicleItemIds(): Promise<Map<string, number | "ambiguous">>;
    loadVehicleLinkCharacterIds(): Promise<Map<string, number | "ambiguous">>;
}
/** Mirrors the release's parent-folder identity rule, including root files. */
export declare function vehicleFolderName(path: string): string;
/** Only a model with four frame assets and a parameter file can be driven. */
export declare function vehicleAssets(library: VehicleIdentityLibrary): VehicleResource[];
export declare function vehicleCatalog(library: VehicleIdentityLibrary): Promise<{
    path: string;
    name: string;
    internalId: string;
    subtitle: string;
    source: string;
}[]>;
export declare function vehicleTextureKey(library: VehicleIdentityLibrary, modelPath: string): Promise<string>;
export declare function loadVehicleEngineGrades(library: VehicleIdentityLibrary): Promise<Map<string, number | "ambiguous">>;
export declare function loadVehicleItemIds(library: VehicleIdentityLibrary): Promise<Map<string, number | "ambiguous">>;
export declare function loadVehicleLinkCharacterIds(library: VehicleIdentityLibrary): Promise<Map<string, number | "ambiguous">>;
export declare function vehicleEngineGrade(library: VehicleIdentityLibrary, modelPath: string): Promise<number>;
export declare function vehicleItemId(library: VehicleIdentityLibrary, modelPath: string): Promise<number>;
export declare function vehicleLinkCharacterId(library: VehicleIdentityLibrary, modelPath: string): Promise<number>;
