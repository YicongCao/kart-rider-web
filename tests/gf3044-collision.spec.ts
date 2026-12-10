import { expect, test } from "playwright/test";
import { loadTrack, loadTrackUncached } from "./support/drift-course";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial } from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { TrackCollision, type CourseCollisionRanges } from "../src/game/track-collision";
import index from "../src/game/collision-mesh-ranges.json" with { type: "json" };
import wideClips from "./fixtures/gf3044-wide-uv-clip.json" with { type: "json" };
import foldedClips from "./fixtures/gf3044-folded-clip.json" with { type: "json" };
import opaqueClips from "./fixtures/gf3044-opaque-9x9-clips.json" with { type: "json" };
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

test("011 the canal bridge supports the car from its entrance to the far road", async () => {
  const { collision } = await loadTrack("village_I04");
  const control = (await loadTrackUncached("village_I04", undefined, withoutNode("village_I04", 148))).collision;
  const z = -481.0595;
  for (const [x, hint] of [[205.4, 17.5], [229.3, 19.1], [253.3, 18.6], [265.2, 16.9]]) {
    const deck = collision.groundHeight(x, hint, z);
    expect(deck).toBeGreaterThan(15.84);
    expect(collision.sweepGround(x, 25, z, x, 15.84, z)?.y).toBeCloseTo(deck!, 5);
    expect(control.groundHeight(x, hint, z)).toBeNull();
    expect(collision.sweepGround(x, 15.75, z, x, 7, z)).toBeNull();
  }
  const kart = new KartVehicle({
    position: { x: 185, y: 15.8463, z },
    yaw: Math.PI / 2,
    speed: 22,
    groundHeightAt: (x, z, _progress, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
    wallContactAt: collision.queryWall.bind(collision),
    sweepGround: collision.sweepGround.bind(collision),
  });
  let peak = kart.state.y;
  let bottom = peak;
  for (let step = 0; step < 3000 && kart.state.x < 282; step++) {
    kart.step(.002, { throttle: 1 });
    peak = Math.max(peak, kart.state.y);
    bottom = Math.min(bottom, kart.state.y);
  }
  expect(kart.state.x).toBeGreaterThanOrEqual(282);
  expect(peak).toBeGreaterThan(18.8);
  expect(bottom).toBeGreaterThan(15);
  expect(kart.state.suspension?.grounded).toBe(true);
  expect(kart.state.collisionCount).toBe(0);
});

test("the Jurassic bridge climbs from the lower approach onto the upper deck", async () => {
  const { collision } = await loadTrack("jurassic_R03");
  const noRamp = (await loadTrackUncached("jurassic_R03", undefined, withoutNode("jurassic_R03", 5372))).collision;
  const noConnector = (await loadTrackUncached("jurassic_R03", undefined, withoutNode("jurassic_R03", 5867))).collision;
  const noStreet = (await loadTrackUncached("jurassic_R03", undefined, withoutNode("jurassic_R03", 1776))).collision;
  expect(collision.groundHeight(281.6079, 43.31, -772.3103)).toBeCloseTo(44.3045, 3);
  expect(noRamp.groundHeight(281.6079, 43.31, -772.3103)).toBeNull();
  expect(collision.groundHeight(285.6353, 44.43, -761.0584)).toBeCloseTo(44.9924, 3);
  expect(noConnector.groundHeight(285.6353, 44.43, -761.0584)).toBeNull();
  expect(collision.groundHeight(281.6079, 38.5, -772.3103, 39.15)).toBeCloseTo(38.5, 5);
  expect(collision.groundHeight(380, 50, -457.4, 50.65)).toBeCloseTo(50.05, 4);
  expect(noStreet.groundHeight(380, 50, -457.4, 50.65)).toBeNull();
  expect(collision.sweepGround(380, 49, -457.4, 380, 39, -457.4)).toBeNull();
  for (const [x, z] of [[434, -405], [351, -292], [458, -292]]) {
    expect(collision.groundHeight(x, 50, z, 50.65)).toBeCloseTo(50.05, 4);
  }
  expect(collision.groundHeight(562.01, 38.5, -234.56, 39.15)).toBeNull();
  expect(collision.groundHeight(562.01, 50, -234.56)).toBeCloseTo(50, 5);

  const kart = new KartVehicle({
    position: { x: 261.5482, y: 38.5, z: -828.5971 },
    yaw: .352,
    speed: 24,
    groundHeightAt: (x, z, _s, y, ceiling) => collision.groundHeight(x, y, z, ceiling),
    sweepGround: collision.sweepGround.bind(collision),
  });
  for (let step = 0; step < 2400 && kart.state.z < -748; step++) {
    kart.step(.002, { throttle: 1 });
  }
  expect(kart.state.z).toBeGreaterThanOrEqual(-748);
  expect(kart.state.y).toBeGreaterThan(44.9);
  expect(kart.state.suspension?.grounded).toBe(true);
  expect(kart.state.collisionCount).toBe(0);
});

test("014 the finger canal bridge supports the route across its arch", async () => {
  const { route, collision } = await loadTrack("village_I02");
  const control = (await loadTrackUncached("village_I02", undefined, withoutNode("village_I02", 55))).collision;
  const firstMissing = route.points.reduce((best, point) =>
    Math.abs(point.s - 1963.05) < Math.abs(best.s - 1963.05) ? point : best).p;
  expect(firstMissing[0]).toBeCloseTo(119.26, 2);
  expect(firstMissing[2]).toBeCloseTo(-266.15, 1);
  for (const [x, z] of [[119.26, -266.15], [119.26, -280], [119.26, -295]]) {
    const deck = collision.groundHeight(x, 10.08, z);
    expect(deck).not.toBeNull();
    expect(deck!).toBeGreaterThan(8.4);
    expect(collision.sweepGround(x, 20, z, x, 8.4, z)?.y).toBeCloseTo(deck!, 5);
    expect(control.groundHeight(x, 10.08, z)).toBeNull();
  }
  const kart = new KartVehicle({
    position: { x: 119.26, y: 8.578, z: -262 },
    yaw: Math.PI,
    speed: 22,
    groundHeightAt: (x, z, _progress, hint, ceiling) => collision.groundHeight(x, hint, z, ceiling),
    wallContactAt: collision.queryWall.bind(collision),
    sweepGround: collision.sweepGround.bind(collision),
  });
  let peak = kart.state.y;
  let bottom = peak;
  for (let step = 0; step < 4000 && kart.state.z > -300; step++) {
    kart.step(.002, { throttle: 1 });
    peak = Math.max(peak, kart.state.y);
    bottom = Math.min(bottom, kart.state.y);
  }
  expect(kart.state.z).toBeLessThanOrEqual(-300);
  expect(peak).toBeGreaterThan(10.8);
  expect(bottom).toBeGreaterThan(8.4);
  expect(kart.state.suspension?.grounded).toBe(true);
  expect(kart.state.collisionCount).toBe(0);
});

for (const { issue, node, begin, end } of [
  { issue: "012", node: 514, begin: [149.618, -286.852], end: [167.731, -308.174] },
  { issue: "013", node: 518, begin: [534.44, -663.07], end: [551.583, -679.909] },
]) {
  test(`${issue} the ice wall intercepts the audited path before the fall`, async () => {
    const { collision } = await loadTrack("ice_I03");
    const control = (await loadTrackUncached("ice_I03", undefined, withoutNode("ice_I03", node))).collision;
    const dx = end[0] - begin[0];
    const dz = end[1] - begin[1];
    const yaw = Math.atan2(dx, dz);
    const points = Array.from({ length: 101 }, (_, step) => [begin[0] + dx * step / 100, begin[1] + dz * step / 100]);
    const contact = points.find(([x, z]) => wallDepth(collision, x, 20, z, yaw) !== null);
    expect(contact).toBeDefined();
    const [x, z] = contact!;
    expect(collision.groundHeight(x, 20, z)).toBeCloseTo(20, 2);
    expect(wallDepth(control, x, 20, z, yaw)).toBeNull();
    expect(collision.groundHeight(end[0], 20, end[1], 20.2)).toBeNull();
  });
}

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
  const tinyRightTurn = [0,0,.100000001,.100000002,.200000003,.200000005,0,.4];
  for (const polygon of [uShape, star, tinyRightTurn, [0,0,0,.5,.5,0], [0,0,.25,0,.5,0,0,.5], [0,0,.5,0,.5,0,0,.5]]) {
    const row = { first: 270, count: 3, kind: "wall" as const, node: 656, source: "COL-006", clips: [polygon] };
    await expect(loadTrackUncached("moonhill_I02", undefined, { 2: [row] }))
      .rejects.toThrow("Invalid MASK polygon boundary moonhill_I02/2/270");
  }
});

