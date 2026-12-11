#ifndef GF3044_CORE_SHARED_ATTITUDE_H
#define GF3044_CORE_SHARED_ATTITUDE_H

#define ATTITUDE_VERSION 1
#define ATTITUDE_BASE 0x00021200u
#define ATTITUDE_JUMP 1u
#define ATTITUDE_IDLE 2u

typedef struct {
  unsigned int valid, was_grounded, grounded, contact_mask, previous_contact_mask;
  unsigned int support_valid, landing, flags;
  float position[3], quaternion[4], angular_velocity[3];
  float compression[4], previous_compression[4];
  float support_height, support_vertical_speed, suspension_y, displacement;
  float velocity[3], dt, mass, inverse_inertia, damping;
  float force[3], torque[3], jump_velocity[3];
  float correction_xz[2], wall_yaw_delta, velocity_correction_xz[2];
  float support_normal[3], rest_compression;
} core_attitude;

_Static_assert(sizeof(core_attitude) == 220, "attitude ABI v1 size");
_Static_assert(__builtin_offsetof(core_attitude, position) == 32, "attitude float payload");
_Static_assert(__builtin_offsetof(core_attitude, rest_compression) == 216, "attitude ABI tail");
#endif
