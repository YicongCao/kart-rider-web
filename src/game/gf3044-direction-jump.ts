import type { Vec3 } from "./original-kinematics";

export interface DirectionJumpContact {
  mesh: number;
  first: number;
  surface: string;
  nativeVelocity: Vec3;
}

export interface DirectionJumpEvent {
  count: number;
  time: number;
  position: Vec3;
  wheel: number;
  mesh: number;
  first: number;
  surface: string;
  before: Vec3;
  assigned: Vec3;
  after: Vec3;
}

export interface DirectionJumpExecution {
  wasmAssignments: number;
  tsAssignments: number;
  wasmCooldownSteps: number;
  tsCooldownSteps: number;
}

export type DirectionJumpProbe = (
  x: number, groundY: number, z: number, ceiling: number,
) => DirectionJumpContact | null;

export const DIRECTION_JUMP_COOLDOWN = Math.fround(0.3);

export function directionJumpVelocity(native: Vec3, scaleFlag: boolean): Vec3 {
  const scale = scaleFlag ? Math.fround(1.2) : 1;
  return {
    x: Math.fround(native.x * scale),
    y: Math.fround(native.z * scale),
    z: -Math.fround(native.y * scale),
  };
}

export function advanceDirectionJumpCooldown(remaining: number, dt: number): number {
  return Math.max(0, Math.fround(remaining - Math.fround(dt)));
}
