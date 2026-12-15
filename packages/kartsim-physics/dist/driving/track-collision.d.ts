import type { Vector3 } from "./continuous-motion";
export interface CollisionBox {
    center: Vector3;
    axes: Vector3[];
    halfExtents: number[];
}
export interface TrackCollision {
    normal: Vector3;
}
export interface CollisionDrivingInput {
    forward: number;
    rawSteer: number;
    steeringInverted: boolean;
}
/** The AL collaborators used by its continuous track collision response. */
export interface TrackCollisionContext {
    collisionShape: {
        rawHeight: number;
        rawHalfWidth: number;
        rawHalfLength: number;
        scaleX: number;
        scaleY: number;
    };
    body: {
        position: Vector3;
        up: Vector3;
        right: Vector3;
        forward: Vector3;
        linearVelocity: Vector3;
        angularVelocity: Vector3;
    };
    wheels: {
        grounded: boolean;
    };
    scratch: {
        v0: Vector3;
        obb: CollisionBox;
        primaryResult: {
            responseHit: boolean;
            lowHit: boolean;
        };
    };
    runtime: {
        steeringEnvelope: number;
        mrContact: boolean;
        hwContact: boolean;
        collisionResponseMagnitudeB6C: number;
        strongLateralCollision: boolean;
        collisionMotionHit: boolean;
        collisionMotionStrength: number;
        collisionAudioStrength: number;
        activeDrift: boolean;
        steeringCollisionAudioGain: number;
    };
    applyHighObstacleAngularResponse(normal: Vector3): void;
    captureRail(seconds: number, track: unknown): void;
    countOrdinaryResultCrash(): void;
    applyCollisionDriftGaugePreserve(collision: boolean): void;
    applyWallObstacleAngularResponse(normal: Vector3): void;
}
export interface CollisionTrack {
    queryObb(box: CollisionBox): Iterable<TrackCollision>;
}
export interface ObstacleCollision extends TrackCollision {
    motion: Vector3;
    velFactor: number;
    pressMode?: "hard-stop" | "directional" | string;
}
export interface ObstacleTrack {
    queryObstacleObb?(box: CollisionBox): Iterable<ObstacleCollision>;
}
export interface ObstacleCollisionContext extends TrackCollisionContext {
    giantObstacleLowHit: boolean;
    runtime: TrackCollisionContext["runtime"] & {
        obstacleSuppressionLatch: boolean;
    };
    secondaryCollisionBox(): CollisionBox;
    activateHardPress(): void;
    visualScaleMode(): number;
    activateDirectionalPress(direction: number): void;
}
/** Resolve every primary track OBB contact and update the reusable result.
 * Core response verified against TW 1.3570 x86 0xa276d3–0xa28249, including
 * the 1.5 normal impulse, 0.6 tangential cap and low-speed steering branches.
 * Geometry queries, drift-gauge events and rail capture are outside that oracle.
 */
export declare function resolveVehicleTrackCollision(context: TrackCollisionContext, track: CollisionTrack, input: CollisionDrivingInput): {
    responseHit: boolean;
    lowHit: boolean;
};
/** Resolve moving obstacle impulses, hard stops and opposing directional presses. */
export declare function resolveVehicleObstacleCollisions(context: ObstacleCollisionContext, track: ObstacleTrack): boolean;
/** Tilt response for steep or upper-body contacts. */
export declare function applyHighContactAngularResponse(context: TrackCollisionContext, normal: Vector3): void;
/** Yaw impulse for lateral wall hits, capped by current angular velocity. */
export declare function applyWallContactAngularResponse(context: TrackCollisionContext, normal: Vector3): void;
