#ifndef GF3044_DRIVE_CAMERA_ABI_H
#define GF3044_DRIVE_CAMERA_ABI_H

#include <stdint.h>

#define GF3044_DRIVE_CAMERA_ABI_VERSION 1u

enum {
  GF3044_DRIVE_FAST_RESPONSE = 1u << 0, /* Resolved A6AF47 branch. */
  GF3044_DRIVE_WIDE_A_OR_C = 1u << 1,   /* 67DFE0 || A29F90. */
  GF3044_DRIVE_WIDE_B = 1u << 2,        /* 67E070 on the other path. */
  GF3044_DRIVE_HEIGHT_MODE = 1u << 3,   /* A74FC0 / target+DB0. */
  GF3044_DRIVE_HEIGHT_LATCH = 1u << 4,  /* Byte at 0x119493C, supplied by caller. */
  GF3044_DRIVE_KNOWN_FLAGS = 31u
};

typedef struct {
  uint8_t reserved0[0x78];
  uint32_t first_ms;
  uint32_t previous_ms;
  uint32_t elapsed_ms;
  uint8_t target_list_reserved[0x0c];
  uint32_t initialized;
  uint32_t mode_parameter;
  float filtered_speed;
  float orientation[4];  /* Native WXYZ. */
  float position[3];
  float base_fov;
  float pitch_effect;
  float fov_effect;
  float height_effect;
  uint32_t mode_times[2]; /* Native +C8/+CC. Host-managed. */
  uint8_t scene_reserved[0x20];

  uint32_t abi_version;              /* +F0 */
  uint32_t now_ms;
  uint32_t resolved_flags;
  float orientation_response_ms;     /* [ebp-3C] on the non-fast path. */
  float target_anchor[3];            /* [ebp-D4] after optional scene work. */
  float target_orientation[4];       /* [ebp-C8] after target/scene work. */
  float target_velocity[3];         /* Target +C0. */
  float camera_scale[3];             /* A74FE0 / target+388. */
  float out_position[3];             /* +134, start of the 13 output words. */
  float out_basis[9];                /* +140, row-major [right, back, up] columns. */
  float out_fov;                    /* +164, raw native degrees. */
  uint32_t out_height_latch;         /* +168, value to carry after the step. */
} gf3044_drive_camera_slot;

#endif
