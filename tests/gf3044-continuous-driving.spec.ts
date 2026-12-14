import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "playwright/test";
import {
  bindGf3044RaceCore,
  GF3044_RACE_EVENT_TYPE,
  GF3044_RACE_REPLAY_STRIDE,
  validateGf3044RaceFrame,
  type Gf3044RaceCoreExports,
  type Gf3044RaceCoreRuntime,
  type Gf3044RaceEvent,
} from "../src/game/gf3044-race-core";
import { SteeringOwnership } from "../src/game/input";
import { resolveKartTuning } from "../src/game/kart-tuning";
import type { VehicleInput } from "../src/game/vehicle";
import { loadTrack } from "./support/drift-course";

const binary = readFileSync("experiments/gf3044-race-core/gf3044-race-core.wasm");
const module = new WebAssembly.Module(binary);
const rates = [30, 60, 120, 144, 240];
const stride = GF3044_RACE_REPLAY_STRIDE;
type Command = [number, VehicleInput];
type Pose = { x: number; y: number; z: number; yaw: number; speed: number };

function session() {
  const core = new WebAssembly.Instance(module).exports as Gf3044RaceCoreExports;
  const race = bindGf3044RaceCore(core);
  return { core, race };
}

test("the host refuses stale race configuration layouts and the core rejects invalid grip inputs", () => {
  const { core, race } = session();
  expect(core.gf3044RaceConfigSize()).toBe(152);
  expect(() => bindGf3044RaceCore({ ...core, gf3044RaceAbiVersion: () => 1 })).toThrow(/ABI/);
  expect(() => bindGf3044RaceCore({ ...core, gf3044RaceConfigSize: () => 112 })).toThrow(/布局/);
  const meta = JSON.parse(readFileSync("public/assets/karts/cotton6/kart_meta.json", "utf8"));
  const { tuning } = resolveKartTuning("cn-s7", "cotton6", meta);
  race.configure(tuning, 2);
  expect(() => race.configure({ ...tuning, frontGripFactor: NaN }, 1)).toThrow(/配置/);
  expect(() => race.configure({ ...tuning, steerConstraint: 0 }, 1)).toThrow(/配置/);
  expect(() => race.configure({ ...tuning, supportDimensions: { halfWidth: 0, halfLength: 1 } }, 1))
    .toThrow(/配置/);
  expect(race.readRace().lapsTarget).toBe(2);
});

async function prepare(track: string, kart: string, spawn: number | Pose = 0, speed = 0) {
  const { route, collision } = await loadTrack(track);
  const geometry = collision.coreGeometry();
  const mechanics = collision.mechanicGeometry(track, false);
  const meta = JSON.parse(readFileSync(`public/assets/karts/${kart}/kart_meta.json`, "utf8"));
  const { tuning } = resolveKartTuning("cn-s7", kart, meta);
  let pose: Pose;
  if (typeof spawn === "number") {
    const point = route.points.reduce((best, candidate) =>
      Math.abs(candidate.s - spawn) < Math.abs(best.s - spawn) ? candidate : best);
    const [x, height, z] = point.p;
    const ground = collision.groundHeight(x, height, z);
    if (ground === null) throw new Error(`${track}: no ground at ${spawn}`);
    pose = { x, y: ground, z, yaw: Math.atan2(point.f[0], point.f[2]), speed };
  } else {
    pose = spawn;
  }
  return (race: Gf3044RaceCoreRuntime) => {
    race.configure(tuning, 2);
    race.loadTrack(geometry);
    race.loadMechanics(mechanics);
    race.loadRoute(route);
    race.setPose(pose.x, pose.y, pose.z, pose.yaw, pose.speed);
    race.primeThrottleHeld(pose.speed > 0);
  };
}

