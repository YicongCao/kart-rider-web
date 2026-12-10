/*
 * GF3044 wall collision response kernel.
 *
 * Transcribed from 0xA3C250, with 0xA3CF80's extra multi-body pass left to
 * the TS caller (the response math and thresholds are identical). The scene
 * pick 0x968AA0 and the event/audio chain are stubbed at the ABI boundary:
 * the caller provides the candidate triangle, its centroid and plane normal.
 *
 * Native 0xA3C250 consumes pick result +0xc, which 0x968AA0 copies from
 * triangle record +0x28. The response math needs a plane normal, so the flat
 * ABI names this input `normal_*`; the separately reported centroid is kept
 * for trace/probe parity and is not part of the response equations.
 *
 * Implemented:
 *   0xA3C3B3..0xA3C5D9  centroid-side test, deep-wall push and tangent damping
 *   0xA3C5DE..0xA3C77D  shallow-wall event/count and gauge scaling
 *   0xA3C8D6..0xA3CC21  low-speed wall assist (+0xd4/+0xc74/+0xc78)
 *   0xA35D60            known gauge charging branches (pre-VM residue)
 *
 * Deliberately not implemented:
 *   0xA3CF80             second body/field group; TS invokes the same kernel
 *   0xA35D60 VM body     wallCollGaugeCooldownTime/MaxVelLoss/MinVelBound/
 *                       MinVelLoss speed loss. Static evidence is absent.
 *   0xA3CC21..0xA3CF29   post-assist rider-core steering tail. This is not
 *                       part of the wall response test slice yet.
 */
#include "gf3044_collision_abi.h"

typedef struct {
  float x;
  float y;
  float z;
} gf_v3;

static float gf_dot(const gf_v3 *a, const gf_v3 *b) {
  float x = a->x * b->x;
  float y = a->y * b->y;
  x = x + y;
  float z = a->z * b->z;
  return x + z;
}

static gf_v3 gf_scale(const gf_v3 *v, float s) {
  gf_v3 out;
  out.x = v->x * s;
  out.y = v->y * s;
  out.z = v->z * s;
  return out;
}

static gf_v3 gf_add(const gf_v3 *a, const gf_v3 *b) {
  gf_v3 out;
  out.x = a->x + b->x;
  out.y = a->y + b->y;
  out.z = a->z + b->z;
  return out;
}

static gf_v3 gf_sub(const gf_v3 *a, const gf_v3 *b) {
  gf_v3 out;
  out.x = a->x - b->x;
  out.y = a->y - b->y;
  out.z = a->z - b->z;
  return out;
}

static gf_v3 gf_neg(const gf_v3 *v) {
  gf_v3 out;
  out.x = -v->x;
  out.y = -v->y;
  out.z = -v->z;
  return out;
}

static gf_v3 gf_cross(const gf_v3 *a, const gf_v3 *b) {
  gf_v3 out;
  float x0 = a->y * b->z;
  float x1 = a->z * b->y;
  out.x = x0 - x1;
  x0 = a->z * b->x;
  x1 = a->x * b->z;
  out.y = x0 - x1;
  x0 = a->x * b->y;
  x1 = a->y * b->x;
  out.z = x0 - x1;
  return out;
}

static float gf_abs(float x) {
  return __builtin_fabsf(x);
}

static float gf_length(const gf_v3 *v) {
  return (float)__builtin_sqrt((double)gf_dot(v, v));
}

static float gf_min(float a, float b) {
  return b < a ? b : a;
}

__attribute__((export_name("gf3044CollisionStateSize")))
int gf3044_collision_state_size(void) {
  return (int)sizeof(gf3044_collision_state);
}

/*
 * Pure 0xA3C250 collision response for one candidate triangle. The caller
 * must invoke this for 0xA3C250 and again with the second field group for
 * 0xA3CF80, matching the two calls in 0xA34B40.
 */
