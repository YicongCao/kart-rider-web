/*
 * gf3044_collision_abi.h - flat f32 ABI for the GF3044 0xA3C250 /
 * 0xA3CF80 wall collision response kernel and the 0x968AA0 / 0x996930
 * scene pick primitives.
 *
 * Source of truth:
 *   - dump: /private/tmp/gf3044_dump.bin
 *     SHA-256 7aa1c9d9ba6ae63c77944b0eb7be68635825d3fe61b7e0aebfecd6c6fb6e895f
 *   - Ghidra: /private/tmp/gf3044-wasm-expansion/out/a3c250.c
 *             /private/tmp/gf3044-wasm-expansion/out/a3cf80.c
 *   - notes:  /private/tmp/gf3044-wasm-expansion/notes-collision.md
 *
 * The scene container, event/audio calls and time source are ABI seams. The
 * caller supplies candidate triangles through a flat record array; the pick
 * kernel owns the OBB transform, AABB-vs-triangle SAT and first-hit loop.
 *
 * Every field is four bytes. Layout order must match
 * experiments/gf3044-collision/layout.mjs.
 */
#ifndef GF3044_COLLISION_ABI_H
#define GF3044_COLLISION_ABI_H

#define GF3044_COLLISION_STATUS_OK 0
/*
 * 0xA35D60's MaxVelLoss/MinVelBound/MinVelLoss/CooldownTime consumers live
 * in the protected VM body. The known charging formula is implemented, but
 * no velocity loss is fabricated. Callers must keep native speed-loss
 * handling disabled while this bit is set.
 */
#define GF3044_COLLISION_STATUS_GAUGE_VM_VELOCITY_LOSS_UNRESOLVED 0x1

typedef struct gf3044_collision_state {
  float dt;                         /* substep seconds (native param_2) */

  /*
   * Native kart +0xc0..c8, in/out: the world velocity vector. A34B40 adds
   * the +0xb10 acceleration/dt vector into these three floats; +0x90 is the
   * position used as the 0x968AA0 ray origin and is not touched here. The
   * legacy `pos_*` names are kept so existing fixtures stay readable; the
   * on-disk component order is x, y, z with +0xc4 as world up.
   */
  float pos_x;
  float pos_y;
  float pos_z;

  /* kart +0xcc/+0xd0, in/out */
  float vel_cc;
  float vel_d0;

  /* candidate scene triangle, supplied by the TS collision mesh */
  float tri0_x, tri0_y, tri0_z;
  float tri1_x, tri1_y, tri1_z;
  float tri2_x, tri2_y, tri2_z;
  float normal_x, normal_y, normal_z;
  float centroid_x, centroid_y, centroid_z;

  /* kart +0xa44 reference, +0xa38 right axis, +0xa50 forward direction */
  float a44_x, a44_y, a44_z;
  float a38_x, a38_y, a38_z;
  float a50_x, a50_y, a50_z;

  /* candidate_hit = pick found the supplied triangle; forced_deep = +0xdb0 */
  int candidate_hit;
  int forced_deep;
  int out_enabled;                  /* native param_4 != null */
  int suppress_event;               /* kart +0x5d0 byte */

  /* constants, exposed for explicit native parity/diagnostics */
  float wall_threshold;             /* param_3, 0x102acc4 = 0.65f */
  float push_scale;                 /* 0xffb124 = 0.7f */
  float tangent_damp;               /* 0xffe790 = 0.1f */

  /* deep-wall outputs */
  float penetration;                /* kart +0xaec = |ncomp| (0x660720) */
  int collision;                    /* native return flag */
  int deep_wall;
  int shallow_wall;

  /* shallow-wall event, mirroring param_4 */
  int out_flag;
  float out_depth;
  float time_ms;                    /* shim for vtable time source 0x1197208 */
  float event_cooldown_ms;          /* kart +0xdcc, in/out */
  int wall_count;                   /* kart +0xdd0, in/out */

  /* wallCollGauge impact scaling, 0xA3C250:0xA3C6B9..0xA3C77D */
  int gauge_gate;                   /* 51d1d0(kart+0x438+0xf4) result */
  float gauge_scale;                /* kart +0x824 */
  float gauge;                      /* kart +0xaac, in/out */
  float gauge_balance;              /* kart +0xaa0, in/out */
  int wall_contact_flag;            /* kart +0xa9c, in/out */
  int gauge_active;                 /* kart +0xe50 */
  int miniboost_latch;              /* kart +0xadc, cleared when scale == 0 */
  int gauge_event;

  /*
   * Low-speed wall assist, 0xA3C8D6..0xA3CC21. Native compares
   * len2(position) < 100 and requires throttle/steering at an exact stop.
   */
  float throttle;                   /* 67ddd0(kart+0xa00) */
  float steer_mag;                  /* kart +0xa20: +1, -1 or 0 */
  int steer_invert;                 /* kart +0xa2c byte */
  int assist_eligible;              /* kart +0x188 byte */
  int drift_input;                  /* kart +0xa74 byte */
  float yaw_steer;                  /* kart +0xd4, in/out */
  int assist_flag;                  /* kart +0xc74, out */
  float assist_strength;            /* kart +0xc78, out */
  float assist_position_threshold;  /* 0xfe7d80 = 100.0f */

  /*
   * 0xA35D60 known pre-VM charging path. charge_flag is A34B40's race-state
   * flag. The VM-only velocity loss remains unresolved.
   */
  int charge_flag;
  int charge_eligible;              /* kart +0x188 byte */
  int charge_disabled;              /* 51d1d0(kart+0xe00) */
  float balance_gate;               /* kart +0xa5c */
  float gauge_delta;                /* output of one charging step */

  int status;                       /* GF3044_COLLISION_STATUS_* bits */
} gf3044_collision_state;

/*
 * 0x996930 AABB-vs-triangle SAT. The AABB is centred on the origin with the
 * supplied half extents; the triangle is already in that local frame.
 */
typedef struct gf3044_tri_box_state {
  float half_x, half_y, half_z;
  float a_x, a_y, a_z;
  float b_x, b_y, b_z;
  float c_x, c_y, c_z;
  int intersects;
} gf3044_tri_box_state;

/*
 * Flat triangle record consumed by 0x968AA0. Field meaning mirrors the
 * native record: vertices, +0x28 normal, +0x40..0x4c payload and the
 * iterator item's +0x14..0x1c payload.
 */
typedef struct gf3044_pick_triangle {
  float a_x, a_y, a_z;
  float b_x, b_y, b_z;
  float c_x, c_y, c_z;
  float normal_x, normal_y, normal_z;
  float extra0_x, extra0_y, extra0_z, extra0_w;
  float item_x, item_y, item_z;
} gf3044_pick_triangle;

/*
 * 0x968AA0 first-hit pick. matrix is a row-major 3x3 applied to
 * (vertex - center); tris_ptr points at tri_count gf3044_pick_triangle
 * records in WASM memory. The native routine returns iteration order, not
 * nearest distance, so the kernel also returns the first intersecting index.
 */
typedef struct gf3044_pick_state {
  float center_x, center_y, center_z;
  float m0, m1, m2, m3, m4, m5, m6, m7, m8;
  float half_x, half_y, half_z;
  int tris_ptr;
  int tri_count;
  int out_index;
  int out_hit;
  float out_normal_x, out_normal_y, out_normal_z;
  float out_centroid_x, out_centroid_y, out_centroid_z;
  float out_extra0_x, out_extra0_y, out_extra0_z, out_extra0_w;
  float out_item_x, out_item_y, out_item_z;
} gf3044_pick_state;

#endif /* GF3044_COLLISION_ABI_H */