function compareReplay(
  name: string, setup: (race: Gf3044RaceCoreRuntime) => void, commands: Command[], steps: number,
) {
  const { core, race } = session();
  setup(race);
  const records = Buffer.alloc(steps * stride);
  const vehicle = new Uint8Array(core.memory.buffer, core.gf3044RaceStateOffset(), 212);
  const camera = new Uint8Array(core.memory.buffer, core.gf3044RaceCameraOffset(), 64);
  const progress = new Uint8Array(core.memory.buffer, core.gf3044RaceRaceStateOffset(), 152);
  const events: Gf3044RaceEvent[] = [];
  const states = [race.readState()];
  let cursor = 0;
  let held: VehicleInput = {};
  for (let step = 0; step < steps; step++) {
    while (cursor < commands.length && commands[cursor][0] === step) held = commands[cursor++][1];
    race.stepSubstep(held);
    const frame = race.readFrame();
    const fault = validateGf3044RaceFrame(frame);
    if (fault) throw new Error(`${name} step ${step + 1}: ${fault}`);
    states.push(frame.state);
    const offset = step * stride;
    records.set(vehicle, offset);
    records.set(camera, offset + vehicle.length);
    records.set(progress, offset + vehicle.length + camera.length);
    events.push(...race.drainEvents());
  }

  for (const hz of [...rates, 0]) {
    const { race: replay } = session();
    setup(replay);
    for (const [atStep, input] of commands) replay.queueReplayInput(atStep, input);
    const actualEvents: Gf3044RaceEvent[] = [];
    const jitter = [0.125, 7.5, 1.375, 33.34, 100, 16.66, 3];
    let elapsed = 0;
    let offset = 0;
    for (let frame = 0; elapsed < steps * 2; frame++) {
      const next = Math.min(steps * 2, hz ? (frame + 1) * 1000 / hz : elapsed + jitter[frame % jitter.length]);
      const samples = replay.advanceReplay((next - elapsed) / 1000);
      const expectedEnd = Math.floor((next + 1e-9) / 2) * stride;
      if (offset + samples.length !== expectedEnd) {
        throw new Error(`${name} ${hz || "jitter"} frame ${frame + 1}: expected ${expectedEnd / stride} steps, got ${(offset + samples.length) / stride}`);
      }
      if (!records.subarray(offset, expectedEnd).equals(samples)) {
        const byte = offset + samples.findIndex((value, index) => value !== records[offset + index]);
        const word = byte - byte % 4;
        const actual = new DataView(samples.buffer, samples.byteOffset).getUint32(word - offset, true);
        throw new Error(`${name} ${hz || "jitter"} first mismatch at step ${1 + Math.floor(byte / stride)} byte ${word % stride}: ${records.readUInt32LE(word)} vs ${actual}`);
      }
      offset = expectedEnd;
      elapsed = next;
      actualEvents.push(...replay.drainEvents());
    }
    expect(offset).toBe(records.length);
    expect(actualEvents).toEqual(events);
    expect(replay.stats().substeps).toBe(steps);
    expect(replay.readFrame()).toEqual(race.readFrame());
    expect(replay.mechanicState()).toEqual(race.mechanicState());
  }
  const sha256 = createHash("sha256").update(records).digest("hex");
  console.log("CONTINUOUS_REPLAY", JSON.stringify({
    name, steps, sha256, rates, jitter: true, events: events.map(({ type, step }) => [type, step]),
  }));
  return { events, states };
}

test("the live WASM clock keeps every 2 ms boundary across fractional render frames", () => {
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  const { race } = session();
  const hashes = new Set<number>();
  for (const hz of [30, 50, 60, 90, 100, 120, 144, 165, 240, 500]) {
    race.reset();
    let steps = 0;
    for (let frame = 1; frame <= 4 * hz; frame++) {
      steps += race.stepFrame(1 / hz, { throttle: 1 });
      const expected = Math.floor(frame * 500 / hz);
      if (steps !== expected) throw new Error(`${hz} Hz frame ${frame}: ${steps} vs ${expected}`);
    }
    expect(race.readState().step).toBe(2000);
    hashes.add(race.hash());
  }
  expect(hashes.size).toBe(1);
});

test("elapsed seconds stay aligned to the fixed clock for ten minutes", () => {
  const { race } = session();
  for (let frame = 1; frame <= 6000; frame++) {
    race.stepFrame(0.1, {});
    const { step, time } = race.readState();
    if (step !== frame * 50 || time !== Math.fround(frame / 10)) {
      throw new Error(`frame ${frame}: ${step} steps, ${time} s`);
    }
  }
});

