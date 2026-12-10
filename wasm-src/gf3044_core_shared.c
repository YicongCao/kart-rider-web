/*
 * gf3044_core_shared.c — one WebAssembly instance/memory containing the
 * already-validated GF3044 kernels:
 *
 *   gf3044_a387c0_drivetrain.c  (0xA387C0)
 *   gf3044_a39040_surface0.c    (0xA39040)
 *   gf3044_a35d60_gauge.c       (0xA35D60)
 *
 * The three source files are included unchanged. The only symbol renamed is
 * the drivetrain's local gf_minf helper; the surface source keeps its own.
 *
 * CALL ORDER
 * ----------
 * Native 0xA34B40 (asm):
 *   0xA3528D call 0xA387C0
 *   0xA352C2 call 0xA39040
 *   0xA35370 call 0xA35D60
 * so the relative order is drivetrain -> lateral -> gauge. The native frame
 * also calls many other vehicle functions between these three (0xA3B750,
 * 0xA3AC60, 0xA3AE60, 0xA3B0E0, 0xA3BBA0, 0xA3BEA0, 0xA362E0, 0xA365B0,
 * 0xA3BF10, ...); those are outside this vertical slice and are not modeled.
 * The current Web production path calls lateral -> drivetrain -> gauge, which
 * is a known order difference and is intentionally not changed here.
 *
 * STATE
 * -----
 * gf3044_core_state is the single canonical owner. The experiment writes only
 * per-substep host inputs into it; C maps the canonical fields into the two
 * existing kernel structs and writes the kernel-mutated fields back. Lateral
 * and gauge share one gf3044_state value inside a step, so the gauge reads the
 * drift_event/drift counters produced by the lateral kernel in that same step.
 */
#include "gf3044_core_shared_abi.h"

/* The two included sources both define a static gf_minf. Rename the
   drivetrain one; this does not change its generated arithmetic. */
#define gf_minf gf3044_drivetrain_minf
#include "gf3044_a387c0_drivetrain.c"
#undef gf_minf

#include "gf3044_a39040_surface0.c"
#include "gf3044_a35d60_gauge.c"

_Static_assert(sizeof(gf3044_core_state) == 588,
               "gf3044_core_state must stay 147 x 4 bytes");
_Static_assert(sizeof(gf3044_state) == 416,
               "gf3044_state ABI changed; update the canonical mapping");
_Static_assert(sizeof(gf3044_drivetrain_state) == 232,
               "gf3044_drivetrain_state ABI changed; update the mapping");

/* Copy accounting (field count * 4). These are the exact field sets copied by
   the mapping functions below; the counter is a runtime diagnostic. */
#define GF_CORE_TO_DRIVE_BYTES 232   /* 58 fields */
#define DRIVE_TO_CORE_BYTES 36       /* 9 mutable fields */
#define CORE_TO_VEHICLE_BYTES 416    /* 104 fields */
#define VEHICLE_TO_CORE_BYTES 120    /* 30 mutable fields */
#define GAUGE_TO_CORE_BYTES 20       /* 5 mutable fields */
#define GF_CORE_INTERNAL_COPY_BYTES \
  (GF_CORE_TO_DRIVE_BYTES + DRIVE_TO_CORE_BYTES + CORE_TO_VEHICLE_BYTES + \
   VEHICLE_TO_CORE_BYTES + GAUGE_TO_CORE_BYTES)

/* The no-linker build drops data segments, so keep this diagnostic counter at
   a fixed address inside the reserved storage block instead of a static
   symbol. It is outside the canonical state slots. */
#define GF3044_CORE_COPY_COUNTER_ADDR (GF3044_CORE_STATE_BASE + 0x0F00)

static volatile unsigned int *gf3044_core_copy_acc_ptr(void) {
  return (volatile unsigned int *)(unsigned long)GF3044_CORE_COPY_COUNTER_ADDR;
}

