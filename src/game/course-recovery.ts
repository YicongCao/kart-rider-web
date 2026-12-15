import type { RouteSample } from "../types";
import type { Route } from "./route";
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
    if (collision.groundHeight(...point.p) === null) {
      nextPoint = null;
      supportedDistance = 0;
      continue;
    }
    if (nextPoint) supportedDistance += Math.hypot(nextPoint.p[0] - point.p[0], nextPoint.p[2] - point.p[2]);
    earliest = index;
    if (supportedDistance >= RECOVERY_RUN_UP) break;
    nextPoint = point;
  }
  return earliest;
}
