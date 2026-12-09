/*
 * GF3044 0xA39040 surface-0 force kernel, transcribed from:
 *   - Ghidra 12.2 decompile: /private/tmp/rea/out/A39040.c
 *   - capstone disassembly:  /private/tmp/rea/A39040.asm
 *   - GF3044 PE dump: /private/tmp/gf3044_dump.bin
 *     SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 *
 * This is a P0 research transcription of the surface-mode-0 paths only.
 * Op order and f32 rounding follow the asm; helper routines are inlined as
 * f32-only code. Engine side effects (event/audio calls, the vtable time
 * source, the world-space force application through the +0x9c matrix into
 * +0x5fc/+0x608) are stubbed or lifted into the shim inputs documented in
 * gf3044_abi.h. Surface modes 1/2 return GF3044_KERNEL_SURFACE_UNSUPPORTED.
 */
#include "gf3044_abi.h"

static double gf3044_expd(double x);

__attribute__((export_name("gf3044StateSize")))
int gf3044_state_size(void) { return (int)sizeof(gf3044_state); }

/* 0x603520: returns a if a <= b, else b (comiss/jbe in asm) */
static float gf_minf(float a, float b) { return (a <= b) ? a : b; }
/* 0x603500: returns a if b <= a, else b (maxss semantics) */
static float gf_maxf(float a, float b) { return (b <= a) ? a : b; }

/* 0xA434E0 * 0xA43410: raw steer = sign*magnitude * pi*maxdeg/180 */
static float gf_raw_steer(const gf3044_state *s) {
  return s->steer_sign * s->steer_mag *
         (3.1415920258f * s->max_steer_deg / 180.0f); /* 0xffc950 / 0x1000d24 */
}

/*
 * 0xA3916F..0xA391FE steering attenuation:
 *   b = (vForward / +0x6f0) * getter(+0xb38)
 *   steer *= expf(-fabsf(b))          // 0xA43810 -> CRT exp(double)
 */
__attribute__((export_name("gf3044SteerAttenuate")))
float gf3044_steer_attenuate(float forward, float constraint, float factor) {
  float v = forward / constraint;
  v = v * factor;
  v = __builtin_fabsf(v);
  v = 0.0f - v; /* xorps xmm0, [0xfeea40]: flip the sign bit */
  /* native: cvtss2sd -> CRT exp(double) -> cvtsd2ss */
  return (float)gf3044_expd((double)v);
}

/*
 * 0xA3905F..0xA392DB: steer composition, attenuation, history clamp.
 * (The accelerator read 0x67DDD0 is lifted to s->throttle.)
 */
__attribute__((export_name("gf3044SteerUpdate")))
void gf3044_steer_update(gf3044_state *s) {
  float steer = gf_raw_steer(s); /* 0xA3911C..0xA39167 */
  steer = steer * gf3044_steer_attenuate(
                    s->v_forward, s->steer_constraint, s->steer_factor);
  /* 0xA39206..0xA392DB: only a nonzero accelerator allows the same-sign
     increase clamp; otherwise the history simply follows. */
  if (s->throttle != 0.0f) {
    if (s->steer_prev * steer > 0.0f) {
      if (__builtin_fabsf(s->steer_prev) < __builtin_fabsf(steer)) {
        steer = s->steer_prev;
      }
    }
  }
  s->steer_prev = steer;
  s->steer = steer;
}

/* 0xA3985A drift counter gate, shared by trigger-expiry and drift paths */
static void gf_drift_counter_update(gf3044_state *s) {
  /* (float)(uint32)+0x5a8 built via the x87 int->double trick seen in asm */
  float limit = (float)((double)(unsigned int)s->drift_cnt_limit);
  if (__builtin_fabsf(s->drift_cnt) < 0.11f * limit) {
    s->drift_cnt = 0.002f * s->drift_cnt_rate + s->drift_cnt;
  }
}

/*
 * 0xA39040 surface-0 kernel. Mirrors the asm branch order:
 *   speed <= 5   -> low-speed tire branch, clears drift flags
 *   trigger      -> front = 0, rear = -mass*grip*raw*triggerFactor (*1.08)
 *   drift/linger -> slip formulas x driftSlipFactor
 *   grip         -> slip formulas without the factor
 */
