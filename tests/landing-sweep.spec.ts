import { expect, test } from "playwright/test";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { TrackCollision } from "../src/game/track-collision";
import { trackSurface } from "../src/game/track-surface";
import { KartVehicle } from "../src/game/vehicle";
import { loadTrack } from "./support/drift-course";

function gapWithUphillLanding() {
  const positions: number[] = [];
  function deck(startZ: number, startY: number, endZ: number, endY: number) {
    const a = [-5, startY, startZ], b = [-5, endY, endZ];
    const c = [5, endY, endZ], d = [5, startY, startZ];
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  deck(-20, -2, 0, 0);
  deck(3, -0.4, 9, 2.6);
  deck(9, 2.6, 160, 2.6);
  const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ name: "road" }));
  const scene = new Group();
  scene.add(mesh);
  const parser = { associations: new Map([[mesh, { meshes: 0 }]]) };
  return new TrackCollision({ scene, parser } as unknown as GLTF, "village");
}

test("a 234 km/h kart lands on a rising deck while its world vertical velocity is still positive", () => {
  const collision = gapWithUphillLanding();
  const kart = new KartVehicle({
    speed: 65, position: { x: 0, y: -0.4, z: -4 },
    groundHeightAt: (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
    sweepGround: collision.sweepGround.bind(collision),
  });
  let landed = false, crossedGap = false;
  while (kart.state.z < 8 && kart.state.time < 1) {
    const before = kart.state;
    const s = kart.step(0.002, { throttle: 1 });
    if (s.z > 1 && s.z < 2.5) {
      expect(s.suspension!.grounded).toBe(false);
      crossedGap = true;
    }
    if (!before.suspension!.grounded && s.suspension!.grounded) {
      expect(before.suspension!.verticalSpeed).toBeGreaterThan(0);
      expect(s.z).toBeGreaterThan(3);
      expect(s.z).toBeLessThan(6);
      expect(s.suspension!.heave).toBeLessThan(0);
      landed = true;
    }
    if (s.z >= 3) expect(s.y).toBeGreaterThanOrEqual(-0.4 + (s.z - 3) * 0.5 - 0.001);
  }
  expect([crossedGap, landed]).toEqual([true, true]);
  expect(kart.state.z).toBeGreaterThanOrEqual(8);
});

test("a Town Highway overpass sweep hits the first crossed deck, leaving the road below and gaps open", async () => {
  const { collision } = await loadTrack("village");
  const x = 854.5761, z = -1270.8476;
  const cast = (y0: number, y1: number) => collision.sweepGround(x, y0, z, x, y1, z);
  expect(cast(72, 40)?.y).toBeCloseTo(66.85, 2);
  expect(cast(60, 40)?.y).toBeCloseTo(46.85, 2);
  expect(cast(60, 54)).toBeNull();
  expect(cast(60, 72)).toBeNull();
  const gap = gapWithUphillLanding();
  expect(gap.sweepGround(0, 2, 1, 0, -2, 2)).toBeNull();
});

for (const fixture of [
  { track: "forest", point: 30, speed: 50, maxBelow: 0.10 },
  { track: "ice", point: 808, speed: 50, maxBelow: 0.20 },
]) {
  test(`${fixture.track}: the uphill landing catches a kart travelling across the real road mesh`, async () => {
    const { route, collision } = await loadTrack(fixture.track);
    const p = route.pointAt(fixture.point);
    const [x, heightHint, z] = p.p;
    const y = collision.groundHeight(x, heightHint, z);
    if (y === null) throw new Error("The approach is missing its road mesh");
    const kart = new KartVehicle({
      speed: fixture.speed, position: { x, y, z }, yaw: Math.atan2(p.f[0], p.f[2]),
      groundHeightAt: (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
      wallContactAt: collision.queryWall.bind(collision),
      sweepGround: collision.sweepGround.bind(collision),
      surfaceAt: () => trackSurface(fixture.track),
    });
    let uphillLanding = false;
    let maxBelow = 0;
    for (let step = 0; step < 1250; step++) {
      const before = kart.state.suspension!;
      const state = kart.step(0.002, { throttle: 1 });
      if (!before.grounded && before.verticalSpeed > 0 && state.suspension!.grounded) uphillLanding = true;
      // Query the intended deck independently of the kart's vertical position.
      const near = route.query(state.x, state.z, -1, state.y);
      const road = collision.groundHeight(state.x, near.y, state.z);
      if (road !== null) maxBelow = Math.max(maxBelow, road - state.y);
    }
    expect(uphillLanding).toBe(true);
    expect(maxBelow).toBeLessThan(fixture.maxBelow);
    expect(kart.state.collisionCount).toBe(0);
  });
}
