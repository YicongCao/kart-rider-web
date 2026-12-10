/*
 * GF3044 ChaseCameraman update (0xa6cc20), freestanding WASM transcription.
 *
 * The operation order follows the native asm in
 * docs/gf3044-drift-wasm-camera.md. All game/scene dependencies are reduced to
 * the host snapshot in gf3044_camera_abi.h:
 *   - target position/orientation/velocity are native target+0x90/+0x9c/+0xc0
 *   - the height/distance scale is native target+0x218.z
 *   - the three FOV predicates are native 0x67dfe0/0x67e070/0xa29f90
 *   - dt is native this+0x10, normally written by the effect channel that is
 *     not part of this kernel
 *
 * No imports: sqrt/sin/cos are freestanding. The native uses CRT double
 * sin/cos and double sqrt, then rounds to f32; the same double-precision
 * helpers are used here so the maximum deviation is the polynomial tail.
 */
#include "gf3044_camera_abi.h"

#include <stddef.h>

_Static_assert(offsetof(gf3044_camera_state, effect_channels) == 0x0c,
               "effect channels must stay at +0x0c");
_Static_assert(offsetof(gf3044_camera_state, first_ms) == 0x78,
               "first timestamp must stay at +0x78");
_Static_assert(offsetof(gf3044_camera_state, elapsed_ms) == 0x80,
               "elapsed must stay at +0x80");
_Static_assert(offsetof(gf3044_camera_state, initialized) == 0x90,
               "initialized flag must stay at +0x90");
_Static_assert(offsetof(gf3044_camera_state, filtered_speed) == 0x94,
               "filtered speed must stay at +0x94");
_Static_assert(offsetof(gf3044_camera_state, orientation) == 0x98,
               "orientation must stay at +0x98");
_Static_assert(offsetof(gf3044_camera_state, position) == 0xa8,
               "position must stay at +0xa8");
_Static_assert(offsetof(gf3044_camera_state, fov) == 0xb4,
               "fov must stay at +0xb4");
_Static_assert(offsetof(gf3044_camera_state, lead_timer) == 0xb8,
               "lead timer must stay at +0xb8");
_Static_assert(offsetof(gf3044_camera_state, abi_version) == 0xbc,
               "host ABI must start at +0xbc");
_Static_assert(offsetof(gf3044_camera_state, target_basis) == 0xd4,
               "target basis must stay at +0xd4");
_Static_assert(offsetof(gf3044_camera_state, out_rotation) == 0x124,
               "rotation output must stay at +0x124");
_Static_assert(sizeof(gf3044_camera_state) == 0x160,
               "camera ABI size changed");

#define GF3044_F32_MAX 3.402823466e+38f
#define GF3044_PI 3.14159265358979323846
#define GF3044_HALF_PI 1.57079632679489661923
#define GF3044_TWO_PI 6.28318530717958647692

static int gf3044_finitef(float value) {
  return value == value && value <= GF3044_F32_MAX &&
         value >= -GF3044_F32_MAX;
}

static float gf3044_minf(float a, float b) { return a < b ? a : b; }

static float gf3044_maxf(float a, float b) { return a > b ? a : b; }

static double gf3044_sin_d(double x) {
  double x2;
  double k;

  if (x > 1000.0 || x < -1000.0) {
    x = x > 0.0 ? 1000.0 : -1000.0;
  }
  k = (double)((int)(x / GF3044_TWO_PI));
  x -= k * GF3044_TWO_PI;
  if (x > GF3044_PI) x -= GF3044_TWO_PI;
  if (x < -GF3044_PI) x += GF3044_TWO_PI;
  if (x > GF3044_HALF_PI) x = GF3044_PI - x;
  else if (x < -GF3044_HALF_PI) x = -GF3044_PI - x;

  x2 = x * x;
  return x * (1.0 + x2 * (-1.0 / 6.0 + x2 * (1.0 / 120.0 +
         x2 * (-1.0 / 5040.0 + x2 * (1.0 / 362880.0 +
         x2 * (-1.0 / 39916800.0))))));
}

static float gf3044_sinf(float x) {
  return (float)gf3044_sin_d((double)x);
}

static float gf3044_cosf(float x) {
  return (float)gf3044_sin_d((double)x + GF3044_HALF_PI);
}

