/*
 * GF3044 0xA387C0 longitudinal drivetrain kernel, transcribed from:
 *   - Ghidra 12.2 decompile: /private/tmp/rea/out/A387C0.c
 *   - capstone disassembly:  /private/tmp/rea/A387C0.asm
 *   - GF3044 PE dump: /private/tmp/gf3044_dump.bin
 *     SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 *
 * This is the P2 transcription of the whole native function (all branches),
 * organized as the pure subsegments the P2 scope requires:
 *   gf_cross          - 0x660130
 *   gf_vec_scale      - 0x666fa0 (inlined)
 *   gf_dot            - 0x6aa0f0 (inlined)
 *   gf_normalize      - 0x660a40 / 0x660720 / 0x660b20 / 0x65f9a0
 *   gf_minf           - 0x603520 (pointer min semantics)
 *   gf_traction_chain - 0xA3884D..0xA38CAC accel / reverse recovery
 *   gf_brake_chain    - 0xA38CB1..0xA38FEF brake / coast / slope projection
 *
 * Op order and f32 rounding follow the asm. The native encoded-component
 * getters (0x6684c0 / 0x51d1d0) are lifted to plain struct fields with
 * identical values; the steering-input gate byte +0xa1c is pinned to 0
 * (throttle -> +0x4, brake -> +0x10). The scratch pointer at +0x64 is
 * lifted to x64_mode = *(int*)(*(+0x64) + 0x27c).
 */
#include "gf3044_drivetrain_abi.h"

#ifndef GF3044_SHARED_BUILD
__attribute__((export_name("gf3044DrivetrainStateSize")))
#else
static
#endif
int gf3044_drivetrain_state_size(void) {
  return (int)sizeof(gf3044_drivetrain_state);
}

/* 0x603520: returns a if a <= b, else b (comiss/jbe pointer-min) */
static float gf_minf(float a, float b) { return (a <= b) ? a : b; }

typedef struct gf_vec3 {
  float x, y, z;
} gf_vec3;

/* 0x660130: dst = cross(A, B) with the asm slot order
   (A.y*B.z-A.z*B.y, A.z*B.x-A.x*B.z, A.x*B.y-A.y*B.x) */
static gf_vec3 gf_cross(gf_vec3 a, gf_vec3 b) {
  gf_vec3 r;
  r.x = a.y * b.z - a.z * b.y;
  r.y = a.z * b.x - a.x * b.z;
  r.z = a.x * b.y - a.y * b.x;
  return r;
}

/* 0x666fa0: dst = src * scalar (three mulss) */
static gf_vec3 gf_vec_scale(gf_vec3 v, float s) {
  gf_vec3 r;
  r.x = v.x * s;
  r.y = v.y * s;
  r.z = v.z * s;
  return r;
}

