/*
 * GF3044 0xA387C0 longitudinal (traction/brake/drive) kernel, transcribed
 * from:
 *   - Ghidra 12.2 decompile: /private/tmp/rea/out/A387C0.c
 *   - capstone disassembly:  /private/tmp/rea/A387C0.asm
 *   - GF3044 PE dump: /private/tmp/gf3044_dump.bin
 *     SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 *
 * 0xA387C0 computes the longitudinal force contribution (throttle thrust,
 * reverse gating, braking/drag projection) into the +0x5fc world-force
 * accumulator. It does NOT integrate velocity; the game frame function
 * applies the accumulator elsewhere. ABI seams lifted into shim inputs:
 *
 *   - game-phase queries 0x51d1d0/0x9564b0  -> phase_* byte fields
 *   - input-state query 0x4de400/0x949100   -> input_state int
 *   - component getters 0x6684c0/0x67ddd0/0xa434a0 -> raw float fields
 *     (the TS side owns the checksummed storage; values are the semantic
 *     decoded floats, exactly what the getters return)
 *   - world snapshot [0x11971e4..0x11971ec] -> world_x/y/z inputs
 *   - the engine-internal vec3 helpers are inlined with asm-exact f32
 *     op order; the normalize sqrt runs in double (CRT sqrt, 0x660b20)
 *
 * All arithmetic is f32; the two double round-trips are documented inline.
 * See docs/gf3044-drift-wasm-ab.md / gf3044-drift-wasm-longitudinal.md for
 * the oracle results (native-vs-wasm comparison is bit-exact on all
 * covered states).
 */
#include "gf3044_a387c0_abi.h"

static float gf_bits_f32(unsigned int bits) {
  float f;
  __builtin_memcpy(&f, &bits, 4);
  return f;
}

static unsigned int gf_f32_bits(float f) {
  unsigned int bits;
  __builtin_memcpy(&bits, &f, 4);
  return bits;
}

/* 0x666fa0: dst = src * scalar (three mulss in x,y,z order) */
static void gf_v3_scale(float *dst, const float *src, float scalar) {
  dst[0] = src[0] * scalar;
  dst[1] = src[1] * scalar;
  dst[2] = src[2] * scalar;
}

/* 0x678a40: [acc] += v */
static void gf_v3_acc(float *acc, const float *v) {
  acc[0] = acc[0] + v[0];
  acc[1] = acc[1] + v[1];
  acc[2] = acc[2] + v[2];
}

/* 0xa43170: [acc] -= v */
static void gf_v3_dec(float *acc, const float *v) {
  acc[0] = acc[0] - v[0];
  acc[1] = acc[1] - v[1];
  acc[2] = acc[2] - v[2];
}

/* 0x6aa0f0 / 0x660720: a0*b0 + a1*b1 + a2*b2 (mul, mul, add, mul, add) */
static float gf_v3_dot(const float *a, const float *b) {
  float x = a[0] * b[0];
  float y = a[1] * b[1];
  x = x + y;
  float z = a[2] * b[2];
  return x + z;
}

/* 0x660130: standard cross(a, b); the asm computes z,y,x then pushes them
   so the callers' [ebp+8]/[ebp+0xc]/[ebp+0x10] read back x,y,z */
static void gf_v3_cross(float *dst, const float *a, const float *b) {
  float x0 = a[1] * b[2];
  float x1 = a[2] * b[1];
  dst[0] = x0 - x1;
  x0 = a[2] * b[0];
  x1 = a[0] * b[2];
  dst[1] = x0 - x1;
  x0 = a[0] * b[1];
  x1 = a[1] * b[0];
  dst[2] = x0 - x1;
}

/* 0x660b20: cvtss2sd -> CRT sqrt(double) -> cvtsd2ss */
static float gf_sqrtd(float x) { return (float)__builtin_sqrt((double)x); }

/* 0x6798f0: cvtss2sd -> clear sign -> cvtsd2ss (bit-exact = fabsf) */
static float gf_fabs(float x) { return __builtin_fabsf(x); }

/* 0x603520(a=&s_40, b=&speed): comiss/jbe returns the SMALLER pointer */
static float gf_min5(float a, float b) { return (b < a) ? b : a; }

/* 0x7a8c00: 1 when 1 <= b <= 11 */
static int gf_phase_active(int b) {
  return (unsigned int)(b - 1) <= 10u ? 1 : 0;
}

__attribute__((export_name("gf3044LongStateSize")))
int gf3044_long_state_size(void) { return (int)sizeof(gf3044_long_state); }