/* Debug-only stage trace. It is outside the canonical slots and is never
   read by the three kernels. The shadow adapter uses it to show the native
   drivetrain -> lateral accumulation order even though the Web path zeroes
   each independent kernel's accumulator. */
#define GF3044_CORE_TRACE_ADDR (GF3044_CORE_STATE_BASE + 0x0F10)
#define GF3044_CORE_TRACE_FLOATS 16

static volatile float *gf3044_core_trace_ptr(void) {
  return (volatile float *)(unsigned long)GF3044_CORE_TRACE_ADDR;
}

static void gf3044_core_trace_clear(void) {
  volatile float *trace = gf3044_core_trace_ptr();
  int i;
  for (i = 0; i < GF3044_CORE_TRACE_FLOATS; i += 1) trace[i] = 0.0f;
}

__attribute__((export_name("gf3044CoreAbiVersion")))
int gf3044_core_abi_version(void) {
  return GF3044_CORE_ABI_VERSION;
}

__attribute__((export_name("gf3044CoreStateSize")))
int gf3044_core_state_size(void) {
  return (int)sizeof(gf3044_core_state);
}

__attribute__((export_name("gf3044CoreStateOffset")))
int gf3044_core_state_offset(void) {
  return (int)GF3044_CORE_STATE_BASE;
}

__attribute__((export_name("gf3044CoreStorageBytes")))
int gf3044_core_storage_bytes(void) {
  return GF3044_CORE_STORAGE_BYTES;
}

__attribute__((export_name("gf3044CoreCopyBytesPerStep")))
int gf3044_core_copy_bytes_per_step(void) {
  return (int)GF_CORE_INTERNAL_COPY_BYTES;
}

__attribute__((export_name("gf3044CoreLastCopyBytes")))
int gf3044_core_last_copy_bytes(void) {
  return (int)*gf3044_core_copy_acc_ptr();
}

__attribute__((export_name("gf3044CoreTraceOffset")))
int gf3044_core_trace_offset(void) {
  return (int)GF3044_CORE_TRACE_ADDR;
}

static void gf3044_core_zero(void *ptr, unsigned int bytes) {
  volatile unsigned char *p = (volatile unsigned char *)ptr;
  unsigned int i;
  for (i = 0; i < bytes; i += 1) p[i] = 0;
}

__attribute__((export_name("gf3044CoreResetAt")))
int gf3044_core_reset_at(int ptr) {
  gf3044_core_zero((void *)(unsigned long)(unsigned int)ptr,
                   (unsigned int)sizeof(gf3044_core_state));
  *gf3044_core_copy_acc_ptr() = 0;
  return 0;
}

__attribute__((export_name("gf3044CoreReset")))
int gf3044_core_reset(void) {
  return gf3044_core_reset_at(GF3044_CORE_STATE_BASE);
}