// Use the real loader so each primitive becomes a distinct Three.js Mesh with
// the same glTF mesh index. Only the in-memory buffer transport is substituted.
async function groundMesh(offsets: number[], extras?: unknown) {
  const vertices = offsets.map(x => new Float32Array([x,0,0, x+1,0,0, x,0,1]));
  const document = {
    asset: { version: "2.0" }, extras, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: vertices.length * 36 }],
    bufferViews: offsets.map((_, i) => ({ buffer: 0, byteOffset: i*36, byteLength: 36 })),
    accessors: offsets.map((x, i) => ({ bufferView: i, componentType: 5126, count: 3,
      type: "VEC3", min: [x,0,0], max: [x+1,0,1] })),
    materials: [{}, { alphaMode: "MASK" }],
    meshes: [{ extras: { roadRanges: [[0, 3]] }, primitives: offsets.map((_, i) => ({
      attributes: { POSITION: i }, material: i === offsets.length - 1 ? 1 : 0,
    })) }],
  };
  return new GLTFLoader().register(() => ({ name: "fixtureGeometry",
    loadBufferView: async i => vertices[i].buffer,
  })).parseAsync(JSON.stringify(document), "");
}

const embeddedReset = { first: 0, count: 3, kind: "reset" as const, node: 1, source: "road:1" };

