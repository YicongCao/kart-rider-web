/** Client coordinate system used by RouteSection, road collision and vehicle motion. */
export interface Vec3 {
    x: number;
    y: number;
    z: number;
}
export interface RouteFrame {
    position: Vec3;
    forward: Vec3;
    up: Vec3;
}
export interface RouteGate {
    triangles: readonly [readonly Vec3[], readonly Vec3[]];
    normal: Vec3;
    final: boolean;
    name: string;
}
export interface RouteEdge {
    gate: RouteGate;
    section: number;
}
export interface RouteSection {
    frames: readonly RouteFrame[];
    length: number;
    surface: string;
    outgoing: readonly RouteEdge[];
    incoming: readonly RouteEdge[];
}
export interface RouteState {
    section: number;
    lap: number;
    localDistance: number;
    completedDistance: number;
    distance: number;
    resetAux68: number;
    resetAux74: number;
    resetAux80: number;
    resetAux8C: number;
}
export type RouteSample = {
    surface: string;
    sampled: false;
} | {
    surface: string;
    sampled: true;
    point: Vec3;
    direction: Vec3;
    up: Vec3;
};
export declare function add(a: Vec3, b: Vec3): Vec3;
export declare function subtract(a: Vec3, b: Vec3): Vec3;
export declare function scale(a: Vec3, factor: number): Vec3;
export declare function copy(a: Vec3): Vec3;
/** The release adds x, z, then y after rounding each product to float32. */
export declare function routeDot(a: Vec3, b: Vec3): number;
export declare function routeLength(vector: Vec3): number;
export declare function frameDistance(a: Vec3, b: Vec3): number;
/** Projects a vehicle onto the section's original frame polyline. */
export declare function projectSectionDistance(position: Vec3, section: RouteSection): number;
/** Follows outgoing edges, then samples the target section's frame polyline. */
export declare function sampleRoute(sections: readonly RouteSection[], state: Pick<RouteState, "section" | "localDistance">, lookahead: number, outgoingChoice?: number): RouteSample;
