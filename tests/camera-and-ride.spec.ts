import { expect, test } from "playwright/test";
import { PerspectiveCamera, Vector3 } from "three";
import { ChaseCamera } from "../src/game/chase-camera";
import { KartVehicle, type VehicleState } from "../src/game/vehicle";
import { loadTrack } from "./support/drift-course";

function cameraPitchRad(pose: ReturnType<ChaseCamera["step"]>) {
  const horiz = Math.hypot(pose.targetX - pose.positionX, pose.targetZ - pose.positionZ);
  return Math.atan2(pose.targetY - pose.positionY, horiz);
}

test("race chase keeps the road horizon in frame through nitro pullback and recovery", () => {
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const near = new KartVehicle({ speed: 200 / 3.6 }).state;
  const fast = new KartVehicle({ speed: 240 / 3.6 }).state;
  const nitro: VehicleState = { ...fast, boosting: true, boostKind: "nitro", boostRemaining: 2 };
  const camera = new ChaseCamera();
  const nearPose = camera.step(0, near, flat, null, true);
  const horizon = (pose: typeof nearPose) =>
    360 * (1 + Math.tan(cameraPitchRad(pose)) / Math.tan(pose.fov * Math.PI / 360));
  const distance = (pose: typeof nearPose) => Math.hypot(pose.positionX - fast.x, pose.positionZ - fast.z);
  expect(distance(nearPose)).toBeCloseTo(6.05, 2);
  expect(Math.abs(horizon(nearPose) - 192)).toBeLessThan(720 * 0.03);
  let last = nearPose;
  for (let frame = 0; frame < 50; frame++) {
    const next = camera.step(1 / 60, nitro, flat);
    expect(distance(next)).toBeGreaterThan(distance(last));
    expect(distance(next) - distance(last)).toBeLessThan(0.15);
    last = next;
  }
  expect(distance(last)).toBeGreaterThan(7.6);
  expect(last.fov).toBeGreaterThan(68);
  expect(Math.abs(horizon(last) - 202)).toBeLessThan(720 * 0.03);
  for (let frame = 0; frame < 90; frame++) {
    const next = camera.step(1 / 60, fast, flat);
    expect(distance(next)).toBeLessThan(distance(last));
    expect(distance(last) - distance(next)).toBeLessThan(0.1);
    last = next;
  }
  expect(distance(last) - distance(nearPose)).toBeLessThan(0.012);
  const grid = new KartVehicle().state;
  camera.reset(grid.yaw, grid.y);
  const stationary = camera.step(0, grid, flat, null, true);
  expect(stationary.fov).toBe(60);
  expect(stationary.positionZ - grid.z).toBeCloseTo(-6.6);
});

test("uneven grounded seams keep suspension pitch and chase sightline smooth", () => {
  // Piecewise-planar uneven road with slope kinks and a 5 cm non-airborne step.
  const roadHeight = (z: number) => {
    if (z < 10) return 0;
    if (z < 18) return (z - 10) * 0.06;
    if (z < 26) return 0.48 - (z - 18) * 0.04;
    if (z < 36) return 0.16 + 0.05; // abrupt 5 cm step on a flat deck
    return 0.21;
  };
  const routeGradeAt = (z: number) => {
    const behind = roadHeight(z - 6);
    const ahead = roadHeight(z + 6);
    return { grade: (ahead - behind) / 12, forwardX: 0, forwardZ: 1 };
  };

  const kart = new KartVehicle({
    speed: 35,
    groundHeightAt: (_x, z) => roadHeight(z),
  });
  const camera = new ChaseCamera();
  camera.reset(kart.state.yaw, kart.state.y, 0);

  let previousPitch = kart.state.suspension!.pitch;
  let previousCameraPitch = cameraPitchRad(
    camera.step(0, kart.state, routeGradeAt(kart.state.z), null, true),
  );
  let maxChassisPitchStep = 0;
  let maxCameraPitchStep = 0;
  let maxChassisPitch = 0;

  // Step at 60 Hz display cadence while vehicle integrates at 2 ms substeps.
  const frameDt = 1 / 60;
  for (let frame = 0; frame < 90; frame++) {
    const state = kart.step(frameDt, { throttle: 1 });
    const ride = state.suspension!;
    expect(ride.grounded).toBe(true);

    const chassisStep = Math.abs(ride.pitch - previousPitch);
    maxChassisPitchStep = Math.max(maxChassisPitchStep, chassisStep);
    maxChassisPitch = Math.max(maxChassisPitch, Math.abs(ride.pitch));
    previousPitch = ride.pitch;

    const pose = camera.step(frameDt, state, routeGradeAt(state.z));
    const camPitch = cameraPitchRad(pose);
    maxCameraPitchStep = Math.max(maxCameraPitchStep, Math.abs(camPitch - previousCameraPitch));
    previousCameraPitch = camPitch;
  }

  // Sightline stays free of frame-to-frame pitch jolts (< 0.45 deg/frame).
  expect(maxCameraPitchStep).toBeLessThan(0.45 * Math.PI / 180);
  // Chassis tracks the real slope smoothly without sharp seam snaps or overshoot.
  expect(maxChassisPitchStep).toBeLessThan(1.5 * Math.PI / 180);
  expect(maxChassisPitch).toBeLessThan(0.08);
});