test("glTF root collision extras apply resets and MASK clips", async () => {
  const reset = await groundMesh([0], { gf3044Collision: { 0: [embeddedReset] } });
  const collision = new TrackCollision(reset, "native-deck");
  expect(collision.groundHeight(.2, 0, .2)).toBeNull();
  expect(collision.sweepGround(.2, 1, .2, .2, -1, .2)).toBeNull();

  const ground = { ...embeddedReset, kind: "ground", clips: [[0,0,.5,0,0,.5]] };
  const clipped = await groundMesh([0], { gf3044Collision: { 0: [ground] } });
  const deck = new TrackCollision(clipped, "native-deck");
  expect(deck.groundHeight(.2, 0, .2)).toBe(0);
  expect(deck.groundHeight(.75, 0, .1)).toBeNull();

  delete clipped.parser.json.meshes[0].extras.roadRanges;
  expect(() => new TrackCollision(clipped, "native-deck")).toThrow("赛道缺少碰撞网格 native-deck");
});

test("glTF root collision extras are optional and lower priority than existing inputs", async () => {
  for (const extras of [undefined, null, [], { unrelated: 1 }, { gf3044Collision: {} }]) {
    const gltf = await groundMesh([0], extras);
    expect(new TrackCollision(gltf, "native-deck").groundHeight(.2, 0, .2)).toBe(0);
  }
  const gltf = await groundMesh([0], { gf3044Collision: null });
  expect(new TrackCollision(gltf, "native-deck", {}).groundHeight(.2, 0, .2)).toBe(0);
  expect(() => new TrackCollision(gltf, "village_I01")).toThrow("Unmatched collision mesh village_I01/10");
  expect(() => new TrackCollision(gltf, "village", { 0: [embeddedReset] })).not.toThrow();
});

