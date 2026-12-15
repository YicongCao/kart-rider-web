export interface Vec3 {
    x: number;
    y: number;
    z: number;
}
export interface Triangle {
    a: Vec3;
    b: Vec3;
    c: Vec3;
}
export interface OrientedBox {
    center: Vec3;
    axes: [Vec3, Vec3, Vec3];
    halfExtents: [number, number, number];
}
/**
 * Scratch vectors are reused during a vehicle physics step. The v0...v11
 * properties remain numbered because the vehicle runtime addresses them by
 * those keys; their allocations and initial zero values are centralized here.
 */
export declare function createVehicleCollisionScratch(newVector: () => Vec3): {
    force: Vec3;
    torque: Vec3;
    v0: Vec3;
    v1: Vec3;
    v2: Vec3;
    v3: Vec3;
    v4: Vec3;
    v5: Vec3;
    v6: Vec3;
    v7: Vec3;
    v8: Vec3;
    v9: Vec3;
    v10: Vec3;
    v11: Vec3;
    oldCompression: number[];
    zeroNormals: Vec3[];
    obb: {
        center: Vec3;
        axes: Vec3[];
        halfExtents: number[];
    };
    primaryResult: {
        responseHit: boolean;
        lowHit: boolean;
    };
};
/** Converts a track road descriptor only when one is present. */
export declare function optionalRoadSurface<T, R>(road: T | null | undefined, convert: (road: T) => R): R | undefined;
/** Centroid in physics coordinates: client Z is negated. */
export declare function triangleCentroid(triangle: Triangle): Vec3;
/** Separating-axis intersection test for a triangle and an axis-aligned box. */
export declare function projectedTriangleIntersectsBox(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, halfX: number, halfY: number, halfZ: number): boolean;
/** Projects a client-coordinate triangle into the physics box axes. */
export declare function triangleIntersectsOrientedBox(triangle: Triangle, box: OrientedBox): boolean;
/** Writes the physics-coordinate AABB around an oriented client box. */
export declare function orientedBoxBounds(box: OrientedBox, bounds: [number, number, number, number, number, number] | number[]): void;
export interface TrackedTriangle {
    previousVertices: unknown;
    surfaceVelocity?: Vec3;
}
/** Updates a moving triangle's surface velocity using uint32 millisecond time. */
export declare function updateTrackedTriangleVelocity<T extends TrackedTriangle>(triangles: Iterable<T>, verticesOf: (triangle: T) => ArrayLike<unknown>, timestampMs: number, previousTimestampMs: number, math: {
    cloneVector(value: unknown): Vec3;
    centroid(vertices: Vec3[]): Vec3;
    subtract(a: Vec3, b: Vec3): Vec3;
    scale(vector: Vec3, amount: number): Vec3;
    f32(value: number): number;
}): number;
