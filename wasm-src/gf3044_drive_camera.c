/* DriveCameraman 0xA6A400 compute-only spans. See the ABI document for all
 * scene-resolved inputs and instruction boundaries. No game imports. */
#include "gf3044_drive_camera_abi.h"

#include <stddef.h>

_Static_assert(offsetof(gf3044_drive_camera_slot, first_ms) == 0x78, "clock");
_Static_assert(offsetof(gf3044_drive_camera_slot, initialized) == 0x90, "mode");
_Static_assert(offsetof(gf3044_drive_camera_slot, orientation) == 0x9c, "WXYZ");
_Static_assert(offsetof(gf3044_drive_camera_slot, position) == 0xac, "position");
_Static_assert(offsetof(gf3044_drive_camera_slot, base_fov) == 0xb8, "lens");
_Static_assert(offsetof(gf3044_drive_camera_slot, abi_version) == 0xf0, "prefix");
_Static_assert(offsetof(gf3044_drive_camera_slot, out_position) == 0x134, "outputs");
_Static_assert(sizeof(gf3044_drive_camera_slot) == 0x16c, "ABI size");

static gf3044_drive_camera_slot slot;

static float minf_native(float first, float second) {
  return first < second ? first : second;
}

static float alpha(uint32_t elapsed, float response_ms) {
  return minf_native((float)elapsed / response_ms, 1.0f);
}

static float blend(float previous, float target, float weight) {
  return (1.0f - weight) * previous + target * weight;
}

