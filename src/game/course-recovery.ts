import type { RouteSample } from "../types";
import type { Route } from "./route";
import { MAX_STEP_UP, WHEEL_OFFSETS } from "./suspension";
import type { TrackCollision } from "./track-collision";
import type { VehicleState } from "./vehicle";

const DECK_CLEARANCE = 5;
const RECOVERY_RUN_UP = 50;

/** Seconds allowed away from the course, or Infinity while still on a valid line. */
export function courseRecoveryDelay(route: Route, sample: RouteSample, state: VehicleState) {
  // Exported sidewalks and lower decks can extend well beyond the racing line.
  if (state.suspension?.surfaceHeight !== null) return Infinity;
  const limit = route.halfWidth + 2;
  const distance = (point: RouteSample) => Math.hypot(state.x - point.x, state.z - point.z);
  const below = (point: RouteSample) => state.y < point.y - DECK_CLEARANCE;
  if (distance(sample) <= limit && !below(sample)) return Infinity;

  // A high kart can be closest in 3D to the cliff it already flew past.
  // Use the local XZ route to decide whether it actually left the corridor.
  const plan = route.query(state.x, state.z, sample.index);
  const outside = distance(plan) > limit;
  const belowDeck = below(sample) && below(plan);
  if (belowDeck) return 0.20;
  return outside ? 1 : Infinity;
}

/** Find enough continuous road behind the departure point for a retry from rest. */
export function automaticRecoveryIndex(route: Route, collision: Pick<TrackCollision, "groundHeight">, lastGround: number) {
  let supportedDistance = 0;
  let earliest = lastGround;
  let nextPoint: (typeof route.points)[number] | null = null;
  // The grid and the most recent transfer are boundaries of this race segment.
  for (let index = lastGround; index >= 0 && index !== route.warpIndex; index--) {
    const point = route.points[index];
    const floor = collision.groundHeight(...point.p);
    if (floor === null) {
      if (supportedDistance >= RECOVERY_RUN_UP) break;
      nextPoint = null;
      supportedDistance = 0;
      continue;
    }
    if (nextPoint) supportedDistance += Math.hypot(nextPoint.p[0] - point.p[0], nextPoint.p[2] - point.p[2]);
    earliest = index;
    if (supportedDistance >= RECOVERY_RUN_UP) {
      // A centre hit at a stair edge can put the two axles on different
      // decks. Continue backwards to a supported pose on the same run-up.
      const yaw = Math.atan2(point.f[0], point.f[2]);
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      const supported = WHEEL_OFFSETS.every(([side, front]) => {
        const x = point.p[0] + cos * side + sin * front;
        const z = point.p[2] - sin * side + cos * front;
        const height = collision.groundHeight(x, floor, z, floor + MAX_STEP_UP);
        return height !== null && Math.abs(height - floor) <= MAX_STEP_UP;
      });
      if (supported) break;
    }
    nextPoint = point;
  }
  return earliest;
}
