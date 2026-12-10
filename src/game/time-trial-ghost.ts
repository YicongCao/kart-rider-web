/**
 * Local time-trial ghosts.
 *
 * The trace is quantised into a flat integer array so a completed run stays
 * small enough for localStorage:
 *
 *   [timeMs, xCm, yCm, zCm, yawMilliRad, flags, courseDistanceCm] * N
 *
 * Time is the race clock (`VehicleState.time`), not wall-clock time, so pause
 * gaps are never recorded. `courseDistanceCm` is the distance already covered
 * through completed lap gates plus the current route offset. It lets the HUD
 * compare the two racers without replaying the player's physics.
 */

export const GHOST_STORAGE_KEY_PREFIX = "kart-rider-remake.time-trial-ghost.v1.";
export const GHOST_SAMPLE_INTERVAL_MS = 50;
export const GHOST_MAX_SAMPLES = 12_000;
export const GHOST_MAX_RUN_CHARS = 2_000_000;
export const GHOST_DISCONTINUITY_FLAG = 1;
export const GHOST_DEFAULT_OPACITY = 0.42;

const STORAGE_VERSION = 1;
const GHOST_VERSION = 1;
const SAMPLE_STRIDE = 7;
const MAX_TRACK_ID_LENGTH = 96;
const MAX_ASSET_ID_LENGTH = 160;
const MAX_CHANNEL_LENGTH = 40;
const MAX_RUN_MS = 3_600_000;

export function ghostStorageKey(trackId: string) {
  return `${GHOST_STORAGE_KEY_PREFIX}${encodeURIComponent(trackId)}`;
}

/**
 * Signed shortest movement along a closed route. Crossing the start line
 * backwards subtracts only the small distance behind the line; crossing it
 * forwards adds only the small distance ahead. Lap counting is a separate
 * gate decision in Game (lapArmed), never inferred from this wrap.
 */
export function continuousCourseDelta(previous: number, next: number, length: number) {
  if (!Number.isFinite(previous) || !Number.isFinite(next) ||
      !Number.isFinite(length) || length <= 0) {
    return 0;
  }
  let delta = next - previous;
  const half = length * 0.5;
  if (delta > half) delta -= length;
  else if (delta < -half) delta += length;
  return delta;
}

export interface GhostRun {
  version: 1;
  trackId: string;
  kartId: string;
  characterId: string;
  channel: string;
  laps: number;
  totalMs: number;
  /**
   * Cumulative race-clock crossing times, one per completed lap. The second
   * value is not a lap duration: a faster second lap still has a larger
   * cumulative time than the first.
   */
  lapCrossingTimesMs: number[];
  intervalMs: number;
  samples: number[];
  recordedAt: number;
}

export interface GhostPose {
  timeMs: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  distance: number;
  speed: number;
  finished: boolean;
  discontinuity: boolean;
}

export interface GhostRunIdentity {
  trackId: string;
  kartId: string;
  characterId: string;
  channel: string;
  laps: number;
}

export interface GhostFinalPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  distance: number;
}

export type GhostSaveResult = "persisted" | "memory";

type GhostStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

interface StoredGhost {
  version: 1;
  run: GhostRun;
}

function localGhostStorage(): GhostStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function isQuotaError(error: unknown) {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED";
  }
  return error instanceof Error && /quota/i.test(`${error.name} ${error.message}`);
}

function finiteInteger(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const integer = Math.round(value);
  if (integer !== value || integer < min || integer > max) return null;
  return integer;
}

function nonEmptyString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function quantize(value: number, scale: number): number {
  return Math.round(value * scale);
}

function dequantize(value: number, scale: number): number {
  return value / scale;
}

function angleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

