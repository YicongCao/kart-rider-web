/**
 * GF3044 frame clock / substep boundary and browser input-edge replay.
 *
 * The timing kernel is `experiments/gf3044-frame-clock/gf3044-frame-clock.wasm`
 * (source `wasm-src/gf3044_frame_clock.c`). It implements the two boundaries
 * recorded in docs/gf3044-driving-boundary.md from GF3044 0xA34B40:
 *
 * - the accumulated frame backlog is clamped to 500 ms;
 * - steps are at most 2 ms, and a shorter trailing remainder is consumed as
 *   its own step rather than padded to 2 ms or carried into the next frame.
 *
 * Input-edge splitting is the browser replay contract (CORE-A08 slice): key
 * events carry timestamps between animation frames, so a frame is divided at
 * those timestamps before the 2 ms split. This keeps each edge at its real
 * time instead of padding every edge to a full physics tick. The native frame
 * loop samples input at its own step boundaries; this edge-time policy is not
 * claimed as native-proven.
 *
 * Still outside this kernel: vehicle forces/state, suspension, collision,
 * drift state, race logic, camera and rendering. Those remain TS-driven.
 */
import type { KartInput } from "../types";

export const GF3044_FRAME_CLOCK_MAX_BACKLOG_MS = 500;
export const GF3044_FRAME_CLOCK_MAX_STEP_MS = 2;
/**
 * State offset inside the module's linear memory. Address 0 is treated as a
 * null pointer by the C kernel, so a small non-zero offset is reserved.
 */
export const GF3044_FRAME_CLOCK_STATE_OFFSET = 16;
/** Gaps below one picosecond are treated as zero-duration boundaries. */
const FRAME_REPLAY_EPSILON_MS = 1e-9;

export interface Gf3044FrameClockWasmModule {
  memory: DataView;
  stateSize: number;
  reset: (ptr: number) => void;
  push: (ptr: number, elapsedMs: number) => number;
  take: (ptr: number, maxStepMs: number) => number;
  pending: (ptr: number) => number;
}

let sharedModule: Gf3044FrameClockWasmModule | null = null;

export function setSharedGf3044FrameClock(
  module: Gf3044FrameClockWasmModule | null,
): void {
  sharedModule = module;
}

export function getSharedGf3044FrameClock(): Gf3044FrameClockWasmModule | null {
  return sharedModule;
}

/** Thin stateful adapter over the WASM timing kernel. */
export class Gf3044FrameClock {
  constructor(
    private readonly module: Gf3044FrameClockWasmModule,
    private readonly offset = GF3044_FRAME_CLOCK_STATE_OFFSET,
  ) {
    this.reset();
  }

  reset(): void {
    this.module.reset(this.offset);
  }

  /** Add one frame's wall-clock delta (ms); returns the clamped backlog. */
  push(elapsedMs: number): number {
    return this.module.push(this.offset, elapsedMs);
  }

  /**
   * Consume the next step, capped at `maxStepMs` (an input-edge boundary).
   * Returns 0 when the backlog is empty.
   */
  take(maxStepMs = Number.POSITIVE_INFINITY): number {
    return this.module.take(this.offset, maxStepMs);
  }

  pending(): number {
    return this.module.pending(this.offset);
  }
}

export interface InputTransition {
  /** DOMHighResTimeStamp in the same time base as requestAnimationFrame. */
  at: number;
  keys: KartInput;
}

export interface FrameReplayStep {
  dtMs: number;
  keys: KartInput;
}

export interface FrameReplayResult {
  steps: FrameReplayStep[];
  /** Input state for the next frame after all consumed transitions. */
  sampled: KartInput;
  /** Number of leading transitions consumed from the input queue. */
  consumed: number;
  /** Transitions consumed after the timing kernel exhausted its backlog. */
  folded: number;
  simulatedMs: number;
}

/**
 * Replay one rendered frame into ordered, time-exact physics steps.
 *
 * `takeStep(maxMs)` is the frame clock's `take`; it caps each step both at
 * 2 ms and at the remaining distance to the next input edge. Transitions
 * between the simulated window and `endMs` (only possible after the 500 ms
 * clamp) are folded into `sampled` without inventing physics time.
 */
export function replayInputFrame(
  startMs: number,
  endMs: number,
  initialKeys: KartInput,
  transitions: readonly InputTransition[],
  takeStep: (maxStepMs: number) => number,
): FrameReplayResult {
  const steps: FrameReplayStep[] = [];
  let cursor = startMs;
  let sampled = initialKeys;
  let consumed = 0;
  let folded = 0;
  let exhausted = false;

  const simulateTo = (targetMs: number) => {
    while (cursor < targetMs - FRAME_REPLAY_EPSILON_MS) {
      const dtMs = takeStep(targetMs - cursor);
      if (!(dtMs > 0)) {
        exhausted = true;
        cursor = targetMs;
        return;
      }
      steps.push({ dtMs, keys: sampled });
      cursor += dtMs;
    }
  };

  for (let i = 0; i < transitions.length; i++) {
    const transition = transitions[i];
    if (!(transition.at <= endMs)) break;
    const at = Math.max(cursor, transition.at);
    simulateTo(at);
    if (exhausted) folded++;
    sampled = transition.keys;
    consumed = i + 1;
  }
  simulateTo(endMs);

  let simulatedMs = 0;
  for (const step of steps) simulatedMs += step.dtMs;
  return { steps, sampled, consumed, folded, simulatedMs };
}