__attribute__((export_name("gf3044A39040Surface0")))
int gf3044_a39040_surface0(gf3044_state *s) {
  float dt = s->dt;
  float speed, travel_sign, yaw_term, lat_term;
  float front, rear, roll = 0.0f; /* fStack_20 starts at 0 (0xA3963C) */
  float was_active_or_slip;
  int surfaced = 0;

  /* 0xA3905F..0xA390DF */
  speed = __builtin_sqrtf(s->v_forward * s->v_forward +
                          s->v_lateral * s->v_lateral);
  /* 0xA390E2..0xA39112: -1 when !(vForward > 0), incl. NaN */
  travel_sign = (s->v_forward > 0.0f) ? 1.0f : -1.0f;

  gf3044_steer_update(s);

  /* 0xA39303..0xA39347: latch "was active or slipping", then reset the
     +0xa7c state byte. */
  was_active_or_slip = (s->drift_input != 0.0f || s->slip_state != 0.0f)
                           ? 1.0f
                           : 0.0f;
  s->slip_state = 0.0f;

  if (speed > 5.0f) {
    /* 0xA3935E..0xA3939D: yaw and lateral terms */
    yaw_term = (s->yaw_rate * 0.5f) / speed;
    lat_term = s->v_lateral / speed;

    /* 0xA393DA..0xA394B4: drift lateral-term divisor when +0x6b9 */
    if (s->flag_6b9 != 0.0f) {
      float t = __builtin_fabsf(s->drift_cnt);
      t = t * 2.0f;
      t = gf_minf(t, 0.99f);
      /* the 0.9 constant in the binary is 0x3F666667, not f32(0.9) */
      lat_term = lat_term / (0.9000000357627869f * t + 1.14f);
    }

    /* 0xA395E0..0xA39634: automatic slip into +0xa7c */
    if (s->drift_input == 0.0f && s->trigger == 0.0f) {
      float fwd = __builtin_fabsf(s->v_forward);
      float lat = __builtin_fabsf(s->v_lateral);
      if (fwd * 1.2f < lat && 15.0f < speed) {
        s->slip_state = 1.0f;
      }
    }

    /* 0xA39641..0xA398F9: trigger window */
    if (s->trigger != 0.0f) {
      s->corner_draw = 0.0f; /* cStack_15 is 0 on the trigger path */
      float raw = gf_raw_steer(s); /* unattenuated, as in 0xA39694..0xA39708 */
      float rear_scale = raw * s->drift_trigger_factor;
      front = 0.0f;
      rear = ((0.0f - s->mass) * s->front_grip) * rear_scale;
      if (s->flag_6b9 != 0.0f) {
        rear = rear * 1.08f; /* 0xA3972F..0xA3974C */
      }
      if (s->trigger_timer > 0.0f) {
        s->trigger_timer = s->trigger_timer - dt;
        if (s->trigger_timer <= 0.0f) {
          s->trigger_timer = 0.0f;
          s->trigger = 0.0f;
          if (s->drift_event == 0.0f) {
            s->drift_event = 1.0f; /* 0x822470(+0xaa0,0); 0x822470(+0xaac,0) */
          }
          /* 0x4dd960/0x678630/0x5be750 event calls -> stub counter */
          s->drift_event_fired += 1;
        }
        if (s->flag_6b9 != 0.0f) {
          gf_drift_counter_update(s);
        }
      } else {
        /* 0xA39757..0xA397A7: seed trigger timer and 2x linger */
        s->trigger_timer = s->drift_trigger_time;
        s->linger = s->trigger_timer * 2.0f;
        s->drift_cnt_rate = s->steer_mag; /* +0x5b8 = +0xa20 */
      }
    } else if (s->drift_input != 0.0f || s->linger > 0.0f ||
               s->slip_state != 0.0f || s->slip_force_640 > 0.0f) {
      /* 0xA398FE..0xA39A05: active drift or linger.
         +0x5b4 = vtable time (int ms) -> shim time_prev_drift. */
      s->corner_draw = 0.0f; /* cStack_15 is 0 on drift/linger */
      s->time_prev_drift = (float)(int)s->time_now;
      if (s->surface_mode != 0.0f) {
        surfaced = 1; /* surface-1 blend / record tables are P1 */
      }
      if (s->drift_input != 0.0f) {
        /* 0xA39DD5..0xA39F5F: active drift, raw steer, mode-0 record */
        float raw = gf_raw_steer(s);
        /* record base = this + mode*0x58 + 0xc98; front add +0x30, rear
           add +0x34, drift mul +0x38 (mode-0: +0xcc8/+0xccc/+0xcd0) */
        float grip_front = s->front_grip + s->rec_front_add;
        float grip_rear = s->rear_grip + s->rec_rear_add;
        front = s->mass * grip_front *
                ((raw * travel_sign - lat_term) - yaw_term);
        rear = s->mass * grip_rear * ((0.0f - lat_term) + yaw_term);
        /* mulss order in asm: (slipFactor * recMul) * front, same for rear */
        front = (s->drift_slip_factor * s->rec_drift_mul) * front;
        rear = (s->drift_slip_factor * s->rec_drift_mul) * rear;
      } else {
        /* 0xA39F64..0xA3A014: linger uses the attenuated +0xa24 */
        front = s->mass * s->front_grip *
                ((s->steer * travel_sign - lat_term) - yaw_term);
        rear = s->mass * s->rear_grip * ((0.0f - lat_term) + yaw_term);
        front = s->drift_slip_factor * front;
        rear = s->drift_slip_factor * rear;
      }
      /* 0xA3A019..0xA3A079: roll torque */
      if (s->speed_world <= 10.0f) {
        roll = (0.0f - (front + rear)) * s->drift_lean_factor * 0.5f;
      } else {
        roll = (0.0f - (front + rear)) * s->drift_lean_factor;
      }
      if (s->flag_6b9 != 0.0f) {
        /* 0xA3A083..0xA3A15A: drift counter + intensity */
        gf_drift_counter_update(s);
        /* 0xA3A132..0xA3A15A: the roll itself is scaled by -0.35 before it
           reaches the world accumulator; intensity is |scaled roll|. */
        roll = roll * -0.35f; /* 0x102fc74 */
        s->drift_intensity = __builtin_fabsf(roll);
      }
      /* 0xA3A160..0xA3A1A4 */
      s->linger = gf_maxf(s->linger - dt, 0.0f);
    } else {
      /* 0xA3A1A9..0xA3A647: ordinary grip */
      s->drift_intensity = 0.0f;
      /* +0x5b0 decays toward 0 at 0.002/substep */
      if (s->drift_cnt <= 0.0f) {
        if (s->drift_cnt < 0.0f) {
          s->drift_cnt = gf_minf(s->drift_cnt + 0.002f, 0.0f);
        }
      } else {
        s->drift_cnt = gf_maxf(s->drift_cnt - 0.002f, 0.0f);
      }
      if (s->surface_mode != 0.0f) {
        surfaced = 1; /* +0xc98 record blend is P1 */
      }
      front = s->mass * s->front_grip *
              ((s->steer * travel_sign - lat_term) - yaw_term);
      rear = s->mass * s->rear_grip * ((0.0f - lat_term) + yaw_term);
      /* steer-lean roll (0xA3A4D6..0xA3A554): with +0x6b9 the *-4.0 branch
         only fires when elapsed = time_now - time_prev_drift > 0x2bc ms,
         otherwise the roll stays 0. */
      if (s->flag_6b9 != 0.0f) {
        /* cmp eax,0x2bc / jbe: UNSIGNED millisecond delta. Negative deltas
           (time_now before time_prev_drift) take the *-4.0 branch. */
        if ((unsigned int)((int)s->time_now - (int)s->time_prev_drift) <=
            0x2BCu) {
          roll = 0.0f;
        } else {
          roll = (0.0f - (front + rear)) * s->steer_lean_factor * -4.0f;
        }
      } else {
        roll = (0.0f - (front + rear)) * s->steer_lean_factor;
      }
      /* 0xA3A647..0xA3A6B7: corner draw only on the ordinary-grip path */
      s->corner_draw =
          (0.0f - __builtin_fabsf(front + rear)) * s->corner_draw_factor;
    }
  } else {
    /* 0xA3A760..0xA3A94E: low-speed branch */
    float lat_term5, yaw_term5, steer_low;
    s->drift_intensity = 0.0f;
    if (s->drift_cnt <= 0.0f) {
      if (s->drift_cnt < 0.0f) {
        s->drift_cnt = gf_minf(s->drift_cnt + 0.004f, 0.0f);
      }
    } else {
      s->drift_cnt = gf_maxf(s->drift_cnt - 0.004f, 0.0f);
    }
    s->drift_input = 0.0f;
    s->linger = 0.0f;
    s->trigger = 0.0f;
    s->trigger_timer = 0.0f;
    s->miniboost_latch = 0.0f;
    /* +0xa9c event stubs omitted (no force output) */
    s->drift_event = 0.0f;
    yaw_term5 = (s->yaw_rate * 0.5f) / 5.0f;
    lat_term5 = s->v_lateral / 5.0f;
    steer_low = (speed >= 0.5f) ? s->steer * travel_sign : 0.0f;
    front = s->mass * s->front_grip * (steer_low - lat_term5 - yaw_term5);
    rear = s->mass * s->rear_grip * ((0.0f - lat_term5) + yaw_term5);
    roll = 0.0f;
    s->corner_draw = 0.0f;
  }

  /* 0xA3AB67..0xA3AC32 mini-boost window latch: reached by every path
     (the low-speed branch has already cleared +0xadc). Exact arm timing on
     the manual-release substep still needs the native frame sequencing. */
  if (s->miniboost_latch != 0.0f && was_active_or_slip != 0.0f &&
      s->drift_input == 0.0f && s->slip_state == 0.0f) {
    if (s->miniboost_window == 0.0f) {
      s->miniboost_latch = 0.0f;
      s->miniboost_window = 0.5f; /* 0x822470(+0xad0, 0.5) */
      s->miniboost_latch = (s->v_forward > 0.0f) ? 1.0f : 0.0f;
    }
  }

  s->front_force = front;
  s->rear_force = rear;
  s->lateral_force = front + rear;
  s->yaw_torque = 0.5f * front - 0.5f * rear;
  s->roll_torque = roll;
  s->status = surfaced ? GF3044_KERNEL_SURFACE_UNSUPPORTED : GF3044_KERNEL_OK;
  return s->status;
}

