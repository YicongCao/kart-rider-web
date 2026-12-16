import { deepStrictEqual } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { test, expect } from "playwright/test";
import { buildMultiplayerPack, buildScene } from "../scripts/duel-scene";
import { loadTrack } from "../scripts/support/track";
import { createKartSimTrack } from "../src/game/kartsim-track";
import { KartSimVehicle } from "../src/game/kartsim-vehicle";
import { practiceLapRule } from "../src/game/practice-records";
import type { Gf3044OnlineExports, Gf3044RaceFrame } from "../src/game/gf3044-race-core";
import { GF3044_SUPPORT_GEOMETRY } from "../src/game/gf3044-support-geometry";
import { DEFAULT_TUNING } from "../src/game/vehicle";
import { Route } from "../src/game/route";
import { getSelectableKarts, parseKartCatalog } from "../src/game/kart-catalog";
import { RaceCar } from "../src/online/simulation/car";
import verified from "../scripts/multiplayer-verified.json" with { type: "json" };
import {
  CP4_BYTES, createWorld, createPredictor, createRaceSpec, decodeScene, DuelSimulation, loadKartConfigs, loadTrackScene,
  readManifest, SeatInputs, encodeAppliedStep, decodeAppliedStep, encodeWorldCheckpoint, decodeWorldCheckpoint,
  type SimulationOptions, type World, type PackManifest,
} from "../src/online/simulation";
import { unpackSeatSnapshot } from "../src/online/protocol";
import { Clock, Timeline, maskFor } from "../src/online/timeline";

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path));
test.use({ launchOptions: { executablePath } });

