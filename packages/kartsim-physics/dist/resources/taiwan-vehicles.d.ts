import type { GarageItemDefinition } from "./timeattack-items";
export interface TaiwanVehicle {
    source: "taiwan" | "web-existing";
    sourceTwItemId: number | null;
    sourceInternalId: string;
    definition: GarageItemDefinition;
    sourceItemAttributes: Record<string, string>;
    sourceParameter: {
        path: string;
        source: string;
    };
    body: Record<string, string>;
    evidence: string;
}
/** Regional numeric IDs never replace an existing CN identity. */
export declare const taiwanVehicles: TaiwanVehicle[];
export declare function taiwanVehicle(itemId: number): TaiwanVehicle | undefined;
export interface TaiwanVehicleLibrary {
    exactCanonicalCandidates(path: string): unknown[];
}
/** Expose imports and restored entries only when their complete resources are mounted. */
export declare function availableTaiwanVehicles(library: TaiwanVehicleLibrary): TaiwanVehicle[];
/** Preserve every existing ItemTable row, appending only non-conflicting IDs. */
export declare function appendTaiwanVehicleDefinitions(definitions: GarageItemDefinition[], library: TaiwanVehicleLibrary): GarageItemDefinition[];
