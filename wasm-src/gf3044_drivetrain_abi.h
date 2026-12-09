/*
 * gf3044_drivetrain_abi.h — flat f32 ABI for the GF3044 0xA387C0
 * longitudinal (traction/brake/coast/reverse) WASM kernel.
 *
 * Source of truth: Ghidra 12.2 decompile + capstone disassembly of the
 * GF3044 reconstructed PE image
 *   /private/tmp/gf3044_dump.bin
 *   SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 * (decompile: /private/tmp/rea/out/A387C0.c, asm: /private/tmp/rea/A387C0.asm)
 *
 * The TypeScript side writes this struct into wasm linear memory as packed
 * f32/i32 fields, calls gf3044A387C0Drivetrain(ptr) and reads the outputs
 * back (acc_* accumulator and timer_a00 / c0_* written in place).
 *
 * Component-encoding note: in the native object the throttle (+0xa04) and
 * brake (+0xa10) values live inside the steering-input object at +0xa00
 * behind the 0x51xxxx encoded-state machinery; the 0xA387C0 getters
 * (0x67ddd0 gate -> +0x4, 0xa434a0 gate -> +0x10) only ever read them with
 * the gate byte +0xa1c == 0. The shim therefore lifts both to plain f32
 * fields (gate byte pinned to 0). See docs/gf3044-drift-wasm-state-map.md.
 *
 * All arithmetic is f32. No DOM, no Three.js, no libc.
 */
#ifndef GF3044_DRIVETRAIN_ABI_H
#define GF3044_DRIVETRAIN_ABI_H

/* Status codes returned by the kernel */
#define GF3044_DRIVETRAIN_OK 0
#define GF3044_DRIVETRAIN_UNSUPPORTED (-1)

/* Branch ids recorded in gf3044_drivetrain_state.branch (debug/coverage) */
#define GF3044_BR_EARLY_EXIT 0   /* +0xb1c != 0 */
#define GF3044_BR_ACCEL 1        /* throttle>0, st1c0==st580==0 */
#define GF3044_BR_COAST_RETURN 2 /* no-input path: |v|<=0.5, timer += dt */
#define GF3044_BR_GATE_RETURN 3  /* brake path: b0c/len2 gate return */
#define GF3044_BR_SLOPE_6F4 4    /* slope chain, dot>0.8 coefficient 6f4 */
#define GF3044_BR_SLOPE_6F8 5    /* slope chain, coefficient 6f8 */

typedef struct gf3044_drivetrain_state {
  float dt;           /* substep seconds (native param_2) */
  float throttle;     /* +0xa04 steering-input throttle component, 0..1 */
  float brake;        /* +0xa10 steering-input brake component, 0..1 */
  float v_forward;    /* +0xa5c body-forward speed, m/s */
  float v_lateral;    /* +0xa60 body-lateral speed component, m/s */
  float speed_world;  /* +0xa70 world speed, m/s */
  float mass;         /* +0x970 kg */
  float v_144;        /* +0x144 launch-factor compare value (m/s) */
  float b0c;          /* +0xb0c slope-chain gate (>0 enables gated path) */
  float coef_6f4;     /* +0x6f4 aligned brake coefficient, N */
  float coef_6f8;     /* +0x6f8 slipping brake coefficient, N */
  float timer_a00;    /* +0xa00 reverse/brake timer seconds (in/out) */
  /* +0xa38 right-axis vector (cross operand A) */
  float a38_x, a38_y, a38_z;
  /* +0x9c8 ground-normal vector (cross operand B) */
  float c9c8_x, c9c8_y, c9c8_z;
  /* +0xa50 body-forward direction vector */
  float a50_x, a50_y, a50_z;
  /* +0xa44 Gram-Schmidt reference vector */
  float a44_x, a44_y, a44_z;
  /* +0xc0 ground-contact normal vector (in/out; may be zeroed) */
  float c0_x, c0_y, c0_z;
  /* +0x5fc force accumulator (in/out) */
  float acc_x, acc_y, acc_z;
  /* tuning components lifted from the encoded getters */
  float g_6bc;        /* +0x6bc accel multiplier A */
  float g_b44;        /* +0xb44 accel/brake multiplier B */
  float g_80c;        /* +0x80c phase-1 speed-limit table entry 0 */
  float g_818;        /* +0x818 phase-1 speed-limit table entry 1 */
  float g_7dc;        /* +0x7dc mode-chain scalar */
  float g_7e8;        /* +0x7e8 phase scalar */
  float g_670;        /* +0x670 phase-2 scalar */
  float g_658;        /* +0x658 launch scalar */
  float g_880;        /* +0x880 phase-10 scalar */
  float g_8bc;        /* +0x8bc launch boost scalar */
  float g_920;        /* +0x920 launch compare value */
  float g_720;        /* +0x720 slip scalar */
  float g_6c8;        /* +0x6c8 brake multiplier */
  /* encoded state bytes (0x51d1d0 getters) */
  int st_1c0;         /* +0x1c0 driving phase gate A */
  int st_580;         /* +0x580 driving phase gate B */
  int st_1a8;         /* +0x1a8 phase (1..11; specific cases 1/2/7/10) */
  int st_938;         /* +0x938 mode selector */
  int st_e00;         /* +0xe00 phase-2 gate */
  int st_a7c;         /* +0xa7c slip state */
  /* plain object bytes */
  int b_614;          /* +0x614 surface-change latch */
  int b_6b8;          /* +0x6b8 game-mode latch */
  int b_5a4;          /* +0x5a4 launch-boost latch */
  int b_1c;           /* +0xb1c early-exit guard */
  int a74;            /* +0xa74 manual drift input */
  /* plain object ints */
  int e70;            /* +0xe70 launch multiplier enable */
  int x64_mode;       /* *(int*)(*(+0x64) + 0x27c) driving mode */
  /* outputs */
  int branch;         /* GF3044_BR_* */
  int status;         /* GF3044_DRIVETRAIN_* */
} gf3044_drivetrain_state;

#endif /* GF3044_DRIVETRAIN_ABI_H */