test("the rear axle stays in view through both Town Highway landings", async () => {
  const { route, collision } = await loadTrack("village");
  const floor = collision.groundHeight.bind(collision);
  const approach = route.points.findIndex(p => p.s > 3297);
  const a = route.points[approach - 1], b = route.points[approach];
  const fraction = (3297 - a.s) / (b.s - a.s);
  const x = a.p[0] + (b.p[0] - a.p[0]) * fraction;
  const yaw = Math.atan2(b.p[0] - a.p[0], b.p[2] - a.p[2]);
  for (const [offset, speed] of [[0, 56.5], [10, 48]]) {
    const z = a.p[2] + (b.p[2] - a.p[2]) * fraction + offset;
    const kart = new KartVehicle({
      position: { x, y: floor(x, a.p[1], z)!, z }, yaw, speed,
      sweepGround: collision.sweepGround.bind(collision),
      groundHeightAt: (px, pz, _s, height, ceiling) => floor(px, height, pz, ceiling),
    });
    const chase = new ChaseCamera();
    const lens = new PerspectiveCamera(60, 960 / 720);
    const axle = new Vector3();
    let sample = route.query(x, z, approach - 1, kart.state.y);
    chase.step(0, kart.state, route.sampleGrade(sample), floor, true);
    let grounded = true, landings = 0, lowestPixel = 0;
    for (let frame = 0; frame < 360 && sample.s < 3510; frame++) {
      const state = kart.step(1 / 60, { throttle: 1 });
      sample = route.query(state.x, state.z, sample.index, state.y);
      const pose = chase.step(1 / 60, state, route.sampleGrade(sample), floor);
      lens.position.set(pose.positionX, pose.positionY, pose.positionZ);
      lens.lookAt(pose.targetX, pose.targetY, pose.targetZ);
      lens.fov = pose.fov;
      lens.updateProjectionMatrix();
      lens.updateMatrixWorld();
      axle.set(state.x - 0.65 * Math.sin(state.yaw), state.y + 0.2, state.z - 0.65 * Math.cos(state.yaw));
      lowestPixel = Math.max(lowestPixel, (1 - axle.project(lens).y) * 360);
      if (!grounded && state.suspension!.grounded) landings++;
      grounded = state.suspension!.grounded;
    }
    expect(landings).toBe(2);
    expect(lowestPixel).toBeLessThan(610);
  }
});

test("airborne transitions and concave floor clearance smooth camera pitch without clipping", () => {
  const baseState: VehicleState = new KartVehicle({ speed: 30 }).state;
  const camera = new ChaseCamera();
  const uphill = { grade: 0.25, forwardX: 0, forwardZ: 1 };

  const groundedState: VehicleState = {
    ...baseState,
    suspension: {
      grounded: true,
      frontContact: 1,
      rearContact: 1,
      verticalSpeed: 7.5,
      surfaceHeight: 0,
      pitch: 0.24,
      roll: 0,
      heave: 0,
      travel: [0, 0, 0, 0],
    },
  };
  const initialPose = camera.step(0, groundedState, uphill, null, true);
  const initialPitch = cameraPitchRad(initialPose);

  // Losing ground contact must not snap grade to 0 on the transition frame.
  const airborneState: VehicleState = {
    ...groundedState,
    suspension: { ...groundedState.suspension!, grounded: false, frontContact: 0, rearContact: 0 },
  };
  const firstAirPose = camera.step(1 / 60, airborneState, uphill);
  expect(Math.abs(cameraPitchRad(firstAirPose) - initialPitch)).toBeLessThan(0.5 * Math.PI / 180);

  // Over ~1 second airborne, grade decays smoothly toward level.
  let settledAirPose = firstAirPose;
  for (let i = 0; i < 60; i++) {
    settledAirPose = camera.step(1 / 60, airborneState, uphill);
  }
  expect(Math.abs(settledAirPose.grade)).toBeLessThan(0.04);

  // A sudden raised floor behind the kart lifts the camera safely without clipping.
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  camera.reset(0, 0, 0);
  const beforeDip = camera.step(0, groundedState, flat, () => 0, true);
  const raisedFloor = 3.2;
  const firstLift = camera.step(1 / 60, groundedState, flat, () => raisedFloor);
  expect(firstLift.positionY).toBeGreaterThanOrEqual(raisedFloor + 0.22 - 1e-6);
  // Look target lifts gently with the camera so sightline does not plunge downward.
  expect(firstLift.targetY).toBeGreaterThan(beforeDip.targetY);
});

