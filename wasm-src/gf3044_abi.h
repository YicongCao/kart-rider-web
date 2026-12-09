/*
 * gf3044_abi.h — flat f32 ABI for the GF3044 0xA39040 surface-0 force kernel.
 *
 * Source of truth: Ghidra 12.2 decompilation + capstone disassembly of the
 * GF3044 memory-reconstructed PE image
 *   /private/tmp/gf3044_dump.bin
 *   SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 * (decompile/asm dumps under /private/tmp/rea/out and /private/tmp/rea (asm dumps)).
 *
 * The TypeScript side writes this struct into wasm linear memory as packed
 * f32/i8 fields, calls gf3044A39040Surface0(ptr) and reads the outputs back.
 * Offsets below mirror the native object offsets of the decompiled function
 * (vehicle object passed in ECX, __thiscall; dt on the stack, ret 4).
 *
 * All arithmetic is f32. No DOM, no Three.js, no libc.
 */
#ifndef GF3044_ABI_H
#define GF3044_ABI_H

/* Native field offsets (audit references) */
#define GF3044_O_YAW_RATE 0x0d4          /* yaw rate, rad/s */
#define GF3044_O_SURFACE_MODE 0x1d0      /* 0/1/2; surface records at 0xcb4/0xc98 + mode*0x58 */
#define GF3044_O_STEER 0x0a24            /* attenuated steer, rad (written by 0xA39040) */
#define GF3044_O_STEER_PREV 0x0a28       /* steer history for the clamp */
#define GF3044_O_V_FORWARD 0x0a5c        /* body-forward speed, m/s */
#define GF3044_O_V_LATERAL 0x0a60        /* body-lateral speed, m/s */
#define GF3044_O_SPEED_WORLD 0x0a70      /* world speed, m/s (roll threshold) */
#define GF3044_O_DRIFT_INPUT 0x0a74      /* AF4: manual drift key held */
#define GF3044_O_LINGER 0x0a78           /* low-grip countdown, s */
#define GF3044_O_TRIGGER 0x0a88          /* trigger window flag */
#define GF3044_O_TRIGGER_TIMER 0x0a8c    /* trigger countdown, s */
#define GF3044_O_DRIFT_EVENT 0x0a9c      /* Drift event latch */
#define GF3044_O_STEER_MAG 0x0a20        /* steering input magnitude (a434e0) */
#define GF3044_O_STEER_INVERT 0x0a2c     /* steering sign byte (a434e0) */
#define GF3044_O_MINIBOOST_LATCH 0x0adc  /* mini-boost window latch */
#define GF3044_O_MINIBOOST_WINDOW 0x0ad0 /* 0.5 s mini-boost window value */
#define GF3044_O_MAX_STEER_DEG 0x06ec    /* MaxSteerAngle deg (a43410: pi*x/180) */
#define GF3044_O_STEER_CONSTRAINT 0x06f0 /* steer attenuation divisor */
#define GF3044_O_TRIGGER_FACTOR 0x06fc   /* DriftTriggerFactor */
#define GF3044_O_TRIGGER_TIME 0x0708     /* DriftTriggerTime, s */
#define GF3044_O_SLIP_FACTOR 0x0714      /* DriftSlipFactor */
#define GF3044_O_DRIFT_LEAN 0x072c       /* DriftLeanFactor */
#define GF3044_O_STEER_LEAN 0x0730       /* SteerLeanFactor */
#define GF3044_O_CORNER_DRAW 0x0740      /* CornerDrawFactor */
#define GF3044_O_FRONT_GRIP 0x074c       /* FrontGrip (incl. x9.8, see research doc) */
#define GF3044_O_REAR_GRIP 0x0750        /* RearGrip */
#define GF3044_O_MASS 0x0970             /* Mass, kg */
#define GF3044_O_STEER_FACTOR 0x0b38     /* multiplier on steer attenuation arg */
#define GF3044_O_DRIFT_CNT 0x05b0        /* drift counter */
#define GF3044_O_DRIFT_CNT_RATE 0x05b8   /* steer magnitude latch at trigger seed */
#define GF3044_O_DRIFT_CNT_LIMIT 0x05a8  /* int counter paired with 0x5b0 */
#define GF3044_O_DRIFT_INTENSITY 0x05bc  /* fabs(roll * -0.35) */
#define GF3044_O_FLAG_6B9 0x06b9         /* drift flag: 1.08 trigger, lat-term divisor, counters */