static void gf3044_core_to_drivetrain(const gf3044_core_state *c,
                                      gf3044_drivetrain_state *d) {
  d->dt = c->dt;
  d->throttle = c->throttle;
  d->brake = c->brake;
  d->v_forward = c->v_forward;
  d->v_lateral = c->v_lateral;
  d->speed_world = c->speed_world;
  d->mass = c->mass;
  d->v_144 = c->v_144;
  d->b0c = c->b0c;
  d->coef_6f4 = c->coef_6f4;
  d->coef_6f8 = c->coef_6f8;
  d->timer_a00 = c->timer_a00;
  d->a38_x = c->a38_x;
  d->a38_y = c->a38_y;
  d->a38_z = c->a38_z;
  d->c9c8_x = c->c9c8_x;
  d->c9c8_y = c->c9c8_y;
  d->c9c8_z = c->c9c8_z;
  d->a50_x = c->a50_x;
  d->a50_y = c->a50_y;
  d->a50_z = c->a50_z;
  d->a44_x = c->a44_x;
  d->a44_y = c->a44_y;
  d->a44_z = c->a44_z;
  d->c0_x = c->c0_x;
  d->c0_y = c->c0_y;
  d->c0_z = c->c0_z;
  d->acc_x = c->acc_x;
  d->acc_y = c->acc_y;
  d->acc_z = c->acc_z;
  d->g_6bc = c->field_6bc;
  d->g_b44 = c->field_b44;
  d->g_80c = c->g_80c;
  d->g_818 = c->g_818;
  d->g_7dc = c->g_7dc;
  d->g_7e8 = c->g_7e8;
  d->g_670 = c->g_670;
  d->g_658 = c->g_658;
  d->g_880 = c->g_880;
  d->g_8bc = c->g_8bc;
  d->g_920 = c->g_920;
  d->g_720 = c->g_720;
  d->g_6c8 = c->g_6c8;
  d->st_1c0 = c->st_1c0;
  d->st_580 = c->st_580;
  d->st_1a8 = c->st_1a8;
  d->st_938 = c->st_938;
  d->st_e00 = c->phase_e00;
  d->st_a7c = (int)c->slip_state;
  d->b_614 = c->b_614;
  d->b_6b8 = c->b_6b8;
  d->b_5a4 = c->b_5a4;
  d->b_1c = c->b_1c;
  d->a74 = (int)c->drift_input;
  d->e70 = c->e70;
  d->x64_mode = c->x64_mode;
  d->branch = c->drivetrain_branch;
  d->status = c->drivetrain_status;
}

static void gf3044_drivetrain_to_core(const gf3044_drivetrain_state *d,
                                      gf3044_core_state *c) {
  c->timer_a00 = d->timer_a00;
  c->c0_x = d->c0_x;
  c->c0_y = d->c0_y;
  c->c0_z = d->c0_z;
  c->acc_x = d->acc_x;
  c->acc_y = d->acc_y;
  c->acc_z = d->acc_z;
  c->drivetrain_branch = d->branch;
  c->drivetrain_status = d->status;
}