/*
 * 0xA387C0 kernel. Branch order mirrors the asm:
 *   throttle > 0 & phases clear  -> thrust/force main path (path bit 0x01)
 *   f44 <= 0 & phases clear      -> auto-creep accumulate (0x08)
 *   else                         -> brake/drag projection (0x20)
 * The accumulator (+0x5fc) is the only force output; velocity integration
 * and world writes stay on the TS side.
 */
__attribute__((export_name("gf3044A387C0Longitudinal")))
int gf3044_a387c0_longitudinal(gf3044_long_state *s) {
  float dt = s->dt;
  int gate = s->gate_a1c != 0;
  float v_side[3];
  float v_a38[3] = {s->v_a38x, s->v_a38y, s->v_a38z};
  float v_9c8[3] = {s->v_9c8x, s->v_9c8y, s->v_9c8z};
  float v_a44[3] = {s->v_a44x, s->v_a44y, s->v_a44z};
  float v_a50[3] = {s->v_a50x, s->v_a50y, s->v_a50z};
  float acc[3] = {s->acc_x, s->acc_y, s->acc_z};
  float tmp[3];
  int path = 0;

  gf_v3_cross(v_side, v_a38, v_9c8); /* 0xA387F6 */

  /* 0x67DDD0(+0xa00): gate byte +0xa1c selects +0xa10 else +0xa04 */
  float throttle = gate ? s->a10_a10 : s->a04;

  if (throttle > 0.0f && s->phase_1c0 == 0 && s->phase_580 == 0) {
    /* ---- main thrust path ------------------------------------------ */
    path |= 0x01;
    float thrust = 1.0f; /* 0xfe5744 */
    /* 0xA38863..0xA38890: f14 = getter(0x6bc) * getter(0xb44) */
    float f14 = s->c6bc * s->cb44;

    if (s->phase_1a8 == 1 && s->b614 == 0) {
      f14 = (s->phase_938 != 0) ? s->c818 : s->c80c;
    }
    if (s->phase_938 != 0 && s->b6b8 != 0) {
      int st = s->input_state;
      if (st == 2 || st == 5 || st == 4 || st == 6) {
        if (gf_phase_active(s->phase_1a8) && s->phase_1a8 != 2) {
          thrust = s->c7dc;
          goto gf_a387c0_L_d7;
        }
      }
    }
    if (gf_phase_active(s->phase_1a8)) {
      thrust = s->c7e8;
    }
gf_a387c0_L_d7:
    if (s->phase_1a8 == 2 && s->phase_e00 == 0) {
      thrust = thrust * s->c670;
    }
    if (s->e70 != 0) {
      thrust = thrust * s->c658;
    }
    if (s->phase_1a8 == 7) {
      thrust = 2.0f; /* 0xff0fc0 */
    }
    if (s->phase_1a8 == 10) {
      thrust = thrust * s->c880;
    }
    if (s->b5a4 != 0) {
      float m = s->c8bc;
      if (s->c920 > s->b144) {
        m = m * 2.0f; /* 0xff0fc0 */
      }
      thrust = thrust * m;
    }
    if (s->phase_a7c != 0) {
      f14 = s->c720;
    }
    /* 0xA38B2F..0xA38B94: acc += v_side * f14 * throttle * thrust */
    {
      float t2 = gate ? s->a10_a10 : s->a04;
      s->f14 = f14;
      s->thrust = thrust;
      gf_v3_scale(tmp, v_side, f14);
      gf_v3_scale(tmp, tmp, t2);
      gf_v3_scale(tmp, tmp, thrust);
      gf_v3_acc(acc, tmp);
    }
    /* 0xA38B99..: reverse gating when v_forward < 0 (comiss/jbe) */
    if (s->v_forward < 0.0f) {
      if (s->a74 == 0 && s->phase_a7c == 0) {
        path |= 0x04;
        float mn = gf_min5(5.0f, s->a70); /* 0xff2d48 */
        gf_v3_scale(tmp, v_a50, mn);
        gf_v3_scale(tmp, tmp, s->mass);
        gf_v3_acc(acc, tmp); /* 0x678a40, not 0xa43170 */
      } else {
        path |= 0x02;
        gf_v3_scale(tmp, v_a50, s->a70);
        gf_v3_scale(tmp, tmp, s->mass);
        gf_v3_acc(acc, tmp);
      }
    }
    s->a00 = 0.0f; /* 0xA38C9E: consume the throttle accumulator */
    s->acc_x = acc[0];
    s->acc_y = acc[1];
    s->acc_z = acc[2];
    s->path = path;
    return 0;
  }

  /* ---- brake/drag tail --------------------------------------------- */
  /* 0xA434A0(+0xa00): gate byte +0xa1c selects +0xa04 else +0xa10 */
  float f44 = gate ? s->a04 : s->a10_a10;
  if (!(f44 > 0.0f) && s->phase_1c0 == 0 && s->phase_580 == 0) {
    path |= 0x08;
    /* 0xA38FF1 auto-creep: return unless -0.5 < v_forward <= 0.5
       (jb/NaN semantics replicated) */
    if (!(s->v_forward <= 0.5f)) {
      s->path = path;
      return 0;
    }
    if (!(s->v_forward >= -0.5f)) {
      s->path = path;
      return 0;
    }
    s->a00 = s->a00 + dt;
    s->acc_x = acc[0];
    s->acc_y = acc[1];
    s->acc_z = acc[2];
    s->path = path;
    return 0;
  }

  int c9 = 1;
  if (s->v_forward < 0.5f) {
    s->a00 = s->a00 + dt;
    if (s->v_forward < -0.5f) {
      s->a00 = 1.0f; /* 0xfe5744 */
    }
    if (s->a00 <= 0.2f) { /* 0x102acc0 */
      if (gf_fabs(s->a60) < 0.2f) {
        /* world snapshot [0x11971e4..ec] -> +0xc0 */
        s->c0_x = s->world_x;
        s->c0_y = s->world_y;
        s->c0_z = s->world_z;
        c9 = 0;
      }
    } else {
      if (s->phase_1c0 == 0 && s->phase_580 == 0) {
        path |= 0x10; /* 0xA38DE0 roll branch */
        /* 0xA38DE0: scalar2 = bits(0x6c8 * 0xb44) ^ 0x3f000000 */
        float p = s->c6c8 * s->cb44;
        float scalar2 = gf_bits_f32(gf_f32_bits(p) ^ 0x80000000u);
        float brake = gate ? s->a04 : s->a10_a10;
        gf_v3_scale(tmp, v_side, brake);
        gf_v3_scale(tmp, tmp, scalar2);
        gf_v3_acc(acc, tmp);
        c9 = 0;
      } else if (!(s->v_forward < -0.5f)) {
        s->c0_x = s->world_x;
        s->c0_y = s->world_y;
        s->c0_z = s->world_z;
        c9 = 0;
      }
    }
  }
  path |= 0x40; /* 0xA38ED4 slow-block join */
  if (c9 == 0) {
    if (!(s->b0c > 0.0f)) {
      s->acc_x = acc[0];
      s->acc_y = acc[1];
      s->acc_z = acc[2];
      s->path = path;
      return 0;
    }
    /* 0x69DDA0: len2(+0xc0) */
    {
      float w[3] = {s->c0_x, s->c0_y, s->c0_z};
      if (!(gf_v3_dot(w, w) > 0.0f)) {
        s->acc_x = acc[0];
        s->acc_y = acc[1];
        s->acc_z = acc[2];
        s->path = path;
        return 0;
      }
    }
  }
  path |= 0x20; /* 0xA38F17 braking/drag section */
  /* 0xA38F17 braking/drag projection:
     s70 = normalize(+0xc0) then subtract its projection onto +0xa44,
     acc -= s70 * (dot(s70, v_side) > 0.8 ? +0x6f4 : +0x6f8) */
  {
    float w[3] = {s->c0_x, s->c0_y, s->c0_z};
    float n = gf_sqrtd(gf_v3_dot(w, w));
    float s70[3];
    if (n > 0.0f) {
      s70[0] = w[0] / n;
      s70[1] = w[1] / n;
      s70[2] = w[2] / n;
    } else {
      s70[0] = 1.0f; /* 0x1163c6c fallback */
      s70[1] = 1.0f;
      s70[2] = 1.0f;
    }
    float d1 = gf_v3_dot(s70, v_a44);
    gf_v3_scale(tmp, v_a44, d1);
    gf_v3_dec(s70, tmp);
    float d2 = gf_v3_dot(s70, v_side);
    float k = (d2 > 0.8f) ? s->c6f4 : s->c6f8; /* 0x101a8b0 */
    gf_v3_scale(tmp, s70, k);
    gf_v3_dec(acc, tmp);
  }
  s->acc_x = acc[0];
  s->acc_y = acc[1];
  s->acc_z = acc[2];
  s->path = path;
  return 0;
}
