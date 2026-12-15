import type { Vector3 } from "./continuous-motion";
import type { RailMatrix } from "./rail-frame";
/** The game's matrices are three row vectors in route coordinates. */
export interface Quaternion {
    w: number;
    x: number;
    y: number;
    z: number;
}
export interface OrientedBody {
    right: Vector3;
    forward: Vector3;
    up: Vector3;
    angularVelocity: Vector3;
}
export declare function bodyBasisMatrix(body: Pick<OrientedBody, "right" | "forward" | "up">): RailMatrix;
export declare function setBodyBasis(body: OrientedBody, matrix: RailMatrix): void;
export declare function angularVelocityInRouteBasis(velocity: Vector3): Vector3;
export declare function transposeMatrix(matrix: RailMatrix): RailMatrix;
/** Matrix multiplication keeps each multiply/add at the original float32 boundary. */
export declare function multiplyMatrices(left: RailMatrix, right: RailMatrix): RailMatrix;
export declare function quaternionFromMatrix(matrix: RailMatrix): Quaternion;
export declare function matrixFromQuaternion(quaternion: Quaternion): RailMatrix;
export declare function relaxMatrixTowardIdentity(matrix: RailMatrix, proportion: number): RailMatrix;
/** Integrate a body or relative rail frame using its angular velocity. */
export declare function integrateOrientation(matrix: RailMatrix, angularVelocity: Vector3, seconds: number): RailMatrix;