static void gf3044_core_to_vehicle(const gf3044_core_state *c,
                                   gf3044_state *v) {
  v->steer_mag = c->steer_mag;
  v->steer_sign = c->steer_sign;
  v->max_steer_deg = c->max_steer_deg;
  v->throttle = c->throttle;
  v->v_forward = c->v_forward;
  v->v_lateral = c->v_lateral;
  v->yaw_rate = c->yaw_rate;
  v->speed_world = c->speed_world;
  v->slip_force_640 = c->slip_force_640;
  v->mass = c->mass;
  v->front_grip = c->front_grip;
  v->rear_grip = c->rear_grip;
  v->drift_trigger_factor = c->drift_trigger_factor;
  v->drift_trigger_time = c->drift_trigger_time;
  v->drift_slip_factor = c->drift_slip_factor;
  v->drift_lean_factor = c->drift_lean_factor;
  v->steer_lean_factor = c->steer_lean_factor;
  v->corner_draw_factor = c->corner_draw_factor;
  v->steer_constraint = c->steer_constraint;
  v->steer_factor = c->steer_factor;
  v->rec_div[0] = c->rec_div0;
  v->rec_div[1] = c->rec_div1;
  v->rec_div[2] = c->rec_div2;
  v->rec_blend_mul[0] = c->rec_blend_mul0;
  v->rec_blend_mul[1] = c->rec_blend_mul1;
  v->rec_blend_mul[2] = c->rec_blend_mul2;
  v->rec_autoslip_gate[0] = c->rec_autoslip_gate0;
  v->rec_autoslip_gate[1] = c->rec_autoslip_gate1;
  v->rec_autoslip_gate[2] = c->rec_autoslip_gate2;
  v->rec_drift_div[0] = c->rec_drift_div0;
  v->rec_drift_div[1] = c->rec_drift_div1;
  v->rec_drift_div[2] = c->rec_drift_div2;
  v->rec_front_add[0] = c->rec_front_add0;
  v->rec_front_add[1] = c->rec_front_add1;
  v->rec_front_add[2] = c->rec_front_add2;
  v->rec_rear_add[0] = c->rec_rear_add0;
  v->rec_rear_add[1] = c->rec_rear_add1;
  v->rec_rear_add[2] = c->rec_rear_add2;
  v->rec_drift_mul[0] = c->rec_drift_mul0;
  v->rec_drift_mul[1] = c->rec_drift_mul1;
  v->rec_drift_mul[2] = c->rec_drift_mul2;
  v->rec_linger_front_add[0] = c->rec_linger_front_add0;
  v->rec_linger_front_add[1] = c->rec_linger_front_add1;
  v->rec_linger_front_add[2] = c->rec_linger_front_add2;
  v->rec_linger_rear_add[0] = c->rec_linger_rear_add0;
  v->rec_linger_rear_add[1] = c->rec_linger_rear_add1;
  v->rec_linger_rear_add[2] = c->rec_linger_rear_add2;
  v->rec_linger_drift_mul[0] = c->rec_linger_drift_mul0;
  v->rec_linger_drift_mul[1] = c->rec_linger_drift_mul1;
  v->rec_linger_drift_mul[2] = c->rec_linger_drift_mul2;
  v->rec_drift_steer_scale[0] = c->rec_drift_steer_scale0;
  v->rec_drift_steer_scale[1] = c->rec_drift_steer_scale1;
  v->rec_drift_steer_scale[2] = c->rec_drift_steer_scale2;
  v->rec_linger_steer_scale[0] = c->rec_linger_steer_scale0;
  v->rec_linger_steer_scale[1] = c->rec_linger_steer_scale1;
  v->rec_linger_steer_scale[2] = c->rec_linger_steer_scale2;
  v->drift_input = c->drift_input;
  v->linger = c->linger;
  v->trigger = c->trigger;
  v->trigger_timer = c->trigger_timer;
  v->slip_state = c->slip_state;
  v->surface_mode = c->surface_mode;
  v->flag_6b9 = c->flag_6b9;
  v->drift_event = c->drift_event;
  v->miniboost_latch = c->miniboost_latch;
  v->miniboost_window = c->miniboost_window;
  v->drift_cnt = c->drift_cnt;
  v->drift_cnt_rate = c->drift_cnt_rate;
  v->drift_cnt_limit = c->drift_cnt_limit;
  v->steer = c->steer;
  v->steer_prev = c->steer_prev;
  v->time_now = c->time_now;
  v->time_prev_drift = c->time_prev_drift;
  v->dt = c->dt;
  v->front_force = c->front_force;
  v->rear_force = c->rear_force;
  v->lateral_force = c->lateral_force;
  v->yaw_torque = c->yaw_torque;
  v->roll_torque = c->roll_torque;
  v->corner_draw = c->corner_draw;
  v->drift_intensity = c->drift_intensity;
  v->status = c->lateral_status;
  v->drift_event_fired = c->drift_event_fired;
  v->blend_a30 = c->blend_a30;
  v->blend_a34 = c->blend_a34;
  v->c634 = c->c634;
  v->c638 = c->c638;
  v->b63c = c->b63c;
  v->timer_ac4 = c->timer_ac4;
  v->e00_phase = (float)c->phase_e00;
  v->acc5fc_x = c->acc_x;
  v->acc5fc_y = c->acc_y;
  v->acc5fc_z = c->acc_z;
  v->gauge_mode_1cc = c->gauge_mode_1cc;
  v->gauge_flag_188 = c->gauge_flag_188;
  v->gauge_state_e00 = (float)c->phase_e00;
  v->drift_max_gauge = c->drift_max_gauge;
  v->gauge_elapsed = c->gauge_elapsed;
  v->gauge = c->gauge;
  v->per_drift_cap_6bc = c->field_6bc;
  v->drift_cap_b44 = c->field_b44;
  v->gauge_charge = c->gauge_charge;
  v->gauge_branch = c->gauge_branch;
  v->gauge_status = c->gauge_status;
}

