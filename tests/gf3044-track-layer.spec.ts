import { expect, test } from "playwright/test";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { TrackCollision, type CourseCollisionRanges } from "../src/game/track-collision";
import { loadTrack } from "./support/drift-course";
import { wallDepth } from "./support/gf3044-wall-probes";
import { DEFAULT_TUNING, KartVehicle } from "../src/game/vehicle";

const STEP = 0.65;

function walkSupport(collision: TrackCollision, points: [number, number][], startY: number) {
  let y = startY;
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.05));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const height = collision.groundHeight(
        x0 + (x1 - x0) * t,
        y,
        z0 + (z1 - z0) * t,
        y + STEP,
      );
      if (height !== null) y = height;
    }
  }
  return y;
}

function roadMesh(positions: number[], supplement?: CourseCollisionRanges) {
  const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ name: "road" }));
  const scene = new Group();
  scene.add(mesh);
  const parser = {
    associations: new Map([[mesh, { meshes: 0 }]]),
    json: {
      meshes: [{ extras: { roadRanges: [[0, positions.length / 3]] }, primitives: [{ material: 0 }] }],
      materials: [{ name: "road" }],
    },
  };
  return new TrackCollision({ scene, parser } as unknown as GLTF, "layer-fixture", supplement);
}

function deck(x0: number, x1: number, z0: number, z1: number, y: number) {
  return [
    x0, y, z0, x0, y, z1, x1, y, z1,
    x0, y, z0, x1, y, z1, x1, y, z0,
  ];
}

test("the Jurassic rail approach selects the top ahead of the frozen right-front wheel", async () => {
  const { collision } = await loadTrack("jurassic_R03");
  expect(collision.groundHeight(946.612423, 52.095576, -260.615179, 52.745576)).toBeCloseTo(52.178219, 5);
  expect(collision.groundHeight(946.300530, 52.110679, -260.812630, 52.760679)).toBeCloseTo(52.215274, 5);
});

test("the Jurassic entrance carries the kart over the authored approach without removing the preceding wall", async () => {
  const { collision } = await loadTrack("jurassic_R03");
  const x = 887.5991386361;
  const z = -233.8130126847;
  expect(collision.groundHeight(x, 51.8414, z, 52.4914)).toBeCloseTo(51.65988045, 5);
  expect(collision.sweepGround(x, 52.4914, z, x, 51, z)?.y).toBeCloseTo(51.65988045, 5);
  expect(collision.sweepGround(x, 51, z, x, 52.4914, z)).toBeNull();

  const yaw = 1.9576;
  const { collisionCenterForward, vehicleHalfWidth, vehicleHalfLength } = DEFAULT_TUNING;
  const wall = collision.queryWall(
    879.7 + Math.sin(yaw) * collisionCenterForward,
    51.376,
    -222.79 + Math.cos(yaw) * collisionCenterForward,
    yaw,
    vehicleHalfWidth,
    vehicleHalfLength,
  );
  expect(wall?.depth).toBeGreaterThan(0);
  expect(wall?.normalX).toBeCloseTo(-0.8928902, 5);
  expect(wall?.normalZ).toBeCloseTo(-0.4502744, 5);

  expect(collision.queryWall(1035.7488, 50.2, -610, 0, vehicleHalfWidth, vehicleHalfLength))
    .toBeNull();
});

