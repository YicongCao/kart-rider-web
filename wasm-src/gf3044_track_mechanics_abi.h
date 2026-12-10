/*
 * gf3044_track_mechanics_abi.h - flat ABI for the GF3044 boosterZone /
 * boosterJumpZone / boosterDelivery / rail speed-multiplier state machine.
 *
 * Source of truth:
 *   - dump: /private/tmp/gf3044_dump.bin (SHA 7aa1c9d9..6e895f)
 *   - notes: /private/tmp/gf3044-wasm-expansion/notes-boost-rail.md
 *   - native 0x952040: stroke attributes J/B/D set state 0xe/0xd/0xf,
 *     timer +0x65c = 1500/3000 ms and multiplier +0x628 = 1.5/2.0;
 *     rail attribute sets +0x628 = 2.0.
 *
 * Only the statically confirmed speed/state path is implemented. The native
 * jump vertical launch, rail min/max velocity/accel/resist/gravity fields and
 * the player-kart (GoPlayKart) equivalent state machine are not in the
 * static image; status bits keep them explicitly unresolved.
 */
#ifndef GF3044_TRACK_MECHANICS_ABI_H
#define GF3044_TRACK_MECHANICS_ABI_H

#define GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED 0x1
#define GF3044_MECH_STATUS_RAIL_FIELDS_UNRESOLVED 0x2
#define GF3044_MECH_STATUS_PLAYER_PATH_UNVERIFIED 0x4

#define GF3044_MECH_EVENT_BOOST_ZONE 0x1
#define GF3044_MECH_EVENT_JUMP_ZONE 0x2
#define GF3044_MECH_EVENT_DELIVERY 0x4
#define GF3044_MECH_EVENT_RAIL 0x8
#define GF3044_MECH_EVENT_TIMER_EXPIRED 0x10

#define GF3044_MECH_STATE_NONE 0x0
#define GF3044_MECH_STATE_BOOST_ZONE 0xd
#define GF3044_MECH_STATE_JUMP_ZONE 0xe
#define GF3044_MECH_STATE_DELIVERY 0xf

#define GF3044_MECH_BOOST_MULT 1.5f
#define GF3044_MECH_JUMP_MULT 1.5f
#define GF3044_MECH_DELIVERY_MULT 2.0f
#define GF3044_MECH_RAIL_MULT 2.0f
#define GF3044_MECH_BOOST_MS 1500.0f
#define GF3044_MECH_JUMP_MS 1500.0f
#define GF3044_MECH_DELIVERY_MS 3000.0f

typedef struct gf3044_track_mechanics_state {
  float dt;                  /* substep seconds */
  int now_ms;                /* host clock for diagnostics */
  int stroke_j;              /* stroke property "J" present */
  int stroke_b;              /* stroke property "B" present */
  int stroke_d;              /* stroke property "D" present */
  int stroke_index;          /* 0x51fa20(): native gates 5 / >=5 */
  int stroke_flag_ok;        /* 0x5376e0 flag table for "B" */
  int rail;                  /* current stroke has the "rail" attribute */
  int rail_direction_ok;     /* 0xA3E680 direction dot >= 0 */

  int state_byte;            /* in/out: native kart +0x1b0 effect byte */
  float timer_ms;            /* in/out: native +0x65c */
  float multiplier;          /* in/out: native +0x628 */
  int rail_active;           /* in/out: latched rail contact */

  float speed;               /* input speed entering the substep */
  float effective_speed;     /* output: speed * multiplier */
  float distance;            /* output: effective_speed * dt */
  int event;                 /* GF3044_MECH_EVENT_* bits */
  int timer_expired;         /* output */
  int status;                /* GF3044_MECH_STATUS_* bits */
} gf3044_track_mechanics_state;

typedef struct gf3044_direction_jump_result {
  float x;
  float y;
  float z;
  float cooldown;
} gf3044_direction_jump_result;

_Static_assert(sizeof(gf3044_direction_jump_result) == 16, "DJ result ABI");

#endif /* GF3044_TRACK_MECHANICS_ABI_H */
