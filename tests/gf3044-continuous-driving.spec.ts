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
  const speeds = [race.readState().worldSpeed * 3.6];
  let cursor = 0;
  let held: VehicleInput = {};
  for (let step = 0; step < steps; step++) {
    while (cursor < commands.length && commands[cursor][0] === step) held = commands[cursor++][1];
    race.stepSubstep(held);
    const frame = race.readFrame();
    const fault = validateGf3044RaceFrame(frame);
    if (fault) throw new Error(`${name} step ${step + 1}: ${fault}`);
    speeds.push(frame.state.worldSpeed * 3.6);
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
    const jitter = [0.125, 7.5, 1.375, 33.34, 100, 16.66, 3, 500, 499];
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
  return { events, speeds, records, final: race.readFrame() };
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

test("a stale replay layout is rejected before any steps are committed", () => {
  const { core } = session();
  for (const incompatible of [
    { gf3044RaceEventCapacity: () => 128 },
    { gf3044RaceReplayStride: () => 424 },
    { gf3044RaceReplayOffset: () => core.gf3044RaceTrackOffset() },
    { gf3044RaceQueueInput: undefined },
  ]) {
    expect(() => bindGf3044RaceCore({ ...core, ...incompatible } as WebAssembly.Exports))
      .toThrow(/回放 ABI/);
  }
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

test("live and replay clamp one stall at 500 ms and discard excess time", () => {
  for (const ms of [0, 1, 2, 16, 17, 99, 100, 101, 250, 499, 500, 501, 5000]) {
    const { race: live } = session();
    const { race: replay } = session();
    const steps = Math.floor(Math.min(ms, 500) / 2);
    replay.queueReplayInput(0, { throttle: 1 });
    expect(live.stepFrame(ms / 1000, { throttle: 1 })).toBe(steps);
    expect(replay.advanceReplay(ms / 1000)).toHaveLength(steps * stride);
    expect(live.stepFrame(0.001, { throttle: 1 })).toBe(Math.min(ms, 500) % 2);
    replay.advanceReplay(0.001);
    expect(live.readFrame()).toEqual(replay.readFrame());
    expect(live.drainEvents()).toEqual(replay.drainEvents());
  }
});

test("live input starts on the first tick at or after each edge, including a primed start", () => {
  const { race: reference } = session();
  const { race: live } = session();
  reference.stepSubstep({});
  reference.primeStartBoost();
  reference.stepSubstep({ throttle: 1 });
  reference.stepSubstep({});
  live.stepFrame(0.001, {});
  live.primeStartBoost();
  live.stepFrame(0.00125, { throttle: 1 });
  expect(live.readState().throttle).toBe(0);
  live.stepFrame(0.00075, { throttle: 1 });
  live.stepFrame(0.003, {});
  expect(live.readFrame()).toEqual(reference.readFrame());
  expect(live.drainEvents()).toEqual(reference.drainEvents());
  expect(live.drainEvents()).toEqual([]);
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
  expect(race.advanceReplay(0.1)).toHaveLength(50 * stride);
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

test("the controlled drift continues through throttle release, reapplication and wall contact", async () => {
  const setup = await prepare("village", "cotton6R", 0, 45);
  const { events } = compareReplay("controlled-drift", setup, [
    [0, { throttle: 1 }],
    [100, { throttle: 1, steer: -0.55, drift: true }],
    [235, { steer: -0.55, drift: true }],
    [250, {}],
    [305, { throttle: 1 }],
  ], 2000);
  const types = events.map((event) => event.type);
  expect(types).not.toContain(GF3044_RACE_EVENT_TYPE.boostStart);
  expect(types).toEqual(expect.arrayContaining([
    GF3044_RACE_EVENT_TYPE.driftStart, GF3044_RACE_EVENT_TYPE.driftEnd,
    GF3044_RACE_EVENT_TYPE.collision,
  ]));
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

const shortDriftKeys: SpeedCapture["keys"] = [
  [0.055782899959012866, "up", 1],
  [4.83724619995337, "right", 1],
  [4.975425099954009, "shift", 1],
  [5.08795930002816, "shift", 0],
  [5.2557579999556765, "right", 0],
  [5.275078000035137, "left", 1],
  [5.494360000011511, "left", 0],
  [5.556058699963614, "up", 0],
  [5.680426100036129, "up", 1],
];

for (const [key, down, edgeMs, endMs] of [["shift", 1, 4934, 5828], ["left", 0, 6688, 9800]] as const) {
  test(`the ${key} edge at ${edgeMs} ms stays one tick apart in live input and autonomous replay`, async () => {
    const source: SpeedCapture["keys"] = key === "shift" ? shortDriftKeys :
      JSON.parse(readFileSync("tests/fixtures/gf3044-village-cotton6-later-turn.json", "utf8")).keys;
    const setup = await prepare("village", "cotton6");
    const steps = settleSteps + endMs / 2;
    const keys = source.filter(([seconds]) => seconds * 1000 < endMs);
    const edge = keys.findIndex(([, input, pressed]) => input === key && pressed === down);
    expect(edge).toBeGreaterThan(0);
    const pair = [edgeMs, edgeMs + 2].map(at => {
      const inputs = keys.slice();
      inputs[edge] = [at / 1000, key, down];
      const commands = captureCommands(inputs);
      const reference = compareReplay(`${key}@${at}`, setup, commands, steps);
      for (const hz of [30, 144]) {
        const { race } = session();
        setup(race);
        let elapsed = 0;
        let held: VehicleInput = {};
        let cursor = 0;
        const events: Gf3044RaceEvent[] = [];
        for (let frame = 1; elapsed < steps * 2; frame++) {
          const end = Math.min(steps * 2, frame * 1000 / hz);
          while (cursor < inputs.length) {
            const change = settleSteps * 2 + inputs[cursor][0] * 1000;
            if (change > end) break;
            if (change > elapsed) race.stepFrame((change - elapsed) / 1000, held);
            held = commands[cursor++][1];
            elapsed = change;
          }
          if (end > elapsed) race.stepFrame((end - elapsed) / 1000, held);
          elapsed = end;
          events.push(...race.drainEvents());
        }
        expect(events).toEqual(reference.events);
        expect(race.readFrame()).toEqual(reference.final);
      }
      return reference.records;
    });
    const firstByte = pair[0].findIndex((value, index) => value !== pair[1][index]);
    expect(Math.floor(firstByte / stride) + 1).toBe(settleSteps + edgeMs / 2 + 1);
  });
}

for (const [capture, through] of [["s7", 6.65], ["later-turn", 9.5]] as const) {
  test(`continuous WASM measures the GF3044 ${capture} speed windows`, async ({}, testInfo) => {
    const path = `tests/fixtures/gf3044-village-cotton6-${capture}.json`;
    const fixture: SpeedCapture = JSON.parse(readFileSync(path, "utf8"));
    expect(fixture).toMatchObject({
      track: "village", car: "cotton6", channel: "cn-s7", perfectStartBoost: false,
    });
    const setup = await prepare(fixture.track, fixture.car);
    const stepAt = (seconds: number) => settleSteps + Math.round(seconds * 500);
    const steps = stepAt(fixture.samples.at(-1)!.after);
    const { events, speeds } = compareReplay(capture, setup, captureCommands(fixture.keys), steps);
    const collision = events.find((event) => event.type === GF3044_RACE_EVENT_TYPE.collision);
    const windows = fixture.samples.filter(({ request }) => request >= 0 && request <= through)
      .map(({ request, before, after, nativeKmh }) => {
        const speed = speeds[stepAt((before + after) / 2)];
        const errors = speeds.slice(stepAt(before), stepAt(after) + 1)
          .map((value) => Math.abs(value - nativeKmh));
        return { request, nativeKmh, speed, delta: speed - nativeKmh, maxError: Math.max(...errors) };
      });
    expect(windows.length).toBeGreaterThan(0);
    expect(windows.every((entry) => Number.isFinite(entry.maxError))).toBe(true);
    expect(events.some((event) => event.type === GF3044_RACE_EVENT_TYPE.driftStart)).toBe(true);
    expect(events.some((event) => event.type === GF3044_RACE_EVENT_TYPE.boostStart)).toBe(false);
    const report = {
      capture, through, count: windows.length,
      midpointWithin5: windows.filter((row) => Math.abs(row.delta) <= 5).length,
      windowWithin5: windows.filter((row) => row.maxError <= 5).length,
      firstOutside5: windows.find((row) => Math.abs(row.delta) > 5) ?? null,
      maxDelta: Math.max(...windows.map((row) => Math.abs(row.delta))),
      collisionSeconds: collision ? (collision.step - settleSteps) / 500 : null,
    };
    console.log("NATIVE_SPEED_DIAGNOSTIC", JSON.stringify(report));
    await testInfo.attach(`${capture}-windows.json`, {
      contentType: "application/json", body: JSON.stringify({ ...report, windows }, null, 2),
    });
  });
}
