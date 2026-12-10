/*
 * gf3044_camera_abi.h — ChaseCameraman mode-0 state block and host ABI.
 *
 * Native-prefix provenance (secondary original-build evidence):
 *   KartRider 2004 demo, unpacked PE
 *   SHA-256 812fb0ffd032a05c1f89478ea809b781e22ebef12320d0a2bce3745cfbffb58c
 *   ChaseCameraman RTTI 0x005998a8, vftable 0x00572650
 *   slot 8 = 0x00444c30 (update), slot 7 = 0x00444c00 (reset)
 *   Recovery notes: Star1ight/kartriderdemophysics @ e6d71a7,
 *   analysis/CAMERA_RECOVERY_NOTES.md and
 *   analysis/reports/camera-class-decompilations.c.
 *
 * GF3044 registration stub 0xa74850 / global slot 0x1194904 is documented in
 * docs/research/gf3044-drift-feel-audit/notes/02-camera.md. Its vftable is
 * shell-encrypted in the dump; P3-A's P3563 runtime dump is the final source
 * of truth for the GF3044/P3563 object offsets. The 0x00..0x4f prefix below
 * mirrors the recovered demo this layout so the C update can be compared
 * field-by-field once that dump lands.
 *
 * Host inputs are appended at 0x50 and never overlap the native prefix.
 * All coordinates in the ABI are the original engine's right-handed Z-up
 * frame: X right, Y back, Z up. The TS adapter maps Three's Y-up frame with
 *   original (x, y, z) = web (x, -z, y).
 */
#ifndef GF3044_CAMERA_ABI_H
#define GF3044_CAMERA_ABI_H

#include <stdint.h>

#define GF3044_CAMERA_ABI_VERSION 2u

/* Native ChaseCameraman this offsets recovered from the demo binary. */
#define GF3044_CAM_O_RESET 0x08
#define GF3044_CAM_O_KART_PTR 0x0c
#define GF3044_CAM_O_ORIENTATION 0x14
#define GF3044_CAM_O_FILTERED_SPEED 0x24
#define GF3044_CAM_O_POSITION 0x28
#define GF3044_CAM_O_FOV 0x34
#define GF3044_CAM_O_PREVIOUS_MS 0x38
#define GF3044_CAM_O_EXTRA_PITCH 0x3c
#define GF3044_CAM_O_KART_POSITION 0x40
#define GF3044_CAM_O_MODE 0x4c

enum {
  GF3044_CAMERA_OK = 0,
  GF3044_CAMERA_BAD_ABI = -1,
  GF3044_CAMERA_BAD_INPUT = -2,
  GF3044_CAMERA_MODE_UNSUPPORTED = -3,
};

enum {
  GF3044_CAMERA_HOST_INITIALIZED = 1u << 0,
};

typedef struct gf3044_camera_vec3 {
  float x;
  float y;
  float z;
} gf3044_camera_vec3;

typedef struct gf3044_camera_state {
  /* Native ChaseCameraman prefix, byte offsets in the comments. */
  uint32_t vtable_mirror;         /* +0x00 */
  uint32_t refcount_mirror;       /* +0x04 */
  uint32_t reset_flag;            /* +0x08 */
  uint32_t kart_ref_mirror;       /* +0x0c */
  uint32_t pad_0x10;              /* +0x10 */
  float orientation_w;            /* +0x14 */
  float orientation_x;            /* +0x18 */
  float orientation_y;            /* +0x1c */
  float orientation_z;            /* +0x20 */
  float filtered_speed;           /* +0x24 */
  float camera_position_x;        /* +0x28 */
  float camera_position_y;        /* +0x2c */
  float camera_position_z;        /* +0x30 */
  float fov_deg;                  /* +0x34 */
  uint32_t previous_ms;           /* +0x38 */
  float extra_pitch;              /* +0x3c */
  float kart_position_x;          /* +0x40 */
  float kart_position_y;          /* +0x44 */
  float kart_position_z;          /* +0x48 */
  uint32_t mode;                  /* +0x4c */

  /* Host ABI v2, appended at +0x50. */
  uint32_t abi_version;           /* +0x50 */
  uint32_t time_now_ms;           /* +0x54 */
  float kart_in_x;                /* +0x58 */
  float kart_in_y;                /* +0x5c */
  float kart_in_z;                /* +0x60 */
  float kart_right_x;             /* +0x64 */
  float kart_right_y;             /* +0x68 */
  float kart_right_z;             /* +0x6c */
  float kart_forward_x;           /* +0x70 */
  float kart_forward_y;           /* +0x74 */
  float kart_forward_z;           /* +0x78 */
  float kart_up_x;                /* +0x7c */
  float kart_up_y;                /* +0x80 */
  float kart_up_z;                /* +0x84 */
  float kart_speed;               /* +0x88 */
  uint32_t wide_view;             /* +0x8c */
  uint32_t host_flags;            /* +0x90 */
  float out_position_x;           /* +0x94 */
  float out_position_y;           /* +0x98 */
  float out_position_z;           /* +0x9c */
  float out_right_x;              /* +0xa0 */
  float out_right_y;              /* +0xa4 */
  float out_right_z;              /* +0xa8 */
  float out_up_x;                 /* +0xac */
  float out_up_y;                 /* +0xb0 */
  float out_up_z;                 /* +0xb4 */
  float out_forward_x;            /* +0xb8 */
  float out_forward_y;            /* +0xbc */
  float out_forward_z;            /* +0xc0 */
  float out_fov_deg;              /* +0xc4 */
  int32_t status;                 /* +0xc8 */
  uint32_t out_elapsed_ms;        /* +0xcc */
  uint32_t reserved_0xd0;         /* +0xd0 */
} gf3044_camera_state;

#endif /* GF3044_CAMERA_ABI_H */