static float gf3044_sqrtf_from_double(double value) {
  return (float)__builtin_sqrt(value);
}

static float gf3044_length3(const float v[3]) {
  float sum = v[0] * v[0] + v[1] * v[1];
  sum = sum + v[2] * v[2];
  return gf3044_sqrtf_from_double((double)sum);
}

static float gf3044_dot4(const float a[4], const float b[4]) {
  float sum = a[0] * b[0] + a[1] * b[1];
  sum = sum + a[2] * b[2];
  sum = sum + a[3] * b[3];
  return sum;
}

/* 0xeb8d00: row-major matrix -> [w,x,y,z]. */
static int gf3044_quat_from_matrix(const float m[9], float q[4]) {
  float trace = m[0] + m[4];
  trace = trace + m[8];
  if (trace > 0.0f) {
    float root = gf3044_sqrtf_from_double((double)(trace + 1.0f));
    float inverse;
    if (!(root > 1e-9f)) return 0;
    inverse = 0.5f / root;
    q[0] = 0.5f * root;
    q[1] = (m[7] - m[5]) * inverse;
    q[2] = (m[2] - m[6]) * inverse;
    q[3] = (m[3] - m[1]) * inverse;
  } else if (m[0] >= m[4] && m[0] >= m[8]) {
    float root = gf3044_sqrtf_from_double(
        (double)(1.0f + m[0] - m[4] - m[8]));
    float inverse;
    if (!(root > 1e-9f)) return 0;
    inverse = 0.5f / root;
    q[0] = (m[7] - m[5]) * inverse;
    q[1] = 0.5f * root;
    q[2] = (m[1] + m[3]) * inverse;
    q[3] = (m[2] + m[6]) * inverse;
  } else if (m[4] >= m[8]) {
    float root = gf3044_sqrtf_from_double(
        (double)(1.0f + m[4] - m[0] - m[8]));
    float inverse;
    if (!(root > 1e-9f)) return 0;
    inverse = 0.5f / root;
    q[0] = (m[2] - m[6]) * inverse;
    q[1] = (m[1] + m[3]) * inverse;
    q[2] = 0.5f * root;
    q[3] = (m[5] + m[7]) * inverse;
  } else {
    float root = gf3044_sqrtf_from_double(
        (double)(1.0f + m[8] - m[0] - m[4]));
    float inverse;
    if (!(root > 1e-9f)) return 0;
    inverse = 0.5f / root;
    q[0] = (m[3] - m[1]) * inverse;
    q[1] = (m[2] + m[6]) * inverse;
    q[2] = (m[5] + m[7]) * inverse;
    q[3] = 0.5f * root;
  }
  return gf3044_finitef(q[0]) && gf3044_finitef(q[1]) &&
         gf3044_finitef(q[2]) && gf3044_finitef(q[3]);
}

/* 0xa04b20: [w,x,y,z] -> row-major matrix. */
static void gf3044_matrix_from_quat(const float q[4], float m[9]) {
  float a = 2.0f * q[1];
  float b = 2.0f * q[2];
  float c = 2.0f * q[3];
  float aa = a * q[1];
  float bb = b * q[2];
  float cc = c * q[3];
  float ab = a * q[2];
  float ac = a * q[3];
  float bc = b * q[3];
  float aw = a * q[0];
  float bw = b * q[0];
  float cw = c * q[0];

  m[0] = 1.0f - (bb + cc);
  m[1] = ab - cw;
  m[2] = ac + bw;
  m[3] = ab + cw;
  m[4] = 1.0f - (aa + cc);
  m[5] = bc - aw;
  m[6] = ac - bw;
  m[7] = bc + aw;
  m[8] = 1.0f - (aa + bb);
}

/* 0x603520 / 0x603500 equivalents. */
static float gf3044_alpha(uint32_t elapsed_ms, float response_ms) {
  float elapsed = (float)elapsed_ms;
  return gf3044_minf(elapsed / response_ms, 1.0f);
}

/*
 * 0xeb9340: polynomial quaternion blend and the native approximate
 * normalization. The native uses a fitted linear reciprocal-sqrt seed and up
 * to two Newton steps selected by the squared norm; transcribe that sequence
 * instead of substituting an exact normalize, because the resulting f32
 * quaternion feeds every subsequent frame of the filter.
 */