__attribute__((export_name("gf3044A3C250Collision")))
int gf3044_a3c250_collision(gf3044_collision_state *s) {
  gf_v3 pos = {s->pos_x, s->pos_y, s->pos_z};
  gf_v3 plane_normal = {s->normal_x, s->normal_y, s->normal_z};
  gf_v3 a44 = {s->a44_x, s->a44_y, s->a44_z};
  gf_v3 a38 = {s->a38_x, s->a38_y, s->a38_z};
  gf_v3 a50 = {s->a50_x, s->a50_y, s->a50_z};
  gf_v3 ncomp;
  gf_v3 proj;
  gf_v3 tmp;

  s->collision = 0;
  s->deep_wall = 0;
  s->shallow_wall = 0;
  s->penetration = 0.0f;
  s->out_flag = 0;
  s->out_depth = 0.0f;
  s->gauge_event = 0;
  s->status = GF3044_COLLISION_STATUS_GAUGE_VM_VELOCITY_LOSS_UNRESOLVED;

  if (!s->candidate_hit) return 0;

  /* 0xA3C3B3: the picker reports a triangle; reject it on the outside. */
  if (!(gf_dot(&pos, &plane_normal) < 0.0f)) return 0;

  s->collision = 1;

  /* 0xA3C3F4..0xA3C437: penetration vector in the plane-normal direction. */
  float d = gf_dot(&pos, &plane_normal);
  ncomp = gf_scale(&plane_normal, d);
  proj = gf_sub(&pos, &ncomp);

  if (plane_normal.z > s->wall_threshold || s->forced_deep) {
    /* 0xA3C45F..0xA3C5D9: deep-wall push and tangent velocity damping. */
    float approach = gf_abs(gf_dot(&a50, &plane_normal)) * s->push_scale;
    tmp = gf_scale(&ncomp, -approach);
    pos = gf_add(&proj, &tmp);
    s->penetration = gf_length(&ncomp);

    tmp = gf_cross(&plane_normal, &a44);
    s->vel_cc = s->vel_cc - gf_dot(&tmp, &a38) * s->tangent_damp;

    gf_v3 neg_a50 = gf_neg(&a50);
    tmp = gf_cross(&plane_normal, &a44);
    s->vel_d0 = s->vel_d0 - gf_dot(&tmp, &neg_a50) * s->tangent_damp;

    s->deep_wall = 1;
    s->status = GF3044_COLLISION_STATUS_GAUGE_VM_VELOCITY_LOSS_UNRESOLVED;
    s->pos_x = pos.x;
    s->pos_y = pos.y;
    s->pos_z = pos.z;
    return 1;
  }

  /* 0xA3C5DE..0xA3C6B6: shallow wall/curb event. */
  s->shallow_wall = 1;
  float cooldown_delta = s->time_ms - s->event_cooldown_ms;
  if (s->out_enabled && !s->suppress_event &&
      (cooldown_delta > 2000.0f || s->event_cooldown_ms == -1.0f)) {
    s->out_flag = 1;
    s->wall_count += 1;
    s->event_cooldown_ms = s->time_ms;
  } else if (s->out_enabled) {
    s->out_flag = 1;
  }
  s->out_depth = gf_length(&ncomp);

  /* 0xA3C6B9..0xA3C77D: scale wallCollGauge by +0x824. */
  if (s->gauge_gate) {
    float scale = s->gauge_scale;
    if (scale == 0.0f) {
      s->miniboost_latch = 0;
      s->wall_contact_flag = 0;
      s->gauge_balance = 0.0f;
    } else {
      s->gauge_active = s->gauge > 0.0f;
    }
    s->gauge = s->gauge * scale;
    s->gauge_event = 1;
  }

  /*
   * 0xA3C8D6..0xA3CC21: low-speed wall assist. The native code compares
   * len2(position) with 100.0f and only fires with steer magnitude exactly
   * +/-1. The steering term (+0xd4) is reproduced; the later rider-core
   * position/velocity tail is intentionally outside this first slice.
   */
  float pos_len2 = gf_dot(&pos, &pos);
  if (pos_len2 < s->assist_position_threshold &&
      !s->drift_input && s->assist_eligible) {
    float side = 0.0f;
    float steer_dir = 0.0f;
    if (s->throttle == 1.0f) {
      if (s->steer_mag == 1.0f) {
        side = s->steer_invert ? -1.0f : 1.0f;
        steer_dir = 1.0f;
      } else if (s->steer_mag == -1.0f) {
        side = s->steer_invert ? 1.0f : -1.0f;
        steer_dir = -1.0f;
      }
    }

    if (side != 0.0f) {
      float clen2 = gf_dot(&plane_normal, &plane_normal);
      if (clen2 == 0.0f) clen2 = 1.0f;
      gf_v3 cn = gf_scale(&plane_normal, 1.0f / clen2);

      float alen2 = gf_dot(&a50, &a50);
      if (alen2 == 0.0f) alen2 = 1.0f;
      gf_v3 neg_a50 = gf_neg(&a50);
      gf_v3 neg_an = gf_scale(&neg_a50, 1.0f / alen2);
      float d2 = gf_dot(&cn, &neg_an);

      tmp = gf_scale(&a38, steer_dir);
      float fwd = gf_dot(&cn, &tmp);
      float k;
      if (fwd >= 0.0f) {
        k = d2 * d2 * d2;
      } else {
        d2 = 2.0f - d2;
        k = d2 * 1.5f;
      }

      s->yaw_steer = (6.0f * k + 2.0f) * side + s->yaw_steer;
      s->assist_flag = 1;
      s->assist_strength = gf_min(1.0f, k) * 0.3f + 0.1f;
    }
  }

  s->pos_x = pos.x;
  s->pos_y = pos.y;
  s->pos_z = pos.z;
  return 1;
}

/*
 * 0xA35D60 known charging path. The VM body that consumes
 * wallCollGaugeCooldownTime/MaxVelLoss/MinVelBound/MinVelLoss is absent from
 * the static image; this function only performs the three visible branches
 * and never applies a speed loss.
 */
__attribute__((export_name("gf3044A35D60GaugeStep")))
int gf3044_a35d60_gauge_step(gf3044_collision_state *s) {
  s->gauge_delta = 0.0f;
  s->status |= GF3044_COLLISION_STATUS_GAUGE_VM_VELOCITY_LOSS_UNRESOLVED;

  if (!(s->charge_flag || s->charge_eligible)) return 0;
  if (s->charge_disabled) return 0;
  if (!s->wall_contact_flag) return 0;
  if (!(s->balance_gate >= 0.0f)) return 0;

  float a = s->gauge_balance;
  float delta;
  if (a < 0.2f) {
    delta = 3.0f * s->dt;
  } else if (a < 0.5f) {
    delta = 1.5f * s->dt;
  } else {
    delta = s->dt / (2.0f * a);
  }
  s->gauge = s->gauge + delta;
  s->gauge_delta = delta;
  return 1;
}
