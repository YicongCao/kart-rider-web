#include "gf3044_native_attitude_abi.h"

typedef struct { float w, x, y, z; } NativeQuat;
#ifndef GF3044_RACE_EMBEDDED
#define EXPORT(name) __attribute__((export_name(name)))
static Gf3044NativeAttitude slot;
#endif

/* asm: 0x660130, 0x6788a0, 0x678a40 and 0x666fa0. Each operation
   rounds as SSE scalar f32, with contraction disabled at compilation. */
static NativeVec3 cross(NativeVec3 a, NativeVec3 b) {
  return (NativeVec3){ a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x };
}

static NativeVec3 transform(const float m[9], NativeVec3 v) {
  return (NativeVec3){ (m[0]*v.x + m[1]*v.y) + m[2]*v.z,
                       (m[3]*v.x + m[4]*v.y) + m[5]*v.z,
                       (m[6]*v.x + m[7]*v.y) + m[8]*v.z };
}

static NativeVec3 add(NativeVec3 a, NativeVec3 b) {
  return (NativeVec3){ a.x+b.x, a.y+b.y, a.z+b.z };
}

static NativeVec3 scale(NativeVec3 v, float factor) {
  return (NativeVec3){ v.x*factor, v.y*factor, v.z*factor };
}

static int finite_vec(NativeVec3 v) {
  return __builtin_isfinite(v.x) && __builtin_isfinite(v.y) && __builtin_isfinite(v.z);
}

/* asm: 0xA3BF10..0xA3C043. Drag/damping were accumulated by upstream
   0xA3B990/0xA3BBA0; the host supplies those effects in force/torque.
   The +0x944 coefficient is applied twice, without inverting the matrix. */
static void integrate_velocity(Gf3044NativeAttitude *s) {
  const NativeVec3 force = add(s->force, s->extra_force);
  if (!finite_vec(force)) s->velocity = (NativeVec3){0, 0, 0}; // 0x9c8f60 finite guard
  const NativeVec3 acceleration = { force.x/s->mass, force.y/s->mass, force.z/s->mass };
  s->velocity = add(s->velocity, scale(acceleration, s->dt));

  const NativeVec3 omega = s->angular_velocity;
  const NativeVec3 precession = cross(omega, transform(s->inertia_operand, omega));
  const NativeVec3 effective = { s->torque.x-precession.x, s->torque.y-precession.y,
                                 s->torque.z-precession.z };
  s->angular_velocity = add(omega, scale(transform(s->inertia_operand, effective), s->dt));
}

/* asm: 0xEB8D00. Positive trace branch and the diagonal fallback use the
   original accumulation order and ties. 0x1163e90 is the successor table 1,2,0. */
static NativeQuat basis_to_quat(const float m[9]) {
  const float trace = (m[0] + m[4]) + m[8];
  if (trace > 0.0f) {
    const float divisor = (float)__builtin_sqrt((double)(trace + 1.0f));
    const float half_reciprocal = 0.5f / divisor;
    return (NativeQuat){ divisor*0.5f, (m[7]-m[5])*half_reciprocal,
                         (m[2]-m[6])*half_reciprocal, (m[3]-m[1])*half_reciprocal };
  }
  unsigned i = m[4] > m[0] ? 1 : 0;
  if (m[8] > m[4*i]) i = 2;
  const unsigned j = i == 2 ? 0 : i + 1;
  const unsigned k = j == 2 ? 0 : j + 1;
  const float divisor = (float)__builtin_sqrt((double)(((m[4*i]-m[4*j])-m[4*k])+1.0f));
  const float half_reciprocal = 0.5f / divisor;
  float axis[3];
  axis[i] = divisor * 0.5f;
  axis[j] = (m[3*j+i] + m[3*i+j]) * half_reciprocal;
  axis[k] = (m[3*k+i] + m[3*i+k]) * half_reciprocal;
  return (NativeQuat){ (m[3*k+j]-m[3*j+k])*half_reciprocal, axis[0], axis[1], axis[2] };
}

/* asm: 0xA2D170/230/380/530 plus 0xA2D8D0. Keep the zero-scalar
   terms and each sum/subtraction in native order, including signed zero. */
static NativeQuat integrate_quat(NativeQuat q, NativeVec3 omega, float dt) {
  const float half = dt * 0.5f;
  const float dw = (((q.w*0.0f - q.x*omega.x) - q.y*omega.y) - q.z*omega.z) * half;
  const float dx = (((q.w*omega.x + q.x*0.0f) + q.y*omega.z) - q.z*omega.y) * half;
  const float dy = (((q.w*omega.y + q.y*0.0f) + q.z*omega.x) - q.x*omega.z) * half;
  const float dz = (((q.w*omega.z + q.z*0.0f) + q.x*omega.y) - q.y*omega.x) * half;
  const NativeQuat next = {q.w+dw, q.x+dx, q.y+dy, q.z+dz};
  const float norm2 = ((next.w*next.w + next.x*next.x) + next.y*next.y) + next.z*next.z;
  const float norm = (float)__builtin_sqrt((double)norm2);
  return (NativeQuat){ next.w/norm, next.x/norm, next.y/norm, next.z/norm };
}

