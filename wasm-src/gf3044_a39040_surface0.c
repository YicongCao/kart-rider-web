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

static float gf3044_expf(float x);

__attribute__((export_name("gf3044StateSize")))
int gf3044_state_size(void) { return (int)sizeof(gf3044_state); }

/* 0x603520: returns b if a <= b, else a (minss semantics) */
static float gf_minf(float a, float b) { return (a <= b) ? b : a; }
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
  return gf3044_expf(v);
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
      lat_term = lat_term / (0.9f * t + 1.14f);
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
               s->slip_state != 0.0f) {
      /* 0xA398FE..0xA39A05: active drift or linger.
         +0x5b4 = vtable time -> shim time_prev_drift. */
      s->time_prev_drift = s->time_now;
      if (s->surface_mode != 0.0f) {
        surfaced = 1; /* surface-1 blend / record tables are P1 */
      }
      if (s->drift_input != 0.0f) {
        /* 0xA39DD5..0xA39F5F: active drift, raw steer, mode-0 record */
        float raw = gf_raw_steer(s);
        float grip_front = s->front_grip + s->rec_front_add;
        float grip_rear = s->rear_grip + s->rec_rear_add;
        front = s->mass * grip_front *
                ((raw * travel_sign - lat_term) - yaw_term);
        rear = s->mass * grip_rear * ((0.0f - lat_term) + yaw_term);
        /* mulss order: (front * slipFactor) * recMul, same for rear */
        front = s->drift_slip_factor * front;
        front = s->rec_drift_mul * front;
        rear = s->drift_slip_factor * rear;
        rear = s->rec_drift_mul * rear;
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
        s->drift_intensity = __builtin_fabsf(roll * -0.35f);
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
      /* steer-lean roll; the +0x6b9 && elapsed>=0x2bd *-4.0 branch is
         shimmed through the caller's choice of the sign/time below. */
      roll = (0.0f - (front + rear)) * s->steer_lean_factor;
    }

    /* Tail: yaw torque and corner draw (0xA3A647..0xA3A75B).
       The native code also rotates (front+rear, cornerDraw, 0) by the +0x9c
       matrix and adds it to +0x5fc, and adds (yaw, roll, 0) to +0x608;
       the kernel returns those values for the TypeScript integrator. */
    if (s->trigger != 0.0f || s->drift_input != 0.0f || s->linger > 0.0f ||
        s->slip_state != 0.0f) {
      s->corner_draw = 0.0f;
    } else {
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
 * f32-only expf for the freestanding wasm build (native code calls the
 * x86 CRT exp(double)). Taylor on |r| <= ln2/2 with 2^n scaling; all ops f32.
 * Last-ulp differences versus MSVC exp are possible and are a P1 oracle item.
 */
static float gf3044_expf(float x) {
  const float c_lo = -2.12194440e-4f; /* ln2 low part (Cephes C2) */
  const float ln2_hi = 0.693359375f;
  const float log2e = 1.442695041f;
  float n_round, r, poly, out_bits;
  int n;
  unsigned int bits;

  if (x > 88.72283173f) {
    return 3.402823466e38f; /* +inf */
  }
  if (x < -103.97207642f) {
    return 0.0f;
  }
  n_round = x * log2e + 0.5f;
  n = (int)n_round;
  if ((float)n > n_round) {
    n -= 1; /* floor for negative rounds */
  }
  r = (x - (float)n * ln2_hi) - (float)n * c_lo;
  /* exp(r) = 1 + r + r^2/2 + ... up to r^10/10! (Horner) */
  poly = 2.7557319e-7f;  /* 1/10! */
  poly = poly * r + 2.7557319e-6f;  /* 1/9! */
  poly = poly * r + 2.4801587e-5f;  /* 1/8! */
  poly = poly * r + 1.9841270e-4f;  /* 1/7! */
  poly = poly * r + 1.3888889e-3f;  /* 1/6! */
  poly = poly * r + 8.3333333e-3f;  /* 1/5! */
  poly = poly * r + 4.1666667e-2f;  /* 1/4! */
  poly = poly * r + 1.6666667e-1f;  /* 1/3! */
  poly = poly * r + 5.0e-1f;
  poly = poly * r + 1.0f;
  poly = poly * r + 1.0f;
  /* scale by 2^n */
  __builtin_memcpy(&out_bits, &poly, sizeof(float));
  __builtin_memcpy(&bits, &out_bits, sizeof(unsigned int));
  bits += (unsigned int)n << 23;
  __builtin_memcpy(&poly, &bits, sizeof(float));
  return poly;
}

/* Keep a data section so the module exports linear memory for the TS ABI. */
static unsigned char gf3044_scratch[4096] __attribute__((used));
