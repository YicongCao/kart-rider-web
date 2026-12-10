/**
 * GF3044 0xA35D60 drift-gauge WASM adapter.
 *
 * Free of Vite `?url` / fetch imports (the browser loader installs the
 * compiled module through the shared registry). The kernel is a direct
 * transcription of the native runtime-restored body; see
 * docs/gf3044-drift-wasm-gauge.md and wasm-src/gf3044_a35d60_gauge.c.
 *
 * Mapping notes (all documented as inferred where the native state machine
 * has no TypeScript equivalent):
 * - `mode1cc` is the caller's `cStack_9` in 0xA34B40, derived from
 *   `this+0x1cc == 2 || 3`. 0xA3657E/0xA3818C show those states are native
 *   drift/boost phases, but the web has no +0x1cc state machine, so the
 *   vehicle passes the neutral 0 (no 2x charge).
 * - `driftLatch188` opens the other gate arm (`this+0x188`). The vehicle
 *   passes 1 only while its drift session is active.
 * - `stateE00` is the `getter(+0xe00) == 0` gate; no TS field maps to it, so
 *   the neutral 0 is passed.
 * - `+0x6bc`/`+0xb44` are evidence-only: 0xA35D60 never reads them.
 */
import {
  readState,
  writeState,
} from "../../experiments/gf3044-core/layout.mjs";
import {
  recordGaugeExecuted,
  recordGaugeGated,
  recordGaugeRequest,
} from "./gf3044-wasm-stats";

export interface Gf3044GaugeModule {
  /** DataView over the exported linear memory. */
  memory: DataView;
  /** gf3044A35D60Gauge(ptr) -> status (0 ran, 1 gated). */
  run: (ptr: number) => number;
}

let sharedModule: Gf3044GaugeModule | null = null;

/** Install/replace the shared gauge module (browser loader or tests). */
export function setSharedGf3044Gauge(
  module: Gf3044GaugeModule | null,
): void {
  sharedModule = module;
}

/** Shared gauge module, or null when not loaded yet. */
export function getSharedGf3044Gauge(): Gf3044GaugeModule | null {
  return sharedModule;
}

export interface Gf3044GaugeStepInput {
  /** Fixed substep seconds. */
  dt: number;
  forwardVelocity: number;
  /** Body-right lateral speed in m/s. */
  lateralVelocity: number;
  maxGauge: number;
  /** +0xaa0, elapsed seconds in the current drift gauge session. */
  elapsed: number;
  /** +0xaac, current (unbanked) gauge units. */
  gauge: number;
  /** +0xa9c drift event latch (native gate). */
  driftEvent: 0 | 1;
  /** +0x1cc == 2 || 3 (0xA34B40 cStack_9); neutral 0 in the web port. */
  mode1cc: 0 | 1;
  /** +0x188 per-frame drift latch. */
  driftLatch188: 0 | 1;
  /** +0xe00 phase query; 0 keeps the native gate open. */
  stateE00: 0 | 1;
  /** Evidence-only native drift-entry snapshot. */
  perDriftCap6bc: number;
  /** Evidence-only traction multiplier at +0xb44. */
  driftCapB44: number;
}

export interface Gf3044GaugeStepResult {
  gauge: number;
  elapsed: number;
  charge: number;
  branch: number;
  status: number;
  gated: boolean;
  maxGaugeShortcut: boolean;
}

export class Gf3044DriftGaugeKernel {
  constructor(private readonly module: Gf3044GaugeModule) {}

  /**
   * Run one native substep. `gated` means 0xA35D60 returned before touching
   * +0xaa0/+0xaac; the caller must not fall back to the TS formula in that
   * case because the gate is part of the native contract.
   */
  step(input: Gf3044GaugeStepInput): Gf3044GaugeStepResult {
    recordGaugeRequest();
    const state: Record<string, number> = {
      /* v1 inputs reused by the gauge kernel. */
      v_forward: input.forwardVelocity,
      v_lateral: input.lateralVelocity,
      drift_event: input.driftEvent,
      dt: input.dt,
      /* ABI v2. */
      gauge_mode_1cc: input.mode1cc,
      gauge_flag_188: input.driftLatch188,
      gauge_state_e00: input.stateE00,
      drift_max_gauge: input.maxGauge,
      gauge_elapsed: input.elapsed,
      gauge: input.gauge,
      per_drift_cap_6bc: input.perDriftCap6bc,
      drift_cap_b44: input.driftCapB44,
    };
    const ptr = 0;
    writeState(this.module.memory, state, ptr);
    const status = this.module.run(ptr);
    const out = readState(this.module.memory, ptr);
    if (status === 0) {
      recordGaugeExecuted();
    } else {
      recordGaugeGated();
    }
    return {
      gauge: out.gauge,
      elapsed: out.gauge_elapsed,
      charge: out.gauge_charge,
      branch: out.gauge_branch,
      status,
      gated: status !== 0,
      maxGaugeShortcut: out.gauge_branch === 4,
    };
  }
}
