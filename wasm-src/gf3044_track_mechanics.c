/*
 * GF3044 boosterZone / boosterJumpZone / boosterDelivery / rail speed and
 * state transitions.
 *
 * Transcribed from 0x952040 (GoBasicAiKart update) and 0xA3E680 (rail
 * attachment). Only the statically confirmed fields are implemented:
 *
 *   J stroke, 0x51fa20() >= 5 -> state 0xe, +0x65c = 1500 ms, +0x628 = 1.5
 *   B stroke, flag table ok, 0x51fa20() == 5
 *                              -> state 0xd, +0x65c = 1500 ms, +0x628 = 1.5
 *   D stroke                   -> state 0xf, +0x65c = 3000 ms, +0x628 = 2.0
 *   "rail" attribute           -> +0x628 = 2.0 while attached
 *   timer expiry               -> +0x65c = 0, +0x628 = 1.0, state 0
 *
 * The native jump vertical launch, rail minVelocity/maxVelocity/accelFactor/
 * resistFactor/gravityFactor consumers and the player-kart equivalent state
 * machine are not statically visible. They are reported through status bits
 * and never guessed here.
 */
#include "gf3044_track_mechanics_abi.h"

static float gf_clamp_dt(float dt) {
  if (!(dt > 0.0f)) return 0.0f;
  if (dt > 0.25f) return 0.25f;
  return dt;
}

static void gf_set_effect(gf3044_track_mechanics_state *s, int state,
                          float timer_ms, float multiplier) {
  s->state_byte = state;
  s->timer_ms = timer_ms;
  s->multiplier = multiplier;
}

__attribute__((export_name("gf3044TrackMechanicsStateSize")))
int gf3044_track_mechanics_state_size(void) {
  return (int)sizeof(gf3044_track_mechanics_state);
}

__attribute__((export_name("gf3044TrackMechanicsStep")))
int gf3044_track_mechanics_step(gf3044_track_mechanics_state *s) {
  s->event = 0;
  s->timer_expired = 0;
  s->status = GF3044_MECH_STATUS_JUMP_VERTICAL_UNRESOLVED |
              GF3044_MECH_STATUS_RAIL_FIELDS_UNRESOLVED |
              GF3044_MECH_STATUS_PLAYER_PATH_UNVERIFIED;

  if (!(s->multiplier > 0.0f)) s->multiplier = 1.0f;
  if (!(s->timer_ms > 0.0f)) s->timer_ms = 0.0f;

  float dt = gf_clamp_dt(s->dt);
  float elapsed_ms = dt * 1000.0f;
  int timer_refreshed = 0;

  /* 0x952040 stroke dispatch. The native checks are sequential and skip an
     already-active state byte, so holding a stroke does not refresh its timer
     or re-emit the event every frame. Last matching attribute wins. */
  if (s->state_byte != GF3044_MECH_STATE_JUMP_ZONE &&
      s->stroke_j && s->stroke_index >= 5) {
    gf_set_effect(s, GF3044_MECH_STATE_JUMP_ZONE,
                  GF3044_MECH_JUMP_MS, GF3044_MECH_JUMP_MULT);
    s->event |= GF3044_MECH_EVENT_JUMP_ZONE;
    timer_refreshed = 1;
  }
  if (s->state_byte != GF3044_MECH_STATE_BOOST_ZONE &&
      s->stroke_b && s->stroke_flag_ok && s->stroke_index == 5) {
    gf_set_effect(s, GF3044_MECH_STATE_BOOST_ZONE,
                  GF3044_MECH_BOOST_MS, GF3044_MECH_BOOST_MULT);
    s->event |= GF3044_MECH_EVENT_BOOST_ZONE;
    timer_refreshed = 1;
  }
  if (s->state_byte != GF3044_MECH_STATE_DELIVERY && s->stroke_d) {
    gf_set_effect(s, GF3044_MECH_STATE_DELIVERY,
                  GF3044_MECH_DELIVERY_MS, GF3044_MECH_DELIVERY_MULT);
    s->event |= GF3044_MECH_EVENT_DELIVERY;
    timer_refreshed = 1;
  }

  /* 0x9525C6: the current surface's "rail" attribute is checked after the
     stroke dispatch and overwrites +0x628 with 2.0x. This is also the order
     used by GoBasicAiKart; a simultaneous J/B/D event keeps its state byte
     but not its 1.5x/2.0x stroke multiplier. */
  int rail_attached = s->rail && s->rail_direction_ok;
  if (rail_attached) {
    if (!s->rail_active) s->event |= GF3044_MECH_EVENT_RAIL;
    s->multiplier = GF3044_MECH_RAIL_MULT;
    s->rail_active = 1;
  } else {
    if (s->rail_active) {
      s->rail_active = 0;
      if (!(s->timer_ms > 0.0f)) s->multiplier = 1.0f;
    } else if (!(s->timer_ms > 0.0f) && s->multiplier != 1.0f) {
      s->multiplier = 1.0f;
    }
  }

  /* Native +0x65c is an absolute deadline. The ABI stores the remaining
     duration, so advance it after the stroke and rail checks. A stroke that
     fires on this frame therefore refreshes the timer before it can expire. */
  if (s->timer_ms > 0.0f && !timer_refreshed) {
    s->timer_ms = s->timer_ms - elapsed_ms;
    if (!(s->timer_ms > 0.0f)) {
      s->timer_ms = 0.0f;
      s->multiplier = 1.0f;
      s->state_byte = GF3044_MECH_STATE_NONE;
      s->event |= GF3044_MECH_EVENT_TIMER_EXPIRED;
      s->timer_expired = 1;
    }
  }

  /* 0x952040 integrates distance with the +0x628 multiplier. */
  s->effective_speed = s->speed * s->multiplier;
  s->distance = s->effective_speed * dt;
  return s->event;
}

__attribute__((export_name("gf3044DirectionJumpCooldown")))
float gf3044_direction_jump_cooldown(float remaining, float dt) {
  return dt > remaining ? 0.0f : remaining - dt;
}

__attribute__((export_name("gf3044DirectionJumpAssign")))
void gf3044_direction_jump_assign(gf3044_direction_jump_result *out,
                                  float native_x, float native_y,
                                  float native_z, int scale_flag) {
  float scale = scale_flag ? 1.2f : 1.0f;
  out->x = native_x * scale;
  out->y = native_z * scale;
  out->z = -(native_y * scale);
  out->cooldown = 0.3f;
}