const bytes = readFileSync("experiments/gf3044-race-core/gf3044-race-core.wasm");
const compiled = new WebAssembly.Module(bytes);
const raceId = "12345678-aaaa-4bbc-aabb-0123456789ab";
let pack: Awaited<ReturnType<typeof buildMultiplayerPack>>;
let catalog: PackManifest;
let configs: SimulationOptions["configs"];
const read = async (path: string) => pack.files.get(path.replace(/^\.\//, ""))!;
const clock = { ack: 0, now: 0, lastInputStep: 0 };
const standard = [0, 1, 2, 3, 4, 5, 6, 7];

test.beforeAll(async () => {
  pack = await buildMultiplayerPack(bytes, "simulation");
  catalog = await readManifest(read, pack.manifest.buildId);
  configs = await loadKartConfigs(read, catalog);
});

async function options(seats = [0, 1], id = "village_I04", karts = ["cotton6"]): Promise<SimulationOptions> {
  const spec = await createRaceSpec(catalog, raceId, id,
    seats.map((seat, grid) => ({ seat, grid, kartId: karts[grid % karts.length] })));
  return { module: compiled, spec, scene: await loadTrackScene(read, catalog, id), configs };
}

function advance(world: World, input: number[], count = 1) {
  const masks = new Uint8Array(8);
  masks.set(input);
  for (let i = 0; i < count; i++) world.step({ step: world.stepNumber + 1, masks });
}

test("catalog, verified scene sizes, eight grid starts, variable laps, kart hashes", async () => {
  expect(catalog.tracks.length).toBeGreaterThan(1);
  expect(catalog.vehicles.length).toBe(configs.size);
  const selectable = getSelectableKarts(parseKartCatalog(JSON.parse(readFileSync("public/assets/karts/index.json", "utf8"))));
  deepStrictEqual([...configs.keys()], selectable.map(k => k.id));
  deepStrictEqual(catalog.tracks.map(t => t.id), Object.keys(verified));
  for (const t of catalog.tracks) {
    const opts = await options(standard, t.id);
    const world = createWorld(opts);
    advance(world, standard.map(() => 1), 25);
    for (const seat of standard) {
      expect(world.driver(seat).contactSeq).toBe(0);
      expect(world.frame(seat).race.lapsTarget).toBe(practiceLapRule(t.id).laps);
    }
  }
  await expect(loadTrackScene(async () => new Uint8Array(10), catalog, "village")).rejects.toThrow();
  await expect(options([1, 1])).rejects.toThrow();
  await expect(options([0, 1], "ice")).rejects.toThrow();
  console.log("pack", catalog.tracks.length, configs.size, catalog.tracks.reduce((n,t) => n + t.bytes, 0));
});

test("legacy single-car and online RaceCore paths match baseline per step", async () => {
  const old = process.env.MP_BASELINE_WASM ? new WebAssembly.Module(readFileSync(process.env.MP_BASELINE_WASM)) : compiled;
  const scene = decodeScene(await buildScene());
  const original = new DuelSimulation(old, scene, 0);
  const current = new DuelSimulation(compiled, scene, 0);
  const world = createWorld({ ...await options(), engine: "race-core" });
  for (let step = 1; step <= 12000; step++) {
    const mask = step === 6200 ? 64 : step % 1000 < 650 ? 1 : step % 1000 < 875 ? 21 : 9;
    original.step(mask);
    current.step(mask);
    world.step({ step, masks: Uint8Array.of(mask, 0, 0, 0, 0, 0, 0, 0), dnfBefore: step === 1 ? 2 : 0 });
    deepStrictEqual(current.checkpoint(), original.checkpoint());
    const cp = world.checkpoint().cars[0].checkpoint;
    cp[1] = 2;
    deepStrictEqual(cp.slice(0, 540), original.checkpoint());
  }
  console.log("checked 12000 x 540 B", process.env.MP_BASELINE_WASM ? "previous module" : "current module");
});

test("default online vehicle and prediction match practice through short and held drift", async () => {
  const opts = await options([0, 1], "village_I04", ["cotton1"]);
  const assets = await loadTrack(opts.spec.trackId, "public/assets");
  const track = createKartSimTrack(assets.collision, opts.spec.trackId);
  const config = configs.get("cotton1")!;
  const [startX, startY, startZ, yaw] = opts.scene.starts[0];
  for (const hold of [140, 700]) {
    const practice = new KartSimVehicle(track, config.kart, config.meta, opts.spec.channel,
      { x: startX, y: startY, z: startZ }, yaw);
    practice.primeStartBoost();
    const world = createWorld(opts);
    let predictor = createPredictor(opts, 0, "client");
    const release = 1800 + hold;
    let decay = 0;
    let gauge = 0;
    for (let time = 0; time < release + 650; time += 2) {
      if (time === release) predictor = createPredictor(opts, 0, "client");
      if (time % 50 === 0 || time === release) {
        predictor.restore(unpackSeatSnapshot(world.snapshotFor(0, clock)));
      }
      const steer = time < 1750 ? 0 : time < release ? -1 : time < release + 180 ? 1 : 0;
      const throttle = time < release + 240 || time >= release + 320;
      const drift = time >= 1800 && time < release;
      const mask = maskFor({ throttle, brake: false, steer, drift, boost: false });
      practice.step(0.002, { throttle: Number(throttle), steer: -steer, drift });
      predictor.step(mask);
      advance(world, [mask]);
      const online = world.frame(0).state;
      const trial = practice.state;
      deepStrictEqual(predictor.frame(), world.frame(0), `prediction ${hold}/${time}`);
      deepStrictEqual([online.x, online.y, online.z, online.yaw, online.gauge01, online.driftPhase,
        online.miniBoostCount, online.n2o], [Math.fround(trial.x), Math.fround(trial.y), Math.fround(trial.z),
        Math.fround(trial.yaw), Math.fround(trial.gauge), ["none", "trigger", "active", "decay"].indexOf(trial.driftPhase),
        trial.miniBoostCount, trial.n2oCharges], `practice ${hold}/${time}`);
      gauge = Math.max(gauge, online.gauge01);
      if (time >= release && online.driftPhase === 3) decay += 2;
    }
    expect(world.driver(0).contactSeq).toBe(0);
    expect(gauge).toBeGreaterThan(0);
    if (hold === 140) expect(decay).toBeGreaterThan(0);
    console.log("practice match", { hold, decay, gauge, mini: world.frame(0).state.miniBoostCount });
  }
});

test("reconnecting between throttle edges keeps the KartSim mini boost window", async () => {
  const opts = await options();
  const world = createWorld(opts);
  advance(world, [1], 601);
  advance(world, [25], 181);
  advance(world, [5], 273);
  advance(world, [0], 15);
  const predictor = createPredictor(opts, 0);
  expect(predictor.restore(unpackSeatSnapshot(world.snapshotFor(0, clock)))).toBe(true);
  expect(predictor.frame().state.miniBoostCount).toBe(0);
  for (let tick = 0; tick < 40; tick++) {
    predictor.step(1);
    advance(world, [1]);
    deepStrictEqual(predictor.frame(), world.frame(0));
  }
  expect(world.frame(0).state).toMatchObject({ miniBoostCount: 1, boostKind: 2, collisionCount: 0 });
  expect(world.driver(0).contactSeq).toBe(0);
});

test("rejects damaged KartSim and mixed-engine restores without changing the live simulation", async () => {
  const opts = await options();
  const world = createWorld(opts);
  const legacy = createWorld({ ...opts, engine: "race-core" });
  const predictor = createPredictor(opts, 0);
  const before = world.checkpoint();
  const frame = predictor.frame();
  const packet = unpackSeatSnapshot(world.snapshotFor(0, clock));
  packet.checkpoint[CP4_BYTES - 1] ^= 1;
  expect(() => predictor.restore(packet)).toThrow();
  expect(() => predictor.restore(unpackSeatSnapshot(legacy.snapshotFor(0, clock)))).toThrow();
  deepStrictEqual(predictor.frame(), frame);
  const corrupt = world.checkpoint();
  corrupt.cars[1].checkpoint[CP4_BYTES - 1] ^= 1;
  expect(() => world.restore(corrupt)).toThrow();
  const otherKart = createWorld(await options([0, 1], "village_I04", ["cotton1"]));
  const otherTrack = createWorld(await options([0, 1], "forest_I04"));
  expect(() => otherKart.restore(before)).toThrow();
  expect(() => otherTrack.restore(before)).toThrow();
  expect(() => world.restore(legacy.checkpoint())).toThrow();
  expect(() => legacy.restore(before)).toThrow();
  deepStrictEqual(world.checkpoint(), before);
  expect(predictor.restore(unpackSeatSnapshot(world.snapshotFor(0, clock)))).toBe(true);
});

test("sparse seats, release, reconnect, duplicate snapshot and rollback", async () => {
  const opts = await options([6, 2]);
  const world = createWorld(opts);
  const predictor = createPredictor(opts, 2);
  const queue = new SeatInputs();
  expect(queue.enqueue({ step: 126, seq: 1, mask: 1 }, 0)).toBe(false);
  expect(queue.enqueue({ step: 1, seq: 1, mask: 1 }, 0)).toBe(true);
  expect(queue.enqueue({ step: 1, seq: 1, mask: 1 }, 0)).toBe(false);
  expect(queue.advance(1)).toBe(1);
  expect(queue.advance(251)).toBe(0);
  expect(() => advance(world, [1])).toThrow();
  expect(() => advance(world, [0, 0, 12])).toThrow();
  const sample = () => unpackSeatSnapshot(world.snapshotFor(2, clock));
  const start = sample();
  expect(predictor.restore(start)).toBe(true);
  for (let i = 0; i < 180; i++) predictor.step(1);
  expect(predictor.stepNumber).toBe(125);
  advance(world, [0, 0, 1], 125);
  deepStrictEqual(predictor.frame(), world.frame(2));
  expect(predictor.restore(sample())).toBe(true);
  expect(predictor.restore(start)).toBe(false);
  const x = world.frame(2).state.x;
  world.step({ step: 126, masks: new Uint8Array(8), disconnected: 4 });
  expect(world.frame(2).state.x).toBe(x);
  advance(world, [], 500);
  expect(world.driver(2).protected).toBe(true);
  advance(world, []);
  expect(world.driver(2).protected).toBe(false);
  advance(world, [0, 0, 64], 2);
  expect(world.driver(2)).toMatchObject({ resetSeq: 1, protected: true });
  const snap = sample();
  expect(predictor.restore(snap)).toBe(true);
  deepStrictEqual(predictor.frame(), world.frame(2));
  expect(predictor.restore(snap)).toBe(false);
  world.step({ step: 630, masks: new Uint8Array(8), dnfBefore: 4 });
  expect(sample().follow?.seat).toBe(6);
  const frozen = world.frame(2);
  advance(world, [], 40);
  deepStrictEqual(world.frame(2), frozen);
  world.step({ step: 671, masks: new Uint8Array(8), dnfAfter: 64 });
  expect(world.done).toBe(true);
  expect(world.driver(6).rank).toBeNull();
});

test("live client keeps moving between delayed snapshots without extending input lead", async () => {
  const opts = await options();
  const world = createWorld(opts);
  const link = new Clock();
  link.rtt = 423;
  const client = createPredictor(opts, 0, "client");
  const timeline = new Timeline(client, 0, raceId, 0, link);
  advance(world, [1], 375);
  const packet = () => unpackSeatSnapshot(world.snapshotFor(0, { ...clock, now: world.stepNumber * 2 }));
  timeline.accept(packet());
  // The 750 ms and 800 ms snapshots arrive at 962 ms and 1012 ms.
  const first = timeline.sample(967)!.local.state;
  const second = timeline.sample(983)!.local.state;
  expect(timeline.edge(0, 1000)).toEqual({ seq: 1, step: 550, mask: 0 });
  const released = timeline.sample(1000)!.local.state;
  advance(world, [1], 25);
  timeline.accept(packet());
  const replayed = timeline.sample(1017)!.local.state;
  expect([first.step, second.step, released.step, replayed.step]).toEqual([533, 541, 550, 558]);
  expect([first.throttle, second.throttle, released.throttle, replayed.throttle]).toEqual([1, 1, 0, 0]);
  for (const [a, b] of [[first, second], [second, released], [released, replayed]]) {
    expect((b.x - a.x) * a.vx + (b.z - a.z) * a.vz).toBeGreaterThan(0);
  }
  expect(timeline.sample(2000)!.local.state.step).toBe(600);
  client.step(1);
  expect(client.stepNumber).toBe(600);
  expect(new SeatInputs().enqueue({ seq: 1, step: 526, mask: 1 }, 400)).toBe(false);
});

test("eight cars drive into traffic, deterministic CP4 and input replay", async () => {
  const opts = await options(standard, "village_I04", ["cotton6", "cotton1", "saber6", "burst1"]);
  const world = createWorld(opts);
  const replay = createWorld(opts);
  const predictor = createPredictor(opts, 7);
  let contacts = 0;
  for (let step = 1; step <= 8000; step++) {
    const masks = Uint8Array.from(standard, i => step < 1100 && i < 2 ? 0 :
      step < 2400 ? 1 : step % 1600 < 700 ? 5 : 9);
    const applied = { step, masks };
    world.step(applied);
    replay.step(decodeAppliedStep(encodeAppliedStep(applied)));
    if (step % 25 === 0) {
      const wire = world.snapshotFor(7, clock);
      expect(wire.length).toBeLessThan(82 + CP4_BYTES + 48 * 7);
      const snap = unpackSeatSnapshot(wire);
      expect(snap.checkpoint[1]).toBe(4);
      const cp = world.checkpoint();
      deepStrictEqual(snap.checkpoint, cp.cars[7].checkpoint);
      predictor.restore(snap);
      deepStrictEqual(predictor.frame(), world.frame(7));
      for (let i = 0; i < 25; i++) predictor.step(1);
      expect(predictor.restore(snap)).toBe(false);
      deepStrictEqual(cp, replay.checkpoint());
      contacts = cp.cars.reduce((n, c) => n + c.contactSeq, 0);
      if (step % 400 === 0) replay.restore(decodeWorldCheckpoint(encodeWorldCheckpoint(cp)));
    }
  }
  console.log("contact onsets", contacts);
  expect(contacts).toBeGreaterThan(0);
  const saved = world.checkpoint();
  const invalid = world.checkpoint();
  invalid.cars[3].checkpoint[1] = 2;
  expect(() => world.restore(invalid)).toThrow();
  deepStrictEqual(world.checkpoint(), saved);
});

interface Motion {
  x: number;
  z: number;
  vx?: number;
  vz?: number;
  mass?: number;
  y?: number;
  yaw?: number;
  ghost?: number;
}

function solve(motions: Motion[], wall = false) {
  const c = new WebAssembly.Instance(compiled).exports as Gf3044OnlineExports;
  c.gf3044RaceReset();
  if (wall) {
    // Vertical wall at z=6. The core centre cannot pass z=5.2.
    const geo = new Float32Array(c.memory.buffer, c.gf3044RaceTrackOffset(), 16);
    geo.set([-10,-3,6, 10,-3,6, 0,5,6, 0,0,1]);
    new Int32Array(geo.buffer, geo.byteOffset, 16)[13] = 1;
    c.gf3044RaceTrackCommit(1);
  }
  const bodies = new Float32Array(c.memory.buffer, c.gf3044RaceOnlineOffset(), motions.length * 16);
  motions.forEach(({ x, z, vx = 0, vz = 0, yaw = 0, mass = 100, y = 0, ghost = 0 }, i) => {
    bodies.set([x,y,z,yaw, x+vx*0.002,y,z+vz*0.002,yaw, vx,vz,0.8,1,mass,ghost,0,0], i*16);
  });
  expect(c.gf3044RaceOnlineSolve(motions.length)).toBe(0);
  return motions.map((_, i) => {
    const view = bodies.subarray(i * 16);
    return { x: view[4], z: view[6], vx: view[8], vz: view[9], contacts: view[14], ghost: view[13] };
  });
}

test("real impulses, different mass, head-on, lateral, vertical isolation and swept exchange", () => {
  const rear = solve([{ x: 0, z: 0, vz: 30 }, { x: 0, z: 2.01, mass: 200 }]);
  expect(rear[0].vz).toBeCloseTo(10);
  expect(rear[1].vz).toBeCloseTo(10);
  expect(rear[1].z - rear[0].z).toBeCloseTo(2, 4);
  const side = solve([{ x: 0, z: 0, vx: 40, vz: 15 }, { x: 1.62, z: 0, vz: 15 }]);
  expect(side[0].vx).toBeCloseTo(20);
  expect(side[1].vx).toBeCloseTo(20);
  expect(side[1].vz).toBe(15);
  for (const speed of [50, 2200]) {
    const head = solve([{ x: 0, z: -1.02, vz: speed }, { x: 0, z: 1.02, vz: -speed, yaw: Math.PI }]);
    expect(head[1].z - head[0].z).toBeCloseTo(2, 3);
    expect(Math.abs(head[0].vz)).toBeLessThan(0.01);
    expect(Math.abs(head[1].vz)).toBeLessThan(0.01);
  }
  const first = { x: 0, z: 0, vz: 40 };
  for (const other of [{ x: 0, z: 2, y: 5 }, { x: 0, z: 2, ghost: 1 }, { x: 0, z: 2, ghost: 2 }]) {
    expect(solve([first, other])[0]).toMatchObject({ vz: 40, contacts: 0 });
  }
  const stacked = solve([{ x: 0, z: 0 }, { x: 0, z: 0 }]);
  for (const body of stacked) expect(body).toMatchObject({ ghost: 1, contacts: 0, vx: 0, vz: 0 });
  console.log("rear", rear, "side", side);
});

test("three-car squeeze stays on the near side of a wall", () => {
  const result = solve([{ x: 0, z: 1.18, vz: 55 }, { x: 0, z: 3.19 }, { x: 0, z: 5.2 }], true);
  expect(result[2].z).toBeLessThanOrEqual(5.2001);
  expect(result[2].z - result[1].z).toBeGreaterThan(1.999);
  expect(result[1].z - result[0].z).toBeGreaterThan(1.999);
  console.log("wall", result);
});

test("CP4 restores race counters, simultaneous finish, spectator and frozen terminal seats", async () => {
  const opts = await options([7, 2, 4]);
  const world = createWorld(opts);
  const cp = world.checkpoint();
  // Controlled last gate. The first two racers cross at the same committed step.
  for (const car of cp.cars.slice(0, 2)) {
    const view = new DataView(car.checkpoint.buffer);
    view.setUint32(540, 3, true);
    view.setUint32(544, 1, true);
    view.setFloat32(548, 0.3, true);
    const race = 12 + 416 - 140;
    view.setInt32(race + 8, 1, true);
    view.setFloat32(race + 24, opts.scene.length - 1, true);
    view.setInt32(race, 2, true);
    view.setFloat32(race + 36, 0.002, true);
    view.setFloat32(race + 40, 0.002, true);
    view.setFloat32(race + 44, 0.004, true);
    view.setUint32(12 + 660 - 140, 2, true);
    car.lapSteps = [1, 2];
  }
  cp.step = 3;
  for (const car of cp.cars) {
    const view = new DataView(car.checkpoint.buffer);
    view.setUint32(4, 3, true);
    view.setUint32(16, 3, true);
    view.setFloat32(20, 0.006, true);
  }
  world.restore(cp);
  deepStrictEqual(world.checkpoint(), cp);
  advance(world, []);
  for (const seat of [7, 2]) {
    expect(world.driver(seat)).toMatchObject({ rank: 1, finishStep: 4 });
    expect(unpackSeatSnapshot(world.snapshotFor(seat, clock)).follow?.seat).toBe(4);
  }
  expect(world.driver(4).rank).toBe(3);
  expect(world.deadline).toBe(15004);
  const final = world.frame(7);
  advance(world, [0,0,64,0,1,0,0,64], 15000);
  expect(world.done).toBe(true);
  expect(world.driver(4).dnfStep).toBe(15004);
  deepStrictEqual(world.frame(7), final);
});

test("Node and Chromium replay identical eight-car state and wire hashes under input fuzz", async ({ page }) => {
  const bundle = await build({ entryPoints: ["src/online/simulation.ts"], bundle: true,
    format: "esm", write: false, platform: "browser" });
  const source = "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64");
  const opts = await options(standard, "village_I04", ["cotton6", "burst1", "cotton1", "saber6"]);
  const sceneBytes = pack.files.get("mp-v2/" + opts.scene.hash + ".trk")!;
  const data = { source, wasm: bytes.toString("base64"), scene: Buffer.from(sceneBytes).toString("base64"),
    spec: opts.spec, vehicles: opts.spec.entries.map(e => ({
      ...configs.get(e.kartId)!, id: e.kartId, bytes: Buffer.from(configs.get(e.kartId)!.bytes).toString("base64"),
    })) };
  async function replay(input: typeof data) {
    const api = await import(input.source) as typeof import("../src/online/simulation");
    const raw = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const world = api.createWorld({
      module: new WebAssembly.Module(raw(input.wasm)), scene: api.decodeTrackScene(raw(input.scene), input.spec.sceneHash),
      spec: input.spec, configs: new Map(input.vehicles.map(vehicle =>
        [vehicle.id, { ...vehicle, bytes: raw(vehicle.bytes) }])),
    });
    let seed = 3471;
    const masks = new Uint8Array(8);
    const hashes: string[] = [];
    for (let step = 1; step <= 6000; step++) {
      if (step === 1) masks.fill(1, 2);
      if (step > 900 && step % 43 === 0) {
        for (let i = 0; i < 8; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          masks[i] = [1, 1, 5, 9, 17, 21, 25, 33, 2][seed % 9];
        }
      }
      if (step === 2700) masks[4] = 64;
      world.step({ step, masks, disconnected: step >= 3100 && step < 3400 ? 8 : 0,
        dnfBefore: step === 5200 ? 128 : 0 });
      if (step % 50 === 0) {
        hashes.push(await api.digest(api.encodeWorldCheckpoint(world.checkpoint())));
        hashes.push(await api.digest(world.snapshotFor(7, { now: step * 2, lastInputStep: 0, ack: 0 })));
      }
    }
    return { digest: await api.hashJson(hashes), contacts: world.checkpoint().cars.map(c => c.contactSeq) };
  }
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("https://mp-replay.invalid/");
  const node = await replay(data);
  const web = await page.evaluate(replay, data);
  expect(web).toEqual(node);
  expect(node.contacts.some(n => n > 0)).toBe(true);
  console.log("6000 replay steps, 240 hashes", node, page.context().browser()?.version());
});

test("compressed eight-car queue stays ordered and separates without repeated feedback", async () => {
  const queue = solve(standard.map(i => ({ x: 0, z: i * 2, vz: i === 0 ? 100 : 0 })));
  for (let i = 1; i < queue.length; i++) expect(queue[i].z - queue[i - 1].z).toBeGreaterThan(1.999);
  const opts = await options();
  // Place both cars on the same straight, front car stationary.
  const [startX, startY, startZ, yaw] = opts.scene.starts[0];
  opts.scene.starts[1] = [startX + 2.4, startY, startZ, yaw];
  const world = createWorld(opts);
  advance(world, [1, 0], 600);
  expect(world.driver(0).contactSeq).toBe(1);
  expect(world.driver(1).contactSeq).toBe(1);
  advance(world, [2, 1], 400);
  expect(world.driver(0).contacts).toBe(0);
  advance(world, [1, 2], 1500);
  expect(world.driver(0).contactSeq).toBeGreaterThan(1);
});

test("overlapping respawns extend protection, separated cars return to contact", async () => {
  const world = createWorld(await options());
  const cp = world.checkpoint();
  cp.cars[1].checkpoint.set(cp.cars[0].checkpoint.subarray(4), 4);
  world.restore(cp);
  advance(world, [], 520);
  expect(world.driver(0)).toMatchObject({ protected: true, contacts: 0, contactSeq: 0 });
  advance(world, [1, 0], 500);
  expect(world.driver(0).protected).toBe(false);
  expect(world.driver(1).protected).toBe(false);
});

const mixed = ["cotton1", "cotton6", "saber6", "shefferV1", "whiteKnightXUN", "carrierX", "rudolf8", "wolverine"];

test("S7 compatibility preserves original body dimensions and launches both models", async () => {
  for (const id of ["rudolf8", "wolverine"]) {
    const config = configs.get(id)!.bytes;
    const data = new DataView(config.buffer, config.byteOffset, config.byteLength);
    expect(data.getFloat32(8, true)).toBe(DEFAULT_TUNING.mass);
    expect(data.getFloat32(12, true)).toBe(DEFAULT_TUNING.forwardAccel);
    expect(data.getFloat32(84, true)).toBe(GF3044_SUPPORT_GEOMETRY[id].halfWidth);
    expect(data.getFloat32(88, true)).toBe(GF3044_SUPPORT_GEOMETRY[id].halfLength);
    expect(catalog.vehicles.find(k => k.id === id)?.modelUrl).toBe("./assets/karts/" + id + "/kart.glb.gz");
  }
  for (const roster of [mixed, mixed.slice().reverse(), ["wolverine"], ["rudolf8"]]) {
    const opts = await options(standard, "village_I04", roster);
    const world = createWorld(opts);
    const legacy = createWorld({ ...opts, engine: "race-core" });
    advance(legacy, standard.map(() => 1), 200);
    advance(world, standard.map(() => 1), 150);
    for (const seat of standard) {
      expect(legacy.driver(seat).contactSeq).toBe(0);
      expect(world.driver(seat).contactSeq).toBe(0);
    }
    const gap = (front: number, rear: number) => {
      const halfLength = (seat: number) => {
        const bytes = configs.get(opts.spec.entries[seat].kartId)!.bytes;
        return new DataView(bytes.buffer, bytes.byteOffset).getFloat32(88, true);
      };
      return world.frame(front).state.x - world.frame(rear).state.x - halfLength(front) - halfLength(rear);
    };
    expect(gap(1, 3)).toBeGreaterThan(0);
    advance(world, standard.map(() => 1), 50);
    for (const seat of standard) {
      expect(world.frame(seat).state.forwardSpeed).toBeGreaterThan(0);
      if (roster.length === 1) expect(world.driver(seat).contactSeq).toBe(0);
    }
    if (roster.length > 1) {
      expect(world.driver(1).contacts & (1 << 3)).toBe(1 << 3);
      expect(world.driver(3).contacts & (1 << 1)).toBe(1 << 1);
      expect(gap(1, 3)).toBeCloseTo(0, 3);
      expect(world.frame(1).state.vx).toBeCloseTo(world.frame(3).state.vx, 3);
    }
  }
});

test("mixed grid, release, repeated reset and recovery on every admitted track", async () => {
  for (const { id, laps } of catalog.tracks) {
    const opts = await options(standard, id, mixed);
    const world = createWorld(opts);
    advance(world, standard.map(() => 1), 150);
    for (const seat of standard) {
      const { state, race } = world.frame(seat);
      expect(state.grounded && state.planarSpeed > 0 && !state.resetCount && !state.collisionCount, id).toBe(true);
      expect(race.lapsTarget).toBe(laps);
      expect(world.driver(seat).contactSeq).toBe(0);
    }
    for (let press = 1; press <= 2; press++) {
      advance(world, standard.map(() => 64), 2);
      advance(world, []);
      for (const seat of standard) {
        expect(world.driver(seat), id).toMatchObject({ resetSeq: press, protected: true, contactSeq: 0 });
        expect(world.frame(seat).race.lap, id).toBe(0);
        expect(world.frame(seat).state.grounded, id).toBe(true);
      }
    }
    console.log("grid/reset", id, opts.scene.gridEntries, opts.scene.points);
  }
});

test("mine_S03 uses KartSim wheel contact to distinguish the deck from the reset surface", async () => {
  const id = "mine_S03";
  const opts = await options([0, 1], id, ["cotton1"]);
  const track = createKartSimTrack((await loadTrack(id, "public/assets")).collision, id);
  const config = configs.get("cotton1")!;
  const cases = [
    { pose: [586.7831420898438, 54.97441482543945, -964.627685546875, 1.60385794127946], reset: false },
    { pose: [558.7123616536459, 46.85521952311198, -932.9283447265625, 0], reset: true },
  ] as const;
  for (const { pose, reset } of cases) {
    const [startX, startY, startZ, yaw] = pose;
    const practice = new KartSimVehicle(track, config.kart, config.meta, opts.spec.channel,
      { x: startX, y: startY, z: startZ }, yaw);
    practice.step(0.002, {});
    expect(practice.consumeResetRequest()).toBe(reset);
    const starts = opts.scene.starts.slice();
    starts[0] = [...pose];
    const settings = { ...opts, scene: { ...opts.scene, starts } };
    const world = createWorld(settings);
    const predictor = createPredictor(settings, 0, "client");
    predictor.restore(unpackSeatSnapshot(world.snapshotFor(0, clock)));
    advance(world, []);
    predictor.step(0);
    expect(world.driver(0).resetSeq).toBe(Number(reset));
    expect(world.frame(0).state.resetCount).toBe(Number(reset));
    deepStrictEqual(predictor.frame(), world.frame(0));
  }
});

test("mapped manual resets stay on deck and automatic recovery reads the same TRK2 table", async () => {
  let mapped = 0;
  for (const [id, mappings] of Object.entries(pack.resets)) {
    const { scene } = await options([0, 1], id);
    const car = new RaceCar(compiled, { ...scene, config: configs.get("cotton6")!.bytes }, 0);
    const initial = car.checkpoint();
    const race = 12 + 416 - 140;
    for (const { index, from } of mappings) {
      expect(from).toBeLessThanOrEqual(index);
      const view = new DataView(initial.buffer);
      view.setInt32(race + 104, index, true);
      view.setInt32(race + 112, index, true);
      car.restore(initial);
      car.step(64);
      const { state, race: current } = car.frame();
      const [x, y, z] = scene.resets[index];
      expect(state.grounded && !state.resetCount && !current.lap, id + "/" + index).toBe(true);
      expect(Math.hypot(state.x - x, state.y - y, state.z - z)).toBeLessThan(0.11);
      mapped++;
    }
    // Drop below a real route sample. The core may reacquire a neighbouring
    // segment at this altitude, so compare with the actual respawn index.
    car.restore(initial);
    const [x, y, z, yaw] = scene.resets[mappings[0].index];
    car.core.gf3044RaceSetPose(x, y - 80, z, yaw);
    car.step(0);
    const { state, race: recovery } = car.frame();
    expect(state.resetCount).toBe(1);
    deepStrictEqual([state.x, state.y, state.z, state.yaw], scene.resets[recovery.routeIndex]);
    console.log("redirects", id, mappings.length, "automatic", recovery.routeIndex);
  }
  expect(mapped).toBeGreaterThan(0);
});

// Same route-following controller as the canal regression. It issues only
// button masks. Speed cap and lateral target are part of each recorded run.
function drive(route: Route, { state, race }: Gf3044RaceFrame, limit: number, side: number) {
  const speed = state.planarSpeed;
  const lookAhead = Math.min(22, 7 + speed * 0.55);
  const braking = 17;
  const range = Math.max(32, speed ** 2 / (2 * braking) + speed * 0.08);
  const cap = (curvature: number) => 114 / Math.max(0.02, Math.abs(curvature));
  const distance = (progress: number) => (progress - race.progress + route.length) % route.length;
  let target = route.pointAt(race.routeIndex + 1);
  let bound = Math.min(limit ** 2, cap(route.pointAt(race.routeIndex).curvature));
  for (let offset = 1; offset < route.points.length; offset++) {
    const point = route.pointAt(race.routeIndex + offset);
    if (distance(target.s) < lookAhead) target = point;
    if (distance(point.s) > range) break;
    bound = Math.min(bound, cap(point.curvature) + 2 * braking * distance(point.s));
  }
  const heading = Math.atan2(target.p[0] + target.f[2] * side - state.x,
    target.p[2] - target.f[0] * side - state.z) - state.yaw;
  const error = Math.atan2(Math.sin(heading), Math.cos(heading));
  let steer = Math.abs(error) > 0.032 ? Math.sign(error) : 0;
  if (state.grounded && Math.abs(state.forwardSpeed) > 5 &&
      Math.abs(state.lateralSpeed / state.forwardSpeed) >= 0.21 && steer * state.lateralSpeed < 0) steer = 0;
  return (speed < Math.sqrt(bound) - 2.5 ? 1 : speed > Math.sqrt(bound) ? 2 : 0) |
    (steer > 0 ? 4 : steer < 0 ? 8 : 0);
}

function trackRoute(id: string) {
  const tracks = JSON.parse(readFileSync("public/assets/tracks.json", "utf8")) as
    { id: string; start: [number, number, number] }[];
  return new Route(JSON.parse(readFileSync("public/assets/tracks/" + id + "/route.json", "utf8")),
    tracks.find(t => t.id === id)!.start);
}

async function verifyRaces(engine?: SimulationOptions["engine"]) {
  let replayed = false;
  for (const [id, witness] of Object.entries(verified)) {
    const { speed, side } = witness;
    const lapSteps = engine === "race-core" ? witness.raceCoreLapSteps : witness.lapSteps;
    const opts = { ...await options([0, 1], id), engine };
    const route = trackRoute(id);
    const world = createWorld(opts);
    const masks = new Uint8Array(8);
    let replay: World | undefined;
    let replayUntil = 0;
    for (let step = 1; step <= lapSteps.at(-1)! && !world.done; step++) {
      const frame = world.frame(0);
      if ((step - 1) % 8 === 0) masks[0] = drive(route, frame, speed, side);
      const input = { step, masks, dnfBefore: step === 1 ? 2 : 0 };
      world.step(input);
      if (replay && step <= replayUntil) {
        replay.step(input);
        deepStrictEqual(world.checkpoint(), replay.checkpoint());
        if (step === replayUntil) replayed = true;
      } else if (!replay && opts.scene.mechanics.length && !world.frame(0).state.grounded) {
        const cp = world.checkpoint();
        const data = new DataView(cp.cars[0].checkpoint.buffer);
        const jumping = engine === "race-core" ? data.getUint32(544, true) && data.getFloat32(548, true) > 0
          : world.frame(0).state.verticalSpeed > 0;
        if (jumping) {
          replay = createWorld(opts);
          replay.restore(decodeWorldCheckpoint(encodeWorldCheckpoint(cp)));
          replayUntil = step + 500;
        }
      }
    }
    expect(world.frame(0).state.resetCount, id).toBe(0);
    expect(world.frame(0).race.finished, id).toBe(true);
    deepStrictEqual(world.driver(0).lapSteps, lapSteps, id);
    console.log("finish", engine ?? "default", id, lapSteps, "replayThrough", replayUntil);
  }
  expect(replayed).toBe(true);
}

test("default KartSim races complete verified TRK2 laps and replay CP4 during a live jump", async () => {
  test.setTimeout(120000);
  await verifyRaces();
});

test("legacy RaceCore races match original lap steps and replay CP3 during a live jump", async () => {
  test.setTimeout(120000);
  await verifyRaces("race-core");
});

test("eight different karts finish on expanded tracks without a reset loop at mine_S03", async () => {
  test.setTimeout(120000);
  for (const id of ["factory_I08", "forest_I04", "mine_S03", "tomb_I04"] as const) {
    const { speed, side } = verified[id];
    const route = trackRoute(id);
    const world = createWorld(await options(standard, id, mixed));
    const masks = new Uint8Array(8);
    while (!world.done) {
      if (world.stepNumber % 8 === 0) {
        for (const seat of standard) masks[seat] = drive(route, world.frame(seat), speed, side);
      }
      world.step({ step: world.stepNumber + 1, masks });
    }
    for (const seat of standard) {
      const label = id + "/" + mixed[seat];
      expect(world.driver(seat).finishStep, label).not.toBeNull();
      expect(world.driver(seat).lapSteps, label).toHaveLength(practiceLapRule(id).laps);
      expect(world.driver(seat).resetSeq, label).toBe(0);
    }
    console.log("mixed", id, standard.map(seat => [world.driver(seat).finishStep, world.driver(seat).resetSeq]));
  }
});
