import { expect, test } from "playwright/test";
import {
  computeOriginalLateralResponse, stepDriftExitSteering,
  type OriginalLateralConfig, type OriginalLateralInput,
} from "../src/game/lateral-physics";
import { KartVehicle } from "../src/game/vehicle";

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
  const correcting = forces(tire, { ...input, driftRecovery: true });
  expect(correcting).toEqual(forces(tire, { ...input, driftInputActive: true }));
  expect(correcting.yawTorque).toBeLessThan(forces(tire, input).yawTorque);
  for (const override of [
    { steeringInput: 0 }, { steeringInput: 1 }, { lateralVelocity: 0 },
    { lateralVelocity: 1 }, { forwardVelocity: -32 }, { mode: "grip" }, { mode: "trigger" },
  ] satisfies Partial<OriginalLateralInput>[]) {
    const sample = { ...input, ...override };
    expect(forces(tire, { ...sample, driftRecovery: true })).toEqual(forces(tire, sample));
  }
  const filtered = { ...tire, heldDriftSteer: "filtered" } as const;
  expect(forces(filtered, { ...input, driftRecovery: true })).toEqual(forces(filtered, input));
});

test("the release handoff expires and cannot reacquire a released countersteer key", () => {
  const handoff = () => ({ acceptUntil: 1.4, direction: 0 });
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
