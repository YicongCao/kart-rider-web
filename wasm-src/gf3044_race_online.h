/* Online-only single-step extension. The host copies 16 f32 words per body in
   starting-grid order. Slots and continuations are scratch, never persisted. */
#define ONLINE_BASE 0x00B00000u
#define ONLINE_SEATS 8
#define ONLINE_HEIGHT 0.76f

typedef struct {
  float start_x, start_y, start_z, start_yaw;
  float x, y, z, yaw;
  float vx, vz, half_width, half_length, mass;
  float ghost, contacts, overlap;
} online_body;

typedef struct {
  online_body bodies[ONLINE_SEATS];
  core_continuation next;
  int pending;
} online_scratch;

_Static_assert(sizeof(online_body) == 64, "online body stride");
_Static_assert(ONLINE_BASE >= GF3044_RACE_MECHANIC_BASE +
               GF3044_RACE_MECHANIC_CAPACITY * GF3044_RACE_MECHANIC_STRIDE, "online scratch");
_Static_assert(ONLINE_BASE + sizeof(online_scratch) <= 24u * 1024u * 1024u, "online memory");
_Static_assert(__builtin_offsetof(gf3044_race_session, mechanic_boost_count) == 680, "CP3 mechanics");
_Static_assert(__builtin_offsetof(gf3044_race_session, reserved[1]) == 696, "CP3 wall step");

static online_scratch *online_data(void) {
  return (online_scratch *)(unsigned long)ONLINE_BASE;
}

EXPORT("gf3044RaceOnlineOffset") int online_offset(void) { return ONLINE_BASE; }

EXPORT("gf3044RaceOnlineBegin")
int online_begin(int mask) {
  online_scratch *scratch = online_data();
  if (scratch->pending || mask < 0 || mask > 127 || (mask & 12) == 12) return -1;
  gf3044_race_session *s = core_session();
  gf3044_race_vehicle *v = &s->vehicle;
  online_body *b = scratch->bodies;
  b->start_x = v->x;
  b->start_y = v->y;
  b->start_z = v->z;
  b->start_yaw = v->yaw;
  core_step_motion(s, mask & 1, (mask >> 1) & 1, ((mask >> 2) & 1) - ((mask >> 3) & 1),
                   (mask >> 4) & 1, (mask >> 5) & 1, &scratch->next);
  b->x = v->x;
  b->y = v->y;
  b->z = v->z;
  b->yaw = v->yaw;
  b->vx = v->vx;
  b->vz = v->vz;
  b->half_width = s->cfg.half_width;
  b->half_length = s->cfg.half_length;
  b->mass = s->cfg.mass;
  b->ghost = b->contacts = b->overlap = 0;
  scratch->pending = 1;
  return 0;
}

EXPORT("gf3044RaceOnlineEnd")
int online_end(void) {
  online_scratch *scratch = online_data();
  if (!scratch->pending) return -1;
  gf3044_race_session *s = core_session();
  gf3044_race_vehicle *v = &s->vehicle;
  online_body *b = scratch->bodies;
  v->x = b->x;
  v->z = b->z;
  v->vx = b->vx;
  v->vz = b->vz;
  core_step_commit(s, &scratch->next);
  scratch->pending = 0;
  return 0;
}

static int online_advance_clock(void) {
  if (online_data()->pending) return -1;
  gf3044_race_session *s = core_session();
  s->vehicle.step = (int)++s->substeps;
  s->vehicle.time = (float)(s->substeps * CORE_STEP_MS / 1000.0);
  return 0;
}

/* Freeze disconnected cars while keeping the race clock and lap timer aligned. */
EXPORT("gf3044RaceOnlineHold")
int online_hold(void) {
  return online_advance_clock();
}

EXPORT("gf3044RaceOnlineKartSimCommit")
int online_kartsim_commit(int reset_requested) {
  if (online_advance_clock() != 0) return -1;
  gf3044_race_session *session = core_session();
  float yaw = session->vehicle.yaw;
  core_commit_race(session, (float)(CORE_STEP_MS / 1000.0), core_sin(yaw), core_cos(yaw), reset_requested);
  return 0;
}

typedef struct { float x, z; } online_axis;
typedef struct {
  online_axis right, forward;
  float width, length;
} online_box;

static online_box online_shape(const online_body *b, float yaw) {
  float x = core_sin(yaw), z = core_cos(yaw);
  float unit = 1.0f / core_sqrt(x*x + z*z);
  x *= unit;
  z *= unit;
  return (online_box){{z,-x}, {x,z}, b->half_width, b->half_length};
}

static float online_dot(online_axis a, online_axis b) { return a.x*b.x + a.z*b.z; }

