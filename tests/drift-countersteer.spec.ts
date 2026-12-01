import { expect, test } from "playwright/test";
import {
  computeOriginalLateralResponse, stepDriftExitSteering,
  type OriginalLateralConfig, type OriginalLateralInput,
} from "../src/game/lateral-physics";
import { trackSurface } from "../src/game/track-surface";
import { FIXED_STEP_SECONDS, KartVehicle, type VehicleInput } from "../src/game/vehicle";
import { loadTrack, type TrackAssets } from "./support/drift-course";

const tire: OriginalLateralConfig = {
  mass: 120, maxSteerDegrees: 15, steerConstraint: 25,
  frontGripFactor: 4, rearGripFactor: 3, driftTriggerFactor: 0.3, driftSlipFactor: 0.25,
  cornerDrawFactor: 0, driftLeanFactor: 0, steerLeanFactor: 0,
};

test("only corrective steering borrows drift lock during linger", () => {
  const input: OriginalLateralInput = {
    forwardVelocity: 32, lateralVelocity: -9, yawRate: 1, steeringInput: -1, mode: "drift",
  };
  const forces = computeOriginalLateralResponse;
  const correcting = forces(tire, { ...input, driftRecovery: 1 });
  expect(correcting).toEqual(forces(tire, { ...input, driftInputActive: true }));
  expect(correcting.yawTorque).toBeLessThan(forces(tire, input).yawTorque);
  for (const override of [
    { steeringInput: 0 }, { steeringInput: 1 }, { lateralVelocity: 0 },
    { lateralVelocity: 1 }, { forwardVelocity: -32 }, { mode: "grip" }, { mode: "trigger" },
  ] satisfies Partial<OriginalLateralInput>[]) {
    const sample = { ...input, ...override };
    expect(forces(tire, { ...sample, driftRecovery: 1 })).toEqual(forces(tire, sample));
  }
  const filtered = { ...tire, heldDriftSteer: "filtered" } as const;
  expect(forces(filtered, { ...input, driftRecovery: 1 })).toEqual(forces(filtered, input));
});

test("the release handoff expires and cannot reacquire a released countersteer key", () => {
  const handoff = () => ({ acceptUntil: 1.4, direction: 0, steerWeight: 0, catchWeight: 0 });
  expect(stepDriftExitSteering(handoff(), 1.41, "drift", 30, -8, -1)).toBeNull();
  expect(stepDriftExitSteering(handoff(), 1.25, "drift", 30, -8, -1)).toBeNull();
  let exit = stepDriftExitSteering(handoff(), 1.06, "drift", 30, -8, -1);
  expect(exit?.direction).toBe(-1);
  expect(stepDriftExitSteering(exit, 1.5, "drift", 30, -8, -1)).toBe(exit);
  exit = stepDriftExitSteering(exit, 1.51, "drift", 30, -8, 0);
  expect(stepDriftExitSteering(exit, 1.52, "drift", 30, -8, -1)).toBeNull();
});

test("delayed opposite lock catches a broadside kart and recovers forward travel", () => {
  for (const direction of [-1, 1]) for (const [held, gap] of [[0.5, 0.18], [0.5, 0.25], [0.68, 0.25]]) {
    const kart = new KartVehicle({ speed: 43 });
    const drive = (seconds: number, steer: number, drift: boolean) => {
      for (let frame = 0; frame < Math.round(seconds / 0.002); frame++) {
        kart.step(0.002, { throttle: 1, steer, drift });
      }
    };
    drive(held, direction, true);
    drive(gap, direction, false);
    const before = kart.state;
    expect(before.speed).toBeLessThan(0.25 * before.planarSpeed);
    drive(0.44, -direction, false);
    const after = kart.state;
    expect(after.driftPhase).toBe("none");
    expect(after.yawRate * direction).toBeLessThan(0);
    expect((before.yaw - after.yaw) * direction).toBeGreaterThan(0.5);
    expect(Math.abs(Math.atan2(after.lateralSpeed, after.speed))).toBeLessThan(Math.PI / 4);
    expect(after.speed).toBeGreaterThan(0.8 * before.planarSpeed);
  }
});

