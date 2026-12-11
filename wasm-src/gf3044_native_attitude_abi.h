#ifndef GF3044_NATIVE_ATTITUDE_ABI_H
#define GF3044_NATIVE_ATTITUDE_ABI_H

#include <stddef.h>
#include <stdint.h>

#define GF3044_NATIVE_ATTITUDE_VERSION 1
#define GF3044_MOTION_STAGE 1u
#define GF3044_POSE_STAGE 2u
#define GF3044_GROUNDED 1u
#define GF3044_WAS_GROUNDED 2u
#define GF3044_PENDING_SURFACE 4u
#define GF3044_JUMP_FLAG 8u

typedef struct { float x, y, z; } NativeVec3;

/* Little-endian f32/u32. Coordinates are native Z-up. Rotation is row-major,
   with columns right/back/up. The module owns a single synchronous scratch slot. */
typedef struct {
  NativeVec3 position;          /* kart +0x90, world m */
  float basis[9];               /* +0x9c, raw 3x3 */
  NativeVec3 velocity;          /* +0xc0, world m/s */
  NativeVec3 angular_velocity;  /* +0xcc/+0xd0/+0xd4, body rad/s */
  NativeVec3 force;             /* +0x5fc, world N, includes upstream linear drag */
  NativeVec3 torque;            /* +0x608, body N*m, includes upstream angular drag */
  NativeVec3 extra_force;       /* +0xb2c, world N */
  float inertia_operand[9];    /* +0x944, row order, used twice by A3BF10 */
  float mass;                   /* decoded +0x644, kg */
  float dt;                     /* seconds */
  float surface_timer;          /* decoded +0xac4 */
  NativeVec3 model_scale;       /* +0x20c, tested by A26110 */
  NativeVec3 support_normal;    /* +0x9c8, raw world mean normal */
  NativeVec3 cached_right;      /* +0xa38, world right from pre-force basis */
  uint32_t flags;               /* ground history for host, +0x63c/+0xaf0 for pose */
  uint32_t contact_mask;        /* four host wheel contacts, bits 0..3 */
  uint32_t vehicle_mode;        /* +0x1cc */
  uint32_t surface_mode;        /* +0x1d0 */
} Gf3044NativeAttitude;

_Static_assert(offsetof(Gf3044NativeAttitude, basis) == 12, "basis ABI");
_Static_assert(offsetof(Gf3044NativeAttitude, angular_velocity) == 60, "omega ABI");
_Static_assert(offsetof(Gf3044NativeAttitude, inertia_operand) == 108, "motion ABI");
_Static_assert(offsetof(Gf3044NativeAttitude, flags) == 192, "flags ABI");
_Static_assert(sizeof(Gf3044NativeAttitude) == 208, "attitude ABI size");

#endif
