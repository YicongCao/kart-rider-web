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

static float gf_max(float a, float b) {
  return a < b ? b : a;
}

__attribute__((export_name("gf3044CollisionStateSize")))
int gf3044_collision_state_size(void) {
  return (int)sizeof(gf3044_collision_state);
}

__attribute__((export_name("gf3044TriBoxStateSize")))
int gf3044_tri_box_state_size(void) {
  return (int)sizeof(gf3044_tri_box_state);
}

__attribute__((export_name("gf3044PickTriangleSize")))
int gf3044_pick_triangle_size(void) {
  return (int)sizeof(gf3044_pick_triangle);
}

__attribute__((export_name("gf3044PickStateSize")))
int gf3044_pick_state_size(void) {
  return (int)sizeof(gf3044_pick_state);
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
    /* 0xA3C45F..0xA3C5D9: normal-velocity reflection (0.7) and tangent
     * speed damping. A34B40 integrates +0xb10 into +0xc0 before this runs,
     * so this vector is velocity, not the +0x90 world position. */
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
  if (s->out_enabled) s->out_depth = gf_length(&ncomp);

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
   * 0xA3C8D6..0xA3CC21: low-speed wall assist. 0x69DDA0 is dot(v, v), so
   * the native compare is |velocity|^2 < 100.0f (speed below 10 m/s); it
   * only fires with steer magnitude exactly +/-1. The +0xd4/+0xc74/+0xc78
   * writes are reproduced; the later rider-core steering tail at 0xA3CC21
   * is outside this kernel.
   */
  float speed2 = gf_dot(&pos, &pos);
  if (speed2 < s->assist_position_threshold &&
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
      /* 0x6609D0 divides by 0x660720's length (sqrt), not by length². */
      float alen = gf_length(&a50);
      if (alen == 0.0f) alen = 1.0f;
      gf_v3 neg_a50 = gf_neg(&a50);
      gf_v3 neg_an;
      neg_an.x = neg_a50.x / alen;
      neg_an.y = neg_a50.y / alen;
      neg_an.z = neg_a50.z / alen;
      float d2 = gf_dot(&plane_normal, &neg_an);

      tmp = gf_scale(&a38, steer_dir);
      float fwd = gf_dot(&plane_normal, &tmp);
      float k;
      if (fwd >= 0.0f) {
        k = d2 * d2 * d2;
      } else {
        d2 = 2.0f - d2;
        k = gf_max(d2, 1.5f);
      }

      s->yaw_steer = (6.0f * k + 2.0f) * side + s->yaw_steer;
      s->assist_flag = 1;
      /* +0xc78 uses the pre-clamp d, not the +0xd4 gain k. */
      s->assist_strength = gf_max(d2, 1.0f) * 0.3f + 0.1f;
    }
  }

  s->pos_x = pos.x;
  s->pos_y = pos.y;
  s->pos_z = pos.z;
  return 1;
}

static int gf_edge_interval_ok(float s0, float s1, float radius) {
  float lo;
  float hi;
  if (s1 <= s0) {
    lo = s1;
    hi = s0;
  } else {
    lo = s0;
    hi = s1;
  }
  return !(radius < lo || hi < -radius);
}

/*
 * 0x996930: triangle vs origin-centred AABB. This is the nine-axis
 * separating-axis test from the native function, followed by 0x999840's
 * plane/box overlap check.
 */
static int gf_tri_box_intersects(const gf_v3 *half, const gf_v3 *a,
                                 const gf_v3 *b, const gf_v3 *c) {
  gf_v3 e0 = gf_sub(b, a);
  gf_v3 e1 = gf_sub(c, b);
  gf_v3 e2 = gf_sub(a, c);

  float ax = gf_abs(e0.x);
  float ay = gf_abs(e0.y);
  float az = gf_abs(e0.z);
  float s0 = e0.z * a->y - e0.y * a->z;
  float s1 = e0.z * c->y - e0.y * c->z;
  if (!gf_edge_interval_ok(s0, s1, az * half->y + ay * half->z)) return 0;
  s0 = -e0.z * a->x + e0.x * a->z;
  s1 = -e0.z * c->x + e0.x * c->z;
  if (!gf_edge_interval_ok(s0, s1, az * half->x + ax * half->z)) return 0;
  s0 = e0.y * a->x - e0.x * a->y;
  s1 = e0.y * c->x - e0.x * c->y;
  if (!gf_edge_interval_ok(s0, s1, ay * half->x + ax * half->y)) return 0;

  ax = gf_abs(e1.x);
  ay = gf_abs(e1.y);
  az = gf_abs(e1.z);
  s0 = e1.z * b->y - e1.y * b->z;
  s1 = e1.z * a->y - e1.y * a->z;
  if (!gf_edge_interval_ok(s0, s1, az * half->y + ay * half->z)) return 0;
  s0 = -e1.z * b->x + e1.x * b->z;
  s1 = -e1.z * a->x + e1.x * a->z;
  if (!gf_edge_interval_ok(s0, s1, az * half->x + ax * half->z)) return 0;
  s0 = e1.y * b->x - e1.x * b->y;
  s1 = e1.y * a->x - e1.x * a->y;
  if (!gf_edge_interval_ok(s0, s1, ay * half->x + ax * half->y)) return 0;

  ax = gf_abs(e2.x);
  ay = gf_abs(e2.y);
  az = gf_abs(e2.z);
  s0 = e2.z * c->y - e2.y * c->z;
  s1 = e2.z * b->y - e2.y * b->z;
  if (!gf_edge_interval_ok(s0, s1, az * half->y + ay * half->z)) return 0;
  s0 = -e2.z * c->x + e2.x * c->z;
  s1 = -e2.z * b->x + e2.x * b->z;
  if (!gf_edge_interval_ok(s0, s1, az * half->x + ax * half->z)) return 0;
  s0 = e2.y * c->x - e2.x * c->y;
  s1 = e2.y * b->x - e2.x * b->y;
  if (!gf_edge_interval_ok(s0, s1, ay * half->x + ax * half->y)) return 0;

  gf_v3 normal;
  normal.x = e0.y * e1.z - e0.z * e1.y;
  normal.y = e0.z * e1.x - e0.x * e1.z;
  normal.z = e0.x * e1.y - e0.y * e1.x;
  float d = gf_dot(&normal, a);
  d = -d;

  gf_v3 lo;
  gf_v3 hi;
  if (normal.x > 0.0f) {
    lo.x = -half->x;
    hi.x = half->x;
  } else {
    lo.x = half->x;
    hi.x = -half->x;
  }
  if (normal.y > 0.0f) {
    lo.y = -half->y;
    hi.y = half->y;
  } else {
    lo.y = half->y;
    hi.y = -half->y;
  }
  if (normal.z > 0.0f) {
    lo.z = -half->z;
    hi.z = half->z;
  } else {
    lo.z = half->z;
    hi.z = -half->z;
  }
  if (gf_dot(&normal, &lo) + d > 0.0f) return 0;
  if (gf_dot(&normal, &hi) + d < 0.0f) return 0;
  return 1;
}

