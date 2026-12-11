/* Shared WASM shadow core. Compile the existing kernel bodies against one
   canonical state layout. Each stage receives the same vehicle pointer. */
#include "gf3044_core_shared_abi.h"
#include "gf3044_core_shared_attitude.h"
#include "gf3044_abi.h"
#include "gf3044_drivetrain_abi.h"

#define GF3044_SHARED_BUILD
#define gf3044_drivetrain_state gf3044_core_state
#define gf_minf gf3044_drivetrain_minf
#define g_6bc field_6bc
#define g_b44 field_b44
#define st_e00 phase_e00
#define st_a7c slip_state
#define a74 drift_input
#define branch drivetrain_branch
#define status drivetrain_status
#include "gf3044_a387c0_drivetrain.c"
#undef status
#undef branch
#undef a74
#undef st_a7c
#undef st_e00
#undef g_b44
#undef g_6bc
#undef gf_minf
#undef gf3044_drivetrain_state

#define TRACE_ADDR (GF3044_CORE_STATE_BASE + 0x0f10)
#define TRACE_FLOATS 35

static volatile float *core_trace(void) {
  return (volatile float *)(unsigned long)TRACE_ADDR;
}

static void gf3044_core_window_trace(const gf3044_core_state *s, int after) {
  volatile float *trace = core_trace();
  if (!after) {
    trace[24] = (float)(unsigned long)s;
    trace[25] = s->miniboost_latch;
    trace[26] = s->miniboost_window;
  } else {
    trace[27] = s->miniboost_latch;
    trace[28] = s->miniboost_window;
  }
}

#define gf3044_state gf3044_core_state
#define status lateral_status
#define acc5fc_x acc_x
#define acc5fc_y acc_y
#define acc5fc_z acc_z
#define e00_phase phase_e00
#include "gf3044_a39040_surface0.c"
#undef e00_phase
#undef acc5fc_z
#undef acc5fc_y
#undef acc5fc_x
#undef status
#define gauge_state_e00 phase_e00
#include "gf3044_a35d60_gauge.c"
#undef gauge_state_e00
#undef gf3044_state

#define EXPORT(name) __attribute__((export_name(name)))
#define STATE_BYTES ((unsigned int)sizeof(gf3044_core_state))
#define STATE_SLOTS 6
#define EVENT_BASE 0x00021000u
#define SCENE_STAGE 0x00024000u
#define SCENE_BASE 0x0002a000u
#define SCENE_END 0x00030000u
#define SCENE_COUNT_ADDR 0x00023000u
typedef struct {
  float vertices[3][3];
  float normal[3];
  int surface;
  int object_type;
  int stroke;
  int reserved;
} core_scene_triangle;

#define SCENE_STRIDE ((unsigned int)sizeof(core_scene_triangle))
#define SCENE_CAPACITY ((SCENE_END - SCENE_BASE) / SCENE_STRIDE)

_Static_assert(SCENE_STRIDE == 64, "scene ABI must stay 16 x 4 bytes");
_Static_assert(STATE_BYTES == 588, "canonical ABI must stay 147 x 4 bytes");
_Static_assert(STATE_SLOTS * STATE_BYTES <= TRACE_ADDR - GF3044_CORE_STATE_BASE,
               "vehicle slots must not overlap the trace");
_Static_assert(TRACE_ADDR + TRACE_FLOATS * sizeof(float) <= EVENT_BASE,
               "trace must not overlap events");
_Static_assert(SCENE_STAGE + SCENE_CAPACITY * SCENE_STRIDE == SCENE_BASE,
               "scene staging and published buffers must be disjoint");

static int core_slot(int ptr) {
  unsigned int offset = (unsigned int)ptr - GF3044_CORE_STATE_BASE;
  if (offset >= STATE_SLOTS * STATE_BYTES || offset % STATE_BYTES != 0) return -1;
  return (int)(offset / STATE_BYTES);
}

static gf3044_core_state *core_state(int ptr) {
  return (gf3044_core_state *)(unsigned long)(unsigned int)ptr;
}

static void core_zero(void *ptr, unsigned int bytes) {
  volatile unsigned char *out = (volatile unsigned char *)ptr;
  for (unsigned int i = 0; i < bytes; ++i) out[i] = 0;
}