/* Status codes returned by the kernel */
#define GF3044_KERNEL_OK 0
#define GF3044_KERNEL_SURFACE_UNSUPPORTED (-1)

typedef struct gf3044_state {
  /* steering input object (this+0xa00), read through 0xA434E0 */
  float steer_mag;    /* +0xa20 magnitude */
  float steer_sign;   /* +0xa2c: +1 if invert byte == 0, else -1 */
  /* max steer object (this+0x644), read through 0xA43410 = pi*x/180 */
  float max_steer_deg; /* +0x6ec */
  /* accelerator input object (this+0xa00), read through 0x67DDD0 */
  float throttle;     /* 0/1 */
  /* body state */
  float v_forward;    /* +0xa5c */
  float v_lateral;    /* +0xa60 */
  float yaw_rate;     /* +0xd4 */
  float speed_world;  /* +0xa70 */
  /* tuning */
  float mass;             /* +0x970 */
  float front_grip;       /* +0x74c */
  float rear_grip;        /* +0x750 */
  float drift_trigger_factor; /* +0x6fc */
  float drift_trigger_time;   /* +0x708 */
  float drift_slip_factor;    /* +0x714 */
  float drift_lean_factor;    /* +0x72c */
  float steer_lean_factor;    /* +0x730 */
  float corner_draw_factor;   /* +0x740 */
  float steer_constraint;     /* +0x6f0 */
  float steer_factor;         /* +0xb38 */
  /* mode-0 surface record at +0xcb4 (+0x14/+0x18/+0x1c), runtime data;
     defaults not yet captured from a live native run (P1 oracle item). */
  float rec_front_add;   /* +0xcb4 + 0x14 */
  float rec_rear_add;    /* +0xcb4 + 0x18 */
  float rec_drift_mul;   /* +0xcb4 + 0x1c */
  /* drift state */
  float drift_input;    /* +0xa74, 0/1 */
  float linger;         /* +0xa78, s */
  float trigger;        /* +0xa88, 0/1 */
  float trigger_timer;  /* +0xa8c, s */
  float slip_state;     /* +0xa7c state byte, 0/1 */
  float surface_mode;   /* +0x1d0, 0/1/2 */
  float flag_6b9;       /* +0x6b9, 0/1 */
  float drift_event;    /* +0xa9c, 0/1 */
  float miniboost_latch;/* +0xadc, 0/1 */
  float miniboost_window;/* +0xad0, s */
  float drift_cnt;      /* +0x5b0 */
  float drift_cnt_rate; /* +0x5b8 */
  int   drift_cnt_limit;/* +0x5a8 (int) */
  float steer;          /* +0xa24, output: updated attenuated steer */
  float steer_prev;     /* +0xa28 */
  /* shim: time source replacing the 0x1197208 vtable call (ms) */
  float time_now;       /* shim input */
  float time_prev_drift;/* +0x5b4 shim (set by kernel on drift entry) */
  float dt;             /* substep seconds (native param_2) */
  /* outputs */
  float front_force;    /* N */
  float rear_force;     /* N */
  float lateral_force;  /* N */
  float yaw_torque;     /* N*m, 0.5*front - 0.5*rear */
  float roll_torque;    /* N*m */
  float corner_draw;    /* body force from CornerDrawFactor */
  float drift_intensity;/* +0x5bc */
  int   status;         /* GF3044_KERNEL_* */
  int   drift_event_fired; /* shim counter for stubbed event calls */
} gf3044_state;

#endif /* GF3044_ABI_H */
