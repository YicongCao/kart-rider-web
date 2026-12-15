import { readFileSync } from "node:fs";
import { test, expect } from "playwright/test";
import type { CollisionBox, Vector3 } from "@kartsim/physics";
import { automaticRecoveryIndex } from "../src/game/course-recovery";
import { createKartSimTrack } from "../src/game/kartsim-track";
import { KartSimVehicle } from "../src/game/kartsim-vehicle";
import type { KartCatalog, KartMeta } from "../src/types";
import { loadTrack, loadTrackUncached } from "../scripts/support/track";
import { withoutNode } from "./support/gf3044-wall-probes";

const down = { x: 0, y: -1, z: 0 };
const catalog: KartCatalog = JSON.parse(readFileSync("public/assets/karts/index.json", "utf8"));
const kart = catalog.karts.find(entry => entry.id === "cotton1")!;
const meta: KartMeta = JSON.parse(readFileSync("public" + kart.metaUrl, "utf8"));

function box(center: Vector3, yaw: number): CollisionBox {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return {
    center,
    axes: [{ x: cos, y: 0, z: -sin }, { x: sin, y: 0, z: cos }, { x: 0, y: 1, z: 0 }],
    halfExtents: [0.80756, 0.85441, 0.38],
  };
}

for (const [id, direction, distance] of [
  ["village", { x: 25, y: 0, z: 0 }, 15],
  ["village_I04", { x: 0, y: 0, z: 25 }, 20],
] as const) {
  test(`KartSim ${id} wheel rays and oriented box see the starting straight and its wall`, async () => {
    const { route, collision } = await loadTrack(id);
    const track = createKartSimTrack(collision, id);
    const { p: [x, y, z], f } = route.pointAt(0);
    expect(track.groundHeight(x, y, z)).toBe(collision.groundHeight(x, y, z));
    const body = box({ x, y: y + 0.52, z }, Math.atan2(f[0], f[2]));
    const [right, forward] = body.axes;
    const [halfWidth, halfLength] = body.halfExtents;
    for (const lateral of [-halfWidth, halfWidth]) {
      for (const longitudinal of [-halfLength, halfLength]) {
        const wheel = {
          x: x + lateral * right.x + longitudinal * forward.x,
          y: y + 0.5,
          z: z + lateral * right.z + longitudinal * forward.z,
        };
        const hit = track.rayQuery(wheel, down, false);
        expect(hit?.point.y).toBeCloseTo(collision.groundHeight(wheel.x, y, wheel.z)!, 4);
        expect(hit?.normal.y).toBeGreaterThan(0.99);
        expect(hit?.surfaceVelocity).toEqual({ x: 0, y: 0, z: 0 });
      }
    }
    expect(track.queryObb(body)).toHaveLength(0);
    expect(track.rayQuery(body.center, direction, false)).toBeUndefined();
    const wall = track.rayQuery(body.center, direction, true);
    expect(wall?.fraction).toBeCloseTo(distance / 25, 4);
    const { normal, point } = wall!;
    expect(normal.x * direction.x + normal.z * direction.z).toBeLessThan(0);
    const contacts = track.queryObb({ ...body, center: point });
    expect(contacts).toContainEqual(expect.objectContaining({ normal }));
  });
}