export function parseGhostRun(raw: unknown): GhostRun | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== GHOST_VERSION) return null;

  const trackId = nonEmptyString(record.trackId, MAX_TRACK_ID_LENGTH);
  const kartId = nonEmptyString(record.kartId, MAX_ASSET_ID_LENGTH);
  const characterId = nonEmptyString(record.characterId, MAX_ASSET_ID_LENGTH);
  const channel = nonEmptyString(record.channel, MAX_CHANNEL_LENGTH);
  const laps = finiteInteger(record.laps, 1, 10);
  const totalMs = finiteInteger(record.totalMs, 100, MAX_RUN_MS);
  const intervalMs = finiteInteger(record.intervalMs, 10, 5_000);
  const recordedAt = finiteInteger(record.recordedAt, 0, Number.MAX_SAFE_INTEGER);
  if (!trackId || !kartId || !characterId || !channel ||
      laps === null || totalMs === null || intervalMs === null || recordedAt === null) {
    return null;
  }

  if (!Array.isArray(record.lapCrossingTimesMs) ||
      record.lapCrossingTimesMs.length !== laps) return null;
  const lapCrossingTimesMs: number[] = [];
  let previousLap = 0;
  for (const value of record.lapCrossingTimesMs) {
    const lapTime = finiteInteger(value, 1, MAX_RUN_MS);
    if (lapTime === null || lapTime < previousLap || lapTime > totalMs + 1) return null;
    lapCrossingTimesMs.push(lapTime);
    previousLap = lapTime;
  }

  if (!Array.isArray(record.samples)) return null;
  const sampleCount = record.samples.length / SAMPLE_STRIDE;
  if (!Number.isInteger(sampleCount) || sampleCount < 2 || sampleCount > GHOST_MAX_SAMPLES) {
    return null;
  }

  const samples: number[] = [];
  let previousTime = -1;
  for (let index = 0; index < sampleCount; index += 1) {
    const offset = index * SAMPLE_STRIDE;
    const timeMs = finiteInteger(record.samples[offset], 0, MAX_RUN_MS);
    const x = finiteInteger(record.samples[offset + 1], -100_000_000, 100_000_000);
    const y = finiteInteger(record.samples[offset + 2], -10_000_000, 10_000_000);
    const z = finiteInteger(record.samples[offset + 3], -100_000_000, 100_000_000);
    const yaw = finiteInteger(record.samples[offset + 4], -100_000, 100_000);
    const flags = finiteInteger(record.samples[offset + 5], 0, 15);
    const distance = finiteInteger(record.samples[offset + 6], -10_000_000_000, 10_000_000_000);
    if (timeMs === null || x === null || y === null || z === null || yaw === null ||
        flags === null || distance === null) {
      return null;
    }
    if (timeMs < previousTime || timeMs > totalMs + 5_000) return null;
    previousTime = timeMs;
    samples.push(timeMs, x, y, z, yaw, flags, distance);
  }

  return {
    version: GHOST_VERSION,
    trackId,
    kartId,
    characterId,
    channel,
    laps,
    totalMs,
    lapCrossingTimesMs,
    intervalMs,
    samples,
    recordedAt,
  };
}

function serializeGhost(run: GhostRun) {
  return JSON.stringify({ version: STORAGE_VERSION, run } satisfies StoredGhost);
}

/**
 * Reduce sample density without changing the run identity or lap crossings.
 * This is the first response to quota pressure: keep the run that just
 * finished, at lower precision, instead of deleting another track's ghost.
 */
function downsampleGhostRun(run: GhostRun, divisor: number): GhostRun {
  if (divisor <= 1) return run;
  const count = run.samples.length / SAMPLE_STRIDE;
  const kept: number[] = [];
  let carryCut = false;
  for (let index = 0; index < count; index += 1) {
    const offset = index * SAMPLE_STRIDE;
    if ((run.samples[offset + 5] & GHOST_DISCONTINUITY_FLAG) !== 0) carryCut = true;
    if (index % divisor !== 0 && index !== count - 1) continue;
    let flags = run.samples[offset + 5];
    if (carryCut) {
      flags |= GHOST_DISCONTINUITY_FLAG;
      carryCut = false;
    }
    kept.push(
      run.samples[offset],
      run.samples[offset + 1],
      run.samples[offset + 2],
      run.samples[offset + 3],
      run.samples[offset + 4],
      flags,
      run.samples[offset + 6],
    );
  }
  if (kept.length < SAMPLE_STRIDE * 2) return run;
  return {
    ...run,
    intervalMs: Math.min(5_000, run.intervalMs * divisor),
    samples: kept,
  };
}