test("serializing a neutral steering command keeps the live frame bit-exact", async () => {
  const setup = await prepare("village", "cotton6", 0, 35);
  const live = session().race;
  const replay = session().race;
  setup(live);
  setup(replay);
  const input = { throttle: 1, steer: -0 };
  live.stepFrame(0.02, input);
  replay.queueReplayInput(0, JSON.parse(JSON.stringify(input)));
  replay.advanceReplay(0.02);
  expect(live.readState().steer).toBe(0);
  expect(live.hash()).toBe(replay.hash());
  expect(live.readFrame()).toEqual(replay.readFrame());
});

test("queued inputs survive a pause, wrap safely and yield to live controls or restart", () => {
  const { race } = session();
  for (const invalid of [-1, 0.25, NaN, 2 ** 32]) {
    expect(() => race.queueReplayInput(invalid, {})).toThrow(RangeError);
  }
  expect(() => race.queueReplayInput(0, { steer: Infinity })).toThrow(RangeError);
  for (let step = 0; step < 256; step++) race.queueReplayInput(step, { throttle: step % 2 });
  expect(() => race.queueReplayInput(256, {})).toThrow(/已满/);
  expect(() => race.queueReplayInput(254, {})).toThrow(/顺序/);
  race.queueReplayInput(255, { brake: 1 });
  for (const invalid of [-1, NaN, Infinity, 0]) expect(race.advanceReplay(invalid)).toHaveLength(0);
  expect(race.advanceReplay(0.00199)).toHaveLength(0);
  race.resetFrameAccumulator();
  expect(race.advanceReplay(0.00001)).toHaveLength(0);
  expect(race.advanceReplay(0.5)).toHaveLength(50 * stride);
  expect(race.readState().throttle).toBe(1);
  expect(() => race.queueReplayInput(49, {})).toThrow(RangeError);
  race.queueReplayInput(256, { throttle: 0.5 });
  for (let frame = 0; frame < 4; frame++) race.advanceReplay(0.1);
  race.advanceReplay(0.012);
  expect(race.readState().brake).toBe(1);
  race.advanceReplay(0.002);
  expect(race.readState().throttle).toBe(0.5);
  race.queueReplayInput(258, { brake: 1 });
  race.stepFrame(0.002, { throttle: 1 });
  race.advanceReplay(0.002);
  expect(race.readState().throttle).toBe(1);
  race.queueReplayInput(259, { brake: 1 });
  race.reset();
  race.advanceReplay(0.002);
  expect(race.readState()).toMatchObject({ step: 1, throttle: 0, brake: 0 });
});

test("the controlled drift keeps lateral speed, awards a mini boost and reaches the wall after recovery", async () => {
  const setup = await prepare("village", "cotton6R", 0, 45);
  const { events, states } = compareReplay("controlled-drift", setup, [
    [0, { throttle: 1 }],
    [100, { throttle: 1, steer: -0.55, drift: true }],
    [235, { steer: -0.55, drift: true }],
    [250, {}],
    [305, { throttle: 1 }],
  ], 2000);
  const angle = (states[250].yaw - states[100].yaw) * 180 / Math.PI;
  expect(angle).toBeCloseTo(-13.73, 1);
  expect(states[250].yawRate * 180 / Math.PI).toBeCloseTo(-83.36, 1);
  expect(states[250].lateralSpeed).toBeCloseTo(10.74, 1);
  expect(states[250].worldSpeed * 3.6).toBeCloseTo(171.85, 1);
  expect(states[250].gauge).toBeGreaterThan(0);
  expect(states[500].worldSpeed * 3.6).toBeCloseTo(189.38, 1);
  expect(states[700].collisionCount).toBe(0);
  expect(events.slice(0, 3).map(({ type, step }) => [type, step])).toEqual([
    [GF3044_RACE_EVENT_TYPE.driftStart, 101],
    [GF3044_RACE_EVENT_TYPE.boostDrift, 306],
    [GF3044_RACE_EVENT_TYPE.driftEnd, 402],
  ]);
  expect(events.some(({ type }) => type === GF3044_RACE_EVENT_TYPE.boostStart)).toBe(false);
  expect(events.some(({ type }) => type === GF3044_RACE_EVENT_TYPE.collision)).toBe(true);
});

