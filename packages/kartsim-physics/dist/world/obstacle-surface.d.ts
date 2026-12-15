import type { Vec3 } from "./route";
export interface ObstacleTriangle {
    a: Vec3;
    b: Vec3;
    c: Vec3;
    normal: Vec3;
    motion?: Vec3;
    velFactor?: number;
    pressMode?: unknown;
}
export interface ObstacleHit {
    point: Vec3;
    normal: Vec3;
    fraction: number;
    auxiliaryDirection: Vec3;
    surfaceVelocity: Vec3;
    obstacleSource: true;
}
export interface ObstacleOverlap {
    point: Vec3;
    normal: Vec3;
    motion: Partial<Vec3>;
    velFactor: number | undefined;
    pressMode: unknown;
}
export type TriangleObbQuery = (triangle: ObstacleTriangle, box: unknown) => boolean;
/** Released triangle ray test, including the float32 rounding at each stage. */
export declare function rayTriangleFraction(triangle: ObstacleTriangle, origin: Vec3, movement: Vec3): number | undefined;
export declare function p3553TriangleCentroid(triangle: ObstacleTriangle): Vec3;
/** Collision surface created from animated and static obstacle triangles. */
export declare class ObstacleSurface {
    readonly triangles: readonly ObstacleTriangle[];
    readonly triangleObbQuery: TriangleObbQuery;
    private readonly isP3553Query;
    bestTriangle: ObstacleTriangle | undefined;
    readonly hit: ObstacleHit;
    constructor(triangles: readonly ObstacleTriangle[], triangleObbQuery: TriangleObbQuery, p3553Query: TriangleObbQuery | boolean);
    queryBest(origin: Vec3, movement: Vec3, includeWalls: boolean): number;
    buildHit(origin: Vec3, movement: Vec3, fraction: number): ObstacleHit;
    queryObb(box: unknown): ObstacleOverlap[];
}