/**
 * Per-track localStorage entries plus an in-memory cache. Two pages finishing
 * different tracks write disjoint keys, so neither can erase the other's new
 * ghost. The current session keeps working from memory if persistence fails.
 */
export class GhostStore {
  private readonly runs = new Map<string, GhostRun>();

  constructor(private readonly storage: GhostStorage | null = localGhostStorage()) {}

  has(trackId: string) {
    return this.get(trackId) !== null;
  }

  /**
   * Read the track key on demand so another same-origin tab's newer save is
   * visible without a reload. Keep the newer of the stored and memory copies.
   */
  get(trackId: string): GhostRun | null {
    const stored = this.readTrack(trackId);
    const memory = this.runs.get(trackId) ?? null;
    if (stored && (!memory || stored.recordedAt > memory.recordedAt)) {
      this.runs.set(trackId, stored);
      return stored;
    }
    return memory;
  }

  hasPersisted(trackId: string) {
    return this.readTrack(trackId) !== null;
  }

  get size() {
    return this.storedEntries().length;
  }

  save(rawRun: GhostRun): GhostSaveResult {
    const run = parseGhostRun(rawRun);
    if (!run) return "memory";
    this.runs.set(run.trackId, run);
    if (!this.storage) return "memory";

    const key = ghostStorageKey(run.trackId);
    let candidate = run;
    let serialized = serializeGhost(candidate);
    for (const divisor of [1, 2, 4, 8, 16, 32, 64]) {
      if (divisor > 1) {
        candidate = downsampleGhostRun(run, divisor);
        serialized = serializeGhost(candidate);
      }
      if (serialized.length + key.length > GHOST_MAX_RUN_CHARS) continue;
      const result = this.write(key, serialized);
      if (result === "ok") return "persisted";
      if (result === "error") return "memory";
    }
    if (serialized.length + key.length > GHOST_MAX_RUN_CHARS) return "memory";

    // Never trade another track's persisted ghost for this one. A failed
    // current-track write remains a memory-only run for this page session.
    return "memory";
  }

  private write(key: string, value: string): "ok" | "quota" | "error" {
    try {
      if (!this.storage) return "error";
      this.storage.setItem(key, value);
      return "ok";
    } catch (error) {
      return isQuotaError(error) ? "quota" : "error";
    }
  }

  private readTrack(trackId: string): GhostRun | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(ghostStorageKey(trackId));
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const stored = parsed as Partial<StoredGhost>;
      if (stored.version !== STORAGE_VERSION) return null;
      const run = parseGhostRun(stored.run);
      return run?.trackId === trackId ? run : null;
    } catch {
      return null;
    }
  }

  private storedEntries(): Array<{ key: string; trackId: string; run: GhostRun }> {
    if (!this.storage) return [];
    const entries: Array<{ key: string; trackId: string; run: GhostRun }> = [];
    try {
      for (let index = 0; index < this.storage.length; index += 1) {
        const key = this.storage.key(index);
        if (!key?.startsWith(GHOST_STORAGE_KEY_PREFIX)) continue;
        const raw = this.storage.getItem(key);
        if (!raw) continue;
        let run: GhostRun | null = null;
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const stored = parsed as Partial<StoredGhost>;
            if (stored.version === STORAGE_VERSION) run = parseGhostRun(stored.run);
          }
        } catch {
          continue;
        }
        if (!run) continue;
        entries.push({ key, trackId: run.trackId, run });
      }
    } catch {
      return entries;
    }
    return entries;
  }
}

/**
 * Collects a bounded trace while the production race loop runs. It never
 * touches storage until a complete run is built.
 */
export class GhostRecorder {
  private samples: number[] = [];
  private lastTimeMs = -1;
  private cutPending = false;
  private intervalMs: number;

