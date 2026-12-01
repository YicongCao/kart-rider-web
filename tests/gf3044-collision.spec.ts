import { expect, test } from "playwright/test";
import { loadTrack, loadTrackUncached } from "./support/drift-course";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { TrackCollision, type CourseCollisionRanges } from "../src/game/track-collision";
import index from "../src/game/collision-mesh-ranges.json" with { type: "json" };
import { KartVehicle } from "../src/game/vehicle";

import { probes, wallDepth, withoutNode } from "./support/gf3044-wall-probes";

for (const [name, track, node, x, y, z, yaw, solid] of probes) {
  test(`GF3044-COL-${name} checks #${node} at wheel height`, async () => {
    const full = await loadTrack(track);
    const depth = wallDepth(full.collision, x, y, z, yaw);
    if (solid) {
      expect(depth).toBeGreaterThan(0);
      const control = await loadTrackUncached(track, undefined, withoutNode(track, node));
      expect(wallDepth(control.collision, x, y, z, yaw)).toBeNull();
    } else {
      expect(depth).toBeNull();
    }
  });
}

test("a reset-tagged triangle inside RoadObj01 cannot support a landing", async () => {
  const { collision } = await loadTrack("village_I01");
  // Mesh 10, first index 216, source #552 (tilegrass_128_03, road.surface=리셋).
  expect(collision.groundHeight(313.5, 14.24, -309.11)).toBeNull();
  expect(collision.sweepGround(313.5, 14.3, -309.11, 313.5, 14.18, -309.11)).toBeNull();
});

test("brodi reset #2390 suppresses a partially overlapping road from #1076", async () => {
  const { collision } = await loadTrack("brodi_I01");
  const [x, y, z] = [363.7443, 64.9610, -551.7982];
  expect(collision.groundHeight(x, y, z)).toBeNull();
  expect(collision.sweepGround(x, y + .2, z, x, y - .2, z)).toBeNull();
  const control = await loadTrackUncached("brodi_I01", undefined, withoutNode("brodi_I01", 2390));
  expect(control.collision.groundHeight(x, y, z)).toBeCloseTo(y, 4);
  expect(control.collision.sweepGround(x, y + .2, z, x, y - .2, z)?.y).toBeCloseTo(y, 4);
});

test("010 the projected menu grid supports an idle kart through the recovery interval", async () => {
  const { route, collision } = await loadTrack("castle_I02");
  const [x, hint, z] = route.pointAt(0).p;
  const height = collision.groundHeight(x, hint, z);
  expect(height).toBeCloseTo(30.557, 2);
  const kart = new KartVehicle({ position: { x, y: height!, z },
    groundHeightAt: (px, pz, _s, py, ceiling) => collision.groundHeight(px, py, pz, ceiling),
    sweepGround: collision.sweepGround.bind(collision) });
  for (let step = 0; step < 750; step++) kart.step(.002, {});
  expect(kart.state.suspension?.grounded).toBe(true);
  expect(kart.state.y).toBeCloseTo(height!, 2);
});

// Reset and deck have different vertices. The sweep first visits the deck in
// a different grid cell from its eventual intersection with the reset mask.
test("a reset masks only its own footprint on the coplanar deck", () => {
  const scene = new Group();
  const associations = new Map();
  const meshes = [];
  for (const [id, [x, y, z, size]] of [[0,0,0,24], [8,0,2,4], [0,1,0,24]].entries()) {
    const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(
      [x,y,z, x+size,y,z, x,y,z+size], 3));
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    associations.set(mesh, { meshes: id });
    scene.add(mesh);
    meshes.push({ primitives: [{ material: 0 }], extras: { roadRanges: [[0, 3]] } });
  }
  const parser = { associations, json: { meshes, materials: [{}] } };
  const collision = new TrackCollision({ scene, parser } as unknown as GLTF, "stacked", {
    1: [{ first: 0, count: 3, kind: "reset", node: 2, source: "road:2" }],
  });
  expect(collision.groundHeight(9, 0, 3, .5)).toBeNull();
  expect(collision.sweepGround(2, .5, 3, 16, -.5, 3)).toBeNull();
  expect(collision.groundHeight(13, 0, 3)).toBe(0);
  expect(collision.sweepGround(13, .5, 3, 13, -.5, 3)?.y).toBe(0);
  expect(collision.groundHeight(9, 1, 3)).toBe(1);
  expect(collision.sweepGround(9, 2, 3, 9, -1, 3)?.y).toBe(1);
});

test("malformed supplemental ranges and MASK polygons fail during construction", async () => {
  const masked = { first: 270, count: 3, kind: "wall" as const, node: 656, source: "COL-006" };
  const valid = [0, 0, 1, 0, 0, 1];
  const badRows: CourseCollisionRanges[string][] = [
    [masked], [{ ...masked, clips: [] }], [{ ...masked, count: 6, clips: [valid] }],
    ...[[0,0,1], [0,0,1,0,.8,.3], [0,0,-.1,0,0,1], [0,0,NaN,0,0,1]].map(poly => [{ ...masked, clips: [poly] }]),
  ];
  const reset = { ...masked, kind: "reset" as const };
  badRows.push([reset, reset], [{ ...reset, first: 276 }, reset], [{ ...reset, first: -3 }],
    [{ ...reset, first: 1 }], [{ ...reset, count: 0 }], [{ ...reset, count: 4 }],
    [{ ...reset, first: 999999 }, reset], [{ ...reset, clips: [valid] }]);
  for (const rows of badRows) {
    await expect(loadTrackUncached("moonhill_I02", undefined, { 2: rows })).rejects.toThrow(/collision|MASK/);
  }
});


test("every supplement key must match a scene mesh with nonempty validated rows", async () => {
  const { "2": trees, ...others } = index.moonhill_I02 as CourseCollisionRanges;
  const invalid: [string, CourseCollisionRanges[string]][] = [["99999", trees], ["2", []], ["02", trees]];
  for (const [key, rows] of invalid) {
    await expect(loadTrackUncached("moonhill_I02", undefined, { ...others, [key]: rows }))
      .rejects.toThrow(`moonhill_I02/${key}`);
  }
});

test("MASK clips reject concave, self-crossing and degenerate boundaries", async () => {
  // The U leaves (B=.23,C=.30) in its open notch. Its signed area is positive.
  const uShape = [.05,.05, .45,.05, .45,.45, .32,.45, .32,.16, .15,.16, .15,.45, .05,.45];
  // A five-point star can have consistently positive *local* turns.
  const star = [0,2,4,1,3].flatMap(i => [
    .25 + .2*Math.cos(i*2*Math.PI/5), .25 + .2*Math.sin(i*2*Math.PI/5),
  ]);
  for (const polygon of [uShape, star, [0,0,.25,0,.5,0,0,.5], [0,0,.5,0,.5,0,0,.5]]) {
    const row = { first: 270, count: 3, kind: "wall" as const, node: 656, source: "COL-006", clips: [polygon] };
    await expect(loadTrackUncached("moonhill_I02", undefined, { 2: [row] }))
      .rejects.toThrow("Invalid MASK polygon boundary moonhill_I02/2/270");
  }
});

test("all published supplements construct against their actual scene meshes", async () => {
  test.setTimeout(120_000);
  const courses = Object.entries(index as Record<string, CourseCollisionRanges>);
  expect(courses).toHaveLength(142);
  let polygons = 0;
  for (const [track, meshes] of courses) {
    await loadTrackUncached(track);
    for (const rows of Object.values(meshes)) {
      for (const row of rows) polygons += row.clips?.length ?? 0;
    }
  }
  expect(polygons).toBe(868);
});
