/*
 * GF3044 frame clock / substep boundary and input-edge replay.
 *
 * Native evidence level: asm for 0xA34B40 in the same GF3044 PE snapshot.
 * docs/gf3044-driving-boundary.md records that it clamps the per-frame
 * integer-millisecond delta to 500 ms, splits it into steps of at most 2 ms,
 * and consumes a shorter trailing remainder as its own step.
 *
 * Input-edge splitting and pause/reset are browser host contracts (CORE-A08
 * slice), not native-proven sampling or pause rules. The same frame/edge
 * sequence is deterministic; different refresh-rate chunking consumes the
 * same total time but produces a different step partition.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import {
  GF3044_FRAME_CLOCK_MAX_BACKLOG_MS,
  GF3044_FRAME_CLOCK_MAX_STEP_MS,
  Gf3044FrameClock,
  replayInputFrame,
  type FrameReplayResult,
  type Gf3044FrameClockWasmModule,
  type InputTransition,
} from "../src/game/gf3044-frame-clock";
import { FIXED_STEP_SECONDS, KartVehicle } from "../src/game/vehicle";
import type { KartInput } from "../src/types";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(
  repo,
  "experiments",
  "gf3044-frame-clock",
  "gf3044-frame-clock.wasm",
);

test.beforeAll(() => {
  execFileSync("node", [join(repo, "wasm-src", "build-frame-clock.mjs")], {
    stdio: "inherit",
  });
});

function instantiate(): Gf3044FrameClockWasmModule {
  const instance = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(wasmPath)),
  );
  const exports = instance.exports;
  return {
    memory: new DataView((exports.memory as WebAssembly.Memory).buffer),
    stateSize: (exports.gf3044FrameClockStateSize as () => number)(),
    reset: exports.gf3044FrameClockReset as (ptr: number) => void,
    push: exports.gf3044FrameClockPush as (
      ptr: number,
      elapsedMs: number,
    ) => number,
    take: exports.gf3044FrameClockTake as (
      ptr: number,
      maxStepMs: number,
    ) => number,
    pending: exports.gf3044FrameClockPending as (ptr: number) => number,
  };
}

function drain(clock: Gf3044FrameClock): number[] {
  const steps: number[] = [];
  for (;;) {
    const dt = clock.take();
    if (!(dt > 0)) break;
    steps.push(dt);
  }
  return steps;
}

function frameSteps(elapsedMs: number): number[] {
  const clock = new Gf3044FrameClock(instantiate());
  clock.push(elapsedMs);
  return drain(clock);
}

function expectSteps(actual: number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  for (let i = 0; i < expected.length; i++) {
    expect(actual[i], `step ${i}`).toBeCloseTo(expected[i], 9);
  }
}

function keys(overrides: Partial<KartInput> = {}): KartInput {
  return {
    throttle: false,
    brake: false,
    steer: 0,
    drift: false,
    boost: false,
    ...overrides,
  };
}

function stepsFor(
  clock: Gf3044FrameClock,
  startMs: number,
  endMs: number,
  initial: KartInput,
  transitions: InputTransition[],
): FrameReplayResult {
  clock.push(endMs - startMs);
  return replayInputFrame(
    startMs,
    endMs,
    initial,
    transitions,
    (maxStepMs) => clock.take(maxStepMs),
  );
}

test("the frame-clock kernel builds dependency-free and exposes the state size", () => {
  const bytes = readFileSync(wasmPath);
  const module = new WebAssembly.Module(bytes);
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(WebAssembly.Module.exports(module).map((entry) => entry.name).sort())
    .toEqual([
      "gf3044FrameClockPending",
      "gf3044FrameClockPush",
      "gf3044FrameClockReset",
      "gf3044FrameClockStateSize",
      "gf3044FrameClockTake",
      "memory",
    ]);
  expect(instantiate().stateSize).toBe(8);
});

test("native integer-ms boundaries match the 0xA34B40 step partition", () => {
  // GF3044 receives an unsigned integer millisecond timestamp. These cases
  // cover the disassembled partition directly; they are not rAF rounding.
  expect(frameSteps(0)).toEqual([]);
  expect(frameSteps(1)).toEqual([1]);
  expect(frameSteps(2)).toEqual([2]);
  expect(frameSteps(16)).toEqual(Array.from({ length: 8 }, () => 2));
  expect(frameSteps(17)).toEqual([...Array.from({ length: 8 }, () => 2), 1]);
  expect(frameSteps(499)).toEqual([
    ...Array.from({ length: 249 }, () => 2),
    1,
  ]);
  expect(frameSteps(500)).toEqual(Array.from({ length: 250 }, () => 2));
  expect(frameSteps(501)).toEqual(Array.from({ length: 250 }, () => 2));
});

test("the 500 ms clamp drops the excess instead of carrying it forward", () => {
  const clock = new Gf3044FrameClock(instantiate());
  expect(clock.push(501)).toBe(GF3044_FRAME_CLOCK_MAX_BACKLOG_MS);
  expectSteps(drain(clock), Array.from({ length: 250 }, () => 2));
  expect(clock.pending()).toBe(0);

  // The dropped millisecond is not owed to the next native frame.
  expect(clock.push(2)).toBe(2);
  expectSteps(drain(clock), [2]);
});

test("a 60 Hz browser frame consumes 2 ms steps plus a real short tail", () => {
  const steps = frameSteps(16.667);
  expectSteps(steps, [2, 2, 2, 2, 2, 2, 2, 2, 0.667]);
  expect(steps.reduce((sum, dt) => sum + dt, 0)).toBeCloseTo(16.667, 9);
});

test("browser rAF fractional milliseconds are consumed exactly, never padded or carried", () => {
  expectSteps(frameSteps(5), [2, 2, 1]);
  expectSteps(frameSteps(5.001), [2, 2, 1.001]);
  expectSteps(frameSteps(0.25), [0.25]);

  const clock = new Gf3044FrameClock(instantiate());
  clock.push(16.667);
  expectSteps(drain(clock), [2, 2, 2, 2, 2, 2, 2, 2, 0.667]);
  expect(clock.pending()).toBe(0);
  clock.push(0.001);
  expectSteps(drain(clock), [0.001]);
});

test("the 500 ms backlog boundary clamps the frame and drops the excess", () => {
  const exactly500 = frameSteps(500);
  expect(exactly500).toHaveLength(250);
  expect(exactly500.every((dt) => dt === 2)).toBe(true);

  const over = frameSteps(500.5);
  expect(over).toHaveLength(250);
  expect(over.reduce((sum, dt) => sum + dt, 0)).toBeCloseTo(500, 9);

  const under = frameSteps(499.999);
  expect(under).toHaveLength(250);
  expectSteps(under, [...Array.from({ length: 249 }, () => 2), 1.999]);

  const clock = new Gf3044FrameClock(instantiate());
  expect(clock.push(GF3044_FRAME_CLOCK_MAX_BACKLOG_MS + 100)).toBe(
    GF3044_FRAME_CLOCK_MAX_BACKLOG_MS,
  );
  expect(clock.push(10)).toBe(GF3044_FRAME_CLOCK_MAX_BACKLOG_MS);
});

test("the host pause contract discards backlog and does not catch up suspended time", () => {
  const clock = new Gf3044FrameClock(instantiate());
  clock.push(500);
  drain(clock);
  clock.push(0.75);
  expect(clock.pending()).toBeCloseTo(0.75, 9);

  // pause()/resume() call resetRacingClock before the next racing frame.
  // A long host suspension is therefore not fed to the clock; the first
  // post-resume frame only pushes its own elapsed time.
  clock.reset();
  expect(clock.pending()).toBe(0);
  clock.push(0.5);
  expectSteps(drain(clock), [0.5]);
});

test("input edges split the timeline at their timestamps, including press+release in one frame", () => {
  const initial = keys();
  const pressed = keys({ throttle: true });
  const transitions = [
    { at: 5, keys: pressed },
    { at: 5.5, keys: initial },
  ];
  const clock = new Gf3044FrameClock(instantiate());
  const result = stepsFor(clock, 0, 16.667, initial, transitions);

  expectSteps(result.steps.map((step) => step.dtMs),
    [2, 2, 1, 0.5, 2, 2, 2, 2, 2, 1.167]);
  expect(result.steps[0].keys.throttle).toBe(false);
  expect(result.steps[1].keys.throttle).toBe(false);
  expect(result.steps[2].keys.throttle).toBe(false);
  expect(result.steps[3].keys.throttle).toBe(true);
  expect(result.steps[4].keys.throttle).toBe(false);
  expect(result.sampled.throttle).toBe(false);
  expect(result.consumed).toBe(2);
  expect(result.folded).toBe(0);
  expect(result.simulatedMs).toBeCloseTo(16.667, 9);
  expect(clock.pending()).toBe(0);
});

test("sub-2 ms input states stay time-exact on a non-integral frame", () => {
  const initial = keys();
  const pressed = keys({ throttle: true });
  const clock = new Gf3044FrameClock(instantiate());
  const result = stepsFor(clock, 0, 5.001, initial, [
    { at: 2.5, keys: pressed },
  ]);
  expectSteps(result.steps.map((step) => step.dtMs), [2, 0.5, 2, 0.501]);
  expect(result.steps.map((step) => step.keys.throttle)).toEqual([
    false, false, true, true,
  ]);
  expect(result.simulatedMs).toBeCloseTo(5.001, 9);
});

test("input after the 500 ms clamp is folded into the next frame, not simulated", () => {
  const initial = keys();
  const pressed = keys({ throttle: true });
  const released = keys();
  const clock = new Gf3044FrameClock(instantiate());
  const result = stepsFor(clock, 0, 600, initial, [
    { at: 50, keys: pressed },
    { at: 550, keys: released },
  ]);

  expect(result.steps).toHaveLength(250);
  expect(result.steps.every((step) => step.dtMs === 2)).toBe(true);
  expect(result.simulatedMs).toBeCloseTo(500, 9);
  expect(result.steps[24].keys.throttle).toBe(false);
  expect(result.steps[25].keys.throttle).toBe(true);
  expect(result.steps[249].keys.throttle).toBe(true);
  expect(result.sampled.throttle).toBe(false);
  expect(result.consumed).toBe(2);
  expect(result.folded).toBe(1);
  expect(clock.pending()).toBe(0);
});

test("the same frame/edge sequence replays identically; refresh chunking keeps total time only", () => {
  const initial = keys();
  const pressed = keys({ throttle: true });
  const transitions = [{ at: 5, keys: pressed }];

  const replayOnce = (frameElapsedMs: number[]) => {
    const clock = new Gf3044FrameClock(instantiate());
    const all: { dtMs: number; throttle: boolean }[] = [];
    let sampled = initial;
    let transitionIndex = 0;
    let at = 0;
    for (const elapsedMs of frameElapsedMs) {
      const frameTransitions: InputTransition[] = [];
      while (
        transitionIndex < transitions.length &&
        transitions[transitionIndex].at <= at + elapsedMs
      ) {
        frameTransitions.push(transitions[transitionIndex]);
        transitionIndex++;
      }
      clock.push(elapsedMs);
      const result = replayInputFrame(
        at,
        at + elapsedMs,
        sampled,
        frameTransitions,
        (maxStepMs) => clock.take(maxStepMs),
      );
      all.push(...result.steps.map((step) => ({
        dtMs: step.dtMs,
        throttle: step.keys.throttle,
      })));
      sampled = result.sampled;
      at += elapsedMs;
    }
    return all;
  };

  const sameA = replayOnce([16.667]);
  const sameB = replayOnce([16.667]);
  expect(sameA).toEqual(sameB);
  const split = replayOnce([8.3335, 8.3335]);
  const total = (steps: { dtMs: number }[]) =>
    steps.reduce((sum, step) => sum + step.dtMs, 0);
  expect(total(split)).toBeCloseTo(total(sameA), 9);
  expect(split.map((step) => step.dtMs))
    .not.toEqual(sameA.map((step) => step.dtMs));
});

test("stepSubstep consumes exactly the requested time and never drains legacy backlog", () => {
  const kart = new KartVehicle();
  const start = kart.state.time;

  kart.stepSubstep(0.0005, { throttle: 1 });
  expect(kart.state.time - start).toBeCloseTo(0.0005, 9);
  kart.stepSubstep(0.001);
  expect(kart.state.time - start).toBeCloseTo(0.0015, 9);

  // A legacy accumulator remainder must not leak into the exact-clock path.
  const beforeSwitch = kart.state.time;
  kart.step(0.001);
  expect(kart.state.time).toBeCloseTo(beforeSwitch, 9);
  kart.stepSubstep(0.0005);
  expect(kart.state.time - beforeSwitch).toBeCloseTo(0.0005, 9);
  kart.step(FIXED_STEP_SECONDS);
  expect(kart.state.time - beforeSwitch).toBeCloseTo(0.0025, 9);

  expect(() => kart.stepSubstep(GF3044_FRAME_CLOCK_MAX_STEP_MS / 1000 + 0.0005))
    .toThrow(RangeError);
  const unchanged = kart.state.time;
  kart.stepSubstep(0);
  kart.stepSubstep(Number.NaN);
  expect(kart.state.time).toBe(unchanged);
});

test("resetFrameAccumulator drops a legacy sub-2 ms remainder at a host boundary", () => {
  const kart = new KartVehicle();
  kart.step(0.001);
  const beforeBoundary = kart.state.time;

  kart.resetFrameAccumulator();
  kart.step(0.001);
  expect(kart.state.time).toBeCloseTo(beforeBoundary, 9);

  kart.step(0.001);
  expect(kart.state.time - beforeBoundary).toBeCloseTo(0.002, 9);
});

test("stepSubstep passes the exact short tail into support and suspension integration", () => {
  const kart = new KartVehicle({
    speed: 8,
    groundHeightAt: () => 0,
  });
  const internals = kart as any;
  const supportSteps: Array<number | undefined> = [];
  const suspensionSteps: number[] = [];

  const computeSupport = internals.computeSupport.bind(kart);
  internals.computeSupport = (
    axes: unknown,
    normal: unknown,
    stepSeconds?: number,
  ) => {
    supportSteps.push(stepSeconds);
    return computeSupport(axes, normal, stepSeconds);
  };

  const suspension = internals.suspension as {
    step: (...args: unknown[]) => number;
  };
  const suspensionStep = suspension.step.bind(suspension);
  suspension.step = (...args: unknown[]) => {
    suspensionSteps.push(args[7] as number);
    return suspensionStep(...args);
  };

  kart.stepSubstep(0.000667, { throttle: 1 });

  expect(supportSteps).toEqual([0.000667]);
  expect(suspensionSteps.length).toBeGreaterThan(0);
  for (const step of suspensionSteps) {
    expect(step).toBeCloseTo(0.000667, 12);
  }
});

test("a 16.667 ms driven frame advances vehicle time by exactly 16.667 ms", () => {
  const kart = new KartVehicle();
  const clock = new Gf3044FrameClock(instantiate());
  const start = kart.state.time;
  clock.push(16.667);
  let steps = 0;
  for (;;) {
    const dt = clock.take();
    if (!(dt > 0)) break;
    kart.stepSubstep(dt / 1000, { throttle: 1 });
    steps++;
  }
  expect(steps).toBe(9);
  expect(kart.state.time - start).toBeCloseTo(0.016667, 9);
  expect(kart.state.time - start).not.toBeCloseTo(0.018, 9);
});
