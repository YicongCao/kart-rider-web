import type { ResourceEntry } from "./resource-lookup";
export interface GarageResource extends ResourceEntry {
    name: string;
    extension: string;
    bytes(): Promise<Uint8Array>;
    text(): Promise<string>;
}
export interface GarageItemDefinition {
    kind: string;
    itemId: number;
    internalId: string;
    title?: string;
    systemKey?: string;
    identityClass?: string;
    kartType?: number;
    engineGrade?: number;
    enchant?: boolean;
    defaultOpenSocket?: number;
    uniqueLevel?: number;
    vehicleRarityLevel?: number;
    textureKey?: string;
    orgColorId?: number;
    fixedPlateId?: number;
    linkCharacterId?: number;
    alwaysLinkCharacter?: boolean;
    hideChar?: boolean;
    characterAniType?: number;
    uniform?: string;
    goggleType?: string;
    fontName?: string;
    fontColor?: string;
    tuneGroupId?: number;
    balloonPos?: number[];
    balloonWireLengthLimit?: number;
    balloonFloatingForce?: number;
    balloonViscousDrag?: number;
}
export interface GarageItemLibrary {
    files: GarageResource[];
    timeAttackGarageCatalogPromise?: Promise<unknown>;
    itemTableGarageDefinitions(): Promise<GarageItemDefinition[]>;
    exactCanonicalCandidates(path: string): GarageResource[];
    loadTimeAttackGarageCatalog(): Promise<unknown>;
}
export declare function bodyParams(library: GarageItemLibrary): Promise<GarageResource[]>;
export declare function timeAttackGarageCatalog(library: GarageItemLibrary): Promise<unknown>;
/** Resolve one category-3 kart identity for a particular model folder. */
export declare function timeAttackKartItem(library: GarageItemLibrary, itemId: number, modelPath: string): Promise<GarageItemDefinition>;
export declare function timeAttackPlateItem(library: GarageItemLibrary, itemId: number): Promise<{
    texture: GarageResource;
    fontName: string;
    fontColor: string;
}>;
export declare function timeAttackCharacterItem(library: GarageItemLibrary, itemId: number, modelPath: string): Promise<{
    itemId: number;
    internalId: string;
    uniform: string;
    goggleType: string;
}>;
export declare function timeAttackLinkedCharacterItem(library: GarageItemLibrary, itemId: number): Promise<{
    itemId: number;
    internalId: string;
    uniform: string;
    goggleType: string;
    path: string;
}>;
export declare function timeAttackDecorationItem(library: GarageItemLibrary, category: number, itemId: number): Promise<{
    kind: string;
    category: number;
    itemId: number;
    internalId: string;
    balloonPos?: number[];
    balloonWireLengthLimit?: number;
    balloonFloatingForce?: number;
    balloonViscousDrag?: number;
}>;