__attribute__((export_name("gf3044TriBoxTest")))
int gf3044_tri_box_test(gf3044_tri_box_state *s) {
  gf_v3 half = {s->half_x, s->half_y, s->half_z};
  gf_v3 a = {s->a_x, s->a_y, s->a_z};
  gf_v3 b = {s->b_x, s->b_y, s->b_z};
  gf_v3 c = {s->c_x, s->c_y, s->c_z};
  s->intersects = gf_tri_box_intersects(&half, &a, &b, &c);
  return s->intersects;
}

static gf_v3 gf_mat3_mul(const gf3044_pick_state *s, const gf_v3 *v) {
  gf_v3 out;
  out.x = s->m0 * v->x + s->m1 * v->y + s->m2 * v->z;
  out.y = s->m3 * v->x + s->m4 * v->y + s->m5 * v->z;
  out.z = s->m6 * v->x + s->m7 * v->y + s->m8 * v->z;
  return out;
}

/*
 * 0x968AA0 first-hit traversal. Container iteration and object lifetime are
 * host responsibilities; the geometric transform and 0x996930 test are the
 * native body.
 */
__attribute__((export_name("gf3044PickFirst")))
int gf3044_pick_first(gf3044_pick_state *s) {
  s->out_hit = 0;
  s->out_index = -1;
  if (s->tri_count <= 0 || s->tris_ptr == 0) return 0;

  const gf3044_pick_triangle *tris =
    (const gf3044_pick_triangle *)(unsigned long)s->tris_ptr;
  gf_v3 center = {s->center_x, s->center_y, s->center_z};
  gf_v3 half = {s->half_x, s->half_y, s->half_z};

  for (int i = 0; i < s->tri_count; i++) {
    const gf3044_pick_triangle *tri = &tris[i];
    gf_v3 a = {tri->a_x, tri->a_y, tri->a_z};
    gf_v3 b = {tri->b_x, tri->b_y, tri->b_z};
    gf_v3 c = {tri->c_x, tri->c_y, tri->c_z};
    gf_v3 da = gf_sub(&a, &center);
    gf_v3 db = gf_sub(&b, &center);
    gf_v3 dc = gf_sub(&c, &center);
    gf_v3 la = gf_mat3_mul(s, &da);
    gf_v3 lb = gf_mat3_mul(s, &db);
    gf_v3 lc = gf_mat3_mul(s, &dc);
    if (!gf_tri_box_intersects(&half, &la, &lb, &lc)) continue;

    s->out_index = i;
    s->out_hit = 1;
    s->out_normal_x = tri->normal_x;
    s->out_normal_y = tri->normal_y;
    s->out_normal_z = tri->normal_z;
    float cx = a.x + b.x;
    cx = cx + c.x;
    s->out_centroid_x = cx * 0.3333300054073334f;
    float cy = a.y + b.y;
    cy = cy + c.y;
    s->out_centroid_y = cy * 0.3333300054073334f;
    float cz = a.z + b.z;
    cz = cz + c.z;
    s->out_centroid_z = cz * 0.3333300054073334f;
    s->out_extra0_x = tri->extra0_x;
    s->out_extra0_y = tri->extra0_y;
    s->out_extra0_z = tri->extra0_z;
    s->out_extra0_w = tri->extra0_w;
    s->out_item_x = tri->item_x;
    s->out_item_y = tri->item_y;
    s->out_item_z = tri->item_z;
    return 1;
  }
  return 0;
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