// Heights on the original grid triangles at route point 1, about 2.4 m ahead.
for (const [id, height] of [
  ["china_I04", 19.98], ["ice_I02", 13.96216], ["ice_R02", 49.86967],
  ["moonhill_I01", 100.72516], ["moonhill_R01", 41.77930],
  ["northeu_I04", 334.69199], ["world_I04", 49.99934],
] as const) {
  test(`KartSim ${id} supports launch and checkpoint recovery on the starting deck`, async () => {
    const { route, collision } = await loadTrack(id);
    const track = createKartSimTrack(collision, id);
    const [px, py, pz] = route.pointAt(1).p;
    expect(track.groundHeight(px, py, pz)).toBeCloseTo(height, 4);
    expect(track.groundHeight(px, py + 5, pz)).toBe(collision.groundHeight(px, py + 5, pz));
    if (id === "northeu_I04") {
      expect(collision.groundHeight(px, py, pz)).toBeCloseTo(331.02942, 4);
      expect(track.groundHeight(px, 331, pz)).toBe(collision.groundHeight(px, 331, pz));
    } else if (collision.groundHeight(px, py, pz) !== null) {
      expect(collision.groundHeight(px, py, pz)).toBeCloseTo(height, 4);
    }
    if (id === "ice_I02" || id === "ice_R02") {
      const lower = track.rayQuery({ x: px, y: height - 1, z: pz }, { x: 0, y: -16, z: 0 }, false);
      expect(lower?.roadDescriptor).toMatchObject({ road: { attributes: [{ name: "surface", value: "리셋" }] } });
    }

    const { p: [x, h, z], f } = route.pointAt(0);
    const y = track.groundHeight(x, h, z) ?? h;
    const car = new KartSimVehicle(track, kart, meta, "cn-s7", { x, y, z }, Math.atan2(f[0], f[2]));
    const driveOneSecond = () => {
      for (let frame = 0; frame <= 100; frame++) {
        if (frame) car.step(0.01, { throttle: 1 });
        if (car.consumeResetRequest()) throw new Error(`Unexpected reset at frame ${frame}`);
        if (!car.physics.wheels.hit.every(Boolean)) throw new Error(`Lost wheel support at frame ${frame}`);
      }
      const state = car.state;
      expect(state.speed).toBeGreaterThan(0);
      expect(Number.isFinite(state.worldSpeed + state.x + state.y + state.z)).toBe(true);
      return route.query(state.x, state.z, 0, state.y);
    };
    const sample = driveOneSecond();
    const resetHeight = track.groundHeight(sample.x, sample.y, sample.z);
    expect(resetHeight).not.toBeNull();
    car.resetPose(sample.x, resetHeight!, sample.z, Math.atan2(sample.forward[0], sample.forward[2]));
    const resumed = driveOneSecond();
    expect(automaticRecoveryIndex(route, track, resumed.index)).toBe(0);
  });
}

// Original route samples beyond the grid where the shared grid has no road
// or returns a different level. Heights come from the published node indices.
for (const [id, index, height] of [
  ["china_I04", 35, 19.98], ["ice_I02", 36, 13.96216], ["ice_R02", 35, 45.00772],
  ["moonhill_I01", 156, 86.31357], ["moonhill_R01", 808, 74.77118],
  ["northeu_I04", 74, 341.23730], ["world_I04", 131, 48.76367],
] as const) {
  test(`KartSim ${id} wheel, body and recovery queries agree beyond the grid`, async () => {
    const { route, collision } = await loadTrack(id);
    const [x, y, z] = route.pointAt(index).p;
    const original = collision.groundHeight(x, y, z);
    const track = createKartSimTrack(collision, id);
    const hit = track.rayQuery({ x, y: height + 0.05, z }, down, false);
    expect(hit?.point.y).toBeCloseTo(height, 4);
    expect(hit?.normal.y).toBeGreaterThan(0.9);
    expect(track.groundHeight(x, y, z)).toBeCloseTo(height, 4);
    expect(collision.groundHeight(x, y, z)).toBe(original);
    if (original !== null && Math.abs(original - height) < 1) expect(original).toBeCloseTo(height, 4);
    const probe = box({ x, y: height, z }, 0);
    probe.halfExtents = [0.01, 0.01, 0.01];
    expect(track.queryObb(probe)).toContainEqual(expect.objectContaining({ normal: hit!.normal }));
  });
}

test("KartSim keeps the moonhill ramp above the lower lane and the gap above the reset plane", async () => {
  const { collision } = await loadTrack("moonhill_I01");
  const track = createKartSimTrack(collision, "moonhill_I01");
  const lower = track.groundHeight(596, 102, -780);
  const upper = track.groundHeight(596, 105, -780);
  expect(lower).toBeCloseTo(101.703, 2);
  expect(upper).toBeCloseTo(104.73, 1);
  expect(track.groundHeight(596, 101, -750)).toBeNull();
  const hit = track.rayQuery({ x: 596, y: 101, z: -750 }, { x: 0, y: -6, z: 0 }, false);
  expect(hit?.roadDescriptor).toMatchObject({ road: { attributes: [{ name: "surface", value: "리셋" }] } });
});

test("KartSim keeps the ice ramps above the flat deck and the open water between them", async () => {
  const { collision } = await loadTrack("ice_R02");
  const track = createKartSimTrack(collision, "ice_R02");
  // Nodes 1942, 1947, 1971 and 1978 have plain road on the sloped top faces.
  for (const [x, y, z] of [
    [717, 52.70254, -720], [1176, 74.37262, -1280],
    [823, 52.34517, -550], [911, 52.24550, -614],
  ]) {
    const hit = track.rayQuery({ x, y: y + 0.1, z }, down, false);
    expect(hit?.point.y).toBeCloseTo(y, 4);
    expect(hit?.roadDescriptor).toMatchObject({ road: { attributes: [] } });
    expect(track.groundHeight(x, y, z)).toBeCloseTo(y, 4);
  }
  expect(track.groundHeight(911, 50, -614)).toBeCloseTo(49.88, 2);
  expect(track.groundHeight(906, 50, -600)).toBeNull();
});

