/*
 * GF3044 0xA34B40 frame accumulation / substep boundary.
 *
 * Evidence (ghidra): docs/gf3044-driving-boundary.md records that the
 * GF3044 vehicle frame clamps the accumulated millisecond backlog to 500,
 * splits it into substeps of at most 2 ms, and consumes a shorter trailing
 * remainder as its own step instead of padding it to 2 ms or carrying it
 * into the next frame.
 *
 * This kernel owns only that timing boundary. Vehicle physics, scene
 * queries, race logic, input sampling and rendering stay outside; it is not
 * a complete RACE-E01 implementation.
 *
 * State lives in caller-provided linear memory so the module needs no data
 * segments and can be shared by the browser loader and Node tests.
 */

#define GF3044_FRAME_CLOCK_MAX_BACKLOG_MS 500.0
#define GF3044_FRAME_CLOCK_MAX_STEP_MS 2.0
#define GF3044_FRAME_CLOCK_EPSILON_MS 1e-9

typedef struct gf3044_frame_clock {
  double pending_ms;
} gf3044_frame_clock;

__attribute__((export_name("gf3044FrameClockStateSize")))
int gf3044FrameClockStateSize(void) {
  return (int)sizeof(gf3044_frame_clock);
}

__attribute__((export_name("gf3044FrameClockReset")))
void gf3044FrameClockReset(gf3044_frame_clock *clock) {
  if (clock == 0) return;
  clock->pending_ms = 0.0;
}

/*
 * Add one rendered frame's elapsed time to the backlog and return the
 * clamped backlog. Negative/NaN input contributes nothing.
 */
__attribute__((export_name("gf3044FrameClockPush")))
double gf3044FrameClockPush(gf3044_frame_clock *clock, double elapsed_ms) {
  double pending;
  if (clock == 0) return 0.0;
  pending = clock->pending_ms;
  if (!(elapsed_ms > 0.0)) elapsed_ms = 0.0;
  pending += elapsed_ms;
  if (pending > GF3044_FRAME_CLOCK_MAX_BACKLOG_MS) {
    pending = GF3044_FRAME_CLOCK_MAX_BACKLOG_MS;
  }
  clock->pending_ms = pending;
  return pending;
}

/*
 * Consume the next substep, limited to both the remaining backlog and the
 * caller's boundary (an input edge). Returns 0 when the backlog is empty.
 * A positive remainder below 2 ms is returned as a shorter step.
 */
__attribute__((export_name("gf3044FrameClockTake")))
double gf3044FrameClockTake(gf3044_frame_clock *clock, double max_step_ms) {
  double pending;
  double step;
  if (clock == 0 || !(max_step_ms > 0.0)) return 0.0;
  pending = clock->pending_ms;
  if (!(pending > GF3044_FRAME_CLOCK_EPSILON_MS)) {
    clock->pending_ms = 0.0;
    return 0.0;
  }
  step = pending > GF3044_FRAME_CLOCK_MAX_STEP_MS
    ? GF3044_FRAME_CLOCK_MAX_STEP_MS
    : pending;
  if (max_step_ms < step) step = max_step_ms;
  if (!(step > 0.0)) return 0.0;
  pending -= step;
  if (pending < GF3044_FRAME_CLOCK_EPSILON_MS) pending = 0.0;
  clock->pending_ms = pending;
  return step;
}

__attribute__((export_name("gf3044FrameClockPending")))
double gf3044FrameClockPending(const gf3044_frame_clock *clock) {
  return clock == 0 ? 0.0 : clock->pending_ms;
}