test("Route.sampleGrade stays smooth on drivable roads and stops before warp/cliff drops", async () => {
  for (const trackId of ["village", "desert", "forest", "ice"] as const) {
    const { route } = await loadTrack(trackId);
    const count = route.points.length;
    const isDiscontinuous = (index: number) => {
      const seg = ((index % count) + count) % count;
      if (seg === route.warpIndex) return true;
      const a = route.points[seg].p;
      const b = route.pointAt(seg + 1).p;
      return Math.abs(b[1] - a[1]) > 0.85 * Math.hypot(b[0] - a[0], b[2] - a[2]);
    };

    let maxRawDelta = 0;
    let maxWindowDelta = 0;
    let previousRaw: number | null = null;
    let previousWindow: number | null = null;
    let previousDiscontinuous = true;

    for (let i = 0; i < count; i++) {
      const point = route.points[i];
      const sample = route.query(point.p[0], point.p[2], i, point.p[1]);
      const windowed = route.sampleGrade(sample);
      expect(Number.isFinite(windowed.grade)).toBe(true);
      expect(Math.abs(windowed.grade)).toBeLessThanOrEqual(0.6);
      expect(Math.hypot(windowed.forwardX, windowed.forwardZ)).toBeCloseTo(1, 5);

      const rawFlat = sample.forward[0] ** 2 + sample.forward[2] ** 2;
      const rawGrade = Math.max(-0.6, Math.min(0.6, sample.forward[1] / Math.max(0.25, rawFlat)));
      const discontinuous = isDiscontinuous(i) || isDiscontinuous(i - 1);

      if (!discontinuous && !previousDiscontinuous && previousRaw !== null && previousWindow !== null) {
        maxRawDelta = Math.max(maxRawDelta, Math.abs(rawGrade - previousRaw));
        maxWindowDelta = Math.max(maxWindowDelta, Math.abs(windowed.grade - previousWindow));
      }
      previousRaw = rawGrade;
      previousWindow = windowed.grade;
      previousDiscontinuous = discontinuous;
    }

    expect(maxWindowDelta).toBeLessThan(0.12);
    expect(maxWindowDelta).toBeLessThan(maxRawDelta * 0.5);
  }
});

test("drift chase camera frames left and right drifts symmetrically with apex lead", () => {
  const runDrift = (direction: -1 | 1) => {
    const kart = new KartVehicle({ speed: 40 });
    const camera = new ChaseCamera();
    camera.reset(0, 0, 0);
    const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
    let pose = camera.step(0, kart.state, flat, null, true);
    for (let frame = 0; frame < 40; frame++) {
      const state = kart.step(1 / 60, { throttle: 1, steer: direction, drift: true });
      pose = camera.step(1 / 60, state, flat);
    }
    return { state: kart.state, pose };
  };

  const right = runDrift(1);
  const left = runDrift(-1);

  expect(right.state.drifting).toBe(true);
  expect(left.pose.yaw).toBeCloseTo(-right.pose.yaw, 5);
  expect(left.pose.positionX).toBeCloseTo(-right.pose.positionX, 5);
  expect(left.pose.targetX).toBeCloseTo(-right.pose.targetX, 5);
  expect(left.pose.positionZ).toBeCloseTo(right.pose.positionZ, 5);
  expect(left.pose.targetZ).toBeCloseTo(right.pose.targetZ, 5);

  // Camera looks slightly inside the travel direction toward the corner apex.
  const travelYaw = right.state.yaw + Math.atan2(right.state.lateralSpeed, right.state.speed);
  const lookYaw = Math.atan2(
    right.pose.targetX - right.state.x,
    right.pose.targetZ - right.state.z,
  );
  expect(lookYaw).toBeGreaterThan(travelYaw);
});