test("glTF root collision extras reject malformed supplements through the same range checks", async () => {
  const invalid: [unknown, string][] = [
    ...[null, [], "collision", 1, true].map(value => [value, "Invalid collision supplement"] as [unknown, string]),
    [{ 0: [] }, "Invalid collision rows"],
    [{ 0: {} }, "Invalid collision rows"],
    [{ 0: [null] }, "Invalid collision range"],
    [{ 0: [{ first: 0, count: 3 }] }, "Invalid collision range"],
    [{ 0: [{ ...embeddedReset, count: undefined }] }, "Invalid collision range"],
    [{ 0: [{ ...embeddedReset, first: 3 }] }, "Invalid collision range"],
    [{ 0: [{ ...embeddedReset, kind: "trigger" }] }, "Invalid collision range"],
    [{ 0: [{ ...embeddedReset, kind: "ground" }] }, "Missing single-face MASK clips"],
    [{ 0: [{ ...embeddedReset, kind: "ground", clips: [[0,0,0,1,1,0]] }] }, "Invalid MASK polygon boundary"],
    [{ 0: [{ ...embeddedReset, clips: [[0,0,1,0,0,1]] }] }, "Unexpected collision clips"],
    [{ 1: [embeddedReset] }, "Unmatched collision mesh"],
  ];
  for (const [gf3044Collision, message] of invalid) {
    const gltf = await groundMesh([0], { gf3044Collision });
    expect(() => new TrackCollision(gltf, "native-deck")).toThrow(message);
  }
});

test("mesh-only supplements reject multiple primitives before applying any range", async () => {
  const gltf = await groundMesh([0, 4]);
  const baseline = new TrackCollision(gltf, "two-decks");
  for (const x of [.2, 4.2]) expect(baseline.groundHeight(x, 0, .2)).toBe(0);
  const reset = { first: 0, count: 3, kind: "reset" as const, node: 1, source: "road:1" };
  expect(() => new TrackCollision(gltf, "two-decks", { 0: [reset] }))
    .toThrow("requires exactly one primitive two-decks/0");
});

test("MASK constructor consumes the serialized 9x9 clip and exact positive turns", async () => {
  const gltf = await groundMesh([0]);
  const ground = { first: 0, count: 3, kind: "ground" as const, node: 1, source: "fixture" };
  const clipped = new TrackCollision(gltf, "opaque9", { 0: [{ ...ground, clips: opaqueClips }] });
  expect(clipped.groundHeight(.2, 0, .2)).toBe(0);
  expect(clipped.groundHeight(.01, 0, .01)).toBeNull();
  const quad = [0,0,.100000002,.100000001,.200000005,.200000003,0,.4];
  expect(.100000002*.200000003 - .100000001*.200000005).toBe(0);
  const slender = new TrackCollision(gltf, "slender", { 0: [{ ...ground, clips: [quad] }] });
  expect(slender.groundHeight(.05, 0, .2)).toBe(0);
  const recovered = new TrackCollision(gltf, "fold", { 0: [{ ...ground, clips: foldedClips }] });
  expect(recovered.groundHeight(.61, 0, .01)).toBe(0);
  expect(recovered.sweepGround(.61, 1, .01, .61, -1, .01)?.y).toBe(0);
});

test("wide UV clip excludes the below-cutoff probe but supports the opaque interior", async () => {
  const gltf = await groundMesh([0]);
  const row = { first: 0, count: 3, kind: "ground" as const, node: 1, source: "fixture", clips: wideClips };
  const collision = new TrackCollision(gltf, "wide-uv", { 0: [row] });
  const probe = (u: number) => {
    const x = u / 4_500_000, z = .49;
    return [collision.groundHeight(x, 0, z), collision.sweepGround(x, 1, z, x, -1, z)];
  };
  expect(probe(.50399)).toEqual([null, null]);
  expect(probe(.495)).toEqual([0, expect.objectContaining({ y: 0 })]);
});

test("subnormal fan fails explicitly instead of losing ground at its interior", async () => {
  const gltf = await groundMesh([0]);
  const m = Number.MIN_VALUE;
  const row = { first: 0, count: 3, kind: "ground" as const, node: 1, source: "fixture",
    clips: [[0,0,4*m,0,0,4*m]] };
  const probe = (collision: TrackCollision) => [collision.groundHeight(m, 0, m),
    collision.sweepGround(m, 1, m, m, -1, m)?.y];
  expect(probe(new TrackCollision(gltf, "subnormal"))).toEqual([0, 0]);
  expect(() => probe(new TrackCollision(gltf, "subnormal", { 0: [row] })))
    .toThrow("Unqueryable collision clip subnormal/0/0");
});

