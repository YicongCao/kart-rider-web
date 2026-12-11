import { readFileSync } from "node:fs";
import { test } from "playwright/test";
import { loadTrackUncached } from "./support/drift-course";
import { KartVehicle } from "../src/game/vehicle";
import index from "../src/game/collision-mesh-ranges.json" with { type: "json" };
import type { CourseCollisionRanges } from "../src/game/track-collision";

test("tmp i01 overlay probe", async () => {
  const base = index.village_I01 as CourseCollisionRanges;
  const supplement: CourseCollisionRanges = {
    ...base,
    36: [
      { first: 0, count: 6, kind: "ground", node: 490, source: "road:점프", overlay: true },
    ],
  };
  const { route, collision } = await loadTrackUncached("village_I01", undefined, supplement);
  console.log("hasOverlay", (collision as unknown as { hasOverlay: boolean }).hasOverlay);
  let overlayFaces = 0, groundFaces = 0, wallFaces = 0;
  for (const column of (collision as any).columns.values()) {
    for (const cell of column.values()) {
      groundFaces += cell.ground.length;
      wallFaces += cell.walls.length;
      overlayFaces += cell.ground.filter((face: any) => face.overlay).length;
    }
  }
  console.log("faceCounts", { overlayFaces, groundFaces, wallFaces });
  for (const z of [-578, -576, -574, -573, -572, -571, -570, -568, -566]) {
    console.log("height", z, {
      atRoad: collision.groundHeight(285.2, 29.9, z, 40),
      atRamp: collision.groundHeight(285.2, 30.4, z, 40),
      atHigh: collision.groundHeight(285.2, 31.5, z, 40),
      sweep: collision.sweepGround(285.2, 40, z, 285.2, 20, z)?.y,
    });
  }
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
    let failure = "";
    let maxS = 0;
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
      let j = hint;
      while (j < path.length - 1 && Math.hypot(path[j][0] - state.x, path[j][1] - state.z) < 10) j++;
      const target = path[Math.min(j, path.length - 1)];
      const desired = Math.atan2(target[0] - state.x, target[1] - state.z);
      const error = Math.atan2(Math.sin(desired - state.yaw), Math.cos(desired - state.yaw));
      kart.step(0.002, {
        throttle: Math.abs(state.speed) < 30 ? 1 : 0,
        brake: Math.abs(state.speed) > 33 ? 1 : 0,
        steer: Math.max(-1, Math.min(1, error * 3)),
      });
      const after = kart.state;
      maxS = Math.max(maxS, route.query(after.x, after.z, hint, after.y).s);
      if (i % 1000 === 0 || (after.z < -520 && after.z > -620 && i % 100 === 0)) {
        console.log(name, i, {
          x: +after.x.toFixed(2), y: +after.y.toFixed(2), z: +after.z.toFixed(2),
          speed: +after.speed.toFixed(2), collisions: after.collisionCount,
          s: +route.query(after.x, after.z, hint, after.y).s.toFixed(1),
          wall: (() => {
            const contact = collision.queryWall(after.x, after.y, after.z, after.yaw, 0.72, 1.2);
            return contact ? { nX: +contact.normalX.toFixed(2), nZ: +contact.normalZ.toFixed(2), depth: +contact.depth.toFixed(2) } : null;
          })(),
        });
      }
      if (after.collisionCount > 6) { failure = "collisions"; break; }
      if (after.y < -5) { failure = "fell"; break; }
      if (Math.abs(after.speed) < 0.01 && i > 1000) { failure = "stopped"; break; }
      if (maxS > 2100 && after.z > -100) { break; }
    }
    console.log(name, "result", { failure, maxS, x: kart.state.x, y: kart.state.y, z: kart.state.z, speed: kart.state.speed, collisions: kart.state.collisionCount });
  }
});
