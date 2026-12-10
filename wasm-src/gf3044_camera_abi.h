/*
 * gf3044_camera_abi.h — GF3044 ChaseCameraman state block and host ABI.
 *
 * Primary static evidence (see docs/gf3044-drift-wasm-camera.md):
 *   GF3044 dump SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 *   registration stub 0xa74850, factory 0xa74500 (allocates 0xbc bytes)
 *   vftable 0x1030c18, RTTI .?AUChaseCameraman@@
 *   slot 8 (+0x20) 0xa6cbf0 reset: this+0x90 = 0
 *   slot 10 (+0x28) 0xa6cc20 update
 *
 * The 0x00..0xbb prefix mirrors the native object layout. Host inputs start at
 * 0xbc and never overlap it. The update reads the target snapshot (position,
 * 3x3 basis, velocity, +0x218.z scalar), three wide-FOV predicates, and time.
 *
 * Frame/units:
 *   X right, Y back, Z up (original world frame). The target basis columns are
 *   [right, back, up], matching the native rotation and offset math. Positions
 *   are engine world units, velocities are m/s, FOV is degrees, time is
 *   milliseconds, dt is the native this+0x10 scalar (host-supplied; the effect
 *   channel that normally writes it is not part of this kernel).
 */
#ifndef GF3044_CAMERA_ABI_H
#define GF3044_CAMERA_ABI_H

#include <stdint.h>

#define GF3044_CAMERA_ABI_VERSION 3u
#define GF3044_CAMERA_UPDATE_ADDRESS 0xa6cc20u

enum {
  GF3044_CAMERA_OK = 0,
  GF3044_CAMERA_BAD_ABI = -1,
  GF3044_CAMERA_BAD_INPUT = -2,
};

typedef struct gf3044_camera_state {
  /* Native ChaseCameraman prefix, byte offsets in the comments. */
  uint32_t vtable_mirror;          /* +0x00 */
  uint32_t refcount_mirror;        /* +0x04 */
  uint32_t effect_enable;          /* +0x08; native effect path is host-off */
  float effect_channels[5][4];     /* +0x0c; [0][1] is native this+0x10 dt */
  uint8_t reserved_0x5c[0x1c];     /* +0x5c..+0x77 */
  uint32_t first_ms;               /* +0x78 */
  uint32_t previous_ms;            /* +0x7c */
  uint32_t elapsed_ms;             /* +0x80 */
  uint32_t target_array_mirror;    /* +0x84; unused, host snapshot below */
  uint32_t target_count_mirror;    /* +0x88 */
  uint32_t target_index_mirror;    /* +0x8c */
  uint32_t initialized;            /* +0x90; 0 = first frame, 1 = running */
  float filtered_speed;            /* +0x94 */
  float orientation[4];            /* +0x98; w,x,y,z */
  float position[3];               /* +0xa8 */
  float fov;                       /* +0xb4 */
  float lead_timer;                /* +0xb8 */

  /* ABI v3 host block, appended at +0xbc. */
  uint32_t abi_version;            /* +0xbc */
  uint32_t time_now_ms;            /* +0xc0 */
  float dt_scalar;                 /* +0xc4; copied to native this+0x10 */
  float target_position[3];        /* +0xc8 */
  float target_basis[9];           /* +0xd4; columns right, back, up */
  float target_velocity[3];        /* +0xf8; length is the native speed */
  float target_scale;              /* +0x104; native target+0x218.z */
  uint32_t wide_fov_a;             /* +0x108; native 0x67dfe0 */
  uint32_t wide_fov_b;             /* +0x10c; native 0x67e070 */
  uint32_t wide_fov_c;             /* +0x110; native 0xa29f90 */
  uint32_t reset_requested;        /* +0x114; mirrors native reset slot 8 */
  float out_position[3];           /* +0x118 */
  float out_rotation[9];           /* +0x124 */
  float out_fov;                   /* +0x148 */
  int32_t status;                  /* +0x14c */
  uint32_t out_elapsed_ms;         /* +0x150 */
  uint32_t out_initialized;        /* +0x154 */
  uint32_t out_update_address;     /* +0x158 */
  uint32_t reserved_0x15c;         /* +0x15c */
} gf3044_camera_state;

#endif /* GF3044_CAMERA_ABI_H */