static float gf3044_slerp_weight(float t, float cosine) {
  float base = 1.0f - 0.8227968811988831f * cosine;
  float k = 0.5854921936988831f * (base * base);
  if (t > 0.5f) {
    float u = 1.0f - t;
    float value = 2.0f * u;
    value = value - 3.0f;
    value = value * (k * u);
    value = value + 1.0f;
    value = value + k;
    value = value * u;
    return 1.0f - value;
  }
  {
    float value = 2.0f * t;
    value = value - 3.0f;
    value = value * (k * t);
    value = value + 1.0f;
    value = value + k;
    value = value * t;
    return value;
  }
}

static float gf3044_reciprocal_sqrt_approx(float sum) {
  float scale =
      (sum - 0.9590659737586975f) * -0.5325155854225159f +
      1.0214351415634155f;
  if (sum <= 0.9152119755744934f) {
    scale = scale * (((scale * scale) * sum - 0.9590659737586975f) *
                         -0.5325155854225159f +
                     1.0214351415634155f);
    if (sum <= 0.6521196961402893f) {
      scale = scale * (((scale * scale) * sum - 0.9590659737586975f) *
                           -0.5325155854225159f +
                       1.0214351415634155f);
    }
  }
  return scale;
}

static void gf3044_quat_interpolate(
    const float a[4], const float b[4], float t, float out[4]) {
  float cosine = gf3044_dot4(a, b);
  float weight = gf3044_slerp_weight(t, cosine);
  float sum;
  float scale;
  out[0] = a[0] + (b[0] - a[0]) * weight;
  out[1] = a[1] + (b[1] - a[1]) * weight;
  out[2] = a[2] + (b[2] - a[2]) * weight;
  out[3] = a[3] + (b[3] - a[3]) * weight;
  sum = gf3044_dot4(out, out);
  scale = gf3044_reciprocal_sqrt_approx(sum);
  out[0] *= scale;
  out[1] *= scale;
  out[2] *= scale;
  out[3] *= scale;
}

/* 0x678660: row-major mat3 multiply, out = a * b. */
static void gf3044_matrix_multiply(
    const float a[9], const float b[9], float out[9]) {
  int row;
  for (row = 0; row < 3; row++) {
    int column;
    for (column = 0; column < 3; column++) {
      float value = a[row * 3] * b[column];
      value = value + a[row * 3 + 1] * b[3 + column];
      value = value + a[row * 3 + 2] * b[6 + column];
      out[row * 3 + column] = value;
    }
  }
}

/* 0xeb69e0: rotation around local X, row-major. */
static void gf3044_pitch_matrix(float angle, float out[9]) {
  float c = gf3044_cosf(angle);
  float s = gf3044_sinf(angle);
  out[0] = 1.0f;
  out[1] = 0.0f;
  out[2] = 0.0f;
  out[3] = 0.0f;
  out[4] = c;
  out[5] = -s;
  out[6] = 0.0f;
  out[7] = s;
  out[8] = c;
}

static int gf3044_validate_inputs(const gf3044_camera_state *state) {
  int i;
  if (state->abi_version != GF3044_CAMERA_ABI_VERSION) return 0;
  if (!gf3044_finitef(state->dt_scalar)) return 0;
  if (!gf3044_finitef(state->target_scale)) return 0;
  for (i = 0; i < 3; i++) {
    if (!gf3044_finitef(state->target_position[i])) return 0;
    if (!gf3044_finitef(state->target_velocity[i])) return 0;
  }
  for (i = 0; i < 9; i++) {
    if (!gf3044_finitef(state->target_basis[i])) return 0;
  }
  return 1;
}

static float gf3044_column_dot(const float m[9], int a, int b) {
  return m[a] * m[b] + m[3 + a] * m[3 + b] + m[6 + a] * m[6 + b];
}

static int gf3044_basis_is_usable(const float m[9]) {
  float right = gf3044_column_dot(m, 0, 0);
  float forward = gf3044_column_dot(m, 1, 1);
  float down = gf3044_column_dot(m, 2, 2);
  return right > 1e-8f && forward > 1e-8f && down > 1e-8f;
}

__attribute__((export_name("gf3044CameraAbiVersion")))
uint32_t gf3044CameraAbiVersion(void) {
  return GF3044_CAMERA_ABI_VERSION;
}

