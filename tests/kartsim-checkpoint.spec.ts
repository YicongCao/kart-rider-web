import { deepStrictEqual, ok, strictEqual, throws } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "playwright/test";
import type { DrivingTrack, Vector3 } from "@kartsim/physics";
import { loadTrack } from "../scripts/support/track";
import { KARTSIM_CHECKPOINT_BYTES } from "../src/game/kartsim-checkpoint";
import { createKartSimTrack } from "../src/game/kartsim-track";
import { KartSimVehicle } from "../src/game/kartsim-vehicle";
import type { VehicleInput } from "../src/game/vehicle";
import type { KartCatalog, KartMeta } from "../src/types";

const catalog: KartCatalog = JSON.parse(readFileSync("public/assets/karts/index.json", "utf8"));

function vehicleFactory(track: DrivingTrack, position: Vector3, yaw: number, id = "cotton6") {
  const { engineGrade, metaUrl } = catalog.karts.find(entry => entry.id === id)!;
  const { parameters }: KartMeta = JSON.parse(readFileSync("public" + metaUrl, "utf8"));
  return () => new KartSimVehicle(track, { id, engineGrade }, { parameters }, "cn-s7", position, yaw);
}

function compare(car: KartSimVehicle, reference: KartSimVehicle, label: string) {
  deepStrictEqual(car.state, reference.state, label + " driver");
  deepStrictEqual(car.physicsSnapshot, reference.physicsSnapshot, label + " pose");
  deepStrictEqual(car.physics.body, reference.physics.body, label + " body");
  deepStrictEqual(car.physics.wheels, reference.physics.wheels, label + " wheels");
  deepStrictEqual(car.physics.state, reference.physics.state, label + " AL state");
  deepStrictEqual(car.physics.runtime, reference.physics.runtime, label + " runtime");
  strictEqual(car.stepRemainderSeconds, reference.stepRemainderSeconds);
  deepStrictEqual(car.checkpoint(), reference.checkpoint(), label + " bytes");
}

test("2 ms rollback across Shift release, countersteer, throttle edges, reset and impact", async () => {
  const { collision, route } = await loadTrack("village");
  const track = createKartSimTrack(collision, "village");
  const { p: [startX, height, startZ], f: forward } = route.pointAt(0);
  const startY = track.groundHeight(startX, height, startZ)!;
  const yaw = Math.atan2(forward[0], forward[2]);
  const create = vehicleFactory(track, { x: startX, y: startY, z: startZ }, yaw);
  const reference = create();
  const same = create();
  let fresh = create();
  let steps = 0;
  const counts = { trigger: 0, active: 0, decay: 0, gauge: 0, mini: 0, impact: 0 };
  function rollback() {
    const bytes = same.checkpoint();
    strictEqual(bytes.byteLength, KARTSIM_CHECKPOINT_BYTES);
    deepStrictEqual(bytes, reference.checkpoint());
    same.step(0.017, { brake: 1, steer: -1, boost: true });
    same.resetPose(startX, startY, startZ, yaw);
    same.restore(bytes);
    fresh = create();
    const packet = new Uint8Array(bytes.length + 5);
    packet.set(bytes, 3);
    fresh.restore(packet.subarray(3, 3 + bytes.length));
    packet.fill(0);
    compare(same, reference, "rewind " + steps);
    compare(fresh, reference, "join " + steps);
  }
  function drive(ms: number, keys: VehicleInput) {
    for (let elapsed = 0; elapsed < ms; elapsed += 2) {
      for (const car of [reference, same, fresh]) car.step(0.002, keys);
      steps++;
      compare(same, reference, "same " + steps);
      compare(fresh, reference, "fresh " + steps);
      const state = reference.state;
      if (state.driftPhase !== "none") counts[state.driftPhase]++;
      if (state.gauge > 0) counts.gauge++;
      if (state.boostKind === "drift") counts.mini++;
      if (state.impactSpeed > 0) counts.impact++;
    }
    rollback();
  }

  rollback();
  for (const car of [reference, same, fresh]) car.primeStartBoost();
  drive(100, { throttle: 1 });
  for (const car of [reference, same, fresh]) car.primeStartBoost();
  drive(1900, { throttle: 1 });
  drive(140, { throttle: 1, steer: 1, drift: true });
  drive(2, { throttle: 1, steer: -1 });
  drive(140, { throttle: 1, steer: -1 });
  drive(30, {});
  drive(600, { throttle: 1 });
  drive(800, { throttle: 1, steer: -1, drift: true });
  drive(30, { steer: 1 });
  drive(120, { throttle: 1 });
  for (const car of [reference, same, fresh]) {
    car.resetPose(startX, startY, startZ, Math.PI / 2, 42);
    car.setRouteProgress(route.query(startX, startZ), route.length, 1);
    car.physics.body.position.x += 0.123456789;
    car.physics.body.linearVelocity.x -= 0.123456789;
    car.physics.syncPresentationFields();
  }
  rollback();
  drive(450, { throttle: 1 });
  drive(100, { brake: 1 });
  console.log("KartSim rollback", { steps, ...counts, collisions: reference.state.collisionCount });
  for (const count of Object.values(counts)) ok(count > 0);
  ok(reference.state.collisionCount > 0);
});