test("deep U-turn drifts keep chase camera yaw monotonic without whiplash and reversing stays behind", () => {
  const kart = new KartVehicle({ speed: 45 });
  const camera = new ChaseCamera();
  camera.reset(0, 0, 0);
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  let previousYaw = camera.step(0, kart.state, flat, null, true).yaw;
  let minStepDeg = Infinity;
  let maxStepDeg = -Infinity;
  let reachedDeepSlip = false;

  const dt = 1 / 60;
  for (let frame = 0; frame < 96; frame++) {
    const t = frame * dt;
    const state = kart.step(dt, {
      throttle: 1,
      steer: t < 0.7 ? 1 : t < 1.3 ? -1 : 0,
      drift: t < 0.7,
    });
    if (Math.abs(Math.atan2(state.lateralSpeed, state.speed)) > 80 * Math.PI / 180) {
      reachedDeepSlip = true;
    }
    const pose = camera.step(dt, state, flat);
    let delta = pose.yaw - previousYaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const deltaDeg = delta * 180 / Math.PI;
    minStepDeg = Math.min(minStepDeg, deltaDeg);
    maxStepDeg = Math.max(maxStepDeg, deltaDeg);
    previousYaw = pose.yaw;
  }

  expect(reachedDeepSlip).toBe(true);
  // Camera rotates monotonically into the right U-turn without whipping or reversing.
  expect(minStepDeg).toBeGreaterThan(-0.1);
  expect(maxStepDeg).toBeLessThan(3.5);

  // Genuine straight reverse keeps the camera behind the kart rather than flipping 180°.
  const reverseKart = new KartVehicle({ speed: -10 });
  const reverseCam = new ChaseCamera();
  reverseCam.reset(0, 0, 0);
  let reversePose = reverseCam.step(0, reverseKart.state, flat, null, true);
  for (let frame = 0; frame < 30; frame++) {
    const state = reverseKart.step(dt, {});
    reversePose = reverseCam.step(dt, state, flat);
  }
  expect(reverseKart.state.speed).toBeLessThan(-3);
  expect(Math.abs(reversePose.yaw)).toBeLessThan(0.05);
});

test("drift chase banks into the slide with bounded roll and pitch that settle after release", () => {
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const slipState = (lateralSpeed: number): VehicleState => {
    const base = new KartVehicle({ speed: 20 }).state;
    return { ...base, speed: 20, lateralSpeed, drifting: true, boostKind: "none" };
  };

  const right = new ChaseCamera();
  right.reset(0, 0, 0);
  const start = right.step(0, slipState(0), flat, null, true);
  expect(start.roll).toBe(0);
  let previousRoll = 0;
  let maxRollStep = 0;
  let pose = start;
  for (let frame = 0; frame < 60; frame++) {
    const next = right.step(1 / 60, slipState(34), flat);
    expect(Math.abs(next.roll)).toBeLessThanOrEqual(6 * Math.PI / 180);
    maxRollStep = Math.max(maxRollStep, Math.abs(next.roll - previousRoll));
    previousRoll = next.roll;
    pose = next;
  }
  // Deep rightward slip (~59°) banks within the 3-6 degree band, into the slide.
  expect(pose.roll * 180 / Math.PI).toBeGreaterThan(3);
  expect(pose.roll * 180 / Math.PI).toBeLessThan(6);
  expect(maxRollStep * 180 / Math.PI).toBeLessThan(0.6);

  // The same deep slip mirrored left banks the mirrored amount.
  const left = new ChaseCamera();
  left.reset(0, 0, 0);
  let leftPose = left.step(0, slipState(0), flat, null, true);
  for (let frame = 0; frame < 60; frame++) {
    leftPose = left.step(1 / 60, slipState(-34), flat);
  }
  expect(leftPose.roll).toBeCloseTo(-pose.roll, 4);

  // Releasing the drift settles the bank below 1 degree within 0.5 s and the
  // pitch response is smaller than the roll, without frame-to-frame jolts.
  const released = { ...slipState(34), drifting: false };
  let previousPitch = cameraPitchRad(pose);
  let maxPitchStep = 0;
  let peakPitchSwing = 0;
  const settledPitch = cameraPitchRad(start);
  let last = pose;
  for (let frame = 0; frame < 30; frame++) {
    const next = right.step(1 / 60, released, flat);
    const pitch = cameraPitchRad(next);
    peakPitchSwing = Math.max(peakPitchSwing, Math.abs(pitch - settledPitch));
    maxPitchStep = Math.max(maxPitchStep, Math.abs(pitch - previousPitch));
    previousPitch = pitch;
    last = next;
  }
  expect(Math.abs(last.roll) * 180 / Math.PI).toBeLessThan(1);
  expect(maxPitchStep * 180 / Math.PI).toBeLessThan(0.45);
  expect(peakPitchSwing).toBeLessThan(6 * Math.PI / 180);

  // Grip driving keeps the bank at zero.
  const grip = new ChaseCamera();
  grip.reset(0, 0, 0);
  let gripPose = grip.step(0, slipState(0), flat, null, true);
  const gripKart = new KartVehicle({ speed: 40 });
  for (let frame = 0; frame < 30; frame++) {
    gripPose = grip.step(1 / 60, gripKart.step(1 / 60, { throttle: 1 }), flat);
    expect(gripPose.roll).toBe(0);
  }
});

