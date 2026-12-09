/*
 * gf3044_a387c0_abi.h — flat f32 ABI for the GF3044 0xA387C0 longitudinal
 * (traction/brake/drive) kernel.
 *
 * Source of truth: capstone disassembly of the GF3044 memory-reconstructed
 * PE image /private/tmp/gf3044_dump.bin (SHA-256
 * 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f) plus
 * the Ghidra decompile /private/tmp/rea/out/A387C0.c.
 *
 * The TypeScript side writes this struct into wasm linear memory as packed
 * f32/i8 fields, calls gf3044A387C0Longitudinal(ptr) and reads outputs.
 * Field names mirror the native offsets; "c<hex>" means a float component
 * read through 0x6684c0 at that object offset (the TS side owns the
 * checksummed storage and supplies the semantic decoded value).
 *
 * Units: everything SI-ish as in the rest of the ABI (m, s, m/s, N, kg);
 * throttle/brake are 0..1, phases and flags are byte values.
 */
#ifndef GF3044_A387C0_ABI_H
#define GF3044_A387C0_ABI_H

typedef struct gf3044_long_state {
  /* shim inputs */
  float dt;            /* substep seconds (native param_2) */
  float a04;           /* +0xa04 component: throttle (gate +0xa1c == 0) */
  float a10_a10;       /* +0xa10 component: brake / alternate input */
  int   gate_a1c;      /* +0xa1c byte: swaps which of a04/a10 is throttle */
  int   phase_1c0;     /* +0x1c0 phase byte (0x51d1d0) */
  int   phase_580;     /* +0x580 phase byte (0x9564b0) */
  int   phase_938;     /* +0x938 phase byte */
  int   phase_1a8;     /* +0x1a8 phase byte (speed/boost phase) */
  int   phase_e00;     /* +0xe00 phase byte */
  int   phase_a7c;     /* +0xa7c slip-state byte */
  int   b614;          /* +0x614 byte (start-boost gate) */
  int   b6b8;          /* +0x6b8 byte (drift gear gate) */
  int   b5a4;          /* +0x5a4 byte (slip thrust gate) */
  int   a74;           /* +0xa74 byte (drift input) */
  int   e70;           /* +0xe70 dword (boost item flag) */
  int   input_state;   /* [obj+0x64]->[+0x27c] input state machine value */
  /* float components read through 0x6684c0 */
  float c6bc;          /* +0x6bc (thrust base seed A) */
  float c818;          /* +0x818 */
  float c80c;          /* +0x80c */
  float c7dc;          /* +0x7dc */
  float c7e8;          /* +0x7e8 */
  float c670;          /* +0x670 */
  float c658;          /* +0x658 */
  float c880;          /* +0x880 */
  float c8bc;          /* +0x8bc */
  float c920;          /* +0x920 */
  float c720;          /* +0x720 (slip lateral-thrust factor) */
  float c6c8;          /* +0x6c8 (roll seed A) */
  float cb44;          /* +0xb44 (roll seed B) */
  float c6f4;          /* +0x6f4 plain float (brake factor, aligned) */
  float c6f8;          /* +0x6f8 plain float (brake factor, misaligned) */
  float a60;           /* +0xa60 component: v_lateral, m/s */
  float a70;           /* +0xa70 plain float: speed_world, m/s */
  float mass;          /* +0x970 plain float: mass, kg */
  /* plain body state */
  float v_forward;     /* +0xa5c body-forward speed, m/s */
  float v_a50x, v_a50y, v_a50z;  /* +0xa50 velocity vec */
  float v_a44x, v_a44y, v_a44z;  /* +0xa44 velocity vec */
  float v_a38x, v_a38y, v_a38z;  /* +0xa38 vec (cross first arg) */
  float v_9c8x, v_9c8y, v_9c8z;  /* +0x9c8 vec (cross second arg) */
  float b144;          /* +0x144 threshold for the 0x8bc/0x920 gate */
  float b0c;           /* +0xb0c brake-section enable */
  float a00;           /* +0xa00 throttle accumulator (read/write) */
  float world_x, world_y, world_z; /* [0x11971e4..ec] world snapshot */
  float acc_x, acc_y, acc_z;       /* +0x5fc force accumulator (r/w) */
  float c0_x, c0_y, c0_z;          /* +0xc0 world snapshot copy target */
  int   path;          /* output: branch signature (debug/differential) */
  float f14;           /* output: lateral scalar at the force apply site */
  float thrust;        /* output: thrust multiplier at the force apply site */
} gf3044_long_state;

#endif /* GF3044_A387C0_ABI_H */