/* 0x6aa0f0: dot, ((x+y)+z) addss order */
static float gf_dot(gf_vec3 a, gf_vec3 b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/* 0x69dda0 / 0x660720: length^2, ((x+y)+z) order */
static float gf_len2(gf_vec3 v) { return v.x * v.x + v.y * v.y + v.z * v.z; }

/* 0x660a40: normalize; degenerate (len == 0 or NaN) -> (1,1,1) */
static gf_vec3 gf_normalize(gf_vec3 v) {
  gf_vec3 r;
  float len = __builtin_sqrtf(gf_len2(v));
  if (len == 0.0f || len != len) {
    r.x = 1.0f;
    r.y = 1.0f;
    r.z = 1.0f;
    return r;
  }
  r.x = v.x / len;
  r.y = v.y / len;
  r.z = v.z / len;
  return r;
}

/* 0x7a8c00: state value in 1..11 */
static int gf_phase_1_11(int v) { return v > 0 && v < 12; }

/* 0xA3884D..0xA38CAC: traction chain. Returns the branch id. */
static int gf_traction_chain(gf3044_drivetrain_state *s) {
  gf_vec3 tangent = gf_cross(
      (gf_vec3){s->a38_x, s->a38_y, s->a38_z},
      (gf_vec3){s->c9c8_x, s->c9c8_y, s->c9c8_z});
  /* 0xA3884D: scalar ladder (S) and tangent multiplier (M) */
  float scalar = 1.0f;
  float mul = s->g_6bc * s->g_b44; /* 0xA3885A..0xA38890 */
  if (s->st_1a8 == 1 && s->b_614 == 0) { /* 0xA38895..0xA388B7 */
    mul = (s->st_938 != 0) ? s->g_818 : s->g_80c; /* 0xA388B9..0xA388F5 */
  }
  int taken_7dc = 0;
  if (s->st_938 != 0 && s->b_6b8 != 0) { /* 0xA388F8..0xA3891D */
    if (s->x64_mode == 2 || s->x64_mode == 5 || s->x64_mode == 4 ||
        s->x64_mode == 6) { /* 0xA38923..0xA3897D */
      if (gf_phase_1_11(s->st_1a8) && s->st_1a8 != 2) { /* 0xA3897F..0xA389A2 */
        scalar = s->g_7dc; /* 0xA389A4..0xA389B2 */
        taken_7dc = 1;
      }
    }
  }
  if (!taken_7dc && gf_phase_1_11(s->st_1a8)) { /* 0xA389B7..0xA389C4 */
    scalar = s->g_7e8; /* 0xA389C6..0xA389D4 */
  }
  if (s->st_1a8 == 2 && s->st_e00 == 0) { /* 0xA389D7..0xA38A00 */
    scalar = scalar * s->g_670; /* 0xA38A02..0xA38A1D */
  }
  if (s->e70 != 0) { /* 0xA38A22..0xA38A2C */
    scalar = scalar * s->g_658; /* 0xA38A2E..0xA38A49 */
  }
  if (s->st_1a8 == 7) { /* 0xA38A4E..0xA38A62 */
    scalar = 2.0f; /* 0xA38A64..0xA38A6C (0xff0fc0) */
  }
  if (s->st_1a8 == 10) { /* 0xA38A71..0xA38A85 */
    scalar = scalar * s->g_880; /* 0xA38A87..0xA38AA2 */
  }
  if (s->b_5a4 != 0) { /* 0xA38AA7..0xA38AB3 */
    float v = s->g_8bc; /* 0xA38AB5..0xA38AC3 */
    if (s->g_920 > s->v_144) { /* 0xA38AC6..0xA38AE6 */
      v = v * 2.0f; /* 0xA38AE8..0xA38AF5 */
    }
    scalar = scalar * v; /* 0xA38AFA..0xA38B04 */
  }
  if ((int)s->st_a7c != 0) { /* 0xA38B09..0xA38B1C */
    mul = s->g_720; /* 0xA38B1E..0xA38B2C */
  }
  /* 0xA38B2F..0xA38B94: F += tangent * mul * throttle * scalar
     (three 0x666fa0 vecscales: *mul, *throttle, *scalar) */
  s->acc_x += ((tangent.x * mul) * s->throttle) * scalar;
  s->acc_y += ((tangent.y * mul) * s->throttle) * scalar;
  s->acc_z += ((tangent.z * mul) * s->throttle) * scalar;
  /* 0xA38B99..0xA38C99: reverse recovery while v_forward < 0 */
  if (s->v_forward < 0.0f) {
    if ((int)s->a74 == 0 && (int)s->st_a7c == 0) { /* 0xA38BAC..0xA38BCD */
      float cap = gf_minf(5.0f, s->speed_world); /* 0xA38C2A..0xA38C62 */
      s->acc_x += (s->a50_x * cap) * s->mass;
      s->acc_y += (s->a50_y * cap) * s->mass;
      s->acc_z += (s->a50_z * cap) * s->mass;
    } else { /* 0xA38BCF..0xA38C28 */
      s->acc_x += (s->a50_x * s->speed_world) * s->mass;
      s->acc_y += (s->a50_y * s->speed_world) * s->mass;
      s->acc_z += (s->a50_z * s->speed_world) * s->mass;
    }
  }
  s->timer_a00 = 0.0f; /* 0xA38C9E..0xA38CA4 */
  return GF3044_BR_ACCEL;
}

/* 0xA38CB1..0xA38FEF: brake / coast / reverse chain + slope projection */
static int gf_brake_chain(gf3044_drivetrain_state *s) {
  gf_vec3 tangent = gf_cross(
      (gf_vec3){s->a38_x, s->a38_y, s->a38_z},
      (gf_vec3){s->c9c8_x, s->c9c8_y, s->c9c8_z});
  /* 0xA38CB1..0xA38CBF: brake input magnitude */
  float brake = s->brake;
  if (brake <= 0.0f && s->st_1c0 == 0 && s->st_580 == 0) {
    /* 0xA38CD0..0xA38CF8: no-input coast */
    if (s->v_forward > 0.5f) return GF3044_BR_COAST_RETURN;
    if (s->v_forward < -0.5f) return GF3044_BR_COAST_RETURN;
    s->timer_a00 += s->dt; /* 0xA38FF1..0xA3902C */
    return GF3044_BR_COAST_RETURN;
  }
  int flag = 1; /* 0xA38CF8 */
  if (s->v_forward < 0.5f) { /* 0xA38CFC..0xA38D0E */
    s->timer_a00 += s->dt; /* 0xA38D14..0xA38D27 */
    if (s->v_forward < -0.5f) { /* 0xA38D2F..0xA38D41 */
      s->timer_a00 = 1.0f; /* 0xA38D43..0xA38D4E */
    }
    if (s->timer_a00 > 0.2f) { /* 0xA38D56..0xA38D75 */
      if (s->st_1c0 == 0 && s->st_580 == 0) { /* 0xA38D7B..0xA38D9D */
        /* 0xA38DE0..0xA38E71: F += tangent * brake * -(g6c8*gB44) */
        float g = s->g_6c8 * s->g_b44;
        float ng = 0.0f - g; /* xorps 0xfeea40 */
        s->acc_x += (tangent.x * brake) * ng;
        s->acc_y += (tangent.y * brake) * ng;
        s->acc_z += (tangent.z * brake) * ng;
        flag = 0;
      } else if (s->v_forward >= -0.5f) { /* 0xA38D9F..0xA38DDB */
        s->c0_x = 0.0f;
        s->c0_y = 0.0f;
        s->c0_z = 0.0f;
        flag = 0;
      }
    } else {
      /* 0xA38E77..0xA38ED0: stop below 0.2 m/s lateral */
      float v = __builtin_fabsf(s->v_lateral); /* 0xA38E84..0xA38E9E */
      if (v < 0.2f) {
        s->c0_x = 0.0f;
        s->c0_y = 0.0f;
        s->c0_z = 0.0f;
        flag = 0;
      }
    }
  }
  if (flag == 0) { /* 0xA38ED4..0xA38F11 */
    if (s->b0c <= 0.0f) return GF3044_BR_GATE_RETURN;
    if (gf_len2((gf_vec3){s->c0_x, s->c0_y, s->c0_z}) <= 0.0f)
      return GF3044_BR_GATE_RETURN;
  }
  /* 0xA38F17..0xA38FEF: slope projection chain */
  gf_vec3 n = gf_normalize((gf_vec3){s->c0_x, s->c0_y, s->c0_z});
  {
    float d1 = gf_dot(n, (gf_vec3){s->a44_x, s->a44_y, s->a44_z});
    n.x -= s->a44_x * d1;
    n.y -= s->a44_y * d1;
    n.z -= s->a44_z * d1;
  }
  {
    float d2 = gf_dot(n, tangent);
    if (d2 > 0.8f) { /* 0x101a8b0 */
      s->acc_x -= n.x * s->coef_6f4;
      s->acc_y -= n.y * s->coef_6f4;
      s->acc_z -= n.z * s->coef_6f4;
      return GF3044_BR_SLOPE_6F4;
    }
    s->acc_x -= n.x * s->coef_6f8;
    s->acc_y -= n.y * s->coef_6f8;
    s->acc_z -= n.z * s->coef_6f8;
    return GF3044_BR_SLOPE_6F8;
  }
}

#ifndef GF3044_SHARED_BUILD
__attribute__((export_name("gf3044A387C0Drivetrain")))
#else
static
#endif
int gf3044_a387c0_drivetrain(gf3044_drivetrain_state *s) {
  s->status = GF3044_DRIVETRAIN_OK;
  if (s->b_1c != 0) { /* 0xA387C9..0xA387DA */
    s->branch = GF3044_BR_EARLY_EXIT;
    return GF3044_DRIVETRAIN_OK;
  }
  /* 0xA387FE..0xA38847: throttle > 0 and both phase gates clear -> accel */
  if (s->throttle > 0.0f && s->st_1c0 == 0 && s->st_580 == 0) {
    s->branch = gf_traction_chain(s);
    return GF3044_DRIVETRAIN_OK;
  }
  s->branch = gf_brake_chain(s);
  return GF3044_DRIVETRAIN_OK;
}