test("KartSim consumes the original jump attribute on ice_R02 node 1956", async () => {
  const { collision } = await loadTrack("ice_R02");
  const track = createKartSimTrack(collision, "ice_R02");
  const position = { x: 1016, y: 74.76543, z: -1066 };
  // Keep the same geometry and input, remove just the tag in the control run.
  const plain = {
    ...track,
    rayQuery(...args: Parameters<typeof track.rayQuery>) {
      const hit = track.rayQuery(...args);
      return hit && { ...hit, roadDescriptor: { road: { name: "road", text: "", children: [], attributes: [] } } };
    },
  };
  const drive = (surface: typeof track) => {
    const car = new KartSimVehicle(surface, kart, meta, "cn-s7", position, Math.atan2(-0.5, 1));
    for (let i = 0; i < 20; i++) car.step(0.01, { throttle: 1 });
    expect(car.physics.wheels.hit.every(Boolean)).toBe(true);
    return car;
  };
  const jump = drive(track);
  expect(jump.physics.wheels.roadDescriptor).toMatchObject({
    road: { attributes: [{ name: "surface", value: "점프" }] },
  });
  expect(jump.state.speed).toBeGreaterThan(drive(plain).state.speed);
});

test("KartSim wheel ray loses the canal bridge when node 148 is removed", async () => {
  const canal = await loadTrack("village_I04");
  const gap = await loadTrackUncached("village_I04", undefined, withoutNode("village_I04", 148));
  const bridge = createKartSimTrack(canal.collision, canal.track);
  const removed = createKartSimTrack(gap.collision, gap.track);
  const origin = { x: 229.3, y: 19.6, z: -481.0595 };
  expect(bridge.rayQuery(origin, down, false)?.point.y).toBeCloseTo(19.27654, 4);
  expect(removed.rayQuery(origin, down, false)).toBeUndefined();
});

test("KartSim collision box loses the factory container when node 4 is removed", async () => {
  const factory = await loadTrack("factory_R02");
  const control = await loadTrackUncached("factory_R02", undefined, withoutNode("factory_R02", 4));
  const probe = box({ x: 172.24, y: 103.349, z: -347.83 }, Math.PI / 2);
  const hits = createKartSimTrack(factory.collision, factory.track).queryObb(probe);
  expect(hits.some(hit => hit.normal.x < -0.99)).toBe(true);
  expect(createKartSimTrack(control.collision, control.track).queryObb(probe)).toHaveLength(0);
});

for (const [id, x, y, z, surface] of [
  ["village_I01", 313.5, 14.24, -309.11, "리셋"],
  ["brodi_I01", 363.7443, 64.961, -551.7982, "리셋"],
  ["village_R14", 697.269, 39.81337, -775.49, "bcharge"],
  ["world_I03", 577.54, 32.00125, -271.161, "DJ0/128/110"],
  ["nemo_I01", 731.6667, 70.05972, -725.0002, "DJ0/-43/90"],
] as const) {
  test(`KartSim forwards ${id} road surface ${surface} to AL`, async () => {
    const { collision } = await loadTrack(id);
    const track = createKartSimTrack(collision, id);
    const hit = track.rayQuery({ x, y: y + 0.5, z }, down, false);
    expect(hit?.roadDescriptor).toMatchObject({
      road: { attributes: [{ name: "surface", value: surface }] },
    });
    const car = new KartSimVehicle(track, kart, meta, "cn-s7", { x, y, z }, 0);
    expect(car.consumeResetRequest()).toBe(surface === "리셋");
    if (surface === "리셋") return;
    if (surface === "bcharge") {
      const before = car.state.gauge;
      car.step(0.002, { throttle: 1 });
      expect(car.state.gauge).toBeGreaterThan(before);
    } else {
      // AL applies the native DJ vector and integrates one 2 ms settling step.
      const velocity = car.physics.body.linearVelocity;
      expect(velocity.x).toBeCloseTo(0);
      expect(velocity.y).toBeCloseTo(id === "world_I03" ? 110 : 90, 0);
      expect(velocity.z).toBeCloseTo(id === "world_I03" ? -128 : 43, 0);
    }
    // A pad already present in the road mesh must yield one OBB contact.
    const probe = box({ x, y, z }, 0);
    probe.halfExtents = [0.01, 0.01, 0.01];
    expect(track.queryObb(probe)).toHaveLength(1);
  });
}
