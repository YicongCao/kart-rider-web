/** Mutating float32 vehicle dynamics stages used by each AL physics substep. */
export interface Vector3 {
    x: number;
    y: number;
    z: number;
}
export interface DrivingInput {
    forward: number;
    reverse: number;
}
export interface SurfaceDescriptor {
    road: {
        attributes: Array<{
            name: string;
            value: string;
        }>;
    };
}
export interface ContinuousMotionContext {
    body: {
        linearVelocity: Vector3;
        angularVelocity: Vector3;
        forward: Vector3;
        right: Vector3;
        up: Vector3;
    };
    wheels: {
        grounded: boolean;
        averageNormal: Vector3;
        roadDescriptor?: SurfaceDescriptor;
    };
    tuning: {
        backwardAccel: number;
        boostAccelFactor: number;
        driftBoostMulAccelFactor: number;
        driftEscapeForce: number;
        dualMulAccelFactor: number;
        gripBrake: number;
        instAccelFactor: number;
        mass: number;
        slipBrake: number;
        startForwardAccelSpeed: number;
        /** Item races only; missing values fall back to the speed-race fields. */
        startForwardAccelItem?: number;
        boostAccelFactorOnlyItem?: number;
        transAccelFactor: number;
        useTransformBooster: number;
        wallCollGaugeMinVelBound: number;
        airFriction: number;
    };
    runtime: {
        localForwardSpeed: number;
        localRightSpeed: number;
        hwContact: boolean;
        specialNormal: Vector3;
        raceMotionLocked: boolean;
        pressProtected1C0: boolean;
        liveForwardAccel: number;
        liveDragFactor: number;
        driveScale: number;
        dragScale: number;
        catchupDragScale: number;
        physicsState: number;
        animationSlot: number;
        draftAccelerationScale: number;
        instantAccelerationActive: boolean;
        cachedDisplaySpeedKmh: number;
        oneSubstepDrift: boolean;
        activeDrift: boolean;
        bodySpeed: number;
        massGravityForce: number;
        reverseAccumulator: number;
    };
    scratch: {
        v0: Vector3;
        v1: Vector3;
        v2: Vector3;
        v3: Vector3;
    };
    giant?: {
        forceBonus?: number;
    };
    speedRaceMode?: {
        kind: string;
    };
    itemMode?: boolean;
}
/** Drive, reverse and braking force for one float32 substep. */
export declare function applyLongitudinalForce(context: ContinuousMotionContext, seconds: number, input: DrivingInput, force: Vector3): void;
/** Air drag, angular drag and grounded road drag. */
export declare function applyVelocityDrag(context: ContinuousMotionContext, force: Vector3, torque: Vector3, full3DRail: boolean): void;
/** Semi-implicit linear/angular velocity integration with released float32 order. */
export declare function integrateVehicleVelocity(context: ContinuousMotionContext, seconds: number, force: Vector3, torque: Vector3, extraForce: Vector3): void;
