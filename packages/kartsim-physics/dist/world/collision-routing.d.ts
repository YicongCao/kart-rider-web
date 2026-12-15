import type { Vec3 } from "./route";
export interface RaySurface<Hit> {
    queryBest(origin: Vec3, movement: Vec3, includeWalls: boolean): number;
    buildHit(origin: Vec3, movement: Vec3, fraction: number): Hit;
}
export interface ObbSurface<Hit> {
    queryObb(box: unknown): Hit[] | undefined;
}
export interface TrackCollisionHost<RayHit = unknown, ObbHit = unknown> {
    surface: RaySurface<RayHit> & ObbSurface<ObbHit>;
    movingSurface?: RaySurface<RayHit> & ObbSurface<ObbHit>;
    obstacleSurface?: RaySurface<RayHit> & ObbSurface<ObbHit>;
}
/** The original tie rule gives moving roads precedence over static roads. */
export declare function queryTrackRay<RayHit>(world: TrackCollisionHost<RayHit>, origin: Vec3, movement: Vec3, includeWalls: boolean): RayHit | undefined;
export declare function queryTrackObb<ObbHit>(world: TrackCollisionHost<unknown, ObbHit>, box: unknown): ObbHit[];
export declare function queryObstacleObb<ObbHit>(world: TrackCollisionHost<unknown, ObbHit>, box: unknown): ObbHit[];
