import { deepStrictEqual } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "playwright/test";
import { buildMultiplayerPack } from "../scripts/duel-scene";
import { MAX_SEATS, SNAPSHOT_STEPS, STEP_MS, unpackSeatSnapshot, type SeatSnapshot } from "../src/online/protocol";
import {
  createPredictor, createRaceSpec, createWorld, loadKartConfigs, loadTrackScene,
  type SimulationOptions, type World,
} from "../src/online/simulation";
import { Clock, Timeline } from "../src/online/timeline";
import { startIsolatedViteServer } from "./support/isolated-vite";

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path));
test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

const raceId = "12345678-aaaa-4bbc-aabb-0123456789ab";
let options: SimulationOptions;

test.beforeAll(async () => {
  const bytes = readFileSync("experiments/gf3044-race-core/gf3044-race-core.wasm");
  const { files, manifest } = await buildMultiplayerPack(bytes, "chase-camera");
  const read = async (path: string) => files.get(path.replace(/^\.\//, ""))!;
  const entries = [0, 1, 2].map(seat => ({ seat, grid: seat, kartId: "cotton6" }));
  const spec = await createRaceSpec(manifest, raceId, "village_I04", entries);
  options = {
    spec, module: new WebAssembly.Module(bytes),
    scene: await loadTrackScene(read, manifest, spec.trackId),
    configs: await loadKartConfigs(read, manifest),
  };
});

function advance(world: World, until: number, mask: number) {
  const masks = new Uint8Array(MAX_SEATS);
  masks[0] = mask;
  while (world.stepNumber < until) world.step({ step: world.stepNumber + 1, masks });
}

function drift() {
  const world = createWorld(options);
  advance(world, 601, 1);
  advance(world, 782, 25);
  advance(world, 875, 5);
  return world;
}

function snapshot(world: World, seat = 0, ack = 0) {
  return unpackSeatSnapshot(world.snapshotFor(seat, { ack, now: world.stepNumber * STEP_MS, lastInputStep: 0 }));
}

function client(seat: number, rtt = 0) {
  const clock = new Clock();
  clock.rtt = rtt;
  return new Timeline(createPredictor(options, seat, "client"), seat, raceId, 0, clock);
}

for (const rtt of [0, 423]) {
  test(`mini boost uses the predicted car's projection across snapshots at ${rtt} ms RTT`, () => {
    const world = drift();
    const timeline = client(0, rtt);
    const lead = rtt ? 50 : 3;
    const lag = Math.ceil(rtt / (2 * STEP_MS)) + lead;
    const packets = new Map<number, SeatSnapshot>();
    const edges = new Map([[1056, 0], [1071, 1], [1111, 0]]);
    let ack = 0;
    let mask = 5;
    let previousFov = 0;
    let active = 0;
    let disagreement = false;
    for (let step = 875; step <= 1275; step++) {
      const at = (step - lead) * STEP_MS;
      const edge = edges.get(step);
      if (edge !== undefined) {
        mask = edge;
        expect(timeline.edge(mask, at)?.step).toBe(step);
        ack++;
      }
      advance(world, step, mask);
      if (step % SNAPSHOT_STEPS === 0) packets.set(step, snapshot(world, 0, ack));
      const received = packets.get(step - lag);
      if (received) timeline.accept(received);
      if (step < 1055) continue;
      const frame = timeline.sample(at)!;
      deepStrictEqual(frame.local, world.frame(0));
      const { state, camera } = frame.local;
      if (state.boostKind === 2) active++;
      if (state.boostKind !== frame.confirmed.state.boostKind) disagreement = true;
      const speedFov = 62 + 5 * Math.min(1, state.planarSpeed / 50);
      deepStrictEqual(frame.camera, { ...camera, fov: frame.camera.fov });
      expect(frame.camera.fov).toBeCloseTo(speedFov, 4);
      if (previousFov) expect(Math.abs(frame.camera.fov - previousFov)).toBeLessThan(0.1);
      previousFov = frame.camera.fov;
    }
    expect(active).toBe(40);
    expect(disagreement).toBe(true);
  });
}

test("RaceView projects the predicted mini boost pose without the raw FOV step", async ({ page }) => {
  test.setTimeout(60_000);
  const world = drift();
  advance(world, 1055, 5);
  advance(world, 1070, 0);
  const timeline = client(0);
  timeline.accept(snapshot(world));
  timeline.edge(1, 1068 * STEP_MS);
  timeline.edge(0, 1108 * STEP_MS);
  const frames = [1070, 1079, 1110, 1119].map(step => timeline.sample((step - 3) * STEP_MS)!);
  expect(frames.map(frame => frame.local.state.boostKind)).toEqual([0, 2, 2, 0]);
  const server = await startIsolatedViteServer("mp-chase-camera", {
    logLevel: "silent", optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    await page.goto(server.resolvedUrls!.local[0]);
    const rendered = await page.evaluate(async ({ frames, spec }) => {
      const { RaceView } = await import("/src/online/race-view.ts");
      const view = new RaceView(document.querySelector("#game-canvas"), document.querySelector("#game-ui"),
        () => {}, () => {});
      await view.load(spec);
      view.start(0, spec);
      const values = frames.map(frame => {
        view.render(frame, frame.elapsed, new Map());
        const { camera } = view.world;
        const projection = 360 / Math.PI * Math.atan(1 / camera.projectionMatrix.elements[5]);
        return { position: camera.position.toArray(), projection };
      });
      view.stop();
      return values;
    }, { frames, spec: options.spec });
    for (const [index, frame] of frames.entries()) {
      const pose = frame.local.camera;
      expect(rendered[index].position).toEqual([pose.x, pose.y, pose.z]);
      expect(rendered[index].projection).toBeCloseTo(frame.camera.fov, 5);
    }
  } finally {
    server.httpServer?.closeAllConnections();
    await server.close();
  }
});

test("same-step correction, reconnect during a mini boost and reset reselect the current camera", () => {
  const world = drift();
  advance(world, 1055, 5);
  advance(world, 1070, 0);
  const timeline = client(0);
  timeline.accept(snapshot(world));
  timeline.edge(1, 1068 * STEP_MS);
  const at = 1072 * STEP_MS;
  const predicted = timeline.sample(at)!;
  expect(predicted.local.state.boostKind).toBe(2);
  advance(world, 1075, 0);
  timeline.accept(snapshot(world, 0, 1));
  const corrected = timeline.sample(at)!;
  expect(corrected.local.state.step).toBe(predicted.local.state.step);
  expect(corrected.local.state.boostKind).toBe(0);
  expect(corrected.camera).toEqual(world.frame(0).camera);
  advance(world, 1080, 1);
  const reconnected = client(0);
  reconnected.accept(snapshot(world));
  const active = reconnected.sample(1077 * STEP_MS)!;
  expect(active.local.state.boostKind).toBe(2);
  expect(active.camera.fov).toBeCloseTo(world.frame(0).camera.fov - 6, 5);
  advance(world, 1081, 64);
  reconnected.accept(snapshot(world));
  const reset = reconnected.sample(1078 * STEP_MS)!;
  expect(reset.snapshot.local.resetSeq).toBe(1);
  expect(reset.camera).toEqual(world.frame(0).camera);
});

test("spectators interpolate projected endpoints and switch car and camera together", () => {
  const world = drift();
  advance(world, 1055, 5);
  const masks = new Uint8Array(MAX_SEATS);
  world.step({ step: 1056, masks, dnfBefore: 1 << 1 });
  advance(world, 1070, 0);
  const timeline = client(1);
  const before = snapshot(world, 1);
  timeline.accept(before);
  advance(world, 1090, 1);
  const during = snapshot(world, 1);
  timeline.accept(during);
  const rawFov = world.frame(0).camera.fov;
  const sample = (step: number) => timeline.sample((step + 38) * STEP_MS)!;
  const middle = sample(1080);
  expect(middle.follow?.seat).toBe(0);
  expect(middle.camera.fov).toBeCloseTo((before.follow!.camera.fov + rawFov - 6) / 2, 5);
  expect(middle.snapshot.follow!.camera.fov).toBe(rawFov);
  expect(middle.camera.targetX).toBeCloseTo(middle.remotes[0].x, 4);
  advance(world, 1110, 0);
  const after = snapshot(world, 1);
  timeline.accept(after);
  expect(sample(1100).camera.fov).toBeCloseTo((rawFov - 6 + after.follow!.camera.fov) / 2, 5);
  masks[2] = 1;
  world.step({ step: 1111, masks, dnfBefore: 1 });
  const switched = snapshot(world, 1);
  timeline.accept(switched);
  const frame = sample(1101);
  expect(frame.follow?.seat).toBe(2);
  expect(frame.camera).toEqual(switched.follow!.camera);
  expect(frame.remotes[1]).toEqual(switched.remotes[1]);
  expect(frame.camera.targetX).toBeCloseTo(frame.remotes[1].x, 4);
});