test("releasing Shift keeps trigger and linger, blocks re-entry, and expires the boost window", async () => {
  const setup = await prepare("village", "cotton6", 0, 35);
  const { states, events } = compareReplay("short-shift", setup, [
    [0, { throttle: 1, drift: true, steer: 0.2 }],
    [20, { throttle: 1 }],
    [120, { throttle: 1, drift: true }],
    [125, { throttle: 1 }],
    [269, {}],
    [270, { throttle: 1 }],
    [310, { throttle: 1, drift: true, steer: -0.2 }],
  ], 350);
  expect(states[21].driftPhase).toBe(1);
  expect(states[100].gauge).toBe(0);
  expect(states[121].driftPhase).toBe(2);
  expect(states[300].driftPhase).toBe(2);
  expect(states[302].driftPhase).toBe(0);
  expect(states[311].driftPhase).toBe(1);
  expect(states[350].miniBoostCount).toBe(0);
  expect(events.filter(({ type }) => type === GF3044_RACE_EVENT_TYPE.driftStart)
    .map(({ step }) => step)).toEqual([1, 311]);
});

test("resetting the pose clears steering history, pending drift and mini boost", async () => {
  const setup = await prepare("village", "cotton6", 0, 35);
  const { race } = session();
  setup(race);
  const start = race.readState();
  for (let step = 0; step < 125; step++) race.stepSubstep({ throttle: 1, drift: true, steer: 0.4 });
  race.stepSubstep({});
  expect(race.readState().drifting).toBe(true);
  race.setPose(start.x, start.y, start.z, start.yaw, 35);
  race.stepSubstep({ throttle: 1 });
  expect(race.readState()).toMatchObject({
    driftPhase: 0, drifting: false, driftPose: false, miniBoostCount: 0, steer: 0,
  });
  race.stepSubstep({ throttle: 1, drift: true, steer: -0.4 });
  expect(race.readState().driftPhase).toBe(1);
});

test("a forward drift charges the gauge from the first post-trigger lateral speed", async () => {
  const setup = await prepare("village", "cotton6", 0, 45);
  const { race } = session();
  setup(race);
  for (let step = 0; step < 100; step++) {
    race.stepSubstep({ throttle: 1, steer: -0.55, drift: true });
  }
  expect(race.readState().gauge).toBe(0);
  race.stepSubstep({ throttle: 1, steer: -0.55, drift: true });
  const { gauge, lateralSpeed } = race.readState();
  const product = Math.fround(lateralSpeed * Math.fround(0.002));
  expect(gauge).toBeGreaterThan(0);
  expect(gauge).toBe(Math.fround(3 * Math.fround(product * lateralSpeed)));
});

test("the core consumes a short throttle release and triggers only one mini boost", async () => {
  const setup = await prepare("village", "cotton6R", 0, 45);
  const { events } = compareReplay("mini-boost", setup, [
    [0, { throttle: 1 }],
    [100, { throttle: 1, steer: -0.55, drift: true }],
    [250, { throttle: 1 }],
    [252, {}],
    [253, { throttle: 1 }],
  ], 2000);
  expect(events.filter((event) => event.type === GF3044_RACE_EVENT_TYPE.boostDrift)
    .map((event) => event.step)).toEqual([254]);
});

test("autonomous replay covers both village drops and a desert drift landing", async () => {
  const village = await prepare("village", "cotton6", {
    x: 363.760894, y: 68.564201, z: -338.390374, yaw: -1.56506017, speed: 56.5,
  });
  const desert = await prepare("desert", "cotton6", 1730, 60);
  const first = compareReplay("village-drops", village, [[0, { throttle: 1 }]], 2600);
  const second = compareReplay("desert-drift", desert, [
    [0, { throttle: 1 }],
    [350, { throttle: 1, steer: -0.22, drift: true }],
    [500, { throttle: 1 }],
  ], 3000);
  const landing = (event: Gf3044RaceEvent) => event.type === GF3044_RACE_EVENT_TYPE.landing;
  expect(first.events.filter(landing)).toHaveLength(2);
  expect(second.events.find(landing)).toBeDefined();
  expect(second.events.some((event) => event.type === GF3044_RACE_EVENT_TYPE.driftStart)).toBe(true);
});