test("explicit material references must resolve; omission uses the glTF default", async () => {
  const gltf = await groundMesh([0]);
  const json = gltf.parser.json, primitive = json.meshes[0].primitives[0];
  const rows = { 0: [{ first: 0, count: 3, kind: "ground" as const, node: 1, source: "fixture" }] };
  for (const id of [9, .5, -1, Number.MAX_SAFE_INTEGER + 1, null, "0"]) {
    primitive.material = id;
    expect(() => new TrackCollision(gltf, "deck", rows)).toThrow(`deck/0 material ${id}`);
  }
  delete json.materials;
  primitive.material = 0;
  expect(() => new TrackCollision(gltf, "deck", rows)).toThrow("deck/0 material 0");
  delete primitive.material;
  expect(new TrackCollision(gltf, "deck", rows).groundHeight(.2, 0, .2)).toBe(0);
});

test("castle_R02 ramp overlay #901 climbs above #943 within step ceiling and #894 supports bridge", async () => {
  const { collision } = await loadTrackUncached("castle_R02");
  // Finite step ceiling picks the authored #901 ramp rising over the flat #943 deck.
  const rampY = collision.groundHeight(765, 63.916, -533.1, 63.916 + 0.65);
  expect(rampY).not.toBeNull();
  expect(rampY!).toBeCloseTo(64.15, 2);
  // Lowering ceiling below the ramp keeps the flat terrace below without leaking overhead decks.
  expect(collision.groundHeight(765, 63.916, -533.1, 64.0)).toBeCloseTo(63.916, 2);
  // #894 bridge proxy supports the lower crossing.
  const bridgeY = collision.groundHeight(615, 49.5, -533.1, 50.2);
  expect(bridgeY).not.toBeNull();
  expect(bridgeY!).toBeGreaterThan(48.5);
  expect(bridgeY!).toBeLessThan(50.2);
  // Only castle_R02's explicit #901 ramp proxy activates overlay behavior.
  expect((collision as unknown as { hasOverlay: boolean }).hasOverlay).toBe(true);
  // village_R14 embedded supplement also constructs cleanly without overlay enabled.
  const r14 = await loadTrackUncached("village_R14");
  expect(r14.collision.groundHeight(735.67, 117.33, -850.25, 118.0)).toBeCloseTo(117.39, 1);
  expect((r14.collision as unknown as { hasOverlay: boolean }).hasOverlay).toBe(false);
  // Existing 180-track ground+clips course (village_I04 COL-011) must not activate overlay behavior.
  const canal = await loadTrackUncached("village_I04");
  expect((canal.collision as unknown as { hasOverlay: boolean }).hasOverlay).toBe(false);
  // Reject overlay flag on non-ground or non-MASK supplement ranges.
  const opaque = await groundMesh([0]);
  opaque.parser.json.meshes[0].primitives[0].material = 0;
  expect(() => new TrackCollision(opaque, "opaque-overlay", {
    0: [{ first: 0, count: 3, kind: "ground", node: 1, source: "fixture", overlay: true }],
  })).toThrow("Invalid collision range opaque-overlay/0/0");
  const maskedWall = await groundMesh([0]);
  expect(() => new TrackCollision(maskedWall, "wall-overlay", {
    0: [{ first: 0, count: 3, kind: "wall", node: 1, source: "fixture", clips: [[0,0,.5,0,0,.5]], overlay: true }],
  })).toThrow("Invalid collision range wall-overlay/0/0");
});

test("all published supplements construct against their actual scene meshes", async () => {
  test.setTimeout(120_000);
  const courses = Object.entries(index as Record<string, CourseCollisionRanges>);
  expect(courses).toHaveLength(143);
  let polygons = 0;
  for (const [track, meshes] of courses) {
    await loadTrackUncached(track);
    for (const rows of Object.values(meshes)) {
      for (const row of rows) polygons += row.clips?.length ?? 0;
    }
  }
  expect(polygons).toBe(997);
});