/* The independent Chase kernel uses these same native quaternion helpers. */
static float gf3044_dot4(const float a[4], const float b[4]) {
  float sum = a[0] * b[0] + a[1] * b[1];
  sum = sum + a[2] * b[2];
  sum = sum + a[3] * b[3];
  return sum;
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

/* EB69E0 calls double CRT cosine/sine and rounds each result to f32.
 * Evaluate over the v1 domain [-1.5, 1.5] radians in f64 before narrowing. */
static void pitch_matrix(float angle, float out[9]) {
  double x = angle;
  double x2 = x * x;
  double sin_term = x, sin_sum = x;
  double cos_term = 1.0, cos_sum = 1.0;
  for (int n = 1; n <= 11; n++) {
    int twice = 2 * n;
    sin_term *= -x2 / (double)(twice * (twice + 1));
    cos_term *= -x2 / (double)((twice - 1) * twice);
    sin_sum += sin_term;
    cos_sum += cos_term;
  }
  out[0] = 1.0f;
  out[1] = 0.0f;
  out[2] = 0.0f;
  out[3] = 0.0f;
  out[4] = (float)cos_sum;
  out[5] = -(float)sin_sum;
  out[6] = 0.0f;
  out[7] = (float)sin_sum;
  out[8] = (float)cos_sum;
}

/* Native lens stores at A6AF14, A6B241/A6B2EC and A6B60E/A6B6D3/A6B77E. */
static float base_fov(float prior, uint32_t initialized, uint32_t elapsed,
                      uint32_t flags) {
  if (!initialized) return 75.0f;
  if (flags & GF3044_DRIVE_FAST_RESPONSE) {
    if (flags & GF3044_DRIVE_WIDE_A_OR_C) {
      return blend(prior, 125.0f, alpha(elapsed, 900.0f));
    }
    return blend(prior, 110.0f, alpha(elapsed, 500.0f));
  }
  if (flags & GF3044_DRIVE_WIDE_A_OR_C) {
    return blend(prior, 110.0f, alpha(elapsed, 1000.0f));
  }
  if (flags & GF3044_DRIVE_WIDE_B) {
    return blend(prior, 130.0f, alpha(elapsed, 300.0f));
  }
  return blend(prior, 75.0f, alpha(elapsed, 1500.0f));
}

static int finite_values(const float *values, unsigned count) {
  for (unsigned i = 0; i < count; i++) {
    if (!__builtin_isfinite(values[i])) return 0;
  }
  return 1;
}

static int valid_header(void) {
  return slot.abi_version == GF3044_DRIVE_CAMERA_ABI_VERSION &&
      slot.initialized <= 1 && !(slot.resolved_flags & ~GF3044_DRIVE_KNOWN_FLAGS);
}

__attribute__((export_name("gf3044DriveCameraAbiVersion")))
uint32_t gf3044DriveCameraAbiVersion(void) { return GF3044_DRIVE_CAMERA_ABI_VERSION; }

__attribute__((export_name("gf3044DriveCameraSize")))
uint32_t gf3044DriveCameraSize(void) { return sizeof(slot); }

__attribute__((export_name("gf3044DriveCameraOffset")))
uint32_t gf3044DriveCameraOffset(void) { return (uint32_t)(uintptr_t)&slot; }

/* Independent checkpoint used when only the previous lens word is available. */
__attribute__((export_name("gf3044DriveCameraFilterLens")))
int gf3044DriveCameraFilterLens(void) {
  if (!valid_header() || !__builtin_isfinite(slot.base_fov)) return -1;
  slot.base_fov = base_fov(slot.base_fov, slot.initialized, slot.elapsed_ms,
                            slot.resolved_flags);
  return 0;
}

__attribute__((export_name("gf3044DriveCameraStep")))
int gf3044DriveCameraStep(void) {
  if (!valid_header()) return -1;
  const uint32_t flags = slot.resolved_flags;
  const int fast = (flags & GF3044_DRIVE_FAST_RESPONSE) != 0;
  if (!finite_values(slot.target_velocity, 3) ||
      !finite_values(slot.target_orientation, 4) ||
      !finite_values(slot.target_anchor, 3) ||
      !finite_values(slot.camera_scale, 3) ||
      !__builtin_isfinite(slot.pitch_effect) || !__builtin_isfinite(slot.height_effect) ||
      !__builtin_isfinite(slot.fov_effect)) return -1;
  if (slot.initialized && (!finite_values(slot.orientation, 4) ||
      !finite_values(slot.position, 3) || !__builtin_isfinite(slot.filtered_speed) ||
      !__builtin_isfinite(slot.base_fov) ||
      (!fast && (!__builtin_isfinite(slot.orientation_response_ms) ||
                 slot.orientation_response_ms <= 0.0f)))) return -1;

  /* A66E40 then A677A0: unsigned wrapping milliseconds, zero is a sentinel. */
  const uint32_t now = slot.now_ms;
  const uint32_t elapsed = slot.previous_ms ? now - slot.previous_ms : 0;
  const float *v = slot.target_velocity;
  float speed = (float)__builtin_sqrt((double)((v[0] * v[0] + v[1] * v[1]) + v[2] * v[2]));
  float orientation[4];
  if (slot.initialized) {
    /* A6AF4D/A6B2F9 flips the prior quaternion hemisphere before A2D890. */
    const float sign = gf3044_dot4(slot.orientation, slot.target_orientation) < 0.0f ? -1.0f : 1.0f;
    float prior[4];
    for (int i = 0; i < 4; i++) prior[i] = sign * slot.orientation[i];
    const float response_ms = fast ? 200.0f : slot.orientation_response_ms;
    gf3044_quat_interpolate(prior, slot.target_orientation, alpha(elapsed, response_ms), orientation);
    /* A6B053–A6B16B / A6B405–A6B538. */
    const float speed_ms = slot.filtered_speed > speed ? 100.0f : 10000.0f;
    speed = blend(slot.filtered_speed, speed, alpha(elapsed, speed_ms));
  } else {
    for (int i = 0; i < 4; i++) orientation[i] = slot.target_orientation[i];
  }
  const float lens = base_fov(slot.base_fov, slot.initialized, elapsed, flags);

  /* A6B786–A6B8AC. Position offsets use the base basis, before local pitch. */
  float basis[9], local_pitch[9], output_basis[9];
  gf3044_matrix_from_quat(orientation, basis);
  const float scale_z = slot.camera_scale[2];
  float pitch = (0.25f - 0.01f * slot.pitch_effect) +
      (speed < 0.0f ? 0.0f : speed) / 400.0f;
  pitch = pitch + (1.0f - scale_z) * 0.08f;
  if (!(pitch >= -1.5f && pitch <= 1.5f)) return -1;
  pitch_matrix(pitch, local_pitch);
  gf3044_matrix_multiply(basis, local_pitch, output_basis);

  /* A6B8AE–A6B983, A6B9C5–A6BA5F. Anchor is already scene-resolved. */
  const float scale_delta = scale_z - 1.0f;
  const float distance_base = slot.mode_parameter ? 4.0f : 5.5f;
  const float height_base = slot.mode_parameter ? 2.2f : 3.0f;
  const float distance_min = distance_base + scale_delta * 3.2f;
  const float base_height = height_base + scale_delta * 1.6f;
  float distance = (speed * 0.015f + distance_min) + speed * 0.03f;
  if (distance < distance_min) distance = distance_min;
  const float height_term = (float)((double)slot.height_effect * 0.05);
  const float height = (height_term * base_height + base_height) + speed / 60.0f;
  float position[3];
  for (int i = 0; i < 3; i++) {
    position[i] = (slot.target_anchor[i] + basis[i * 3 + 1] * distance) + basis[i * 3 + 2] * height;
  }

  /* A6BA5F–A6BD04. The original process-global height latch is explicit I/O. */
  uint32_t latch = (flags & GF3044_DRIVE_HEIGHT_LATCH) != 0;
  if (slot.initialized && (!(flags & GF3044_DRIVE_HEIGHT_MODE) || !latch)) {
    const float goal_z = position[2];
    position[2] = blend(slot.position[2], goal_z, alpha(elapsed, 100.0f));
    if ((flags & GF3044_DRIVE_HEIGHT_MODE) && position[2] >= goal_z * 0.6f) latch = 1;
  }
  const float fov = (lens + slot.fov_effect) - (1.0f - minf_native(slot.camera_scale[1], 1.0f)) * 8.0f;
  if (!finite_values(position, 3) || !finite_values(output_basis, 9) ||
      !finite_values(orientation, 4) || !__builtin_isfinite(fov)) return -1;

  if (!slot.first_ms) slot.first_ms = now;
  slot.previous_ms = now;
  slot.elapsed_ms = elapsed;
  slot.initialized = 1;
  slot.filtered_speed = speed;
  slot.base_fov = lens;
  for (int i = 0; i < 4; i++) slot.orientation[i] = orientation[i];
  for (int i = 0; i < 3; i++) {
    slot.position[i] = position[i];
    slot.out_position[i] = position[i];
  }
  for (int i = 0; i < 9; i++) slot.out_basis[i] = output_basis[i];
  slot.out_fov = fov;
  slot.out_height_latch = latch;
  return 0;
}
