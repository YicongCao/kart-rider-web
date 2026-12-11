/*
 * gf3044_core_shared_abi.h — canonical state shared by the three validated
 * GF3044 kernels:
 *
 *   0xA387C0  longitudinal drivetrain
 *   0xA39040  lateral / surface force
 *   0xA35D60  drift gauge
 *
 * The canonical struct is a union of the fields the three existing C/ABI
 * implementations consume, with the native-object aliases collapsed onto one
 * owner:
 *
 *   +0xa74  drift_input          (A387C0 a74, A39040 drift_input)
 *   +0xa7c  slip_state           (A387C0 st_a7c, A39040 slip_state)
 *   +0x5fc  acc_x/y/z            (A387C0 acc_*, A39040 acc5fc_*)
 *   +0x6bc  field_6bc            (A387C0 g_6bc, gauge per_drift_cap_6bc)
 *   +0xb44  field_b44            (A387C0 g_b44, gauge drift_cap_b44)
 *   +0xe00  phase_e00            (A387C0 st_e00, A39040 e00_phase,
 *                                 A35D60 gauge_state_e00 getter)
 *
 * Units follow the existing ABI headers: seconds, m/s, radians, radians/s,
 * kg, newtons, N*m, degrees, and native gauge units. Every field is 4 bytes;
 * the struct intentionally has no padding or pointers.
 *
 * Evidence levels:
 *   asm       direct instruction/decompile evidence in the GF3044 dump
 *   inferred  semantic role inferred from readers/writers, not state-traced
 *
 * Nothing in this header is a claim that the production TS object is already
 * this canonical object. The experiment module is the vertical slice.
 */
#ifndef GF3044_CORE_SHARED_ABI_H
#define GF3044_CORE_SHARED_ABI_H

#define GF3044_CORE_ABI_VERSION 1

/* Fixed linear-memory reservation. The module starts at three pages
   (0x30000); the clang shadow stack starts at 0x10000 and grows down, so the
   canonical storage is above it. No data segment is emitted by the build. */
#define GF3044_CORE_STATE_BASE 0x00020000
#define GF3044_CORE_STORAGE_BYTES 0x1000

