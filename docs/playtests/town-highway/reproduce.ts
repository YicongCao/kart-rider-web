/**
 * Run from the project root. Only the temporary bundle is written.
 * out=$(mktemp -d)
 * ./node_modules/.bin/esbuild docs/playtests/town-highway/reproduce.ts --bundle --platform=node --format=esm --outfile="$out/reproduce.mjs"
 * node "$out/reproduce.mjs"
 */
import { resolve } from "node:path";
import { FIXED_STEP_SECONDS, KartVehicle, type VehicleState } from "../../../src/game/vehicle";
import { trackSurface } from "../../../src/game/track-surface";
import { loadTrack } from "../../../tests/support/drift-course";

const { route, collision } = await loadTrack("village", resolve("public/assets"));
const dt = FIXED_STEP_SECONDS;
const degrees = 180 / Math.PI;
const round = (value: number) => Number(value.toFixed(3));

function createKart(x: number, routeY: number, z: number, yaw: number, speed: number) {
  const y = collision.groundHeight(x, routeY, z);
  if (y === null) throw new Error("Starting position has no road deck");
  return new KartVehicle({
    position: { x, y, z }, yaw, speed,
    sweepGround: collision.sweepGround.bind(collision),
    wallContactAt: collision.queryWall.bind(collision),
    groundHeightAt: (px, pz, _s, h, ceiling) => collision.groundHeight(px, h, pz, ceiling),
    surfaceAt: () => trackSurface("village"),
  });
}

function firstBend(gapMs: number) {
  const start = route.points.reduce((a, b) =>
    Math.abs(a.s - 222.78) < Math.abs(b.s - 222.78) ? a : b);
  const yaw = Math.atan2(start.f[0], start.f[2]);
  const kart = createKart(...start.p, yaw, 43);
  let peakSlip = 0;
  for (let step = 0; step < Math.round(1.2 / dt); step++) {
    const ms = Math.round(step * dt * 1000);
    const counterStart = 500 + gapMs;
    const steer = ms < counterStart ? -1 : ms < counterStart + 440 ? 1 : 0;
    const state = kart.step(dt, { throttle: 1, drift: ms < 500, steer });
    peakSlip = Math.max(peakSlip, Math.abs(Math.atan2(state.lateralSpeed, state.speed)) * degrees);
  }
  const state = kart.state;
  const { x: vx, z: vz } = kart.physicsSnapshot.velocity;
  const intoBend = (angle: number) =>
    -Math.atan2(Math.sin(angle - yaw), Math.cos(angle - yaw)) * degrees;
  return {
    gapMs, headingDeg: round(intoBend(state.yaw)), travelDeg: round(intoBend(Math.atan2(vx, vz))),
    peakAbsSlipDeg: round(peakSlip), planarKmh: round(state.planarSpeed * 3.6),
    lateralM: round(route.query(state.x, state.z, -1, state.y).lateral),
    x: round(state.x), z: round(state.z), collisions: state.collisionCount,
  };
}

// Use the exact route centreline position and the chord of its containing segment.
function kartOnStraight(startS: number, initialMps: number, zOffsetM: number) {
  const i = route.points.findIndex(p => p.s > startS);
  const a = route.points[i - 1], b = route.points[i];
  const fraction = (startS - a.s) / (b.s - a.s);
  const coordinate = (axis: number) => a.p[axis] + fraction * (b.p[axis] - a.p[axis]);
  const yaw = Math.atan2(b.p[0] - a.p[0], b.p[2] - a.p[2]);
  return createKart(coordinate(0), coordinate(1), coordinate(2) + zOffsetM, yaw, initialMps);
}

function downhill(startS: number, initialMps: number, zOffsetM = 0) {
  const kart = kartOnStraight(startS, initialMps, zOffsetM);
  const flights = [];
  let takeoff: VehicleState | null = null;
  let peakClearance = 0, missingDeckSeconds = 0;
  let firstStepResidual = 0;
  let secondLip: { x: number; clearance: number; grounded: boolean } | undefined;
  let previous = kart.state;
  for (let step = 0; step < Math.round(12 / dt); step++) {
    const state = kart.step(dt, { throttle: 1 });
    const ride = state.suspension!;
    // Anchor this independent deck measurement to the road below the kart.
    // The in-game wheel query can lose its surface during a high jump.
    const road = route.query(state.x, state.z);
    const deck = collision.groundHeight(state.x, road.y, state.z);
    if (deck === null) throw new Error("Missing independent deck at s=" + road.s);
    const clearance = state.y - deck;
    if (!secondLip || Math.abs(state.x - 233.72) < Math.abs(secondLip.x - 233.72)) {
      secondLip = { x: state.x, clearance, grounded: ride.grounded };
    }
    if (!ride.grounded) {
      if (!takeoff) {
        takeoff = state;
        peakClearance = 0;
        missingDeckSeconds = 0;
        firstStepResidual = state.y - previous.y - ride.verticalSpeed * dt;
      }
      peakClearance = Math.max(peakClearance, clearance);
      if (ride.surfaceHeight === null) missingDeckSeconds += dt;
    } else if (takeoff) {
      flights.push({
        launchX: round(takeoff.x), landingX: round(state.x),
        hudKmh: round(Math.hypot(takeoff.speed, takeoff.lateralSpeed) * 3.6),
        planarKmh: round(takeoff.planarSpeed * 3.6), launchVy: round(takeoff.suspension!.verticalSpeed),
        landingHudKmh: round(Math.hypot(state.speed, state.lateralSpeed) * 3.6),
        landingPlanarKmh: round(state.planarSpeed * 3.6),
        firstAirStepResidualM: round(firstStepResidual),
        airSeconds: round(state.time - takeoff.time),
        horizontalM: round(Math.hypot(state.x - takeoff.x, state.z - takeoff.z)),
        peakClearanceM: round(peakClearance), missingDeckSeconds: round(missingDeckSeconds),
      });
      takeoff = null;
    }
    if (state.collisionCount !== 0) throw new Error("Unexpected wall contact at s=" + road.s);
    if (road.s >= 3555) {
      if (takeoff) throw new Error("Still airborne at end of measured straight");
      return { startS, initialMps, zOffsetM, flights, secondLipGrounded: secondLip.grounded,
        secondLipClearanceM: round(secondLip.clearance) };
    }
    previous = state;
  }
  throw new Error("Did not finish measured straight, last x=" + previous.x);
}

console.log("First bend at 1.200 s");
console.table([148, 150].map(firstBend));
for (const [startS, speed] of [[3297, 56.5], [3417, 68], [3297, 36.75], [3297, 37], [3297, 37.25]]) {
  console.log(JSON.stringify(downhill(startS, speed)));
}
console.log(JSON.stringify(downhill(3297, 48, 10)));
