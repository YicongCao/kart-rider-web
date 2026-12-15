import type { GarageItemDefinition } from './timeattack-items';
export interface TaiwanVehicleVariant {
    itemId: number;
    cnItemId: number;
    title: string;
    internalId: string;
    textureKey: string;
    differingFields: string[];
    sourceItemAttributes: Record<string, string>;
}
export declare const taiwanVehicleVariants: TaiwanVehicleVariant[];
export declare function taiwanVehicleVariant(itemId: number): TaiwanVehicleVariant | undefined;
/** Independent equipment identities reuse the matched CN model and paint. */
export declare function appendTaiwanVehicleVariants(definitions: GarageItemDefinition[]): GarageItemDefinition[];