/* asm: 0xA04B20 doubles each vector component before multiplying. */
static void quat_to_basis(NativeQuat q, float m[9]) {
  const float x = 2.0f*q.x, y = 2.0f*q.y, z = 2.0f*q.z;
  const float wx = x*q.w, wy = y*q.w, wz = z*q.w;
  const float xx = x*q.x, xy = y*q.x, xz = z*q.x;
  const float yy = y*q.y, yz = z*q.y, zz = z*q.z;
  m[0] = 1.0f-(yy+zz); m[1] = xy-wz;        m[2] = xz+wy;
  m[3] = xy+wz;        m[4] = 1.0f-(xx+zz); m[5] = yz-wx;
  m[6] = xz-wy;        m[7] = yz+wx;        m[8] = 1.0f-(xx+yy);
}

/* asm: 0xA3E2B0..0xA3E676. The optional surface-2 path adjusts velocity
   before position. It is gated by native surface flags, not a generic landing. */
static void integrate_pose(Gf3044NativeAttitude *s) {
  if (s->surface_mode == 2 && (s->flags & GF3044_PENDING_SURFACE) && s->surface_timer > 0.0f) {
    const NativeVec3 v = s->velocity;
    const float speed2 = (v.x*v.x + v.y*v.y) + v.z*v.z;
    const float speed = (float)__builtin_sqrt((double)speed2);
    const NativeVec3 along_surface = cross(s->cached_right, s->support_normal);
    s->velocity = add(scale(v, 0.5f), scale(scale(along_surface, speed), 0.5f));
  }
  // A26110 resolves scale matches in Y/X/Z order. Only class 1 (Z) clears pitch/roll.
  if (s->model_scale.y != 0.2f && s->model_scale.x != 0.2f && s->model_scale.z == 0.2f) {
    s->angular_velocity.x = 0.0f;
    s->angular_velocity.y = 0.0f;
  }
  s->flags &= ~GF3044_PENDING_SURFACE;
  s->position = add(s->position, scale(s->velocity, s->dt));
  const NativeQuat original = basis_to_quat(s->basis);
  quat_to_basis(integrate_quat(original, s->angular_velocity, s->dt), s->basis);

  if ((s->flags & GF3044_JUMP_FLAG) || s->vehicle_mode == 4 || s->vehicle_mode == 6) return;
  // A3E50D retries from the original q. Native body Z is the preserved yaw axis.
  for (unsigned retry = 0; retry < 4 && s->basis[8] < 0.5f; ++retry) {
    if (retry == 3) {
      s->angular_velocity.x = 0.0f;
      s->angular_velocity.y = 0.0f;
    } else {
      s->angular_velocity.x *= 0.1f;
      s->angular_velocity.y *= 0.1f;
    }
    quat_to_basis(integrate_quat(original, s->angular_velocity, s->dt), s->basis);
  }
}

#ifndef GF3044_RACE_EMBEDDED
static int finite_matrix(const float matrix[9]) {
  for (unsigned i = 0; i < 9; ++i) if (!__builtin_isfinite(matrix[i])) return 0;
  return 1;
}

static int finite_pose(const Gf3044NativeAttitude *s) {
  return finite_vec(s->position) && finite_vec(s->velocity) &&
         finite_vec(s->angular_velocity) && finite_matrix(s->basis);
}

EXPORT("gf3044NativeAttitudeVersion") int attitude_version(void) { return GF3044_NATIVE_ATTITUDE_VERSION; }
EXPORT("gf3044NativeAttitudeSize") int attitude_size(void) { return sizeof(slot); }
EXPORT("gf3044NativeAttitudeOffset") uintptr_t attitude_offset(void) { return (uintptr_t)&slot; }

/* Adapter guard. Rejected inputs and nonfinite results leave the supplied slot untouched. */
EXPORT("gf3044NativeAttitudeStep") int attitude_step(unsigned stages) {
  Gf3044NativeAttitude next = slot;
  if (stages < 1 || stages > 3 || !(next.dt > 0.0f && next.dt <= 0.002f) ||
      next.flags > 15 || next.contact_mask > 15 || !finite_pose(&next)) return -1;
  if (stages & GF3044_MOTION_STAGE) {
    if (!(next.mass > 0.0f && __builtin_isfinite(next.mass)) || !finite_vec(next.force) ||
        !finite_vec(next.torque) || !finite_vec(next.extra_force) || !finite_matrix(next.inertia_operand)) return -1;
    integrate_velocity(&next);
  }
  if (stages & GF3044_POSE_STAGE) {
    if (!finite_vec(next.model_scale) || !finite_vec(next.support_normal) ||
        !finite_vec(next.cached_right) || !__builtin_isfinite(next.surface_timer)) return -1;
    integrate_pose(&next);
  }
  if (!finite_pose(&next)) return -2;
  slot = next;
  return 0;
}
#endif
