import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshBasicMaterial } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Route } from "../../../src/game/route";
import { TrackCollision } from "../../../src/game/track-collision";
import { trackSurface } from "../../../src/game/track-surface";
import { DEFAULT_TUNING, KartVehicle } from "../../../src/game/vehicle";
import type { RouteData, RoutePoint, RouteSample } from "../../../src/types";

const track = process.argv[2] ?? "village_I01";
const outFile = process.argv[3] ?? `/tmp/${track}-drive.json`;
const CRUISE_SPEED = Number(process.argv[4] ?? 45);
const DRIVER_TIMESTEP = 0.01;
const BRAKE_DECEL = DEFAULT_TUNING.gripBrake / DEFAULT_TUNING.mass;
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const route = new Route(JSON.parse(readFileSync(resolve(`public/assets/tracks/${track}/route.json`), "utf8")) as RouteData);
const binary = readFileSync(resolve(`public/assets/tracks/${track}/track.bin`));
const loader = new GLTFLoader().register(parser => ({
  name: "local",
  loadBufferView: async (index: number) => {
    const view = parser.json.bufferViews[index];
    const start = view.byteOffset ?? 0;
    return Uint8Array.from(binary.subarray(start, start + view.byteLength)).buffer;
  },
  loadMaterial: async (index: number) => new MeshBasicMaterial({ name: parser.json.materials[index].name }),
}));
const collision = new TrackCollision(await loader.parseAsync(readFileSync(resolve(`public/assets/tracks/${track}/track.gltf`), "utf8"), ""), track);
const start = route.points[0];
const startHeight = collision.groundHeight(start.p[0], start.p[1], start.p[2]) ?? start.p[1];
const sampler = {
  length: route.length,
  nearest: (x: number, z: number, hint = -1, height?: number) => {
    const sample = route.query(x, z, hint, height);
    return { x: sample.x, y: sample.y, z: sample.z, tangentX: sample.forward[0], tangentZ: sample.forward[2], rightX: sample.right[0], rightZ: sample.right[2], progress: sample.s, lateral: sample.lateral, segment: sample.index };
  },
};
const kart = new KartVehicle({
  position: { x: start.p[0], y: startHeight, z: start.p[2] }, yaw: route.startYaw(), speed: 0, route: sampler,
  sweepGround: collision.sweepGround.bind(collision), wallContactAt: collision.queryWall.bind(collision),
  groundHeightAt: (x, z, _p, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
  surfaceAt: () => trackSurface(track),
});
function pointAhead(points: RoutePoint[], length: number, index: number, metres: number) {
  let next = index, distance = 0;
  while (distance < metres) {
    const current = points[next % points.length], following = points[(next + 1) % points.length];
    distance += (following.s - current.s + length) % length; next += 1;
  }
  return points[next % points.length];
}
function curvatureAhead(points: RoutePoint[], length: number, index: number, metres: number) {
  let next = index, distance = 0, curvature = 0;
  while (distance < metres) {
    curvature = Math.max(curvature, Math.abs(points[next % points.length].curvature));
    const current = points[next % points.length], following = points[(next + 1) % points.length];
    distance += (following.s - current.s + length) % length; next += 1;
  }
  return curvature;
}
const cornerSpeedSquared = (curvature: number) => 120 / Math.max(0.02, Math.abs(curvature));
function targetSpeed(route: Route, sample: RouteSample, lookahead: number) {
  const curvature = curvatureAhead(route.points, route.length, sample.segment, lookahead);
  const routeYaw = Math.atan2(sample.forward[0], sample.forward[2]);
  const future = pointAhead(route.points, route.length, sample.segment, 30);
  const futureYaw = Math.atan2(future.f[0], future.f[2]);
  const bend = Math.abs(wrapAngle(futureYaw - routeYaw));
  return Math.min(CRUISE_SPEED, Math.max(6, CRUISE_SPEED - 28 * bend), Math.sqrt(cornerSpeedSquared(curvature)));
}

let hint = 0, airSeconds = 0, maxAirSeconds = 0, maxClearance = 0, anomalies: any[] = [], samples: any[] = [], lastReport = -1;
let firstAir: any = null, worst: any = null;
for (let frame = 0; frame < 40_000; frame++) {
  const state = kart.state;
  const sample = route.query(state.x, state.z, hint, state.y); hint = sample.index;
  const speed = Math.hypot(state.speed, state.lateralSpeed);
  const lookahead = Math.min(22, 7 + speed * 0.55);
  const point = pointAhead(route.points, route.length, sample.segment, lookahead);
  const desiredYaw = Math.atan2(point.p[0] - state.x, point.p[2] - state.z);
  const error = wrapAngle(desiredYaw - state.yaw);
  const steer = Math.max(-1, Math.min(1, error * 2.4));
  const target = targetSpeed(route, sample, 25);
  const throttle = speed < target ? 1 : 0, brake = speed > target + 2 ? 1 : 0;
  const next = kart.step(DRIVER_TIMESTEP, { throttle, brake, steer });
  const ride = next.suspension!;
  const deck = collision.groundHeight(next.x, next.y + 0.3, next.z, next.y + 4);
  const clearance = deck === null ? null : next.y - deck;
  if (!ride.grounded) airSeconds += DRIVER_TIMESTEP; else airSeconds = 0;
  maxAirSeconds = Math.max(maxAirSeconds, airSeconds);
  if (clearance !== null) maxClearance = Math.max(maxClearance, clearance);
  const anomaly = !ride.grounded && airSeconds > 0.35 || clearance !== null && clearance > 2 || next.y < -5;
  if (anomaly && anomalies.length < 200) {
    anomalies.push({ frame, t: +next.time.toFixed(2), s: +sample.s.toFixed(2), x: +next.x.toFixed(2), y: +next.y.toFixed(2), z: +next.z.toFixed(2), speed: +speed.toFixed(1), grounded: ride.grounded, surfaceHeight: ride.surfaceHeight === null ? null : +ride.surfaceHeight.toFixed(2), clearance: clearance === null ? null : +clearance.toFixed(2), airSeconds: +airSeconds.toFixed(2), collisions: next.collisionCount, lap: next.lap });
    if (!firstAir) firstAir = anomalies.at(-1);
    if (!worst || (clearance ?? 0) > (worst.clearance ?? 0)) worst = anomalies.at(-1);
  }
  if (sample.s - lastReport >= 20 || Math.abs(sample.s - lastReport) > route.length - 20) {
    lastReport = sample.s;
    samples.push({ t: +next.time.toFixed(1), s: +sample.s.toFixed(1), x: +next.x.toFixed(1), y: +next.y.toFixed(2), z: +next.z.toFixed(1), speed: +speed.toFixed(1), grounded: ride.grounded, deck: deck === null ? null : +deck.toFixed(2), clearance: clearance === null ? null : +clearance.toFixed(2), collisions: next.collisionCount, lap: next.lap });
  }
  if (next.lap >= 1) { console.log(JSON.stringify({ track, lapTime: next.time, samples: samples.length, firstAir, worst, anomalyCount: anomalies.length })); break; }
  if (frame === 39_999) console.log(JSON.stringify({ track, timeout: true, s: sample.s, state: { x: kart.state.x, y: kart.state.y, z: kart.state.z, speed: kart.state.speed, lateralSpeed: kart.state.lateralSpeed, yaw: kart.state.yaw, grounded: kart.state.suspension?.grounded, surfaceHeight: kart.state.suspension?.surfaceHeight, collisions: kart.state.collisionCount, lap: kart.state.lap }, firstAir, worst, anomalyCount: anomalies.length }));
}
writeFileSync(outFile, JSON.stringify({ track, samples, anomalies }, null, 1));
console.log("out", outFile, "anomalies", anomalies.length);