  constructor(
    private readonly identity: GhostRunIdentity,
    intervalMs = GHOST_SAMPLE_INTERVAL_MS,
  ) {
    this.intervalMs = intervalMs;
  }

  /** Mark the next sample as disconnected from the previous one (reset/warp). */
  cut() {
    this.cutPending = true;
  }

  sample(
    timeMs: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    distanceMeters: number,
    force = false,
  ) {
    if (![timeMs, x, y, z, yaw, distanceMeters].every(Number.isFinite)) return;
    const time = Math.max(0, Math.round(timeMs));
    if (time < this.lastTimeMs) return;
    if (time === this.lastTimeMs) return;
    if (!force && !this.cutPending && this.lastTimeMs >= 0 &&
        time - this.lastTimeMs < this.intervalMs) {
      return;
    }

    this.samples.push(
      time,
      quantize(x, 100),
      quantize(y, 100),
      quantize(z, 100),
      quantize(yaw, 1_000),
      this.cutPending ? GHOST_DISCONTINUITY_FLAG : 0,
      quantize(distanceMeters, 100),
    );
    this.lastTimeMs = time;
    this.cutPending = false;

    if (this.samples.length / SAMPLE_STRIDE >= GHOST_MAX_SAMPLES) this.compact();
  }

  build(
    totalMs: number,
    lapCrossingTimesMs: readonly number[],
    finalPose?: GhostFinalPose,
  ): GhostRun | null {
    const total = Math.round(totalMs);
    if (!Number.isFinite(total) || total < 100 || total > MAX_RUN_MS) return null;
    if (lapCrossingTimesMs.length !== this.identity.laps) return null;

    const laps: number[] = [];
    let previousLap = 0;
    for (const value of lapCrossingTimesMs) {
      const lap = Math.round(value);
      if (!Number.isFinite(lap) || lap < 1 || lap < previousLap || lap > total + 1) return null;
      laps.push(lap);
      previousLap = lap;
    }

    if (finalPose && [
      finalPose.x, finalPose.y, finalPose.z, finalPose.yaw, finalPose.distance,
    ].every(Number.isFinite)) {
      this.sample(
        total,
        finalPose.x,
        finalPose.y,
        finalPose.z,
        finalPose.yaw,
        finalPose.distance,
        true,
      );
    }

    if (this.samples.length / SAMPLE_STRIDE < 2) return null;
    const lastSampleTime = this.samples[this.samples.length - SAMPLE_STRIDE];
    if (lastSampleTime > total + 5_000) return null;

    return {
      version: GHOST_VERSION,
      trackId: this.identity.trackId,
      kartId: this.identity.kartId,
      characterId: this.identity.characterId,
      channel: this.identity.channel,
      laps: this.identity.laps,
      totalMs: total,
      lapCrossingTimesMs: laps,
      intervalMs: this.intervalMs,
      samples: [...this.samples],
      recordedAt: Date.now(),
    };
  }

  /**
   * Halve the sample count once the cap is reached, preserving the latest
   * pose and propagating reset cuts to the next retained sample.
   */
  private compact() {
    const count = this.samples.length / SAMPLE_STRIDE;
    const kept: number[] = [];
    let carryCut = false;
    for (let index = 0; index < count; index += 1) {
      const offset = index * SAMPLE_STRIDE;
      if ((this.samples[offset + 5] & GHOST_DISCONTINUITY_FLAG) !== 0) carryCut = true;
      const keep = index % 2 === 0 || index === count - 1;
      if (!keep) continue;

      const time = this.samples[offset];
      const previousTime = kept.length >= SAMPLE_STRIDE
        ? kept[kept.length - SAMPLE_STRIDE]
        : -1;
      if (time <= previousTime) continue;
      let flags = this.samples[offset + 5];
      if (carryCut) {
        flags |= GHOST_DISCONTINUITY_FLAG;
        carryCut = false;
      }
      kept.push(
        time,
        this.samples[offset + 1],
        this.samples[offset + 2],
        this.samples[offset + 3],
        this.samples[offset + 4],
        flags,
        this.samples[offset + 6],
      );
    }
    this.samples = kept;
    this.intervalMs = Math.min(5_000, this.intervalMs * 2);
  }
}