test("airborne drift pose keeps the chase bank after the physical drift clears", () => {
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const base = new KartVehicle({ speed: 20 }).state;
  const airborne: VehicleState = {
    ...base,
    y: base.y + 8,
    suspension: base.suspension && {
      ...base.suspension,
      grounded: false,
      frontContact: 0,
      rearContact: 0,
      verticalSpeed: 4,
    },
    drifting: false,
    driftPhase: "none",
    driftPose: true,
    speed: 20,
    lateralSpeed: 34,
    cameraTravel: { forward: 20, lateral: 34 },
  };

  const run = (state: VehicleState) => {
    const camera = new ChaseCamera();
    camera.reset(state.yaw, state.y, 0);
    let pose = camera.step(0, state, flat, null, true);
    for (let frame = 0; frame < 60; frame++) {
      pose = camera.step(1 / 60, state, flat);
    }
    return pose;
  };

  const drifting = run(airborne);
  const released = run({ ...airborne, driftPose: false });

  expect(Math.abs(drifting.roll) * 180 / Math.PI).toBeGreaterThan(3);
  expect(Math.abs(released.roll) * 180 / Math.PI).toBeLessThan(0.05);
  expect(Math.abs(drifting.roll)).toBeGreaterThan(Math.abs(released.roll));
  expect(Math.abs(drifting.targetX - released.targetX)).toBeGreaterThan(0.05);
});

test("steep descents keep the horizon readable without changing flat-road framing", () => {
  const fast = new KartVehicle({ speed: 200 / 3.6 }).state;
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const descent = { grade: -0.22, forwardX: 0, forwardZ: 1 };
  const horizon = (pose: ReturnType<ChaseCamera["step"]>) =>
    360 * (1 + Math.tan(cameraPitchRad(pose)) / Math.tan(pose.fov * Math.PI / 360));

  const onFlat = new ChaseCamera();
  onFlat.reset(0, 0, 0);
  onFlat.step(0, fast, flat, null, true);
  let flatPose = onFlat.step(0, fast, flat, null, true);
  for (let frame = 0; frame < 120; frame++) flatPose = onFlat.step(1 / 60, fast, flat);

  const onDescent = new ChaseCamera();
  onDescent.reset(0, 0, 0);
  onDescent.step(0, fast, descent, null, true);
  let descentPose = onDescent.step(0, fast, descent, null, true);
  for (let frame = 0; frame < 120; frame++) descentPose = onDescent.step(1 / 60, fast, descent);

  expect(horizon(descentPose)).toBeGreaterThanOrEqual(90);
  expect(horizon(descentPose)).toBeLessThanOrEqual(160);
  // Flat-road framing and steady-state geometry are untouched.
  expect(horizon(flatPose)).toBeGreaterThan(165);
  expect(Math.abs(horizon(flatPose) - 178)).toBeLessThan(720 * 0.03);
  const distance = (pose: typeof flatPose) =>
    Math.hypot(pose.positionX - fast.x, pose.positionZ - fast.z);
  expect(distance(flatPose)).toBeCloseTo(distance(descentPose), 5);
  expect(flatPose.fov).toBeCloseTo(descentPose.fov, 5);
});
