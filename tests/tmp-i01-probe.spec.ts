import { readFileSync } from "node:fs";
import { test } from "playwright/test";
import { loadTrack } from "./support/drift-course";
import { KartVehicle } from "../src/game/vehicle";

test("tmp i01 probe", async () => {
  const { route, collision } = await loadTrack("village_I01");
  const kap = (JSON.parse(readFileSync(
    process.env.GF3044_I01_AI_PATH!,
    "utf8",
  )) as { points: number[][] }).points.map((p) => [p[0], -p[1]] as [number, number]);
  const start = route.points[0];
  const startYaw = Math.atan2(start.f[0], start.f[2]);
  const startY = collision.groundHeight(start.p[0], start.p[1], start.p[2]) ?? start.p[1];
  const paths: Record<string, [number, number][]> = {
    kap,
    center: route.points.map((point) => [point.p[0], point.p[2]] as [number, number]),
  };
  for (const name of ["kap", "center"] as const) {
    const path = paths[name];
    const kart = new KartVehicle({
      position: { x: start.p[0], y: startY, z: start.p[2] },
      yaw: startYaw,
      speed: 0,
      groundHeightAt: (x, z, _p, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
      wallContactAt: collision.queryWall.bind(collision),
      sweepGround: collision.sweepGround.bind(collision),
    });
    let hint = 0;
    let lastLog = -1;
    let failure = "";
    for (let i = 0; i < 120000; i++) {
      const state = kart.state;
      let best = hint;
      let bestDistance = Infinity;
      for (let k = Math.max(0, hint - 40); k < Math.min(path.length, hint + 120); k++) {
        const q = path[k];
        const d = (q[0] - state.x) ** 2 + (q[1] - state.z) ** 2;
        if (d < bestDistance) {
          bestDistance = d;
          best = k;
        }
      }
      hint = best;
      let look = 10;
      let j = hint;
      while (j < path.length - 1 && Math.hypot(path[j][0] - state.x, path[j][1] - state.z) < look) j++;
      const target = path[Math.min(j, path.length - 1)];
      const desired = Math.atan2(target[0] - state.x, target[1] - state.z);
      const error = Math.atan2(Math.sin(desired - state.yaw), Math.cos(desired - state.yaw));
      const input = {
        throttle: Math.abs(state.speed) < 30 ? 1 : 0,
        brake: Math.abs(state.speed) > 33 ? 1 : 0,
        steer: Math.max(-1, Math.min(1, error * 3)),
      };
      kart.step(0.002, input);
      const after = kart.state;
      const nearTower = after.z < -550 && after.z > -610;
      if (nearTower && (i % 200 === 0 || i === 0)) {
        const ground = collision.groundHeight(after.x, after.y, after.z);
        const sweep = collision.sweepGround(after.x, after.y + 3, after.z, after.x, after.y - 8, after.z);
        const wall = collision.queryWall(after.x, after.y, after.z, after.yaw, 0.72, 1.2);
        console.log(name, i, {
          x: +after.x.toFixed(3),
          y: +after.y.toFixed(3),
          z: +after.z.toFixed(3),
          speed: +after.speed.toFixed(2),
          ground: ground === null ? null : +ground.toFixed(3),
          sweep: sweep === null ? null : +sweep.y.toFixed(3),
          wall: wall ? { nX: +wall.normalX.toFixed(3), nZ: +wall.normalZ.toFixed(3), depth: +wall.depth.toFixed(3) } : null,
          collisions: after.collisionCount,
        });
      }
      if (after.collisionCount > 6) {
        failure = `collisions ${after.collisionCount}`;
        break;
      }
      if (after.y < -5) {
        failure = "fell";
        break;
      }
      if (Math.abs(after.speed) < 0.01 && i > 1000) {
        failure = "stopped";
        break;
      }
    }
    console.log(name, "failure", failure, {
      x: kart.state.x,
      y: kart.state.y,
      z: kart.state.z,
      speed: kart.state.speed,
      collisions: kart.state.collisionCount,
    });
  }
});