__attribute__((export_name("gf3044CameraStateSize")))
uint32_t gf3044CameraStateSize(void) {
  return (uint32_t)sizeof(gf3044_camera_state);
}

__attribute__((export_name("gf3044CameraStep")))
int32_t gf3044CameraStep(gf3044_camera_state *state) {
  float target_quat[4];
  float target_matrix[9];
  float camera_matrix[9];
  float pitch_matrix[9];
  float rotation[9];
  float focus[3];
  float backward[3];
  float scaled_up[3];
  float scaled_back[3];
  float target_position[3];
  float up[3];
  float back[3];
  float target_speed;
  float distance;
  float height_scale;
  float distance_scale;
  float alpha;
  uint32_t now;
  int i;

  if (state == 0) return GF3044_CAMERA_BAD_INPUT;
  if (!gf3044_validate_inputs(state)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return GF3044_CAMERA_BAD_INPUT;
  }
  if (!gf3044_basis_is_usable(state->target_basis)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return GF3044_CAMERA_BAD_INPUT;
  }

  if (state->reset_requested != 0) {
    /* Native reset slot 8 only clears the first-frame flag. */
    state->initialized = 0;
    state->reset_requested = 0;
  }

  /* 0xa66e40: frame clock. The native path ignores the three output pointers. */
  now = state->time_now_ms;
  if (state->first_ms == 0) state->first_ms = now;
  if (state->previous_ms == 0) state->previous_ms = now;
  state->elapsed_ms = now - state->previous_ms;
  state->previous_ms = now;

  /* Native this+0x10 is normally written by the effect channel. Host supplies
   * the scalar; the effect update itself (0xa66eb0) is out of scope. */
  state->effect_channels[0][1] = state->dt_scalar;

  /* 0xa66d30: add effect dt to the lead timer and advance only while the
   * result is in (-50, 0]. A result outside that interval leaves this+0xb8
   * unchanged; it is not clamped to -50. */
  {
    float next_timer = state->effect_channels[0][1] + state->lead_timer;
    if (next_timer <= 0.0f && next_timer > -50.0f) {
      state->lead_timer = next_timer;
    }
  }

  /* 0xa6a1f0 -> target+0x90, +0x9c, +0xc0, +0x218.z. */
  target_speed = gf3044_length3(state->target_velocity);
  if (!gf3044_finitef(target_speed)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return GF3044_CAMERA_BAD_INPUT;
  }
  for (i = 0; i < 9; i++) target_matrix[i] = state->target_basis[i];
  if (!gf3044_quat_from_matrix(target_matrix, target_quat)) {
    state->status = GF3044_CAMERA_BAD_INPUT;
    return GF3044_CAMERA_BAD_INPUT;
  }

  /* 0x660500 on the target basis: column 1 negated, z -= 0.4. */
  backward[0] = -target_matrix[1];
  backward[1] = -target_matrix[4];
  backward[2] = -target_matrix[7];
  backward[2] = backward[2] - 0.4f;

  /* 0x666fa0 + 0x678a40: focus = target position + lead_timer * backward. */
  for (i = 0; i < 3; i++) {
    focus[i] = state->target_position[i] +
               state->lead_timer * backward[i];
  }

  if (state->initialized == 0) {
    for (i = 0; i < 4; i++) state->orientation[i] = target_quat[i];
    state->filtered_speed = target_speed;
    for (i = 0; i < 3; i++) state->position[i] = focus[i];
    state->fov = 75.0f;
    state->lead_timer = 0.0f;
  } else if (state->initialized == 1) {
    float cosine = gf3044_dot4(state->orientation, target_quat);
    float blended[4];
    if (cosine < 0.0f) {
      for (i = 0; i < 4; i++) state->orientation[i] = -state->orientation[i];
    }
    alpha = gf3044_alpha(state->elapsed_ms, 400.0f);
    gf3044_quat_interpolate(
        state->orientation, target_quat, alpha, blended);
    for (i = 0; i < 4; i++) state->orientation[i] = blended[i];

    if (state->filtered_speed <= target_speed) {
      alpha = gf3044_alpha(state->elapsed_ms, 10000.0f);
    } else {
      alpha = gf3044_alpha(state->elapsed_ms, 100.0f);
    }
    {
      float kept = (1.0f - alpha) * state->filtered_speed;
      state->filtered_speed = kept + target_speed * alpha;
    }

    if (state->wide_fov_a != 0 || state->wide_fov_b != 0 ||
        state->wide_fov_c != 0) {
      alpha = gf3044_alpha(state->elapsed_ms, 1000.0f);
      {
        float kept = (1.0f - alpha) * state->fov;
        state->fov = kept + 110.0f * alpha;
      }
    } else {
      alpha = gf3044_alpha(state->elapsed_ms, 1500.0f);
      {
        float kept = (1.0f - alpha) * state->fov;
        state->fov = kept + 75.0f * alpha;
      }
    }
  }

  /* 0xa04b20 + 0xeb69e0 + 0x678660: output rotation. */
  gf3044_matrix_from_quat(state->orientation, rotation);
  {
    float pitch_angle =
        gf3044_maxf(state->filtered_speed, 0.0f) / 400.0f + 0.25f;
    gf3044_pitch_matrix(pitch_angle, pitch_matrix);
  }
  gf3044_matrix_multiply(rotation, pitch_matrix, camera_matrix);
  for (i = 0; i < 9; i++) state->out_rotation[i] = camera_matrix[i];

  /* 0x666fa0 / 0x65f950 / 0x667050: position target. */
  distance = state->filtered_speed * 0.015f + 5.5f;
  distance = distance + state->filtered_speed * 0.03f;
  distance = gf3044_maxf(distance, 5.5f);

  if (state->target_scale >= 1.0f) {
    height_scale =
        (state->target_scale - 1.0f) * 0.7f;
    height_scale = height_scale + 1.0f;
    height_scale = height_scale * 1.5f;
    height_scale = height_scale + 1.5f;
    height_scale = height_scale + state->filtered_speed / 60.0f;
    distance_scale =
        (state->target_scale - 1.0f) * 0.5f;
    distance_scale = distance_scale + 1.0f;
    distance_scale = distance_scale * distance;
  } else {
    height_scale =
        (state->target_scale - 1.4f) * 0.7f;
    height_scale = height_scale + 1.0f;
    height_scale = height_scale * 1.5f;
    height_scale = height_scale + 1.5f;
    height_scale = height_scale + state->filtered_speed / 60.0f;
    distance_scale =
        (state->target_scale - 1.3f) * 0.5f;
    distance_scale = distance_scale + 1.0f;
    distance_scale = distance_scale * distance;
  }

  /*
   * 0xa6d1e2/0xa6d215 read columns 1 and 2 from the quaternion rotation, not
   * from the rotation*pitch output matrix. In the native target-matrix
   * convention column 1 is back and column 2 is up.
   */
  back[0] = rotation[1];
  back[1] = rotation[4];
  back[2] = rotation[7];
  up[0] = rotation[2];
  up[1] = rotation[5];
  up[2] = rotation[8];

  for (i = 0; i < 3; i++) {
    scaled_up[i] = up[i] * height_scale;
    scaled_back[i] = back[i] * distance_scale;
  }
  for (i = 0; i < 3; i++) {
    target_position[i] = focus[i] + scaled_up[i];
    target_position[i] = target_position[i] + scaled_back[i];
  }

  /* 0xa6d4df: position smoothing / 180-unit teleport clamp. */
  if (state->initialized == 0) {
    for (i = 0; i < 3; i++) state->position[i] = target_position[i];
  } else {
    float delta[3];
    float length;
    for (i = 0; i < 3; i++) delta[i] = state->position[i] - target_position[i];
    length = gf3044_length3(delta);
    if (length > 180.0f) {
      for (i = 0; i < 3; i++) state->position[i] = target_position[i];
    } else {
      alpha = gf3044_alpha(state->elapsed_ms, 120.0f);
      for (i = 0; i < 3; i++) {
        float next = target_position[i] * alpha;
        next = next + state->position[i] * (1.0f - alpha);
        state->position[i] = next;
      }
    }
  }

  for (i = 0; i < 3; i++) state->out_position[i] = state->position[i];
  state->out_fov = state->fov;
  state->out_elapsed_ms = state->elapsed_ms;
  state->initialized = 1;
  state->out_initialized = state->initialized;
  state->out_update_address = GF3044_CAMERA_UPDATE_ADDRESS;
  state->status = GF3044_CAMERA_OK;
  return GF3044_CAMERA_OK;
}
