/** Logical file entry mounted from a physical archive or loose Data file. */
export interface ResourceEntry {
    virtualPath: string;
    canonicalPath?: string;
    sourceName: string;
    sourceKind?: string;
    containerId?: string;
    absenceAuthoritative?: boolean;
}
export interface ResourceLibraryInput<Entry extends ResourceEntry> {
    files: Entry[];
    archives: unknown[];
    errors: string[];
    warnings: string[];
    region: string;
    manifestAvailable: boolean;
    manifestMountPaths: Set<string>;
    archiveIndexes: unknown;
}
/** Index state attached to the release-facing `Sw` library instance. */
export interface ResourceLookup<Entry extends ResourceEntry> extends ResourceLibraryInput<Entry> {
    byPath: Map<string, Entry>;
    byCanonicalPath: Map<string, Entry[]>;
    byExactCanonicalPath: Map<string, Entry[]>;
    canonicalPrefixCache: Map<string, Entry[]>;
}
export type ContainerResolution<Entry extends ResourceEntry> = {
    status: "found";
    entry: Entry;
} | {
    status: "ambiguous";
    entries: Entry[];
} | {
    status: "missing";
    authoritative: boolean;
};
/** The release strips separators but does not collapse `..` or case. */
export declare function normalizeCanonicalPath(path: string): string;
/** Construct three independent lookup indexes while retaining duplicate records. */
export declare function initializeResourceLookup<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, input: ResourceLibraryInput<Entry>): void;
/** Virtual path lookup is case-insensitive; later duplicate paths take priority. */
export declare function getResource<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, path: string): Entry | undefined;
export declare function resourcePhysicalContainerNames<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, paths: string[]): string[];
/** Resolve a canonical path inside the origin file's logical archive. */
export declare function resourceResolveContainerPath<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, originPath: string, targetCanonicalPath: string): ContainerResolution<Entry>;
export declare function resourceExactCanonicalCandidates<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, path: string): Entry[];
export declare function resourceCanonicalCandidates<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, path: string): Entry[];
/** Prefix lookup is case-sensitive and caches the actual returned array. */
export declare function resourceEntriesUnderCanonicalPrefix<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, prefix: string): Entry[];
export declare function resourceHasManifestMount<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, mountPath: string): boolean;
/** Prefer the same source file, then an unambiguous same-kind sibling. */
export declare function resourceFindSibling<Entry extends ResourceEntry>(library: ResourceLookup<Entry>, path: string, names: string[]): Entry | undefined;