/* Only fields the lateral kernel actually writes (30 fields). */
static void gf3044_vehicle_to_core(const gf3044_state *v,
                                   gf3044_core_state *c) {
  c->steer = v->steer;
  c->steer_prev = v->steer_prev;
  c->linger = v->linger;
  c->trigger = v->trigger;
  c->trigger_timer = v->trigger_timer;
  c->slip_state = v->slip_state;
  c->surface_mode = v->surface_mode;
  c->drift_event = v->drift_event;
  c->miniboost_latch = v->miniboost_latch;
  c->miniboost_window = v->miniboost_window;
  c->drift_cnt = v->drift_cnt;
  c->drift_cnt_rate = v->drift_cnt_rate;
  c->time_prev_drift = v->time_prev_drift;
  c->front_force = v->front_force;
  c->rear_force = v->rear_force;
  c->lateral_force = v->lateral_force;
  c->yaw_torque = v->yaw_torque;
  c->roll_torque = v->roll_torque;
  c->corner_draw = v->corner_draw;
  c->drift_intensity = v->drift_intensity;
  c->lateral_status = v->status;
  c->drift_event_fired = v->drift_event_fired;
  c->blend_a30 = v->blend_a30;
  c->blend_a34 = v->blend_a34;
  c->timer_ac4 = v->timer_ac4;
  c->acc_x = v->acc5fc_x;
  c->acc_y = v->acc5fc_y;
  c->acc_z = v->acc5fc_z;
  c->slip_force_640 = v->slip_force_640;
  c->drift_input = v->drift_input;
}

/* Only fields the gauge kernel actually writes (5 fields). */
static void gf3044_gauge_to_core(const gf3044_state *v,
                                 gf3044_core_state *c) {
  c->gauge_charge = v->gauge_charge;
  c->gauge_branch = v->gauge_branch;
  c->gauge_status = v->gauge_status;
  c->gauge = v->gauge;
  c->gauge_elapsed = v->gauge_elapsed;
}