EXPORT("gf3044CoreAbiVersion") int gf3044_core_abi_version(void) {
  return GF3044_CORE_ABI_VERSION;
}
EXPORT("gf3044CoreStateSize") int gf3044_core_state_size(void) { return STATE_BYTES; }
EXPORT("gf3044CoreStateOffset") int gf3044_core_state_offset(void) {
  return GF3044_CORE_STATE_BASE;
}
EXPORT("gf3044CoreStorageBytes") int gf3044_core_storage_bytes(void) {
  return GF3044_CORE_STORAGE_BYTES;
}
EXPORT("gf3044CoreCopyBytesPerStep") int gf3044_core_copy_bytes_per_step(void) { return 0; }
EXPORT("gf3044CoreLastCopyBytes") int gf3044_core_last_copy_bytes(void) { return 0; }
EXPORT("gf3044CoreTraceOffset") int gf3044_core_trace_offset(void) { return TRACE_ADDR; }

/* Per-vehicle observation queue; one batch per completed host substep. */
typedef struct {
  unsigned int kind;
  unsigned int step;
} core_event;

typedef struct {
  unsigned int previous;
  unsigned int initialized;
  unsigned int count;
  core_event entries[3];
} core_events;

_Static_assert(EVENT_BASE + STATE_SLOTS * sizeof(core_events) <= ATTITUDE_BASE,
               "events must not overlap attitude slots");
_Static_assert(ATTITUDE_BASE + STATE_SLOTS * sizeof(core_attitude) <= SCENE_COUNT_ADDR,
               "attitude slots must not overlap scene metadata");

static core_attitude *attitude_at(int slot) {
  return (core_attitude *)(unsigned long)(ATTITUDE_BASE + slot * sizeof(core_attitude));
}

#include "gf3044_core_shared_attitude.c"

static core_events *events_at(int slot) {
  return (core_events *)(unsigned long)(EVENT_BASE + slot * sizeof(core_events));
}

EXPORT("gf3044CoreResetAt") int gf3044_core_reset_at(int ptr) {
  int slot = core_slot(ptr);
  if (slot < 0) return -2;
  core_zero(core_state(ptr), STATE_BYTES);
  core_zero(events_at(slot), sizeof(core_events));
  core_zero(attitude_at(slot), sizeof(core_attitude));
  core_zero((void *)(unsigned long)TRACE_ADDR, TRACE_FLOATS * sizeof(float));
  return 0;
}
EXPORT("gf3044CoreReset") int gf3044_core_reset(void) {
  return gf3044_core_reset_at(GF3044_CORE_STATE_BASE);
}

static int core_step(int ptr, float gauge_forward, float gauge_lateral,
                     float gauge_event, int override_velocity, int override_event,
                     int run_drive) {
  if (core_slot(ptr) < 0) return -2;
  gf3044_core_state *s = core_state(ptr);
  volatile float *trace = core_trace();
  core_zero((void *)(unsigned long)TRACE_ADDR, TRACE_FLOATS * sizeof(float));

  /* Relative native call order. Shadow can skip a host-gated drivetrain. */
  if (run_drive) {
    trace[16] = (float)ptr;
    trace[17] = s->acc_x;
    trace[18] = s->acc_y;
    trace[19] = s->acc_z;
    gf3044_a387c0_drivetrain(s);
    trace[0] = s->acc_x;
    trace[1] = s->acc_y;
    trace[2] = s->acc_z;
    trace[3] = s->timer_a00;
  }

  trace[20] = (float)ptr;
  trace[21] = s->acc_x;
  trace[22] = s->acc_y;
  trace[23] = s->acc_z;
  /* The Web bridge folds linger into A39040's was-active latch only after
     drivetrain has consumed the raw automatic-slip flag. */
  s->slip_state = s->drift_input != 0.0f || s->slip_state != 0.0f || s->linger > 0.0f;
  gf3044_a39040_surface0(s);
  trace[4] = s->acc_x;
  trace[5] = s->acc_y;
  trace[6] = s->acc_z;
  trace[7] = s->front_force;
  trace[8] = s->rear_force;
  trace[9] = s->roll_torque;
  trace[10] = s->corner_draw;
  trace[11] = s->drift_event;
  trace[12] = (float)s->lateral_status;

  trace[29] = (float)ptr;
  trace[30] = s->drift_event;
  trace[31] = override_event ? gauge_event : s->drift_event;
  trace[32] = s->gauge;
  trace[33] = s->gauge_elapsed;
  gf3044_gauge_step(s, override_velocity ? gauge_forward : s->v_forward,
                    override_velocity ? gauge_lateral : s->v_lateral,
                    override_event ? gauge_event : s->drift_event);
  trace[13] = s->gauge_elapsed;
  trace[14] = s->gauge;
  trace[15] = (float)s->gauge_status;
  trace[34] = s->drift_event;
  return s->lateral_status;
}

