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

/* ABI v2 appends the 0xA35D60 drift-gauge fields after the v1 force-kernel
   state. Existing v1 field offsets and their 200-byte prefix are unchanged. */
#define GF3044_ABI_VERSION 2
#define GF3044_ABI_V1_BYTES 200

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
/* Unit contract: front_grip / rear_grip are the FOLDED values stored at the
   native offsets (+0x74c / +0x750). GF3044 multiplies mass x grip directly
   (no x9.8); the x9.8 is folded into the grip value. The TypeScript side
   therefore must pass:
       front_grip = FrontGripFactor * 9.8   (e.g. 5 * 9.8 = 49)
       rear_grip  = RearGripFactor  * 9.8
   Passing the raw FrontGripFactor (5) is wrong and was the source of the
   P0 anchor mismatch; see docs/gf3044-drift-wasm-research.md. */
#define GF3044_O_FRONT_GRIP 0x074c
#define GF3044_O_REAR_GRIP 0x0750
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
  float slip_force_640; /* +0x640: drift/linger branch also fires when > 0 */
  /* tuning */
  float mass;             /* +0x970 */
  float front_grip;       /* +0x74c = FrontGripFactor * 9.8 (folded) */
  float rear_grip;        /* +0x750 = RearGripFactor * 9.8 (folded) */
  float drift_trigger_factor; /* +0x6fc */
  float drift_trigger_time;   /* +0x708 */
  float drift_slip_factor;    /* +0x714 */
  float drift_lean_factor;    /* +0x72c */
  float steer_lean_factor;    /* +0x730 */
  float corner_draw_factor;   /* +0x740 */
  float steer_constraint;     /* +0x6f0 */
  float steer_factor;         /* +0xb38 */
  /* mode-0 surface record table at this + mode*0x58 + 0xc98, runtime data
     (0xa39dd8: lea edx,[ecx+eax+0xc98] with eax = mode*0x58):
       +0x30 = front grip add (mode-0: +0xcc8), +0x34 = rear grip add
       (+0xccc), +0x38 = drift slip mul (+0xcd0),
       +0x00 = speed divisor (surface 1/2 blend), +0x1c = auto-slip gate.
     Defaults not yet captured from a live native run (P1 oracle item). */
  float rec_front_add;   /* +0xc98 + 0x30 (mode-0: +0xcc8) */
  float rec_rear_add;    /* +0xc98 + 0x34 (mode-0: +0xccc) */
  float rec_drift_mul;   /* +0xc98 + 0x38 (mode-0: +0xcd0) */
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

  /* ---- ABI v2: 0xA35D60 drift gauge (appended at offset 200) ----
   *
   * The gauge kernel reuses the v1 inputs v_forward (+0xa5c), v_lateral
   * (+0xa60), dt and drift_event (+0xa9c). The fields below are either new
   * native-object reads or diagnostics. `+0xaa0` is the elapsed drift time in
   * seconds, not a capacity; `+0xaac` is the current gauge accumulator.
   * `+0x734` is DriftMaxGauge. `+0x6bc` is the drift-entry 6000.0 snapshot and
   * `+0xb44` its traction multiplier; 0xA35D60 does not read either field.
   */
  float gauge_mode_1cc;   /* arg2 byte, native this+0x1cc in {2,3} -> 1;
                             nonzero doubles (vLat*dt)*vLat (0x14ebdc6) */
  float gauge_flag_188;   /* this+0x188 gate byte; semantics inferred */
  float gauge_state_e00;  /* getter(this+0xe00) == 0 gate; semantics inferred */
  float drift_max_gauge;  /* getter(this+0x734); <= 1.0 -> gauge = 1.0 */
  float gauge_elapsed;    /* +0xaa0, drift elapsed seconds (not capacity) */
  float gauge;            /* +0xaac, current gauge units (native has no clamp) */
  float per_drift_cap_6bc;/* +0x6bc, evidence only; not read by 0xA35D60 */
  float drift_cap_b44;    /* +0xb44, evidence only; not read by 0xA35D60 */
  float gauge_charge;     /* output: charge added this step; 0 when gated */
  int   gauge_branch;     /* output: 0 gated, 1 3.0*, 2 1.5*, 3 dt/(2T), 4 maxg<=1 */
  int   gauge_status;     /* output: 0 ran, 1 gated by a native precondition */
} gf3044_state;

#endif /* GF3044_ABI_H */