interface SpeedCapture {
  track: string;
  car: string;
  channel: string;
  perfectStartBoost: boolean;
  keys: [number, string, number][];
  samples: { request: number; before: number; after: number; nativeKmh: number }[];
}

const settleSteps = 60;

function captureCommands(keys: SpeedCapture["keys"]): Command[] {
  const steering = new SteeringOwnership();
  const held = new Set<string>();
  return keys.map(([seconds, key, down]) => {
    if (down) held.add(key);
    else held.delete(key);
    if (key === "left" || key === "right") {
      if (down) steering.press(key, key === "left" ? -1 : 1);
      else steering.release(key);
    }
    return [settleSteps + Math.ceil((seconds - 1e-9) * 500), {
      throttle: Number(held.has("up")), brake: Number(held.has("down")),
      steer: -steering.steer, drift: held.has("shift"), boost: held.has("ctrl"),
    }];
  });
}

for (const [capture, through, count] of [["s7", 6.65, 14], ["later-turn", 9.5, 15]] as const) {
  test(`continuous WASM matches all GF3044 ${capture} speed windows within 5 km/h`, async ({}, testInfo) => {
    const path = `tests/fixtures/gf3044-village-cotton6-${capture}.json`;
    const fixture: SpeedCapture = JSON.parse(readFileSync(path, "utf8"));
    expect(fixture).toMatchObject({
      track: "village", car: "cotton6", channel: "cn-s7", perfectStartBoost: false,
    });
    const setup = await prepare(fixture.track, fixture.car);
    const stepAt = (seconds: number) => settleSteps + Math.round(seconds * 500);
    const steps = stepAt(fixture.samples.at(-1)!.after);
    const { events, states } = compareReplay(capture, setup, captureCommands(fixture.keys), steps);
    const speeds = states.map(({ worldSpeed }) => worldSpeed * 3.6);
    const collision = events.find((event) => event.type === GF3044_RACE_EVENT_TYPE.collision);
    const windows = fixture.samples.filter(({ request }) => request >= 0 && request <= through)
      .map(({ request, before, after, nativeKmh }) => {
        const speed = speeds[stepAt((before + after) / 2)];
        const errors = speeds.slice(stepAt(before), stepAt(after) + 1)
          .map((value) => Math.abs(value - nativeKmh));
        const { collisionCount, boostCount } = states[stepAt(after)];
        return { request, nativeKmh, speed, delta: speed - nativeKmh, maxError: Math.max(...errors),
          collisionCount, boostCount };
      });
    expect(events.some((event) => event.type === GF3044_RACE_EVENT_TYPE.driftStart)).toBe(true);
    expect(events.some((event) => event.type === GF3044_RACE_EVENT_TYPE.boostStart)).toBe(false);
    const report = {
      capture, through, count: windows.length,
      midpointWithin5: windows.filter((row) => Math.abs(row.delta) <= 5).length,
      windowWithin5: windows.filter((row) => row.maxError <= 5).length,
      firstOutside5: windows.find((row) => Math.abs(row.delta) > 5) ?? null,
      maxDelta: Math.max(...windows.map((row) => Math.abs(row.delta))),
      maxWindowError: Math.max(...windows.map((row) => row.maxError)),
      collisionSeconds: collision ? (collision.step - settleSteps) / 500 : null,
    };
    console.log("NATIVE_SPEED_DIAGNOSTIC", JSON.stringify(report));
    await testInfo.attach(`${capture}-windows.json`, {
      contentType: "application/json", body: JSON.stringify({ ...report, windows }, null, 2),
    });
    expect(windows).toHaveLength(count);
    for (const row of windows) {
      expect(row.maxError, `${row.request}s (${row.speed} vs ${row.nativeKmh})`).toBeLessThanOrEqual(5);
      expect(row.collisionCount, `${row.request}s`).toBe(0);
      expect(row.boostCount, `${row.request}s`).toBe(0);
    }
  });
}