static float online_radius(const online_box *box, online_axis n) {
  return core_abs(online_dot(n, box->right)) * box->width +
         core_abs(online_dot(n, box->forward)) * box->length;
}

typedef struct {
  float enter, exit, depth;
  online_axis normal;
} online_sweep;

/* Swept separating axes, linear centre motion and fixed end-of-step headings.
   Keep the entering face even when the centres swap sides during this step. */
static int online_interval(online_sweep *hit, float from, float to, float extent,
                           online_axis axis, int vertical) {
  float delta = to - from;
  if (core_abs(delta) < 1.0e-7f) {
    if (core_abs(from) > extent) return 0;
  } else {
    float near = (-extent - from) / delta, far = (extent - from) / delta;
    if (delta < 0) { float tmp = near; near = far; far = tmp; }
    if (near > hit->enter) {
      hit->enter = near;
      if (!vertical && near >= 0.0f) {
        float side = delta > 0 ? -1.0f : 1.0f;
        hit->normal = (online_axis){axis.x * side, axis.z * side};
        hit->depth = extent - to * side;
      }
    }
    hit->exit = core_min(hit->exit, far);
    if (hit->enter > hit->exit) return 0;
  }
  if (!vertical && hit->enter < 0 && extent - core_abs(to) < hit->depth) {
    float side = to < 0 ? -1.0f : 1.0f;
    hit->normal = (online_axis){axis.x * side, axis.z * side};
    hit->depth = extent - core_abs(to);
  }
  return 1;
}

static int online_pair(const online_body *a, const online_body *b,
                       const online_box *aa, const online_box *bb, int initial,
                       online_sweep *hit) {
  online_axis start = {b->start_x - a->start_x, b->start_z - a->start_z};
  online_axis end = {b->x - a->x, b->z - a->z};
  if (initial) end = start;
  float height = b->start_y - a->start_y;
  hit->enter = -1.0f;
  hit->exit = 1.0f;
  hit->depth = 1.0e9f;
  online_axis axes[4] = {aa->right, aa->forward, bb->right, bb->forward};
  for (int i = 0; i < 4; ++i) {
    online_axis n = axes[i];
    float extent = online_radius(aa,n) + online_radius(bb,n);
    if (!online_interval(hit, online_dot(start,n), online_dot(end,n), extent, n, 0)) return 0;
  }
  return online_interval(hit, height, initial ? height : b->y - a->y, ONLINE_HEIGHT, axes[0], 1)
    && hit->exit >= 0 && hit->depth >= 0;
}

/* Corrections may only move through wall-free positions. Check the whole
   corrected displacement in increments smaller than the core wall radius. */
static int online_move(online_body *b, float x, float z) {
  float dx = x - b->start_x, dz = z - b->start_z;
  float distance = core_max(core_abs(dx), core_abs(dz));
  if (distance > 32.0f) return 0;
  int count = 1 + (int)(distance * 4.0f);
  for (int i = 1; i <= count; ++i) {
    float t = (float)i / (float)count;
    core_wall_hit wall;
    core_wall_query(core_session(), b->start_x + t*dx, b->y, b->start_z + t*dz,
                    CORE_VEHICLE_RADIUS, &wall);
    if (wall.hit && wall.depth > 0.0001f) return 0;
  }
  b->x = x;
  b->z = z;
  return 1;
}

static void online_resolve(online_body *a, online_body *b, online_sweep hit) {
  online_axis n = hit.normal;
  float split = b->mass / (a->mass + b->mass);
  float closing = (a->vx - b->vx)*n.x + (a->vz - b->vz)*n.z;
  if (closing > 0.0f) {
    a->vx -= closing * split * n.x;
    a->vz -= closing * split * n.z;
    b->vx += closing * (1.0f - split) * n.x;
    b->vz += closing * (1.0f - split) * n.z;
  }
  if (hit.depth <= 0.00001f) return;
  float dx = hit.depth * n.x, dz = hit.depth * n.z;
  float ax = a->x, az = a->z, bx = b->x, bz = b->z;
  int moved_a = online_move(a, ax - dx*split, az - dz*split);
  int moved_b = online_move(b, bx + dx*(1.0f - split), bz + dz*(1.0f - split));
  if (!moved_a) online_move(b, bx + dx, bz + dz);
  if (!moved_b) online_move(a, ax - dx, az - dz);
  // A wall absorbs the remaining normal velocity of the pinned pair.
  if (!moved_a || !moved_b) {
    float va = a->vx*n.x + a->vz*n.z;
    float vb = b->vx*n.x + b->vz*n.z;
    if ((!moved_a && va < 0) || (!moved_b && va > 0)) {
      a->vx -= va*n.x;
      a->vz -= va*n.z;
    }
    if ((!moved_a && vb < 0) || (!moved_b && vb > 0)) {
      b->vx -= vb*n.x;
      b->vz -= vb*n.z;
    }
  }
}