test("a one-sided deck carries traffic above and below while the neighboring wall stays solid", () => {
  const lower = deck(-4, 4, -5, 5, 0.5);
  const upper = deck(-2, 2, -5, 5, 4);
  const underside = deck(-2, 2, -5, 5, 3.8);
  const reversed = [0, 2, 1, 3, 5, 4].flatMap(index => underside.slice(index * 3, index * 3 + 3));
  const wall = [2, 0, -5, 2, 0, 5, 2, 6, 5, 2, 0, -5, 2, 6, 5, 2, 6, -5];
  const positions = [...lower, ...upper, ...reversed, ...wall];
  const collision = roadMesh(positions, {
    0: [{ first: 12, count: 6, kind: "excludeGround", node: 1, source: "fixture" }],
  });

  expect(collision.groundHeight(0, 3.8, 0, 4.45)).toBe(4);
  expect(collision.groundHeight(0, 2.4, 0, 3.9)).toBe(0.5);
  expect(collision.sweepGround(0, 5, 0, 0, 2, 0)?.y).toBe(4);
  expect(collision.sweepGround(0, 2, 0, 0, 4.5, 0)).toBeNull();
  expect(collision.sweepGround(0, 3.9, 0, 0, 0, 0)?.y).toBe(0.5);
  for (const y of [0.5, 4]) {
    const kart = new KartVehicle({
      position: { x: 0, y, z: -2 },
      speed: 7,
      groundHeightAt: (x, z, _progress, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
      wallContactAt: collision.queryWall.bind(collision),
      sweepGround: collision.sweepGround.bind(collision),
    });
    for (let frame = 0; frame < 4; frame++) kart.step(.1, { throttle: 1 });
    const state = kart.state;
    expect(state.z).toBeGreaterThan(0);
    expect(state.y).toBeCloseTo(y, 5);
    expect(state.collisionCount).toBe(0);
    expect(wallDepth(collision, 1.8, y, 0, 0)).toBeGreaterThan(0);
  }
  expect(roadMesh(positions).groundHeight(0, 3.8, 0, 4.45)).toBeCloseTo(3.8, 5);
});

test("the windmill approach climbs the authored ramp onto the wooden platform", async () => {
  const { collision } = await loadTrack("village_I01");
  // P3563 bell_lap2 native line through the windmill. The ramp crosses the
  // F_road00 deck at x≈470.4, z≈−774.5 and descends after x≈437.
  const line: [number, number][] = [
    [474.664, -768.900], [473.861, -770.024], [472.643, -771.674],
    [471.318, -773.391], [470.415, -774.525], [469.455, -775.699],
    [468.469, -776.877], [467.483, -778.026], [466.504, -779.143],
    [465.530, -780.230], [464.560, -781.287], [463.570, -782.335],
    [462.598, -783.329], [461.604, -784.310], [460.650, -785.223],
    [459.645, -786.148], [458.590, -787.078], [457.486, -788.012],
    [456.303, -788.968], [455.068, -789.927], [453.852, -790.843],
    [452.615, -791.760], [451.412, -792.639], [450.248, -793.477],
    [449.092, -794.293], [447.939, -795.091], [446.810, -795.851],
    [445.628, -796.617], [444.493, -797.328], [443.336, -798.034],
    [442.192, -798.715], [440.954, -799.428], [439.726, -800.114],
    [438.399, -800.830], [437.086, -801.514], [435.678, -802.225],
    [434.320, -802.889], [432.932, -803.548], [431.587, -804.167],
    [430.205, -804.788],
  ];
  expect(collision.groundHeight(459.510, 18.226, -784.937, 18.226 + STEP))
    .toBeCloseTo(18.2256, 3);
  expect(walkSupport(collision, line, 17.1241)).toBeCloseTo(17.3047, 2);
  // Without the ramp seam, a wheel pushed under the platform stays on the
  // lower road instead of teleporting up through the floor.
  expect(collision.groundHeight(459.510, 17.1241, -784.937, 17.1241 + STEP))
    .toBeCloseTo(17.1241, 3);
});

test("the red-white jump ramp carries the kart and its takeoff skirt is not a wall", async () => {
  const { collision } = await loadTrack("village_I01");
  const line: [number, number][] = [
    [274.164, -599.979], [274.023, -593.661], [273.833, -583.092],
    [273.740, -580.691], [273.611, -578.092], [273.430, -575.238],
    [273.314, -573.547], [273.179, -571.670], [273.039, -569.765],
    [272.908, -567.966], [272.787, -566.268], [272.714, -565.247],
  ];
  expect(walkSupport(collision, line, 24.141)).toBeGreaterThan(32.7);
  const x = 276.82636, z = -565.94347;
  expect(collision.groundHeight(x, 32.5686, z, 32.5686 + STEP)).toBeCloseTo(32.5686, 3);
  expect(collision.groundHeight(x, 31.36148, z, 31.36148 + STEP)).toBeCloseTo(31.3615, 3);
  // On the ramp the +Z skirt (Road12+@s0, source surface="점프") is the
  // takeoff edge. From the road underneath it is still a 1.47 m face.
  expect(wallDepth(collision, x, 32.62, -565.7, 0.0067)).toBeNull();
  expect(wallDepth(collision, x, 31.42, -565.7, 0.0067)).toBeGreaterThan(0);
});

test("the red-white lip is crossable above the ramp at low and race speeds", async () => {
  const { collision } = await loadTrack("village_I01");
  for (const speed of [7, 12, 15]) {
    const kart = new KartVehicle({
      position: { x: 272.8, y: 32.53, z: -566.1 },
      yaw: 0.0067,
      speed,
      groundHeightAt: (x, z, _progress, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
      wallContactAt: collision.queryWall.bind(collision),
      sweepGround: collision.sweepGround.bind(collision),
    });
    let crossed = false;
    let maxSpeed = 0;
    for (let step = 0; step < 2000; step++) {
      const state = kart.step(.002, { throttle: 1 });
      maxSpeed = Math.max(maxSpeed, Math.hypot(state.speed, state.lateralSpeed));
      for (const value of [state.x, state.y, state.z, state.speed, state.lateralSpeed, state.yaw]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      if (state.z > -563) {
        crossed = true;
        break;
      }
    }
    expect(crossed).toBe(true);
    expect(kart.state.collisionCount).toBe(0);
    expect(maxSpeed).toBeLessThan(25);
  }
});

test("the red-white skirt still blocks a kart on the road below", async () => {
  const { collision } = await loadTrack("village_I01");
  for (const speed of [7, 12]) {
    const kart = new KartVehicle({
      position: { x: 272.8, y: 31.36, z: -566.1 },
      yaw: 0.0067,
      speed,
      groundHeightAt: (x, z, _progress, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
      wallContactAt: collision.queryWall.bind(collision),
      sweepGround: collision.sweepGround.bind(collision),
    });
    for (let step = 0; step < 500; step++) kart.step(.002, { throttle: 1 });
    expect(kart.state.z).toBeLessThan(-565.5);
    expect(kart.state.collisionCount).toBeGreaterThan(0);
  }
});

test("a slowly approaching kart stays on the red-white ramp from its foot to takeoff", async () => {
  const { collision } = await loadTrack("village_I01");
  const x = 285.5;
  const z = -584;
  const y = collision.groundHeight(x, 27.55, z)!;
  const kart = new KartVehicle({
    position: { x, y, z },
    yaw: 0.0067,
    speed: 7,
    groundHeightAt: (sampleX, sampleZ, _progress, hint, ceiling) =>
      collision.groundHeight(sampleX, hint, sampleZ, ceiling),
    wallContactAt: collision.queryWall.bind(collision),
    sweepGround: collision.sweepGround.bind(collision),
  });
  let crossed = false;
  for (let step = 0; step < 3000; step++) {
    const { speed } = kart.state;
    const state = kart.step(0.002, { throttle: Number(speed < 7), brake: Number(speed > 8) });
    if (state.z <= -564.6) continue;
    crossed = true;
    expect(state.y).toBeGreaterThan(32.6);
    break;
  }
  expect(crossed).toBe(true);
  expect(kart.state.collisionCount).toBe(0);
});

test("the road-edge ad_fence_b guardrail still blocks after the lip rule", async () => {
  const { collision } = await loadTrack("village_I01");
  for (const x of [267.6, 268.0]) {
    expect(wallDepth(collision, x, 14.45, -669.8, 0.0068)).toBeGreaterThan(0);
  }
});

test("the far wall below the red-white jump remains solid", async () => {
  const { collision } = await loadTrack("village_I01");
  const wall = collision.queryWall(285.3, 13.293, -539.1, 0, 0.65, 1.1);
  expect(wall?.normalZ).toBeLessThan(-0.99);
  expect(wall?.depth).toBeGreaterThan(0);
});

test("a low curb without a ramp edge is never treated as a takeoff skirt", () => {
  const collision = roadMesh([
    -3, 0, 0.75, 3, 0, 0.75, 3, 0.4, 0.75,
    -3, 0, 0.75, 3, 0.4, 0.75, -3, 0.4, 0.75,
    ...deck(-3, 3, 0.75, 1.4, 0.4),
  ]);
  expect(collision.queryWall(0, 0, 0, 0, 0.5, 0.9)).not.toBeNull();
});

test("a ramp skirt is ignored only after the wheels reach its support plane", () => {
  const collision = roadMesh([
    -3, 0, 0.75, 3, 0, 0.75, 3, 0.4, 0.75,
    -3, 0, 0.75, 3, 0.4, 0.75, -3, 0.4, 0.75,
    -3, 0.4, 0.75, 3, 0.4, 0.75, 3, 0, -0.5,
    -3, 0.4, 0.75, 3, 0, -0.5, -3, 0, -0.5,
  ]);
  expect(collision.queryWall(0, -0.9, 0, 0, 0.5, 0.9)).not.toBeNull();
  expect(collision.queryWall(0, 0.2, 0, 0, 0.5, 0.9)).toBeNull();
});

test("a subdivided ramp keeps the same support plane", () => {
  for (const segments of [1, 2, 8, 32]) {
    const positions = deck(-3, 3, -2, 2, 0.11);
    for (let i = 0; i < segments; i++) {
      const z0 = -1 + (2 * i) / segments;
      const z1 = -1 + (2 * (i + 1)) / segments;
      const y0 = ((z0 + 1) / 2) * 0.4;
      const y1 = ((z1 + 1) / 2) * 0.4;
      positions.push(
        -3, y0, z0, -3, y1, z1, 3, y1, z1,
        -3, y0, z0, 3, y1, z1, 3, y0, z0,
      );
    }
    const collision = roadMesh(positions);
    let height = 0.11;
    for (let step = 0; step <= 84; step++) {
      const z = -0.4 + step / 64;
      height = collision.groundHeight(0, height, z, height + STEP) ?? Number.NaN;
      expect(height).toBeCloseTo((z + 1) * 0.2, 4);
    }
  }
});

test("a flat seam and a lower parallel deck do not pull the wheel upward", () => {
  const flatSeam = roadMesh([...deck(-3, 3, -3, 3, 0), ...deck(-3, 3, -3, 3, 0.06)]);
  expect(flatSeam.groundHeight(0, 0, 0, STEP)).toBeCloseTo(0, 5);
  const parallelDecks = roadMesh([...deck(-3, 3, -3, 3, 0), ...deck(-3, 3, -3, 3, 0.5)]);
  expect(parallelDecks.groundHeight(0, 0, 0, STEP)).toBeCloseTo(0, 5);
  expect(parallelDecks.groundHeight(0, 0.5, 0, 0.5 + STEP)).toBeCloseTo(0.5, 5);
});

for (const track of ["village_I01", "village_I08"]) {
  test(`${track} crosses the windmill deck and returns to the descending road`, async () => {
    const { collision } = await loadTrack(track);
    const start = { x: 479.1129, y: 17.124073, z: -766.2724 };
    const target = { x: 445.1372, z: -794.6194 };
    for (const speed of [12, 22]) {
      const kart = new KartVehicle({
        position: start,
        yaw: Math.atan2(target.x - start.x, target.z - start.z),
        speed,
        groundHeightAt: (x, z, _progress, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
        wallContactAt: collision.queryWall.bind(collision),
        sweepGround: collision.sweepGround.bind(collision),
      });
      let peak = kart.state.y;
      let onPlatform = false;
      for (let step = 0; step < 2500 && kart.state.z > -808; step++) {
        const state = kart.step(0.002, { throttle: 1 });
        peak = Math.max(peak, state.y);
        expect(Number.isFinite(state.worldSpeed)).toBe(true);
        expect(state.worldSpeed).toBeLessThan(60);
        if (state.y >= 18.2 && state.suspension?.grounded &&
            state.suspension.frontContact > 0.5 && state.suspension.rearContact > 0.5) onPlatform = true;
      }
      expect(kart.state.z).toBeLessThanOrEqual(-808);
      expect(onPlatform).toBe(true);
      expect(peak).toBeLessThan(18.4);
      expect(kart.state.y).toBeCloseTo(17.1241, 1);
      expect(kart.state.collisionCount).toBe(0);
      expect(kart.state.suspension?.grounded).toBe(true);
    }
  });
}

test("overpass decks keep their own layer under a bounded step ceiling", async () => {
  const { collision } = await loadTrack("village");
  const x = 854.5761, z = -1270.8476;
  expect(collision.groundHeight(x, 46.85, z, 46.85 + STEP)).toBeCloseTo(46.85, 1);
  expect(collision.groundHeight(x, 66.85, z, 66.85 + STEP)).toBeCloseTo(66.85, 1);
});

test("a downward-facing bridge underside is never reached from below", () => {
  const positions = [
    -5, 10, -5, 5, 10, -5, 5, 10, 5,
    -5, 10, -5, 5, 10, 5, -5, 10, 5,
    // Reverse winding: plane at 10.4 with its back side toward the kart.
    -5, 10.4, -5, 5, 10.4, 5, -5, 10.4, 5,
  ];
  const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3));
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ name: "road" }));
  const scene = new Group();
  scene.add(mesh);
  const parser = { associations: new Map([[mesh, { meshes: 0 }]]) };
  const collision = new TrackCollision({ scene, parser } as unknown as GLTF, "village");
  expect(collision.groundHeight(0, 10, 0, 10 + STEP)).toBeCloseTo(10, 4);
});
