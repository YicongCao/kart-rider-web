/**
 * Read-only runtime counters for the GF3044 WASM adapters.
 *
 * These counters exist to answer a narrow acceptance question: in a normal
 * race, which native surface modes were actually requested and executed, and
 * how often did a missing module or an incomplete record row fall back to the
 * TypeScript path? They never alter physics output.
 */

export type Gf3044Mode = 0 | 1 | 2;

export interface Gf3044SurfaceSampleStats {
  total: number;
  /** Samples that supplied an explicit 0/1/2 native surface mode. */
  explicitByMode: [number, number, number];
  /** Samples without `surfaceMode` (production track-table sampler). */
  missingMode: number;
  /** Samples with a non-0/1/2 `surfaceMode` value. */
  invalidMode: number;
}

export interface Gf3044LateralStats {
  requestedByMode: [number, number, number];
  executedByMode: [number, number, number];
  /** Incomplete/unknown record row; caller falls back to TS. */
  unsupportedByMode: [number, number, number];
  /** Module configured but not installed yet (lazy load / missing asset). */
  unavailable: number;
  /** Kernel returned a non-zero status; caller falls back to TS. */
  statusFallback: number;
  invalidModeRequests: number;
}

export interface Gf3044DrivetrainStats {
  requested: number;
  executed: number;
  /** Adapter requests rejected before calling WASM. */
  unsupported: number;
  /** Each rejected request is attributed to its first blocking gate. */
  unsupportedByGate: {
    airborne: number;
    driftInputActive: number;
    slipDetected: number;
    boostActive: number;
    lowSpeedBrake: number;
  };
  /** Configured road-force substeps that bypassed the adapter in KartVehicle. */
  skippedByGate: {
    airborne: number;
    finishCoast: number;
    driftExitSteering: number;
  };
  /** Module configured but not installed yet. */
  unavailable: number;
  /** Kernel returned a non-zero status. */
  statusFallback: number;
}

export interface Gf3044GaugeStats {
  requested: number;
  executed: number;
  /** Native gate returned before touching gauge state. */
  gated: number;
  /** Module configured but not installed yet. */
  unavailable: number;
}

export interface Gf3044WasmStats {
  surfaceSamples: Gf3044SurfaceSampleStats;
  lateral: Gf3044LateralStats;
  drivetrain: Gf3044DrivetrainStats;
  gauge: Gf3044GaugeStats;
}

function emptyStats(): Gf3044WasmStats {
  return {
    surfaceSamples: {
      total: 0,
      explicitByMode: [0, 0, 0],
      missingMode: 0,
      invalidMode: 0,
    },
    lateral: {
      requestedByMode: [0, 0, 0],
      executedByMode: [0, 0, 0],
      unsupportedByMode: [0, 0, 0],
      unavailable: 0,
      statusFallback: 0,
      invalidModeRequests: 0,
    },
    drivetrain: {
      requested: 0,
      executed: 0,
      unsupported: 0,
      unsupportedByGate: { airborne: 0, driftInputActive: 0, slipDetected: 0, boostActive: 0, lowSpeedBrake: 0 },
      skippedByGate: { airborne: 0, finishCoast: 0, driftExitSteering: 0 },
      unavailable: 0,
      statusFallback: 0,
    },
    gauge: {
      requested: 0,
      executed: 0,
      gated: 0,
      unavailable: 0,
    },
  };
}

let stats = emptyStats();

function validMode(mode: number | undefined): mode is Gf3044Mode {
  return mode === 0 || mode === 1 || mode === 2;
}

export function resetGf3044WasmStats(): void {
  stats = emptyStats();
}

export function getGf3044WasmStats(): Gf3044WasmStats {
  return {
    surfaceSamples: {
      ...stats.surfaceSamples,
      explicitByMode: [
        stats.surfaceSamples.explicitByMode[0],
        stats.surfaceSamples.explicitByMode[1],
        stats.surfaceSamples.explicitByMode[2],
      ],
    },
    lateral: {
      ...stats.lateral,
      requestedByMode: [
        stats.lateral.requestedByMode[0],
        stats.lateral.requestedByMode[1],
        stats.lateral.requestedByMode[2],
      ],
      executedByMode: [
        stats.lateral.executedByMode[0],
        stats.lateral.executedByMode[1],
        stats.lateral.executedByMode[2],
      ],
      unsupportedByMode: [
        stats.lateral.unsupportedByMode[0],
        stats.lateral.unsupportedByMode[1],
        stats.lateral.unsupportedByMode[2],
      ],
    },
    drivetrain: {
      ...stats.drivetrain,
      unsupportedByGate: { ...stats.drivetrain.unsupportedByGate },
      skippedByGate: { ...stats.drivetrain.skippedByGate },
    },
    gauge: { ...stats.gauge },
  };
}

export function recordSurfaceSample(mode: number | undefined): void {
  stats.surfaceSamples.total++;
  if (validMode(mode)) {
    stats.surfaceSamples.explicitByMode[mode]++;
  } else if (mode === undefined) {
    stats.surfaceSamples.missingMode++;
  } else {
    stats.surfaceSamples.invalidMode++;
  }
}

export function recordLateralRequest(mode: number): void {
  if (validMode(mode)) {
    stats.lateral.requestedByMode[mode]++;
  } else {
    stats.lateral.invalidModeRequests++;
  }
}

export function recordLateralExecuted(mode: Gf3044Mode): void {
  stats.lateral.executedByMode[mode]++;
}

export function recordLateralUnsupported(mode: number): void {
  if (validMode(mode)) {
    stats.lateral.unsupportedByMode[mode]++;
  }
}

export function recordLateralUnavailable(): void {
  stats.lateral.unavailable++;
}

export function recordLateralStatusFallback(): void {
  stats.lateral.statusFallback++;
}

export function recordDrivetrainRequest(): void {
  stats.drivetrain.requested++;
}

export function recordDrivetrainExecuted(): void {
  stats.drivetrain.executed++;
}

export function recordDrivetrainUnsupported(gate: keyof Gf3044DrivetrainStats["unsupportedByGate"]): void {
  stats.drivetrain.unsupported++;
  stats.drivetrain.unsupportedByGate[gate]++;
}

export function recordDrivetrainSkipped(gate: keyof Gf3044DrivetrainStats["skippedByGate"]): void {
  stats.drivetrain.skippedByGate[gate]++;
}

export function recordDrivetrainUnavailable(): void {
  stats.drivetrain.unavailable++;
}

export function recordDrivetrainStatusFallback(): void {
  stats.drivetrain.statusFallback++;
}

export function recordGaugeRequest(): void {
  stats.gauge.requested++;
}

export function recordGaugeExecuted(): void {
  stats.gauge.executed++;
}

export function recordGaugeGated(): void {
  stats.gauge.gated++;
}

export function recordGaugeUnavailable(): void {
  stats.gauge.unavailable++;
}
