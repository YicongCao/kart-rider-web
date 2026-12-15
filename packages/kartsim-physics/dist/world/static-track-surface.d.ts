import type { Vec3 } from "./route";
import { type ObstacleTriangle, type TriangleObbQuery } from "./obstacle-surface";
export interface StaticTrackTriangle extends ObstacleTriangle {
    roadDescriptor: unknown;
    auxiliaryDirection: Vec3;
}
interface IndexedTrackTriangle extends StaticTrackTriangle {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}
export interface StaticTrackHit {
    point: Vec3;
    normal: Vec3;
    fraction: number;
    roadDescriptor: unknown;
    auxiliaryDirection: Vec3;
    surfaceVelocity: Vec3;
}
export interface StaticTrackOverlap {
    point: Vec3;
    normal: Vec3;
    roadDescriptor: unknown;
}
export interface StaticTrackSurfaceDependencies {
    p3553ObbQuery: TriangleObbQuery;
    p3553ObbBounds(box: unknown, result: number[]): void;
    roadDescriptorIssue(descriptor: unknown): string | undefined;
}
/** Four-unit grid used by the released static road collision surface. */
export declare class StaticTrackSurface {
    private readonly dependencies;
    readonly triangleObbQuery: TriangleObbQuery;
    readonly triangles: IndexedTrackTriangle[];
    readonly cells: Map<number, number[]>;
    readonly rayCandidates: Set<number>;
    readonly obbCandidates: number[];
    readonly obbVisited: Set<number>;
    /**
     * Triangles the kart's collision box passes through (1 = ignored), while
     * rays still see them: 卡丁城's kerb faces, so half-size karts climb a
     * kerb on their wheels instead of hitting it (city-kerbs.ts). Races leave
     * it unset.
     */
    obbIgnored?: Uint8Array;
    readonly obbClientBounds: number[];
    bestTriangle: IndexedTrackTriangle | undefined;
    readonly hit: StaticTrackHit;
    constructor(triangles: readonly StaticTrackTriangle[], triangleObbQuery: TriangleObbQuery, dependencies: StaticTrackSurfaceDependencies);
    queryBest(origin: Vec3, movement: Vec3, includeWalls: boolean): number;
    buildHit(origin: Vec3, movement: Vec3, fraction: number): StaticTrackHit;
    queryObb(box: {
        center: Vec3;
        axes: Vec3[];
        halfExtents: number[];
    }): StaticTrackOverlap[];
}
export {};
