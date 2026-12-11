/*
 * GF3044 0xA35D60 drift-gauge kernel, transcribed from the runtime-restored
 * body of the native function in:
 *   - GF3044 PE dump: /private/tmp/gf3044_dump.bin
 *     SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 *   - static entry/gates: 0xA35D60..0xA35DC8
 *   - VM-restored body: 0xA35EA2..0xA35FF0 (constants at 0xff2138, 0xffdf4c,
 *     0xff0fc0, 0x102acc0, 0xfeea3c, 0xfe6db4)
 *
 * Native signature:
 *   void __thiscall 0xA35D60(this, float *dt, uint8 *mode_flag)
 * The first gate byte is the caller's cStack_9, set from this+0x1cc == 2 or 3
 * in 0xA34B40; it also doubles the charge in the VM body.
 *
 * Runtime order (confirmed by Unicorn instruction trace):
 *   1. gate on (mode_flag != 0 || this+0x188 != 0) and getter(+0xe00) == 0;
 *   2. require this+0xa9c != 0 and vForward >= 0 (NaN is rejected);
 *   3. getter(+0x734) <= 1.0 -> gauge = 1.0, elapsed unchanged, return;
 *   4. elapsed(+0xaa0) += dt;
 *   5. temp = (vLat * dt) * vLat, then temp *= 2.0 when mode_flag != 0;
 *   6. elapsed < 0.2  -> charge = 3.0 * temp;
 *      elapsed < 0.5  -> charge = 1.5 * temp;
 *      otherwise      -> charge = temp / (elapsed * 2.0);
 *   7. gauge(+0xaac) += charge (f32 addss, no clamp).
 *
 * The native full/drift-end inventory transition is outside this function
 * (0xA41C50 moves +0xaac into +0xa90 and clears +0xaa0); the TypeScript side
 * implements the "full -> bank now" event.
 */
#include "gf3044_abi.h"

#ifndef GF3044_SHARED_BUILD
__attribute__((export_name("gf3044GaugeStateSize")))
#else
static
#endif
int gf3044_gauge_state_size(void) {
  return (int)sizeof(gf3044_state);
}

static int gf3044_gauge_gate(const gf3044_state *s, float forward, float drift_event) {
  if (!(s->gauge_mode_1cc != 0.0f || s->gauge_flag_188 != 0.0f)) return 1;
  if (s->gauge_state_e00 != 0.0f) return 1;
  if (drift_event == 0.0f) return 1;
  /* comiss vForward, 0 / jb: below zero *or unordered* returns. */
  if (!(forward >= 0.0f)) return 1;
  return 0;
}

static int gf3044_gauge_step(gf3044_state *s, float forward, float lateral,
                            float drift_event) {
  float elapsed;
  float temp;
  float charge;

  s->gauge_charge = 0.0f;
  s->gauge_branch = 0;
  s->gauge_status = 1;
  if (gf3044_gauge_gate(s, forward, drift_event) != 0) return 1;
  s->gauge_status = 0;

  /* 0x14eb7ff: ucomiss maxg, 1.0; the VM takes the normal body when the
     value is > 1.0 or NaN, and the gauge=1 shortcut when <= 1.0. */
  if (s->drift_max_gauge <= 1.0f) {
    s->gauge = 1.0f;
    s->gauge_branch = 4;
    return 0;
  }

  /* 0x14ec079: add elapsed(+0xaa0) before the branch comparisons. */
  elapsed = s->gauge_elapsed + s->dt;
  s->gauge_elapsed = elapsed;

  /* 0x14ebbb5 / 0x14ebd05: (vLat * dt) * vLat, f32 in that order. */
  temp = (lateral * s->dt) * lateral;
  /* 0x14ebdc6..0x14ebdde: the caller's mode byte doubles the term. */
  if (s->gauge_mode_1cc != 0.0f) temp = temp * 2.0f;

  /* 0xA35F14: comiss 0.2, elapsed / jbe -> next branch.
     0xA35F62: comiss 0.5, elapsed / jbe -> third branch. */
  if (elapsed < 0.2f) {
    charge = 3.0f * temp;
    s->gauge_branch = 1;
  } else if (elapsed < 0.5f) {
    charge = 1.5f * temp;
    s->gauge_branch = 2;
  } else {
    /* 0xA35FAB..0xA35FB8: temp / (elapsed * 2.0). */
    charge = temp / (elapsed * 2.0f);
    s->gauge_branch = 3;
  }

  /* 0xA35F3D / 0xA35F8C / 0xA35FCB: 0x9627A0 addss, no clamp. */
  s->gauge_charge = charge;
  s->gauge = s->gauge + charge;
  return 0;
}

#ifndef GF3044_SHARED_BUILD
__attribute__((export_name("gf3044A35D60Gauge")))
int gf3044_a35d60_gauge(gf3044_state *s) {
  return gf3044_gauge_step(s, s->v_forward, s->v_lateral, s->drift_event);
}
#endif

/* Keep a data section so the module exports linear memory for the ABI. */
static unsigned char gf3044_gauge_scratch[4096] __attribute__((used));