EXPORT("gf3044RaceOnlineSolve")
int online_solve(int count) {
  if (count < 1 || count > ONLINE_SEATS) return -1;
  online_body *b = online_data()->bodies;
  online_box before[ONLINE_SEATS], after[ONLINE_SEATS];
  int prior[ONLINE_SEATS];
  for (int i = 0; i < count; ++i) {
    if (b[i].ghost == 2) continue;
    prior[i] = (int)b[i].contacts;
    before[i] = online_shape(&b[i], b[i].start_yaw);
    after[i] = online_shape(&b[i], b[i].yaw);
    b[i].overlap = b[i].contacts = 0;
  }
  // Existing deep overlap is a placement / teleport, never an impulse.
  for (int i = 0; i < count; ++i) {
    for (int j = i + 1; j < count; ++j) {
      if (b[i].ghost == 2 || b[j].ghost == 2) continue;
      online_sweep hit;
      if (online_pair(&b[i], &b[j], &before[i], &before[j], 1, &hit) && hit.depth > 0.001f) {
        b[i].overlap = b[j].overlap = 1;
        if (!b[i].ghost && !b[j].ghost) b[i].ghost = b[j].ghost = 1;
      }
    }
  }
  // A packed eight-body line needs more relaxation passes than a single
  // pair. Stop early once residual overlap is below a quarter millimetre.
  for (int pass = 0; pass < 64; ++pass) {
    int unsettled = 0;
    for (int i = 0; i < count; ++i) {
      if (b[i].ghost) continue;
      for (int j = i + 1; j < count; ++j) {
        if (b[j].ghost) continue;
        online_sweep hit;
        if (!online_pair(&b[i], &b[j], &after[i], &after[j], 0, &hit)) continue;
        b[i].contacts = (float)((int)b[i].contacts | (1 << j));
        b[j].contacts = (float)((int)b[j].contacts | (1 << i));
        online_resolve(&b[i], &b[j], hit);
        if (hit.depth > 0.00025f) unsettled = 1;
      }
    }
    if (!unsettled) break;
  }

  // Hysteresis for presentation only. Sub-centimetre separation during
  // sustained rubbing must not emit another onset or apply another impulse.
  for (int i = 0; i < count; ++i) {
    if (b[i].ghost) continue;
    for (int j = i + 1; j < count; ++j) {
      if (b[j].ghost || !((prior[i] & (1 << j)) || (prior[j] & (1 << i)))) continue;
      online_box padded = before[i];
      padded.width += 0.01f;
      padded.length += 0.01f;
      online_sweep hit;
      if (online_pair(&b[i], &b[j], &padded, &before[j], 1, &hit)) {
        b[i].contacts = (float)((int)b[i].contacts | (1 << j));
        b[j].contacts = (float)((int)b[j].contacts | (1 << i));
      }
    }
  }
  return 0;
}

// The unused tail of the existing grid region fits another 114688 entries.
// Keep the legacy insertion order and the same 4 m cells. Fail closed on
// saturation or a chain too long for the shortest query guard (reset planes).
#define ONLINE_GRID_CAPACITY ((GF3044_RACE_ROUTE_BASE - GF3044_RACE_GRID_ENTRY_BASE) / sizeof(core_grid_entry))
_Static_assert(ONLINE_GRID_CAPACITY == 376832u, "TRK2 spatial grid budget");

EXPORT("gf3044RaceOnlineTrackCommit")
int online_track_commit(unsigned int count) {
  int result = core_commit_track(count, ONLINE_GRID_CAPACITY);
  if (result < 0) return result;
  if (core_session()->reserved[0] >= ONLINE_GRID_CAPACITY) return -3;
  for (unsigned int i = 0; i < GF3044_RACE_GRID_BUCKETS; ++i) {
    int length = 0;
    for (int slot = core_grid_head()[i]; slot >= 0; slot = (int)core_grid_entries()[slot].next) {
      if (++length > 2048) return -4;
    }
  }
  return result;
}

#define ONLINE_RESETS 0x00B10000u
_Static_assert(ONLINE_BASE + sizeof(online_scratch) <= ONLINE_RESETS, "online reset table");
_Static_assert(ONLINE_RESETS + GF3044_RACE_ROUTE_CAPACITY * 16u <= 24u * 1024u * 1024u, "reset capacity");

EXPORT("gf3044RaceOnlineResetOffset")
int online_reset_offset(unsigned int count) {
  gf3044_race_session *s = core_session();
  if (count < 2 || count != s->route_points) return -1;
  s->reserved[2] = ONLINE_RESETS;
  return ONLINE_RESETS;
}