/**
 * Read-only sampler for the stored trace. Interpolation is linear except at
 * recorded discontinuities (manual reset and course warp), where the previous
 * pose is held until the next sample time so the ghost never cuts through the
 * world between the two points.
 */
export class GhostPlayback {
  readonly run: GhostRun;
  private readonly times: Float64Array;
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  private readonly zs: Float64Array;
  private readonly yaws: Float64Array;
  private readonly distances: Float64Array;
  private readonly cuts: Uint8Array;

  constructor(run: GhostRun) {
    const validated = parseGhostRun(run);
    if (!validated) throw new Error("影子轨迹无效");
    this.run = validated;
    const count = validated.samples.length / SAMPLE_STRIDE;
    this.times = new Float64Array(count);
    this.xs = new Float64Array(count);
    this.ys = new Float64Array(count);
    this.zs = new Float64Array(count);
    this.yaws = new Float64Array(count);
    this.distances = new Float64Array(count);
    this.cuts = new Uint8Array(count);
    for (let index = 0; index < count; index += 1) {
      const offset = index * SAMPLE_STRIDE;
      this.times[index] = validated.samples[offset];
      this.xs[index] = dequantize(validated.samples[offset + 1], 100);
      this.ys[index] = dequantize(validated.samples[offset + 2], 100);
      this.zs[index] = dequantize(validated.samples[offset + 3], 100);
      this.yaws[index] = dequantize(validated.samples[offset + 4], 1_000);
      this.cuts[index] = validated.samples[offset + 5] & GHOST_DISCONTINUITY_FLAG;
      this.distances[index] = dequantize(validated.samples[offset + 6], 100);
    }
  }

  get totalMs() {
    return this.run.totalMs;
  }

  get sampleCount() {
    return this.times.length;
  }

  sampleAt(timeMs: number): GhostPose {
    const count = this.times.length;
    const time = Number.isFinite(timeMs) ? timeMs : 0;
    const last = count - 1;
    if (time <= this.times[0]) return this.poseAt(0, time, false);
    if (time >= this.times[last]) return this.poseAt(last, time, false);

    let low = 0;
    let high = last;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.times[middle] <= time) low = middle;
      else high = middle - 1;
    }
    const index = low;
    const next = index + 1;
    if (next >= count || this.cuts[next]) return this.poseAt(index, time, false);

    const duration = this.times[next] - this.times[index];
    const ratio = duration > 0
      ? Math.max(0, Math.min(1, (time - this.times[index]) / duration))
      : 0;
    const distance = this.distances[index] +
      (this.distances[next] - this.distances[index]) * ratio;
    const speed = duration > 0
      ? Math.abs(this.distances[next] - this.distances[index]) / (duration / 1000)
      : 0;
    return {
      timeMs: time,
      x: this.xs[index] + (this.xs[next] - this.xs[index]) * ratio,
      y: this.ys[index] + (this.ys[next] - this.ys[index]) * ratio,
      z: this.zs[index] + (this.zs[next] - this.zs[index]) * ratio,
      yaw: this.yaws[index] + angleDelta(this.yaws[index], this.yaws[next]) * ratio,
      distance,
      speed,
      finished: time >= this.run.totalMs,
      discontinuity: false,
    };
  }

  distanceAt(timeMs: number) {
    return this.sampleAt(timeMs).distance;
  }

  private poseAt(index: number, timeMs: number, discontinuity: boolean): GhostPose {
    return {
      timeMs,
      x: this.xs[index],
      y: this.ys[index],
      z: this.zs[index],
      yaw: this.yaws[index],
      distance: this.distances[index],
      speed: 0,
      finished: timeMs >= this.run.totalMs,
      discontinuity,
    };
  }
}
