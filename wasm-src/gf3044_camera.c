/*
 * GF3044 ChaseCameraman mode-0 update, WASM transcription.
 *
 * Primary behavioral evidence is the unpacked 2004 demo ChaseCameraman update
 * at 0x00444c30 (vftable 0x00572650, slot 8):
 *   - analysis/reports/camera-class-decompilations.c
 *   - analysis/reports/camera-projection-disassembly.txt
 *   - analysis/CAMERA_RECOVERY_NOTES.md
 * in Star1ight/kartriderdemophysics @ e6d71a7.
 *
 * The constants and operation order below are the recovered original, not a
 * fit to the TypeScript camera. GF3044/P3563's shell-encrypted vftable still
 * has to confirm that the same object/update layout is installed at runtime.
 *
 * No imports: sin/cos/sqrt are freestanding. The original normalizes with a
 * fast reciprocal-square-root table; this uses an exact sqrt, a ~1e-7
 * difference that is documented in the recovery notes as the one deliberate
 * numerical departure.
 */
#include "gf3044_camera_abi.h"

#include <stddef.h>

_Static_assert(offsetof(gf3044_camera_state, orientation_w) == 0x14,
               "orientation must stay at +0x14");
_Static_assert(offsetof(gf3044_camera_state, filtered_speed) == 0x24,
               "filtered speed must stay at +0x24");
_Static_assert(offsetof(gf3044_camera_state, camera_position_x) == 0x28,
               "camera position must stay at +0x28");
_Static_assert(offsetof(gf3044_camera_state, fov_deg) == 0x34,
               "fov must stay at +0x34");
_Static_assert(offsetof(gf3044_camera_state, previous_ms) == 0x38,
               "previous timestamp must stay at +0x38");
_Static_assert(offsetof(gf3044_camera_state, extra_pitch) == 0x3c,
               "extra pitch must stay at +0x3c");
_Static_assert(offsetof(gf3044_camera_state, kart_position_x) == 0x40,
               "kart position cache must stay at +0x40");
_Static_assert(offsetof(gf3044_camera_state, mode) == 0x4c,
               "mode must stay at +0x4c");
_Static_assert(offsetof(gf3044_camera_state, abi_version) == 0x50,
               "host ABI must start at +0x50");
_Static_assert(sizeof(gf3044_camera_state) == 0xd4,
               "camera ABI size changed");

/* Recovered ChaseCameraman constants. */
#define GF3044_CAM_FOLLOW_OVERHEAD_MS 400.0f
#define GF3044_CAM_SPEED_RISE_MS 10000.0f
#define GF3044_CAM_SPEED_FALL_MS 100.0f
#define GF3044_CAM_FOV_NARROW_DEG 75.0f
#define GF3044_CAM_FOV_WIDE_DEG 110.0f
#define GF3044_CAM_FOV_NARROW_MS 1500.0f
#define GF3044_CAM_FOV_WIDE_MS 1000.0f
#define GF3044_CAM_PITCH_BASE 0.25f
#define GF3044_CAM_PITCH_DIVISOR 400.0f
#define GF3044_CAM_DISTANCE_BASE 5.5f
#define GF3044_CAM_DISTANCE_TERM_A 0.015f
#define GF3044_CAM_DISTANCE_TERM_B 0.03f
#define GF3044_CAM_HEIGHT_DIVISOR 60.0f
#define GF3044_CAM_HEIGHT_BASE 3.0f
#define GF3044_CAM_POSITION_Z_MS 100.0f

typedef struct gf3044_quat {
  float w;
  float x;
  float y;
  float z;
} gf3044_quat;

static int gf3044_finitef(float value) {
  /* NaN and +/-inf both fail the self-equality/range test. */
  return value == value && value <= 3.402823466e+38f &&
         value >= -3.402823466e+38f;
}

static float gf3044_maxf(float a, float b) { return a > b ? a : b; }