for (const direction of [-1, 1]) for (const [heldTicks, gapTicks, counterTicks] of [
  [150, 0, 150], [250, 0, 200], [250, 30, 200], [300, 30, 250],
]) {
  test(`recovery: steer ${direction}, hold ${heldTicks * 2} ms, handoff ${gapTicks * 2} ms`, () => {
    const kart = new KartVehicle({ speed: 44 });
    const tick = 0.002;
    for (let frame = 0; frame < heldTicks + gapTicks; frame++) {
      kart.step(tick, { throttle: 1, drift: frame < heldTicks, steer: direction });
    }
    expect(kart.state.driftPhase).toBe("active");
    expect(kart.state.yawRate * direction).toBeGreaterThan(0);
    let peakHeading = kart.state.yaw * direction;
    let peakSlip = 0;
    for (let frame = 0; frame < counterTicks; frame++) {
      const state = kart.step(tick, { throttle: 1, drift: false, steer: -direction });
      peakHeading = Math.max(peakHeading, state.yaw * direction);
      peakSlip = Math.max(peakSlip, Math.abs(Math.atan2(state.lateralSpeed, state.speed)));
    }
    const state = kart.state;
    expect(state.driftPhase).toBe("active");
    expect(state.yawRate * direction).toBeLessThan(0);
    expect(peakHeading - state.yaw * direction).toBeGreaterThan(Math.PI / 180);
    expect(peakSlip - Math.abs(Math.atan2(state.lateralSpeed, state.speed))).toBeGreaterThan(Math.PI / 180);
  });
}

function roadKart({ route, collision }: TrackAssets, startS: number, offset = 0) {
  const point = route.points.reduce((nearest, candidate) =>
    Math.abs(candidate.s - startS) < Math.abs(nearest.s - startS) ? candidate : nearest);
  const yaw = Math.atan2(point.f[0], point.f[2]);
  const x = point.p[0] + Math.cos(yaw) * offset;
  const z = point.p[2] - Math.sin(yaw) * offset;
  const y = collision.groundHeight(x, point.p[1], z);
  if (y === null) throw new Error("Countersteer fixture must start on the road");
  return new KartVehicle({
    position: { x, y, z }, yaw, speed: 43,
    groundHeightAt: (px, pz, _progress, height, ceiling) => collision.groundHeight(px, height, pz, ceiling),
    sweepGround: collision.sweepGround.bind(collision),
    wallContactAt: collision.queryWall.bind(collision),
    surfaceAt: () => trackSurface("village"),
  });
}

function drive(kart: KartVehicle, milliseconds: number, input: VehicleInput) {
  for (let step = 0; step < Math.round(milliseconds / (FIXED_STEP_SECONDS * 1000)); step++) {
    kart.step(FIXED_STEP_SECONDS, input);
  }
}

test("late countersteer avoids both Town Highway rails after the player lets go", async () => {
  const track = await loadTrack("village");
  for (const direction of [-1, 1]) {
    for (const delay of [150, 180, 248, 250, 252]) {
      for (const hold of [440, 460]) {
        const kart = roadKart(track, 81, 4 * direction);
        drive(kart, 150, {});
        drive(kart, 150, { throttle: 1 });
        drive(kart, 6, { throttle: 1, steer: direction });
        drive(kart, 500, { throttle: 1, steer: direction, drift: true });
        drive(kart, delay, { throttle: 1, steer: direction });
        drive(kart, hold, { throttle: 1, steer: -direction });
        drive(kart, 600, { throttle: 1 });
        const state = kart.state;
        const caseName = `direction ${direction}, delay ${delay} ms, hold ${hold} ms`;
        expect(state.collisionCount, caseName).toBe(0);
        expect(state.driftPhase, caseName).toBe("none");
        expect(state.speed, caseName).toBeGreaterThan(0);
        expect(Math.abs(Math.atan2(state.lateralSpeed, state.speed)), caseName).toBeLessThan(10 * Math.PI / 180);
      }
    }
  }
});

test("adjacent handoff times keep the Town Highway first-bend exit continuous", async () => {
  const track = await loadTrack("village");
  const exit = (delay: number) => {
    const kart = roadKart(track, 222.78);
    drive(kart, 500, { throttle: 1, steer: -1, drift: true });
    drive(kart, delay, { throttle: 1, steer: -1 });
    const remaining = 1200 - 500 - delay;
    const hold = Math.min(440, remaining);
    drive(kart, hold, { throttle: 1, steer: 1 });
    drive(kart, remaining - hold, { throttle: 1 });
    return kart.state;
  };
  for (const [first, last] of [[90, 110], [140, 160], [390, 410]]) {
    let previous = exit(first);
    expect(previous.collisionCount).toBe(0);
    for (let delay = first + 2; delay <= last; delay += 2) {
      const current = exit(delay);
      const deltaYaw = current.yaw - previous.yaw;
      const headingDelta = Math.abs(Math.atan2(Math.sin(deltaYaw), Math.cos(deltaYaw)));
      expect(current.collisionCount).toBe(0);
      expect(Math.hypot(current.x - previous.x, current.z - previous.z), `${delay} ms exit`).toBeLessThan(1);
      expect(headingDelta, `${delay} ms heading`).toBeLessThan(5 * Math.PI / 180);
      previous = current;
    }
  }
});
