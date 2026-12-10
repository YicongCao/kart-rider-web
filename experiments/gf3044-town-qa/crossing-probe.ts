import { loadTrack } from "../../tests/support/drift-course";
import { KartVehicle } from "../../src/game/vehicle";

const track = process.argv[2] ?? "village_I02";
const startZ = Number(process.argv[3] ?? -262);
const { collision } = await loadTrack(track);

for (const speed of [22, 25.9, 30, 34.4, 40]) {
  const kart = new KartVehicle({
    position: { x: 119.26, y: 8.578, z: startZ },
    yaw: Math.PI,
    speed,
    groundHeightAt: (x, z, _progress, hint, ceiling) =>
      collision.groundHeight(x, hint, z, ceiling),
    wallContactAt: collision.queryWall.bind(collision),
    sweepGround: collision.sweepGround.bind(collision),
  });
  let peak = kart.state.y;
  let bottom = kart.state.y;
  let airSeconds = 0;
  let maxAirSeconds = 0;
  let firstAir: unknown = null;
  for (let step = 0; step < 5000 && kart.state.z > -305; step++) {
    kart.step(0.002, { throttle: 1 });
    peak = Math.max(peak, kart.state.y);
    bottom = Math.min(bottom, kart.state.y);
    if (!kart.state.suspension?.grounded) {
      airSeconds += 0.002;
      maxAirSeconds = Math.max(maxAirSeconds, airSeconds);
      firstAir ??= {
        t: +kart.state.time.toFixed(3),
        z: +kart.state.z.toFixed(2),
        y: +kart.state.y.toFixed(2),
      };
    } else {
      airSeconds = 0;
    }
  }
  console.log(JSON.stringify({
    speed,
    endZ: +kart.state.z.toFixed(2),
    endY: +kart.state.y.toFixed(2),
    peak: +peak.toFixed(2),
    bottom: +bottom.toFixed(2),
    grounded: kart.state.suspension?.grounded ?? null,
    collisions: kart.state.collisionCount,
    maxAirSeconds: +maxAirSeconds.toFixed(3),
    firstAir,
  }));
}