static int gf3044_core_step_impl(gf3044_core_state *c,
                                 float gauge_v_forward,
                                 float gauge_v_lateral,
                                 float gauge_drift_event,
                                 int override_gauge_velocity,
                                 int override_gauge_event,
                                 int run_drive) {
  gf3044_drivetrain_state drive;
  gf3044_state vehicle;
  volatile float *trace = gf3044_core_trace_ptr();
  float saved_v_forward;
  float saved_v_lateral;

  *gf3044_core_copy_acc_ptr() = 0;
  gf3044_core_trace_clear();

  /* Native A34B40 order: 0xA387C0 first. The shadow-only no-drive entry
     skips it when the active path gates the drivetrain off, so the shadow's
     native history does not advance ahead of the reference. */
  if (run_drive) {
    gf3044_core_to_drivetrain(c, &drive);
    *gf3044_core_copy_acc_ptr() += GF_CORE_TO_DRIVE_BYTES;
    gf3044_a387c0_drivetrain(&drive);
    gf3044_drivetrain_to_core(&drive, c);
    *gf3044_core_copy_acc_ptr() += DRIVE_TO_CORE_BYTES;
    trace[0] = c->acc_x;
    trace[1] = c->acc_y;
    trace[2] = c->acc_z;
    trace[3] = c->timer_a00;
  }

  /* Then 0xA39040. */
  gf3044_core_to_vehicle(c, &vehicle);
  *gf3044_core_copy_acc_ptr() += CORE_TO_VEHICLE_BYTES;
  /* Field overlap: +0xa7c is consumed by A387C0 as the raw automatic-slip
     byte and by A39040 as its was_active_or_slip latch. decbed26 supplies
     the A39040 view with input/linger folded in; the drivetrain above has
     already consumed the raw value from the canonical field. */
  vehicle.slip_state =
      (vehicle.drift_input != 0.0f || vehicle.slip_state != 0.0f ||
       vehicle.linger > 0.0f)
          ? 1.0f
          : 0.0f;
  gf3044_a39040_surface0(&vehicle);
  gf3044_vehicle_to_core(&vehicle, c);
  *gf3044_core_copy_acc_ptr() += VEHICLE_TO_CORE_BYTES;
  trace[4] = c->acc_x;
  trace[5] = c->acc_y;
  trace[6] = c->acc_z;
  trace[7] = c->front_force;
  trace[8] = c->rear_force;
  trace[9] = c->roll_torque;
  trace[10] = c->corner_draw;
  trace[11] = c->drift_event;
  trace[12] = (float)c->lateral_status;

  /* Then 0xA35D60 on the same gf3044_state value, so it sees the lateral
     kernel's drift_event/slip/linger updates from this substep. The debug
     entry can override only the two speed inputs for the gauge stage, which
     lets the shadow compare against the Web path's post-integration gauge
     call without changing the canonical state. */
  saved_v_forward = vehicle.v_forward;
  saved_v_lateral = vehicle.v_lateral;
  if (override_gauge_velocity) {
    vehicle.v_forward = gauge_v_forward;
    vehicle.v_lateral = gauge_v_lateral;
  }
  /* The Web gauge adapter passes drift_event=1 for every fill call (its
     documented inferred bridge). Shadow-only override so the gauge stage
     sees the same effective input as the Web adapter without feeding that
     inferred bit through A39040. */
  if (override_gauge_event) vehicle.drift_event = gauge_drift_event;
  gf3044_a35d60_gauge(&vehicle);
  vehicle.v_forward = saved_v_forward;
  vehicle.v_lateral = saved_v_lateral;
  gf3044_gauge_to_core(&vehicle, c);
  *gf3044_core_copy_acc_ptr() += GAUGE_TO_CORE_BYTES;
  trace[13] = c->gauge_elapsed;
  trace[14] = c->gauge;
  trace[15] = (float)c->gauge_status;

  return c->lateral_status;
}

__attribute__((export_name("gf3044CoreStepAt")))
int gf3044_core_step_at(int ptr) {
  return gf3044_core_step_impl(
      (gf3044_core_state *)(unsigned long)(unsigned int)ptr, 0.0f, 0.0f, 0.0f,
      0, 0, 1);
}

__attribute__((export_name("gf3044CoreStepAtWithGaugeVel")))
int gf3044_core_step_at_with_gauge_vel(int ptr, float gauge_v_forward,
                                       float gauge_v_lateral) {
  return gf3044_core_step_impl(
      (gf3044_core_state *)(unsigned long)(unsigned int)ptr,
      gauge_v_forward, gauge_v_lateral, 0.0f, 1, 0, 1);
}

__attribute__((export_name("gf3044CoreStepAtWithGaugeInputs")))
int gf3044_core_step_at_with_gauge_inputs(int ptr, float gauge_v_forward,
                                          float gauge_v_lateral,
                                          float gauge_drift_event) {
  return gf3044_core_step_impl(
      (gf3044_core_state *)(unsigned long)(unsigned int)ptr,
      gauge_v_forward, gauge_v_lateral, gauge_drift_event, 1, 1, 1);
}

__attribute__((export_name("gf3044CoreStepAtWithGaugeInputsNoDrive")))
int gf3044_core_step_at_with_gauge_inputs_no_drive(
    int ptr, float gauge_v_forward, float gauge_v_lateral,
    float gauge_drift_event) {
  return gf3044_core_step_impl(
      (gf3044_core_state *)(unsigned long)(unsigned int)ptr,
      gauge_v_forward, gauge_v_lateral, gauge_drift_event, 1, 1, 0);
}

__attribute__((export_name("gf3044CoreStep")))
int gf3044_core_step(void) {
  return gf3044_core_step_at(GF3044_CORE_STATE_BASE);
}
