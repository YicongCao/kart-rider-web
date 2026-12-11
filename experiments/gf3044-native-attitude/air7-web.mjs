import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";

const [directory] = process.argv.slice(2);
if (!directory) throw new Error("usage: node air7-web.mjs <air7.py output directory>");
const lines = (name) => readFileSync(join(directory, name), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const digest = (name) => createHash("sha256").update(readFileSync(join(directory, name))).digest("hex");
const [, ...steps] = lines("trace.jsonl");
const metadata = lines("integration-meta.jsonl");
const cameraFrames = lines("camera-x86.jsonl");
const meta = JSON.parse(readFileSync("public/assets/karts/cotton6/kart_meta.json", "utf8"));
const vite = await createServer({ cacheDir: join(directory, "vite-ssr-cache"), server: { middlewareMode: true, watch: null, ws: false } });

const deg = (rad) => 180 * rad / Math.PI;
const wrap = (angle) => ((angle + 540) % 360) - 180;
const web = ([x, y, z]) => ({ x, y: z, z: -y });
const local = web;
const magnitude = ({ x, y, z }) => Math.hypot(x, y, z);
const direction = ({ x, z }) => deg(Math.atan2(x, z));
const diff = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cameraAngles = (basis, fov) => {
  const back = web([basis[1], basis[4], basis[7]]);
  const forward = { x: -back.x, y: -back.y, z: -back.z };
  return { yaw: direction(forward), pitch: deg(Math.atan2(forward.y, Math.hypot(forward.x, forward.z))),
    roll: deg(Math.atan2(-basis[6], basis[8])), fov };
};
const quaternionDistance = (a, b) => {
  const sign = a.w*b.w + a.x*b.x + a.y*b.y + a.z*b.z < 0 ? -1 : 1;
  return deg(4 * Math.asin(Math.min(1, Math.hypot(a.x-sign*b.x, a.y-sign*b.y, a.z-sign*b.z, a.w-sign*b.w)/2)));
};

try {
  const kinematics = await vite.ssrLoadModule("/src/game/original-kinematics.ts");
  const { ChaseCamera, gf3044PresentationFov } = await vite.ssrLoadModule("/src/game/chase-camera.ts");
  const { resolveKartTuning, DEFAULT_SPEED_CHANNEL_ID } = await vite.ssrLoadModule("/src/game/kart-tuning.ts");
  const { tuning } = resolveKartTuning(DEFAULT_SPEED_CHANNEL_ID, "cotton6", meta);
  const camera = new ChaseCamera();
  const takeoff = steps.findIndex((step) => step.was_grounded && !step.grounded);
  const landing = steps.findIndex((step) => step.landing);
  if (takeoff < 1 || landing <= takeoff) throw new Error("missing first flight window");
  const first = steps[takeoff - 1];
  const toPose = ({ position, quaternion, angular_velocity }) => {
    const [x, y, z, w] = quaternion;
    return { position: web(position), orientation: { ...local([x, y, z]), w }, angularVelocity: local(angular_velocity) };
  };
  let continuous = toPose(first);
  const poseReport = [];
  for (let i = takeoff; i < steps.length && steps[i].sim_ms <= steps[landing].sim_ms + 5000; i++) {
    const row = steps[i];
    const recorded = toPose(row);
    const advance = (prior) => {
      const torque = row.grounded || !metadata[i].driver_keys.includes("shift")
        ? local(metadata[i].torque)
        : kinematics.computeDrag(web(row.velocity), prior.angularVelocity, tuning.airFriction, tuning.dragFactor, false, 1).torque;
      const inertia = row.grounded ? 0.12 : kinematics.inverseInertiaDiagonal(tuning.mass);
      const omega = kinematics.integrateAngularVelocity(prior.angularVelocity, torque, inertia, row.dt);
      return kinematics.integratePose(prior.position, prior.orientation, web(row.velocity), omega, row.dt);
    };
    const reseeded = advance(toPose(steps[i - 1]));
    continuous = advance(continuous);
    const angles = (pose) => ({
      yawToTravel: wrap(deg(kinematics.yawFromOrientation(pose.orientation)) - direction(web(row.velocity))),
      roll: deg(kinematics.rollFromOrientation(pose.orientation)), upY: kinematics.bodyAxes(pose.orientation).up.y,
      omega: pose.angularVelocity,
    });
    poseReport.push({ step: i, sim_ms: row.sim_ms, elapsedFromLandingMs: row.sim_ms - steps[landing].sim_ms,
      capture_ms: metadata[i].capture_ms, s: metadata[i].s, grounded: row.grounded, landing: row.landing,
      recorded: angles(recorded), reseeded: angles(reseeded), continuous: angles(continuous),
      reseededAngleDeg: quaternionDistance(reseeded.orientation, recorded.orientation),
      continuousAngleDeg: quaternionDistance(continuous.orientation, recorded.orientation),
      reseededOmegaDelta: diff(reseeded.angularVelocity, recorded.angularVelocity),
      continuousOmegaError: magnitude(diff(continuous.angularVelocity, recorded.angularVelocity)) });
  }
  const { KartVehicle } = await vite.ssrLoadModule("/src/game/vehicle.ts");
  const { trackSurface } = await vite.ssrLoadModule("/src/game/track-surface.ts");
  const { loadTrack } = await vite.ssrLoadModule("/tests/support/drift-course.ts");
  const { collision } = await loadTrack("village");
  const seed = toPose(first);
  const vehicle = new KartVehicle({ position: seed.position, tuning,
    groundHeightAt: (x, z, _s, y, ceiling) => collision.groundHeight(x, y, z, ceiling),
    sweepGround: collision.sweepGround.bind(collision), wallContactAt: collision.queryWall.bind(collision),
    surfaceAt: () => trackSurface("village") });
  vehicle.restorePhysicsSnapshot({ ...vehicle.physicsSnapshot, ...seed, velocity: web(first.velocity) });
  // Align to the captured flight boundary. Start with the captured velocity
  // in the ballistic channel and the driver's manual drift latch. The Web
  // probes, walls and subsequent touchdowns run unmodified.
  vehicle.supportSpeed = 0;
  vehicle.suspension.launch(web(first.velocity).y, Math.hypot(first.velocity[0], first.velocity[1]));
  vehicle.driftState.inputActive = metadata[takeoff].driver_keys.includes("shift");
  let meshLanding = null;
  const meshReport = poseReport.map(({ step, elapsedFromLandingMs }) => {
    const row = steps[step];
    const keys = metadata[step].driver_keys;
    const state = vehicle.stepSubstep(row.dt, { throttle: Number(keys.includes("up")), brake: Number(keys.includes("down")),
      steer: Number(keys.includes("right"))-Number(keys.includes("left")), drift: keys.includes("shift") });
    const current = vehicle.physicsSnapshot;
    const grounded = state.suspension.grounded;
    if (grounded && meshLanding === null) meshLanding = step;
    return { step, elapsedFromLandingMs, capture_ms: metadata[step].capture_ms, s: metadata[step].s, grounded,
      attitudeErrorDeg: quaternionDistance(current.orientation, toPose(row).orientation),
      omegaError: magnitude(diff(current.angularVelocity, local(row.angular_velocity))),
      positionError: magnitude(diff(current.position, web(row.position))),
      yawToTravel: wrap(deg(state.yaw)-direction(current.velocity)), roll: deg(current.roll),
      upY: kinematics.bodyAxes(current.orientation).up.y, collisions: state.collisionCount };
  });
  const cameraReport = cameraFrames.map((frame, index) => {
    const i = frame.step;
    const row = steps[i];
    const { position, orientation } = toPose(row);
    const yaw = kinematics.yawFromOrientation(orientation);
    const velocity = web(row.velocity);
    const forward = velocity.x * Math.sin(yaw) + velocity.z * Math.cos(yaw);
    const lateral = velocity.x * Math.cos(yaw) - velocity.z * Math.sin(yaw);
    const driving = metadata[i].driver_keys;
    const pose = camera.step(frame.elapsed_ms / 1000, { ...position, yaw, speed: forward, lateralSpeed: lateral,
      cameraTravel: { forward, lateral }, drifting: row.grounded && driving.includes("shift"),
      suspension: { grounded: row.grounded }, boostRemaining: 0 }, metadata[i], null, index === 0);
    const ts = { yaw: deg(Math.atan2(pose.targetX-pose.positionX, pose.targetZ-pose.positionZ)),
      pitch: deg(Math.atan2(pose.targetY-pose.positionY, Math.hypot(pose.targetX-pose.positionX, pose.targetZ-pose.positionZ))),
      roll: deg(pose.roll), fov: pose.fov };
    const native = cameraAngles(frame.observed.basis, gf3044PresentationFov(frame.observed.fov));
    const reconstructed = cameraAngles(frame.replay.rotation, gf3044PresentationFov(frame.replay.fov));
    const errors = (actual) => ({ yaw: wrap(actual.yaw-native.yaw), pitch: actual.pitch-native.pitch,
      roll: wrap(actual.roll-native.roll), fov: actual.fov-native.fov });
    return { step: i, seq: frame.seq, now: frame.now, sim_ms: row.sim_ms, capture_ms: frame.capture_ms, s: metadata[i].s,
      elapsedFromTakeoffMs: row.sim_ms-steps[takeoff].sim_ms, elapsedFromLandingMs: row.sim_ms-steps[landing].sim_ms,
      native, nativeRawFov: frame.observed.fov, ts, reconstructed, tsError: errors(ts), reconstructedError: errors(reconstructed),
      nativeYawToTravel: wrap(native.yaw-direction(velocity)), tsYawToTravel: wrap(ts.yaw-direction(velocity)) };
  });
  const within = ({ tsError }) => Math.abs(tsError.yaw) <= 5 && Math.abs(tsError.pitch) <= 5 &&
    Math.abs(tsError.roll) <= 2 && Math.abs(tsError.fov) <= 3;
  let since = null;
  let convergence = null;
  for (const sample of cameraReport.filter((frame) => frame.elapsedFromLandingMs >= 0)) {
    since = within(sample) ? since ?? sample.elapsedFromLandingMs : null;
    if (since !== null && sample.elapsedFromLandingMs-since >= 200) {
      convergence = since;
      break;
    }
  }
  const write = (file, value) => writeFileSync(join(directory, file), `${JSON.stringify(value, null, 2)}\n`);
  write("ts-attitude.json", poseReport);
  write("ts-camera.json", cameraReport);
  write("ts-mesh-vehicle.json", meshReport);
  const flight = poseReport.filter((sample) => sample.elapsedFromLandingMs < 0);
  write("ts-summary.json", { tuning: { mass: tuning.mass, airFriction: tuning.airFriction },
    inputs: { trace: digest("trace.jsonl"), metadata: digest("integration-meta.jsonl"), camera: digest("camera-x86.jsonl") },
    results: { attitude: digest("ts-attitude.json"), camera: digest("ts-camera.json"), meshVehicle: digest("ts-mesh-vehicle.json") },
    meshVehicle: { landing: meshReport.find((row) => row.step === meshLanding) ?? null, first: meshReport[0],
      maxAirAttitudeErrorDeg: Math.max(...meshReport.filter((row) => row.step < (meshLanding ?? landing) && row.step < landing).map((row) => row.attitudeErrorDeg)),
      milestones: [0, 100, 1000, 3000, 5000].map((time) => meshReport.find((row) => row.elapsedFromLandingMs >= time)) },
    firstAttitude: flight[0], firstAttitudeAbovePointOneDeg: flight.find((sample) => sample.continuousAngleDeg > .1),
    maxFlightReseededAngleDeg: Math.max(...flight.map((sample) => sample.reseededAngleDeg)),
    maxFlightContinuousAngleDeg: Math.max(...flight.map((sample) => sample.continuousAngleDeg)),
    maxFlightContinuousOmegaError: Math.max(...flight.map((sample) => sample.continuousOmegaError)),
    firstCameraOutsideTolerance: cameraReport.find((sample) => sample.elapsedFromTakeoffMs >= 0 && !within(sample)) ?? null,
    firstCamera: cameraReport[0], convergenceMsAfterLanding: convergence,
    cameraMilestones: [steps[takeoff].sim_ms, (steps[takeoff].sim_ms+steps[landing].sim_ms)/2,
      steps[landing].sim_ms, steps[landing].sim_ms+1000].map((time) => cameraReport.find((sample) => sample.sim_ms >= time)),
    attitudeMilestones: [0, 100, 1000, 3000, 5000].map((time) => poseReport.find((sample) => sample.elapsedFromLandingMs >= time)),
  });
} finally {
  await vite.close();
}