/*
 * Double-precision exp for the freestanding wasm build. The native code
 * calls the x86 CRT exp(double) (0xfb7a40) between cvtss2sd/cvtsd2ss. We
 * approximate it with a range-reduced degree-16 Taylor expansion (|r| <=
 * ln2/2, truncation < 1e-22) and 2^n scaling through the exponent bits.
 * The f32 result agrees with the CRT path for the attenuation range; any
 * remaining last-ulp cases are tracked under "exp-dependent" in the oracle
 * report.
 */
static double gf3044_expd(double x) {
  union {
    double d;
    unsigned long long u;
  } out;
  const double ln2_hi = 6.93147180369123816490e-01;
  const double ln2_lo = 1.90821492927058770002e-10;
  const double log2e = 1.44269504088896340736;
  double n, r, p;
  long long nint;

  if (x > 709.782712893384) {
    return 1.0e308 * 1.0e308; /* +inf */
  }
  if (x < -745.1332191019412) {
    return 0.0;
  }
  n = __builtin_floor(x * log2e + 0.5);
  nint = (long long)n;
  r = (x - n * ln2_hi) - n * ln2_lo;
  p = 4.7794773323873855e-14;  /* 1/16! */
  p = p * r + 7.6471637318198164e-13;  /* 1/15! */
  p = p * r + 1.1470745597729725e-11;  /* 1/14! */
  p = p * r + 1.6059043836821613e-10;  /* 1/13! */
  p = p * r + 2.087675698786810e-9;    /* 1/12! */
  p = p * r + 2.5052108385441720e-8;   /* 1/11! */
  p = p * r + 2.7557319223985893e-7;   /* 1/10! */
  p = p * r + 2.7557319223985893e-6;   /* 1/9! */
  p = p * r + 2.4801587301587302e-5;   /* 1/8! */
  p = p * r + 1.9841269841269841e-4;   /* 1/7! */
  p = p * r + 1.3888888888888889e-3;   /* 1/6! */
  p = p * r + 8.3333333333333332e-3;   /* 1/5! */
  p = p * r + 4.1666666666666664e-2;   /* 1/4! */
  p = p * r + 1.6666666666666666e-1;   /* 1/3! */
  p = p * r + 5.0e-1;
  p = p * r + 1.0;
  p = p * r + 1.0;
  out.d = p;
  out.u += (unsigned long long)nint << 52;
  return out.d;
}

/* Keep a data section so the module exports linear memory for the TS ABI. */
static unsigned char gf3044_scratch[4096] __attribute__((used));