EXPORT("gf3044CoreStepAt") int gf3044_core_step_at(int ptr) {
  return core_step(ptr, 0.0f, 0.0f, 0.0f, 0, 0, 1);
}
EXPORT("gf3044CoreStep") int gf3044_core_step(void) {
  return gf3044_core_step_at(GF3044_CORE_STATE_BASE);
}
EXPORT("gf3044CoreStepAtWithGaugeVel")
int gf3044_core_step_at_with_gauge_vel(int ptr, float forward, float lateral) {
  return core_step(ptr, forward, lateral, 0.0f, 1, 0, 1);
}
EXPORT("gf3044CoreStepAtWithGaugeInputs")
int gf3044_core_step_at_with_gauge_inputs(int ptr, float forward, float lateral, float event) {
  return core_step(ptr, forward, lateral, event, 1, 1, 1);
}
EXPORT("gf3044CoreStepAtWithGaugeInputsNoDrive")
int gf3044_core_step_at_with_gauge_inputs_no_drive(int ptr, float forward, float lateral, float event) {
  return core_step(ptr, forward, lateral, event, 1, 1, 0);
}

/* Single-stage oracle entry points also take canonical slot pointers. */
EXPORT("gf3044CoreLateralAt") int gf3044_core_lateral_at(int ptr) {
  return core_slot(ptr) < 0 ? -2 : gf3044_a39040_surface0(core_state(ptr));
}
EXPORT("gf3044CoreDrivetrainAt") int gf3044_core_drivetrain_at(int ptr) {
  return core_slot(ptr) < 0 ? -2 : gf3044_a387c0_drivetrain(core_state(ptr));
}
EXPORT("gf3044CoreGaugeAt") int gf3044_core_gauge_at(int ptr) {
  if (core_slot(ptr) < 0) return -2;
  gf3044_core_state *s = core_state(ptr);
  return gf3044_gauge_step(s, s->v_forward, s->v_lateral, s->drift_event);
}

/* Signals are collision, grounded and boost, in that order. An initial
   grounded sample establishes a baseline; subsequent rising edges land. */
EXPORT("gf3044CoreObserveEvents") int gf3044_core_observe_events(int ptr, unsigned int step,
                                                              unsigned int signals) {
  int slot = core_slot(ptr);
  if (slot < 0 || signals > 7u) return -2;
  core_events *events = events_at(slot);
  unsigned int rising = signals & ~events->previous;
  if (!events->initialized) rising &= ~2u;
  events->previous = signals;
  events->initialized = 1;
  events->count = 0;
  for (unsigned int bit = 0; bit < 3; ++bit) {
    if (rising & (1u << bit)) {
      events->entries[events->count++] = (core_event){bit + 1u, step};
    }
  }
  return (int)events->count;
}
EXPORT("gf3044CoreEventOffset") int gf3044_core_event_offset(int ptr) {
  int slot = core_slot(ptr);
  if (slot < 0) return -2;
  return (int)(unsigned long)events_at(slot)->entries;
}

/* A scene record is 12 little-endian f32s (three vertices, normal),
   then three i32s (surface, object type, stroke) and a reserved i32. */
EXPORT("gf3044CoreSceneStagingOffset") int gf3044_core_scene_staging_offset(void) {
  return SCENE_STAGE;
}
EXPORT("gf3044CoreSceneCapacity") int gf3044_core_scene_capacity(void) {
  return SCENE_CAPACITY;
}
EXPORT("gf3044CoreSceneCount") int gf3044_core_scene_count(void) {
  return *(volatile int *)(unsigned long)SCENE_COUNT_ADDR;
}
EXPORT("gf3044CoreSceneCommit") int gf3044_core_scene_commit(unsigned int ptr, unsigned int count) {
  if (ptr != SCENE_STAGE || count > SCENE_CAPACITY) return -2;
  volatile unsigned int *dst = (volatile unsigned int *)(unsigned long)SCENE_BASE;
  const volatile unsigned int *src = (const volatile unsigned int *)(unsigned long)ptr;
  unsigned int words = count * SCENE_STRIDE / sizeof(unsigned int);
  for (unsigned int i = 0; i < words; ++i) dst[i] = src[i];
  *(volatile int *)(unsigned long)SCENE_COUNT_ADDR = (int)count;
  return (int)count;
}
EXPORT("gf3044CoreSceneTriangleAt") int gf3044_core_scene_triangle_at(unsigned int index) {
  if (index >= (unsigned int)gf3044_core_scene_count()) return -2;
  return (int)(SCENE_BASE + index * SCENE_STRIDE);
}

EXPORT("gf3044CoreSceneTriangleWord")
unsigned int gf3044_core_scene_triangle_word(unsigned int index, unsigned int word) {
  int ptr = gf3044_core_scene_triangle_at(index);
  if (ptr < 0 || word >= SCENE_STRIDE / sizeof(unsigned int)) return 0;
  return ((const unsigned int *)(unsigned long)ptr)[word];
}