test("charged inventory and held booster survive rewind on a second track instance", async () => {
  const id = "village_R14";
  const { collision } = await loadTrack(id);
  const position = { x: 697.269, y: 39.81337, z: -775.49 };
  const create = () => vehicleFactory(createKartSimTrack(collision, id), position, 0, "shefferV1")();
  const reference = create();
  const restored = create();
  for (let pass = 0; pass < 10 && reference.state.n2oCharges < 2; pass++) {
    reference.resetPose(position.x, position.y, position.z, 0);
    for (let index = 0; index < 500 && reference.state.n2oCharges < 2; index++) reference.step(0.002, {});
  }
  strictEqual(reference.state.n2oCharges, 2);
  restored.restore(reference.checkpoint());
  compare(restored, reference, "inventory");
  for (let index = 0; index < 180; index++) {
    const keys = { throttle: Number(index !== 10), boost: index !== 100 };
    for (const car of [reference, restored]) car.step(0.002, keys);
    if (index === 5) {
      restored.resetFrameAccumulator();
      restored.restore(reference.checkpoint());
    }
    compare(restored, reference, "boost " + index);
    if (index === 11) strictEqual(restored.state.nitroCount, 1);
  }
  strictEqual(restored.state.nitroCount, 2);
});

test("prior jump surface, pending reset and fractional clocks survive a pose correction", async () => {
  for (const [id, startX, startY, startZ] of [
    ["ice_R02", 1016, 74.76543, -1066],
    ["village_I01", 313.5, 14.24, -309.11],
  ] as const) {
    const { collision } = await loadTrack(id);
    const track = createKartSimTrack(collision, id);
    const create = vehicleFactory(track, { x: startX, y: startY, z: startZ }, Math.atan2(-0.5, 1), "cotton1");
    const reference = create();
    reference.step(0.00275, { throttle: 1 });
    reference.physics.body.position.y += 4;
    reference.physics.syncPresentationFields();
    const restored = create();
    restored.resetPose(startX, startY + 5, startZ, 0);
    restored.consumeResetRequest();
    restored.restore(reference.checkpoint());
    compare(restored, reference, id);
    strictEqual(reference.consumeResetRequest(), id === "village_I01");
    strictEqual(restored.consumeResetRequest(), id === "village_I01");
    strictEqual(restored.consumeResetRequest(), false);
    for (const car of [reference, restored]) car.step(0.00125, { throttle: 1 });
    compare(restored, reference, id + " after contact");
  }
});

test("malformed checkpoints fail before changing the live vehicle", async () => {
  const { collision } = await loadTrack("village");
  const track = createKartSimTrack(collision, "village");
  const create = vehicleFactory(track, { x: 0, y: 0, z: 0 }, 0);
  const car = create();
  const original = car.checkpoint();
  car.step(0.002, { throttle: 1, drift: true, steer: -1 });
  const before = car.checkpoint();
  const other = vehicleFactory(track, { x: 0, y: 0, z: 0 }, 0, "shefferV1")();
  for (const invalid of [original.slice(1), new Uint8Array(original.length + 1), other.checkpoint()]) {
    throws(() => car.restore(invalid), /Invalid KartSim checkpoint/);
    deepStrictEqual(car.checkpoint(), before);
  }
  for (const index of [0, 3, 7, 41, 128, original.length - 1]) {
    const invalid = original.slice();
    invalid[index] ^= 1;
    throws(() => car.restore(invalid), /Invalid KartSim checkpoint/);
    deepStrictEqual(car.checkpoint(), before);
  }
});