typedef struct gf3044_core_state {
  /* ---- host-owned per-substep inputs and vehicle pose/speeds ---- */
  float dt;                  /* s, native substep dt */
  float throttle;            /* 0..1, native +0xa04 component */
  float brake;               /* 0..1, native +0xa10 component */
  float v_forward;           /* m/s, +0xa5c */
  float v_lateral;           /* m/s, +0xa60 */
  float speed_world;         /* m/s, +0xa70 */
  float yaw_rate;            /* rad/s, +0xd4 */
  float mass;                /* kg, +0x970 */
  float surface_mode;        /* 0/1/2, +0x1d0 */
  float steer_mag;           /* 0..1, +0xa20 */
  float steer_sign;          /* +1/-1, +0xa2c */
  float max_steer_deg;       /* deg, +0x6ec */
  float time_now;            /* ms, stubbed vtable time source */
  float drift_input;         /* 0/1, +0xa74 */
  float trigger;             /* 0/1, +0xa88 */
  float trigger_timer;       /* s, +0xa8c */
  float linger;              /* s, +0xa78 */
  float slip_force_640;      /* native force value, +0x640 */
  float slip_state;          /* 0/1, +0xa7c */

  /* ---- A39040 tuning and surface record rows ---- */
  float front_grip;          /* folded FrontGripFactor*9.8, +0x74c */
  float rear_grip;           /* folded RearGripFactor*9.8, +0x750 */
  float drift_trigger_factor;/* +0x6fc */
  float drift_trigger_time;  /* s, +0x708 */
  float drift_slip_factor;   /* +0x714 */
  float drift_lean_factor;   /* +0x72c */
  float steer_lean_factor;   /* +0x730 */
  float corner_draw_factor;  /* +0x740 */
  float steer_constraint;    /* +0x6f0 */
  float steer_factor;        /* +0xb38 */
  float rec_div0, rec_div1, rec_div2;
  float rec_blend_mul0, rec_blend_mul1, rec_blend_mul2;
  float rec_autoslip_gate0, rec_autoslip_gate1, rec_autoslip_gate2;
  float rec_drift_div0, rec_drift_div1, rec_drift_div2;
  float rec_front_add0, rec_front_add1, rec_front_add2;
  float rec_rear_add0, rec_rear_add1, rec_rear_add2;
  float rec_drift_mul0, rec_drift_mul1, rec_drift_mul2;
  float rec_linger_front_add0, rec_linger_front_add1, rec_linger_front_add2;
  float rec_linger_rear_add0, rec_linger_rear_add1, rec_linger_rear_add2;
  float rec_linger_drift_mul0, rec_linger_drift_mul1, rec_linger_drift_mul2;
  float rec_drift_steer_scale0, rec_drift_steer_scale1, rec_drift_steer_scale2;
  float rec_linger_steer_scale0, rec_linger_steer_scale1, rec_linger_steer_scale2;

  /* ---- A387C0-only geometry, tuning, phase gates and state ---- */
  float v_144;               /* m/s, +0x144 launch compare */
  float b0c;                 /* +0xb0c slope gate */
  float coef_6f4;            /* N, aligned brake coefficient */
  float coef_6f8;            /* N, slipping brake coefficient */
  float timer_a00;           /* s, +0xa00 reverse/brake timer (in/out) */
  float a38_x, a38_y, a38_z; /* +0xa38 right axis */
  float c9c8_x, c9c8_y, c9c8_z; /* +0x9c8 ground normal */
  float a50_x, a50_y, a50_z; /* +0xa50 body-forward axis */
  float a44_x, a44_y, a44_z; /* +0xa44 Gram-Schmidt reference */
  float c0_x, c0_y, c0_z;    /* +0xc0 contact normal (in/out) */
  float g_80c;               /* +0x80c speed-limit row 0 */
  float g_818;               /* +0x818 speed-limit row 1 */
  float g_7dc;               /* +0x7dc mode-chain scalar */
  float g_7e8;               /* +0x7e8 phase scalar */
  float g_670;               /* +0x670 phase-2 scalar */
  float g_658;               /* +0x658 launch scalar */
  float g_880;               /* +0x880 phase-10 scalar */
  float g_8bc;               /* +0x8bc launch boost scalar */
  float g_920;               /* +0x920 launch compare value */
  float g_720;               /* +0x720 slip scalar */
  float g_6c8;               /* +0x6c8 brake multiplier */
  int st_1c0;                /* +0x1c0 phase gate A */
  int st_580;                /* +0x580 phase gate B */
  int st_1a8;                /* +0x1a8 phase 1..11 */
  int st_938;                /* +0x938 mode selector */
  int b_614;                 /* +0x614 surface-change latch */
  int b_6b8;                 /* +0x6b8 game-mode latch */
  int b_5a4;                 /* +0x5a4 launch-boost latch */
  int b_1c;                  /* +0xb1c early-exit guard */
  int e70;                   /* +0xe70 launch multiplier enable */
  int x64_mode;              /* *(*(+0x64)+0x27c) driving mode */
  int drivetrain_branch;     /* diagnostic branch id */
  int drivetrain_status;     /* 0 ok, -1 unsupported */

  /* ---- canonical native-object fields shared by two/three kernels ---- */
  float field_6bc;           /* +0x6bc; asm read by A387C0 and documented
                                as the drift-entry 6000 snapshot. The exact
                                unit/role bridge is asm-read + inferred. */
  float field_b44;           /* +0xb44; A387C0 traction multiplier */
  int phase_e00;             /* +0xe00 phase byte; semantics inferred */
  float drift_event;         /* +0xa9c; A39040 writes, A35D60 reads */
  float acc_x, acc_y, acc_z; /* +0x5fc world force accumulator */

  /* ---- A39040/A35D60 state and outputs ---- */
  float flag_6b9;            /* +0x6b9 */
  float miniboost_latch;     /* +0xadc */
  float miniboost_window;    /* s, +0xad0 */
  float drift_cnt;           /* +0x5b0 */
  float drift_cnt_rate;      /* +0x5b8 */
  int drift_cnt_limit;       /* +0x5a8 */
  float steer;               /* +0xa24 attenuated steer */
  float steer_prev;          /* +0xa28 */
  float time_prev_drift;     /* +0x5b4 shim (ms) */
  float front_force;         /* N */
  float rear_force;          /* N */
  float lateral_force;       /* N */
  float yaw_torque;          /* N*m */
  float roll_torque;         /* N*m */
  float corner_draw;         /* N */
  float drift_intensity;     /* +0x5bc */
  int lateral_status;        /* 0 ok, -1 unsupported surface */
  int drift_event_fired;     /* stubbed native event counter */
  float blend_a30;           /* +0xa30 */
  float blend_a34;           /* +0xa34 */
  float c634;                /* +0x634 */
  float c638;                /* +0x638 */
  float b63c;                /* +0x63c auto-slip gate */
  float timer_ac4;           /* s, +0xac4 */
  float gauge_mode_1cc;      /* caller mode flag: +0x1cc in {2,3} -> 1 */
  float gauge_flag_188;      /* +0x188 gate; semantics inferred */
  float drift_max_gauge;     /* +0x734 */
  float gauge_elapsed;       /* s, +0xaa0 */
  float gauge;               /* +0xaac */
  float gauge_charge;        /* output: charge added this step */
  int gauge_branch;          /* 0 gated, 1 3x, 2 1.5x, 3 reciprocal, 4 maxg */
  int gauge_status;          /* 0 ran, 1 gated */
} gf3044_core_state;

#endif /* GF3044_CORE_SHARED_ABI_H */
