import { loadTrack } from "../../tests/support/drift-course";
import { KartVehicle } from "../../src/game/vehicle";

const { collision } = await loadTrack("village_I01");
const yaw = Math.atan2(-0.036360956728458405, 0.9576907753944397);
const kart = new KartVehicle({
  position: { x: 272.643, y: 33.035, z: -564.271 },
  yaw,
  speed: 28.668,
  groundHeightAt: (x, z, _progress, hint, ceiling) =>
    collision.groundHeight(x, hint, z, ceiling),
  wallContactAt: collision.queryWall.bind(collision),
  sweepGround: collision.sweepGround.bind(collision),
});
kart.restorePhysicsSnapshot({
  position: { x: 272.643, y: 33.035, z: -564.271 },
  velocity: { x: -2.0615, y: 8.7032, z: 29.1143 },
  angularVelocity: { x: 0, y: 0, z: 0 },
  orientation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
  forwardSpeed: 28.668,
  lateralSpeed: 0,
  yawRate: 0,
  roll: 0,
});

for (let step = 0; step <= 750; step++) {
  if (step % 50 === 0) {
    const state = kart.state;
    console.log(JSON.stringify({
      t: +state.time.toFixed(2),
      x: +state.x.toFixed(2),
      y: +state.y.toFixed(2),
      z: +state.z.toFixed(2),
      speed: +Math.hypot(state.speed, state.lateralSpeed).toFixed(2),
      grounded: state.suspension?.grounded ?? null,
      surface: state.suspension?.surfaceHeight === null
        ? null
        : +(state.suspension?.surfaceHeight ?? 0).toFixed(2),
      collisions: state.collisionCount,
    }));
  }
  kart.step(0.002, {});
}