static float gf3044_dot3(gf3044_camera_vec3 a, gf3044_camera_vec3 b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

static gf3044_camera_vec3 gf3044_cross3(
    gf3044_camera_vec3 a, gf3044_camera_vec3 b) {
  gf3044_camera_vec3 out;
  out.x = a.y * b.z - a.z * b.y;
  out.y = a.z * b.x - a.x * b.z;
  out.z = a.x * b.y - a.y * b.x;
  return out;
}

static int gf3044_normalize3(gf3044_camera_vec3 *v) {
  float length_sq = gf3044_dot3(*v, *v);
  float inverse;
  if (!(length_sq > 1e-12f) || !gf3044_finitef(length_sq)) return 0;
  inverse = 1.0f / __builtin_sqrtf(length_sq);
  v->x *= inverse;
  v->y *= inverse;
  v->z *= inverse;
  return 1;
}

/*
 * sin/cos on the small pitch angle used by the chase camera. The original
 * uses the x87 transcendental instructions; a double polynomial reduced to
 * [-pi/2, pi/2] differs only in the final f32 rounding.
 */
static double gf3044_sin_d(double x) {
  const double pi = 3.14159265358979323846;
  const double half_pi = 1.57079632679489661923;
  const double two_pi = 6.28318530717958647692;
  double x2;
  double k;

  if (x > 1000.0 || x < -1000.0) {
    x = x > 0.0 ? 1000.0 : -1000.0;
  }
  k = (double)((int)(x / two_pi));
  x -= k * two_pi;
  if (x > pi) x -= two_pi;
  if (x < -pi) x += two_pi;
  if (x > half_pi) x = pi - x;
  else if (x < -half_pi) x = -pi - x;

  x2 = x * x;
  return x * (1.0 + x2 * (-1.0 / 6.0 + x2 * (1.0 / 120.0 +
         x2 * (-1.0 / 5040.0 + x2 * (1.0 / 362880.0 +
         x2 * (-1.0 / 39916800.0))))));
}

static float gf3044_sinf(float x) {
  return (float)gf3044_sin_d((double)x);
}

static float gf3044_cosf(float x) {
  return (float)gf3044_sin_d((double)x + 1.57079632679489661923);
}

static float gf3044_alpha(uint32_t now, uint32_t previous, float response_ms) {
  float alpha;
  if (!(response_ms > 0.0f)) return 1.0f;
  alpha = (float)(uint32_t)(now - previous) / response_ms;
  return alpha > 1.0f ? 1.0f : alpha;
}

/* 0x00482590 polynomial weight, transcribed with f32 rounding. */
static float gf3044_slerp_weight(float t, float cosine) {
  float base = 1.0f - 0.8227968811988831f * cosine;
  float k = 0.5854921936988831f * (base * base);
  return ((2.0f * t - 3.0f) * k * t + 1.0f + k) * t;
}

/* 0x00481cd0: weight, componentwise blend, exact-sqrt normalize. */
static gf3044_quat gf3044_interpolate(
    gf3044_quat a, gf3044_quat b, float t) {
  float cosine = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  float weight = t > 0.5f
      ? 1.0f - gf3044_slerp_weight(1.0f - t, cosine)
      : gf3044_slerp_weight(t, cosine);
  gf3044_quat out;
  float length_sq;
  float inverse;

  out.w = a.w + (b.w - a.w) * weight;
  out.x = a.x + (b.x - a.x) * weight;
  out.y = a.y + (b.y - a.y) * weight;
  out.z = a.z + (b.z - a.z) * weight;
  length_sq = out.w * out.w + out.x * out.x + out.y * out.y + out.z * out.z;
  if (length_sq > 0.0f && gf3044_finitef(length_sq)) {
    inverse = 1.0f / __builtin_sqrtf(length_sq);
    out.w *= inverse;
    out.x *= inverse;
    out.y *= inverse;
    out.z *= inverse;
  }
  return out;
}

/*
 * Quaternion from the kart basis. The original matrix columns are
 * [right, -forward, up]; its Quaternion_FromMatrix is 0x00482180.
 */
static int gf3044_quat_from_basis(
    gf3044_camera_vec3 right,
    gf3044_camera_vec3 forward,
    gf3044_camera_vec3 up,
    gf3044_quat *out) {
  float m00 = right.x, m01 = -forward.x, m02 = up.x;
  float m10 = right.y, m11 = -forward.y, m12 = up.y;
  float m20 = right.z, m21 = -forward.z, m22 = up.z;
  float trace = m00 + m11 + m22;
  float scale;
  float length_sq;
  float inverse;

  if (trace > 0.0f) {
    scale = 2.0f * __builtin_sqrtf(trace + 1.0f);
    if (!(scale > 1e-9f)) return 0;
    out->w = 0.25f * scale;
    out->x = (m21 - m12) / scale;
    out->y = (m02 - m20) / scale;
    out->z = (m10 - m01) / scale;
  } else if (m00 > m11 && m00 > m22) {
    scale = 2.0f * __builtin_sqrtf(1.0f + m00 - m11 - m22);
    if (!(scale > 1e-9f)) return 0;
    out->w = (m21 - m12) / scale;
    out->x = 0.25f * scale;
    out->y = (m01 + m10) / scale;
    out->z = (m02 + m20) / scale;
  } else if (m11 > m22) {
    scale = 2.0f * __builtin_sqrtf(1.0f + m11 - m00 - m22);
    if (!(scale > 1e-9f)) return 0;
    out->w = (m02 - m20) / scale;
    out->x = (m01 + m10) / scale;
    out->y = 0.25f * scale;
    out->z = (m12 + m21) / scale;
  } else {
    scale = 2.0f * __builtin_sqrtf(1.0f + m22 - m00 - m11);
    if (!(scale > 1e-9f)) return 0;
    out->w = (m10 - m01) / scale;
    out->x = (m02 + m20) / scale;
    out->y = (m12 + m21) / scale;
    out->z = 0.25f * scale;
  }

  length_sq = out->w * out->w + out->x * out->x +
              out->y * out->y + out->z * out->z;
  if (!(length_sq > 1e-12f) || !gf3044_finitef(length_sq)) return 0;
  inverse = 1.0f / __builtin_sqrtf(length_sq);
  out->w *= inverse;
  out->x *= inverse;
  out->y *= inverse;
  out->z *= inverse;
  return gf3044_finitef(out->w) && gf3044_finitef(out->x) &&
         gf3044_finitef(out->y) && gf3044_finitef(out->z);
}

/* 0x0042b640 columns, with forward defined as the negated second column. */
static void gf3044_orientation_columns(
    gf3044_quat q,
    gf3044_camera_vec3 *right,
    gf3044_camera_vec3 *forward,
    gf3044_camera_vec3 *up) {
  float xx = q.x * q.x;
  float yy = q.y * q.y;
  float zz = q.z * q.z;
  float xy = q.x * q.y;
  float xz = q.x * q.z;
  float yz = q.y * q.z;
  float wx = q.w * q.x;
  float wy = q.w * q.y;
  float wz = q.w * q.z;

  right->x = 1.0f - 2.0f * (yy + zz);
  right->y = 2.0f * (xy + wz);
  right->z = 2.0f * (xz - wy);

  forward->x = -2.0f * (xy - wz);
  forward->y = -(1.0f - 2.0f * (xx + zz));
  forward->z = -2.0f * (yz + wx);

  up->x = 2.0f * (xz + wy);
  up->y = 2.0f * (yz - wx);
  up->z = 1.0f - 2.0f * (xx + yy);
}

static int gf3044_camera_basis_valid(
    gf3044_camera_vec3 right,
    gf3044_camera_vec3 forward,
    gf3044_camera_vec3 up) {
  return gf3044_finitef(right.x) && gf3044_finitef(right.y) &&
         gf3044_finitef(right.z) && gf3044_finitef(forward.x) &&
         gf3044_finitef(forward.y) && gf3044_finitef(forward.z) &&
         gf3044_finitef(up.x) && gf3044_finitef(up.y) &&
         gf3044_finitef(up.z);
}

static void gf3044_store_geometry(
    gf3044_camera_state *state,
    gf3044_camera_vec3 kart_position,
    gf3044_quat camera_orientation,
    float filtered_speed,
    int smooth_z) {
  gf3044_camera_vec3 right;
  gf3044_camera_vec3 forward;
  gf3044_camera_vec3 up;
  gf3044_camera_vec3 position;
  float pitch;
  float pitch_cos;
  float pitch_sin;
  float distance;
  float height;
  float z_alpha;

  gf3044_orientation_columns(
      camera_orientation, &right, &forward, &up);

  pitch = gf3044_maxf(0.0f, filtered_speed) / GF3044_CAM_PITCH_DIVISOR +
          GF3044_CAM_PITCH_BASE + state->extra_pitch;
  pitch_cos = gf3044_cosf(pitch);
  pitch_sin = gf3044_sinf(pitch);

  distance = filtered_speed * GF3044_CAM_DISTANCE_TERM_A +
             GF3044_CAM_DISTANCE_BASE;
  distance = filtered_speed * GF3044_CAM_DISTANCE_TERM_B + distance;
  if (distance < GF3044_CAM_DISTANCE_BASE) {
    distance = GF3044_CAM_DISTANCE_BASE;
  }
  height = filtered_speed / GF3044_CAM_HEIGHT_DIVISOR +
           GF3044_CAM_HEIGHT_BASE;

  /* Position uses the unpitched axes, exactly as 0x00444c30 does. */
  position.x = kart_position.x - forward.x * distance + up.x * height;
  position.y = kart_position.y - forward.y * distance + up.y * height;
  position.z = kart_position.z - forward.z * distance + up.z * height;

  if (smooth_z) {
    z_alpha = gf3044_alpha(
        state->time_now_ms, state->previous_ms, GF3044_CAM_POSITION_Z_MS);
    position.z = position.z * z_alpha +
                 (1.0f - z_alpha) * state->camera_position_z;
  }

  state->camera_position_x = position.x;
  state->camera_position_y = position.y;
  state->camera_position_z = position.z;
  state->kart_position_x = kart_position.x;
  state->kart_position_y = kart_position.y;
  state->kart_position_z = kart_position.z;

  /* out_orientation = delayed_kart_orientation * RotationX(pitch). */
  state->out_right_x = right.x;
  state->out_right_y = right.y;
  state->out_right_z = right.z;
  state->out_forward_x = forward.x * pitch_cos - up.x * pitch_sin;
  state->out_forward_y = forward.y * pitch_cos - up.y * pitch_sin;
  state->out_forward_z = forward.z * pitch_cos - up.z * pitch_sin;
  state->out_up_x = forward.x * pitch_sin + up.x * pitch_cos;
  state->out_up_y = forward.y * pitch_sin + up.y * pitch_cos;
  state->out_up_z = forward.z * pitch_sin + up.z * pitch_cos;
  state->out_position_x = position.x;
  state->out_position_y = position.y;
  state->out_position_z = position.z;
  state->out_fov_deg = state->fov_deg;
}

__attribute__((export_name("gf3044CameraAbiVersion")))
int gf3044_camera_abi_version(void) {
  return (int)GF3044_CAMERA_ABI_VERSION;
}

__attribute__((export_name("gf3044CameraStateSize")))
int gf3044_camera_state_size(void) {
  return (int)sizeof(gf3044_camera_state);
}

__attribute__((export_name("gf3044CameraStep")))
int gf3044_camera_step(gf3044_camera_state *state) {
  gf3044_camera_vec3 kart_position;
  gf3044_camera_vec3 right;
  gf3044_camera_vec3 forward;
  gf3044_camera_vec3 up;
  gf3044_quat kart_orientation;
  gf3044_quat camera_orientation;
  float speed;
  uint32_t elapsed_ms;
  int reset;

  if (state == NULL) return GF3044_CAMERA_BAD_INPUT;
  if (state->abi_version != GF3044_CAMERA_ABI_VERSION) {
    state->status = GF3044_CAMERA_BAD_ABI;
    return state->status;
  }
  if (state->mode != 0) {
    state->status = GF3044_CAMERA_MODE_UNSUPPORTED;
    return state->status;
  }

  kart_position.x = state->kart_in_x;
  kart_position.y = state->kart_in_y;
  kart_position.z = state->kart_in_z;
  right.x = state->kart_right_x;
  right.y = state->kart_right_y;
  right.z = state->kart_right_z;
  forward.x = state->kart_forward_x;
  forward.y = state->kart_forward_y;
  forward.z = state->kart_forward_z;
  up.x = state->kart_up_x;
  up.y = state->kart_up_y;
  up.z = state->kart_up_z;
  speed = state->kart_speed < 0.0f ? -state->kart_speed : state->kart_speed;

  if (!gf3044_finitef(kart_position.x) || !gf3044_finitef(kart_position.y) ||
      !gf3044_finitef(kart_position.z) || !gf3044_finitef(speed) ||
      !gf3044_camera_basis_valid(right, forward, up)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return state->status;
  }
  if (!gf3044_normalize3(&right) || !gf3044_normalize3(&forward) ||
      !gf3044_normalize3(&up)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return state->status;
  }
  /* Orthonormalize so interpolation always sees a pure rotation. */
  right = gf3044_cross3(up, forward);
  if (!gf3044_normalize3(&right)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return state->status;
  }
  up = gf3044_cross3(forward, right);
  if (!gf3044_normalize3(&up)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return state->status;
  }
  if (!gf3044_quat_from_basis(right, forward, up, &kart_orientation)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return state->status;
  }

  reset = state->reset_flag != 0 ||
          (state->host_flags & GF3044_CAMERA_HOST_INITIALIZED) == 0;
  elapsed_ms = reset ? 0u : (uint32_t)(state->time_now_ms - state->previous_ms);
  state->out_elapsed_ms = elapsed_ms;

  if (reset) {
    /* 0x00444c00 / reset branch of 0x00444c30: paste the kart sample,
       force narrow FOV, and do not filter or smooth this frame. */
    camera_orientation = kart_orientation;
    state->orientation_w = camera_orientation.w;
    state->orientation_x = camera_orientation.x;
    state->orientation_y = camera_orientation.y;
    state->orientation_z = camera_orientation.z;
    state->filtered_speed = speed;
    state->fov_deg = GF3044_CAM_FOV_NARROW_DEG;
    state->extra_pitch = 0.0f;
    state->camera_position_x = kart_position.x;
    state->camera_position_y = kart_position.y;
    state->camera_position_z = kart_position.z;
    state->kart_position_x = kart_position.x;
    state->kart_position_y = kart_position.y;
    state->kart_position_z = kart_position.z;
    state->host_flags |= GF3044_CAMERA_HOST_INITIALIZED;
    state->reset_flag = 0;
    state->status = GF3044_CAMERA_OK;
    gf3044_store_geometry(
        state, kart_position, camera_orientation, state->filtered_speed, 0);
    state->previous_ms = state->time_now_ms;
    return state->status;
  }

  camera_orientation.w = state->orientation_w;
  camera_orientation.x = state->orientation_x;
  camera_orientation.y = state->orientation_y;
  camera_orientation.z = state->orientation_z;

  {
    float cosine = camera_orientation.w * kart_orientation.w +
                   camera_orientation.x * kart_orientation.x +
                   camera_orientation.y * kart_orientation.y +
                   camera_orientation.z * kart_orientation.z;
    float alpha;

    if (cosine < 0.0f) {
      camera_orientation.w = -camera_orientation.w;
      camera_orientation.x = -camera_orientation.x;
      camera_orientation.y = -camera_orientation.y;
      camera_orientation.z = -camera_orientation.z;
    }
    alpha = gf3044_alpha(
        state->time_now_ms, state->previous_ms,
        GF3044_CAM_FOLLOW_OVERHEAD_MS);
    camera_orientation = gf3044_interpolate(
        camera_orientation, kart_orientation, alpha);
  }

  {
    float speed_alpha = gf3044_alpha(
        state->time_now_ms, state->previous_ms,
        state->filtered_speed <= speed
            ? GF3044_CAM_SPEED_RISE_MS
            : GF3044_CAM_SPEED_FALL_MS);
    float fov_target = state->wide_view != 0
        ? GF3044_CAM_FOV_WIDE_DEG
        : GF3044_CAM_FOV_NARROW_DEG;
    float fov_alpha = gf3044_alpha(
        state->time_now_ms, state->previous_ms,
        state->wide_view != 0
            ? GF3044_CAM_FOV_WIDE_MS
            : GF3044_CAM_FOV_NARROW_MS);
    state->filtered_speed =
        speed * speed_alpha + (1.0f - speed_alpha) * state->filtered_speed;
    state->fov_deg =
        fov_target * fov_alpha + (1.0f - fov_alpha) * state->fov_deg;
  }

  state->orientation_w = camera_orientation.w;
  state->orientation_x = camera_orientation.x;
  state->orientation_y = camera_orientation.y;
  state->orientation_z = camera_orientation.z;
  state->status = GF3044_CAMERA_OK;
  gf3044_store_geometry(
      state, kart_position, camera_orientation, state->filtered_speed, 1);
  state->previous_ms = state->time_now_ms;

  if (!gf3044_finitef(state->out_position_x) ||
      !gf3044_finitef(state->out_position_y) ||
      !gf3044_finitef(state->out_position_z) ||
      !gf3044_finitef(state->out_forward_x) ||
      !gf3044_finitef(state->out_forward_y) ||
      !gf3044_finitef(state->out_forward_z) ||
      !gf3044_finitef(state->out_up_x) ||
      !gf3044_finitef(state->out_up_y) ||
      !gf3044_finitef(state->out_up_z) ||
      !gf3044_finitef(state->out_fov_deg)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
  }
  return state->status;
}
