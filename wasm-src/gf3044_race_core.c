/*
 * gf3044_race_core.c — one WASM-owned simulation session.
 *
 * Ownership when the host enables `?gf3044WasmRaceCore=1`:
 *   frame clock, fixed substeps, vehicle pose/velocity, support selection,
 *   longitudinal/lateral tyre response, drift state and gauge, boost, wall
 *   collision, chase camera, route progress, lap gate, wrong-way and finish.
 *
 * The host only writes input and static track data, then reads snapshots.
 * The TypeScript vehicle kernel remains the default and the fallback until
 * this core passes the migration gates in WASM-CORE-PORT.md.
 *
 * No libc, no imports. Math helpers are local because sinf/cosf/atan2f/expf
 * would otherwise become unresolved libm imports in a freestanding build.
 */
#include "gf3044_race_core_abi.h"
#define gf3044_core_window_trace(state, after) ((void)0)
#include "gf3044_core_kernels.h"
#undef gf3044_core_window_trace
#define GF3044_RACE_EMBEDDED
#define add support_add
#define scale support_scale
#include "gf3044_native_support.c"
#undef scale
#undef add
#include "gf3044_native_attitude.c"
#undef GF3044_RACE_EMBEDDED

#define CORE_PI 3.14159265358979323846f
#define CORE_TAU 6.28318530717958647692f
#define CORE_DEG_TO_RAD 0.017453292519943295f
#define CORE_STEP_MS 2.0
#define CORE_CLOCK_EPSILON_MS 1e-9

static float core_abs(float v) { return v < 0.0f ? -v : v; }
static float core_min(float a, float b) { return a < b ? a : b; }
static float core_max(float a, float b) { return a > b ? a : b; }
static float core_clamp(float v, float lo, float hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
static int core_is_finite(float v) { return v == v && v < 3.0e38f && v > -3.0e38f; }
static float core_wrap(float v, float limit) {
  while (v > limit) v -= 2.0f * limit;
  while (v < -limit) v += 2.0f * limit;
  return v;
}

/* Range-reduced sine (Taylor, |x| <= pi/2 after reduction). */
static float core_sin(float x) {
  x = core_wrap(x, CORE_PI);
  if (x > CORE_PI * 0.5f) {
    x = CORE_PI - x;
  } else if (x < -CORE_PI * 0.5f) {
    x = -CORE_PI - x;
  }
  float x2 = x * x;
  float p = 1.0f
    - x2 * (1.0f / 6.0f)
    + x2 * x2 * (1.0f / 120.0f)
    - x2 * x2 * x2 * (1.0f / 5040.0f)
    + x2 * x2 * x2 * x2 * (1.0f / 362880.0f);
  return x * p;
}
static float core_cos(float x) { return core_sin(x + CORE_PI * 0.5f); }

static float core_sqrt(float v) {
  if (!(v > 0.0f)) return 0.0f;
  return __builtin_sqrtf(v);
}

static float core_atan2(float y, float x) {
  if (x == 0.0f && y == 0.0f) return 0.0f;
  float ax = core_abs(x), ay = core_abs(y);
  float a = ax > ay ? ay / ax : ax / ay;
  float s = a * a;
  float r = ((-0.0464964749f * s + 0.15931422f) * s - 0.327622764f) * s * a + a;
  if (ay > ax) r = CORE_PI * 0.5f - r;
  if (x < 0.0f) r = CORE_PI - r;
  if (y < 0.0f) r = -r;
  return r;
}

static float core_exp_neg(float x) {
  if (x <= -20.0f) return 0.0f;
  if (x > 0.0f) x = 0.0f;
  /* e^x = (e^(x/16))^16; the inner polynomial is accurate on [-1.25, 0]. */
  float t = x * 0.0625f;
  float p = 1.0f + t * (1.0f + t * (0.5f + t * (0.16666667f + t * (0.04166667f +
    t * (0.00833333f + t * (0.00138889f + t * 0.00019841f))))));
  p *= p; p *= p; p *= p; p *= p;
  return p;
}

static void core_zero(void *ptr, unsigned int bytes) {
  volatile unsigned char *out = (volatile unsigned char *)ptr;
  for (unsigned int i = 0; i < bytes; ++i) out[i] = 0;
}

typedef struct {
  int throttle_down;
  int brake_down;
  int boost_down;
  int drift_was_down;
  float start_boost_window_until;
  int start_boost_primed;
  int start_boost_consumed;
  int throttle_primed;
  unsigned int mini_boost_until_step;
} gf3044_race_input_state;

typedef struct {
  float time;
  float steer;
  float pose_time;
} gf3044_race_drift_state;

typedef struct {
  unsigned int at_step;
  float throttle;
  float brake;
  float steer;
  int drift;
  int boost;
} gf3044_race_command;

typedef struct {
  gf3044_race_vehicle vehicle;
  gf3044_race_camera camera;
  gf3044_race_state race;
} gf3044_race_sample;

typedef struct {
  unsigned int magic;
  unsigned int initialized;
  unsigned int substeps;
  unsigned int track_triangles;
  unsigned int route_points;
  float track_length;
  float track_half_width;
  gf3044_race_config cfg;
  gf3044_race_vehicle vehicle;
  gf3044_race_camera camera;
  gf3044_race_state race;
  gf3044_race_input_state input;
  gf3044_race_drift_state drift;
  gf3044_core_state forces;
  Gf3044NativeAttitude motion;
  Support support;
  float attitude_roll;
  float attitude_pitch;
  float camera_roll;
  float support_surface;
  float road_climb_speed;
  float crest_separation;
  unsigned int input_head;
  unsigned int support_surface_valid;
  unsigned int event_head;
  unsigned int event_count;
  unsigned int mechanic_triangles;
  unsigned int mechanic_boost_count;
  unsigned int mechanic_jump_count;
  float direction_jump_cooldown;
  unsigned int reserved[5];
  gf3044_race_event events[GF3044_RACE_EVENT_CAPACITY];
  double frame_accumulator;
  unsigned int input_count;
  gf3044_race_command held;
  gf3044_race_command commands[GF3044_RACE_INPUT_CAPACITY];
  gf3044_race_sample samples[GF3044_RACE_FRAME_STEPS];
} gf3044_race_session;

_Static_assert(sizeof(gf3044_race_session) <= GF3044_RACE_CONFIG_BASE - GF3044_RACE_SESSION_BASE,
               "session overlaps config");
_Static_assert(sizeof(gf3044_race_sample) == 428, "replay sample ABI");
_Static_assert(sizeof(gf3044_race_config) == 152, "config ABI");
_Static_assert(sizeof(gf3044_core_state) == 588, "force state ABI");
_Static_assert(sizeof(gf3044_race_vehicle) == 212, "vehicle ABI");
_Static_assert(sizeof(gf3044_race_camera) == 64, "camera ABI");
_Static_assert(sizeof(gf3044_race_state) == 152, "race ABI");
_Static_assert(sizeof(gf3044_race_triangle) == 64, "triangle ABI");
_Static_assert(sizeof(gf3044_race_route_point) == 32, "route ABI");
_Static_assert(sizeof(gf3044_race_mechanic) == 64, "mechanic ABI");
_Static_assert(sizeof(gf3044_race_event) == 16, "event ABI");

static gf3044_race_session *core_session(void) {
  return (gf3044_race_session *)(unsigned long)GF3044_RACE_SESSION_BASE;
}

static gf3044_race_triangle *core_track(void) {
  return (gf3044_race_triangle *)(unsigned long)GF3044_RACE_TRACK_BASE;
}

static gf3044_race_route_point *core_route(void) {
  return (gf3044_race_route_point *)(unsigned long)GF3044_RACE_ROUTE_BASE;
}

static gf3044_race_mechanic *core_mechanics(void) {
  return (gf3044_race_mechanic *)(unsigned long)GF3044_RACE_MECHANIC_BASE;
}

static int *core_grid_head(void) {
  return (int *)(unsigned long)GF3044_RACE_GRID_HEAD_BASE;
}

typedef struct {
  unsigned int triangle;
  unsigned int next;
} core_grid_entry;

static core_grid_entry *core_grid_entries(void) {
  return (core_grid_entry *)(unsigned long)GF3044_RACE_GRID_ENTRY_BASE;
}

static unsigned int core_hash_cell(int ix, int iz) {
  unsigned int h = ((unsigned int)ix * 73856093u) ^ ((unsigned int)iz * 19349663u);
  h ^= h >> 13;
  return h & (GF3044_RACE_GRID_BUCKETS - 1u);
}

static void core_event_push(gf3044_race_session *s, unsigned int type,
                            float value, float param) {
  unsigned int index = s->event_head;
  gf3044_race_event *e = &s->events[index % GF3044_RACE_EVENT_CAPACITY];
  e->type = type;
  e->step = s->substeps;
  e->value = value;
  e->param = param;
  s->event_head = (index + 1u) % GF3044_RACE_EVENT_CAPACITY;
  if (s->event_count < GF3044_RACE_EVENT_CAPACITY) s->event_count += 1u;
}

/* ------------------------------------------------------------------ track */

#define CORE_CELL_SIZE 4.0f
#define CORE_FLOOR_NORMAL_Y 0.65f

static int core_cell_floor(float v) {
  int i = (int)v;
  return (v < (float)i) ? i - 1 : i;
}

static void core_grid_clear(void) {
  int *head = core_grid_head();
  for (unsigned int i = 0; i < GF3044_RACE_GRID_BUCKETS; ++i) head[i] = -1;
}

static void core_grid_add(unsigned int triangle) {
  gf3044_race_triangle *t = &core_track()[triangle];
  float min_x = t->vertices[0][0], max_x = min_x;
  float min_z = t->vertices[0][2], max_z = min_z;
  for (int i = 1; i < 3; ++i) {
    min_x = core_min(min_x, t->vertices[i][0]);
    max_x = core_max(max_x, t->vertices[i][0]);
    min_z = core_min(min_z, t->vertices[i][2]);
    max_z = core_max(max_z, t->vertices[i][2]);
  }
  int x0 = core_cell_floor(min_x / CORE_CELL_SIZE);
  int x1 = core_cell_floor(max_x / CORE_CELL_SIZE);
  int z0 = core_cell_floor(min_z / CORE_CELL_SIZE);
  int z1 = core_cell_floor(max_z / CORE_CELL_SIZE);
  /* Keep a pathological triangle from flooding the table. */
  if (x1 - x0 > 512) x1 = x0 + 512;
  if (z1 - z0 > 512) z1 = z0 + 512;
  gf3044_race_session *s = core_session();
  for (int x = x0; x <= x1; ++x) {
    for (int z = z0; z <= z1; ++z) {
      unsigned int hash = core_hash_cell(x, z);
      unsigned int slot = s->reserved[0];
      if (slot >= GF3044_RACE_GRID_ENTRIES) return;
      core_grid_entries()[slot].triangle = triangle;
      core_grid_entries()[slot].next = (unsigned int)core_grid_head()[hash];
      core_grid_head()[hash] = (int)slot;
      s->reserved[0] = slot + 1u;
    }
  }
}

typedef struct {
  int hit;
  float y;
  float nx, ny, nz;
  float slope_x, slope_z;
  float score;
  int overlay;
  int surface;
} core_ground_hit;

static int core_barycentric_xz(const float *a, const float *b, const float *c,
                               float x, float z, float *u, float *v, float *w) {
  float v0x = b[0] - a[0], v0z = b[2] - a[2];
  float v1x = c[0] - a[0], v1z = c[2] - a[2];
  float v2x = x - a[0], v2z = z - a[2];
  float den = v0x * v1z - v1x * v0z;
  if (den > -1.0e-9f && den < 1.0e-9f) return 0;
  float inv = 1.0f / den;
  float q = (v2x * v1z - v1x * v2z) * inv;
  float r = (v0x * v2z - v2x * v0z) * inv;
  if (q < -1.0e-5f || r < -1.0e-5f || q + r > 1.0f + 1.0e-5f) return 0;
  *u = 1.0f - q - r;
  *v = q;
  *w = r;
  return 1;
}

static void core_tri_normal(const gf3044_race_triangle *t, float *out) {
  float abx = t->vertices[1][0] - t->vertices[0][0];
  float aby = t->vertices[1][1] - t->vertices[0][1];
  float abz = t->vertices[1][2] - t->vertices[0][2];
  float acx = t->vertices[2][0] - t->vertices[0][0];
  float acy = t->vertices[2][1] - t->vertices[0][1];
  float acz = t->vertices[2][2] - t->vertices[0][2];
  out[0] = aby * acz - abz * acy;
  out[1] = abz * acx - abx * acz;
  out[2] = abx * acy - aby * acx;
  float len = core_sqrt(out[0] * out[0] + out[1] * out[1] + out[2] * out[2]);
  if (len > 1.0e-9f) {
    out[0] /= len; out[1] /= len; out[2] /= len;
  }
}

/* Nearest drivable deck around the reference height. Overlay ramps within
   the 0.65 m step-up ceiling win over the flat deck underneath them. */
static void core_ground_query(gf3044_race_session *s, float x, float z,
                              float ref_y, float ceiling, float floor,
                              core_ground_hit *out) {
  out->hit = 0;
  int ix = core_cell_floor(x / CORE_CELL_SIZE);
  int iz = core_cell_floor(z / CORE_CELL_SIZE);
  int *head = core_grid_head();
  for (int dx = -1; dx <= 1; ++dx) {
    for (int dz = -1; dz <= 1; ++dz) {
      unsigned int hash = core_hash_cell(ix + dx, iz + dz);
      int slot = head[hash];
      int guard = 0;
      while (slot >= 0 && guard++ < 4096) {
        unsigned int index = core_grid_entries()[slot].triangle;
        slot = (int)core_grid_entries()[slot].next;
        if (index >= s->track_triangles) continue;
        gf3044_race_triangle *t = &core_track()[index];
        if (t->object_type != 0 && t->object_type != 3) continue;
        float n[3];
        core_tri_normal(t, n);
        float nx = n[0], ny = n[1], nz = n[2];
        if (core_abs(ny) < CORE_FLOOR_NORMAL_Y) continue;
        float u, v, w;
        if (!core_barycentric_xz(t->vertices[0], t->vertices[1], t->vertices[2],
                                 x, z, &u, &v, &w)) continue;
        float y = u * t->vertices[0][1] + v * t->vertices[1][1] + w * t->vertices[2][1];
        if (y > ceiling || y < floor) continue;
        int overlay = t->object_type == 3;
        float score = core_abs(y - ref_y);
        if (overlay && y <= ref_y + 0.65f && y >= ref_y - 0.12f) score -= 0.5f;
        if (!out->hit || score < out->score) {
          out->hit = 1;
          out->y = y;
          out->nx = nx; out->ny = ny; out->nz = nz;
          out->score = score;
          out->overlay = overlay;
          out->surface = t->surface;
        }
      }
    }
  }
  if (out->hit) {
    float inv = 1.0f / (out->ny > 1.0e-4f ? out->ny : 1.0f);
    out->slope_x = -out->nx * inv;
    out->slope_z = -out->nz * inv;
  }
}

typedef struct {
  int hit;
  float nx, nz;
  float depth;
  float point_x, point_z;
} core_wall_hit;

static float core_closest_segment_xz(float ax, float az, float bx, float bz,
                                     float px, float pz, float *out_x, float *out_z) {
  float dx = bx - ax, dz = bz - az;
  float len = dx * dx + dz * dz;
  float t = len > 1.0e-9f ? ((px - ax) * dx + (pz - az) * dz) / len : 0.0f;
  t = core_clamp(t, 0.0f, 1.0f);
  *out_x = ax + dx * t;
  *out_z = az + dz * t;
  float ex = px - *out_x, ez = pz - *out_z;
  return ex * ex + ez * ez;
}

static void core_wall_query(gf3044_race_session *s, float x, float y, float z,
                            float radius, core_wall_hit *out) {
  out->hit = 0;
  out->depth = 0.0f;
  int ix = core_cell_floor(x / CORE_CELL_SIZE);
  int iz = core_cell_floor(z / CORE_CELL_SIZE);
  int *head = core_grid_head();
  for (int dx = -1; dx <= 1; ++dx) {
    for (int dz = -1; dz <= 1; ++dz) {
      unsigned int hash = core_hash_cell(ix + dx, iz + dz);
      int slot = head[hash];
      int guard = 0;
      while (slot >= 0 && guard++ < 4096) {
        unsigned int index = core_grid_entries()[slot].triangle;
        slot = (int)core_grid_entries()[slot].next;
        if (index >= s->track_triangles) continue;
        gf3044_race_triangle *t = &core_track()[index];
        if (t->object_type != 1) continue;
        float tri_min_y = t->vertices[0][1], tri_max_y = tri_min_y;
        for (int i = 1; i < 3; ++i) {
          tri_min_y = core_min(tri_min_y, t->vertices[i][1]);
          tri_max_y = core_max(tri_max_y, t->vertices[i][1]);
        }
        if (y + 1.0f < tri_min_y || y - 0.9f > tri_max_y) continue;
        float n[3];
        core_tri_normal(t, n);
        if (core_abs(n[1]) >= CORE_FLOOR_NORMAL_Y) continue;
        float nl = core_sqrt(n[0] * n[0] + n[2] * n[2]);
        if (nl < 1.0e-4f) continue;
        float nx = n[0] / nl, nz = n[2] / nl;
        /* Closest point on the triangle in the XZ plane. */
        float px = x, pz = z;
        int inside = 0;
        float u, v, w;
        if (core_barycentric_xz(t->vertices[0], t->vertices[1], t->vertices[2],
                                x, z, &u, &v, &w)) {
          inside = 1;
          px = x; pz = z;
        } else {
          float best = 1.0e30f;
          for (int edge = 0; edge < 3; ++edge) {
            const float *a = t->vertices[edge];
            const float *b = t->vertices[(edge + 1) % 3];
            float cx, cz;
            float d = core_closest_segment_xz(a[0], a[2], b[0], b[2], x, z, &cx, &cz);
            if (d < best) { best = d; px = cx; pz = cz; }
          }
        }
        /* A hashed cell bucket may also contain a distant triangle whose
           infinite face plane happens to pass near the kart. Keep it only
           when the kart is actually within the radius of that triangle's
           XZ boundary; the plane distance alone is not a proximity test. */
        if (!inside) {
          float ex = x - px, ez = z - pz;
          if (ex * ex + ez * ez >= radius * radius) continue;
        }
        float signed_dist = (x - px) * nx + (z - pz) * nz;
        float pen = radius - core_abs(signed_dist);
        if (pen <= 0.0f) continue;
        float sign = signed_dist >= 0.0f ? 1.0f : -1.0f;
        if (pen > out->depth) {
          out->hit = 1;
          out->depth = pen;
          out->nx = nx * sign;
          out->nz = nz * sign;
          out->point_x = px;
          out->point_z = pz;
        }
      }
    }
  }
}

/* --------------------------------------------------------------- mechanics */

/* The native booster trigger-radius candidate at 0x102acc4 is 0.65 m. The
   same vertical band is reused for the authored direction-jump plate, which
   the TypeScript probe also allows to sit a few millimetres inside the road. */
#define CORE_MECHANIC_CONTACT_HEIGHT 0.65f

static int core_mechanic_kind(const gf3044_race_mechanic *m) {
  return m->kind & 0xff;
}

static int core_mechanic_hit(const gf3044_race_mechanic *m, float x, float z,
                             float ground_y) {
  float nx = m->normal[0];
  float ny = m->normal[1];
  float nz = m->normal[2];
  if (!core_is_finite(ny) || core_abs(ny) < 1.0e-6f) return 0;
  float u, v, w;
  if (!core_barycentric_xz(m->vertices[0], m->vertices[1], m->vertices[2],
                           x, z, &u, &v, &w)) {
    return 0;
  }
  const float *a = m->vertices[0];
  float y = a[1] - (nx * (x - a[0]) + nz * (z - a[2])) / ny;
  if (!core_is_finite(y)) return 0;
  return core_abs(y - ground_y) <= CORE_MECHANIC_CONTACT_HEIGHT;
}

static int core_mechanic_find(gf3044_race_session *s, int kind,
                              float x, float z, float ground_y,
                              unsigned int *out_index) {
  gf3044_race_mechanic *items = core_mechanics();
  for (unsigned int i = 0; i < s->mechanic_triangles; ++i) {
    if (core_mechanic_kind(&items[i]) != kind) continue;
    if (core_mechanic_hit(&items[i], x, z, ground_y)) {
      *out_index = i;
      return 1;
    }
  }
  return 0;
}

static int core_mechanic_status(const gf3044_race_session *s) {
  int status = GF3044_RACE_MECH_STATUS_RAIL_UNSUPPORTED |
               GF3044_RACE_MECH_STATUS_MOVING_UNSUPPORTED;
  int boost = 0;
  int jump = 0;
  gf3044_race_mechanic *items = core_mechanics();
  for (unsigned int i = 0; i < s->mechanic_triangles; ++i) {
    int kind = core_mechanic_kind(&items[i]);
    if (kind == GF3044_RACE_MECHANIC_KIND_BOOST_PAD) boost = 1;
    else if (kind == GF3044_RACE_MECHANIC_KIND_DIRECTION_JUMP) jump = 1;
  }
  if (boost) {
    status |= GF3044_RACE_MECH_STATUS_BOOST_PAD_LOADED |
              GF3044_RACE_MECH_STATUS_BOOST_PAD_PLAYER_CHAIN_UNVERIFIED |
              GF3044_RACE_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED;
  }
  if (jump) {
    status |= GF3044_RACE_MECH_STATUS_DIRECTION_JUMP_LOADED |
              GF3044_RACE_MECH_STATUS_DIRECTION_JUMP_VERTICAL_UNVERIFIED;
  }
  return status;
}

static void core_mechanic_commit_state(gf3044_race_session *s, unsigned int count) {
  s->mechanic_triangles = count;
  s->mechanic_boost_count = 0u;
  s->mechanic_jump_count = 0u;
  s->direction_jump_cooldown = 0.0f;
}

/* ------------------------------------------------------------------ route */

typedef struct {
  int valid;
  int index;
  float s;
  float x, y, z;
  float fx, fy, fz;
  float ux, uy, uz;
  float rx, ry, rz;
  float lateral;
  float width;
  int on_road;
} core_route_sample;

static int core_route_wrap(int value, int count) {
  int r = value % count;
  return r < 0 ? r + count : r;
}

static float core_lerp(float a, float b, float t) { return a + (b - a) * t; }

static void core_route_query(gf3044_race_session *s, float x, float y, float z,
                             int hint, core_route_sample *out) {
  out->valid = 0;
  int count = (int)s->route_points;
  if (count < 2 || s->route_points < 2u) return;
  gf3044_race_route_point *points = core_route();
  int h = hint >= 0 && hint < count ? hint : 0;
  int best_index = 0;
  float best_distance = 1.0e30f;
  for (int i = h - 48; i <= h + 48; ++i) {
    int index = core_route_wrap(i, count);
    float dx = x - points[index].p[0];
    float dy = y - points[index].p[1];
    float dz = z - points[index].p[2];
    float distance = dx * dx + dy * dy * 0.25f + dz * dz;
    if (distance < best_distance) {
      best_distance = distance;
      best_index = index;
    }
  }
  /* A teleport/test placement or a flight longer than the local hint window
     must reacquire the route instead of pinning progress to the window edge. */
  int local_edge = best_index == core_route_wrap(h - 48, count) ||
    best_index == core_route_wrap(h + 48, count);
  if (local_edge || best_distance > 400.0f) {
    best_distance = 1.0e30f;
    for (int index = 0; index < count; ++index) {
      float dx = x - points[index].p[0];
      float dy = y - points[index].p[1];
      float dz = z - points[index].p[2];
      float distance = dx * dx + dy * dy * 0.25f + dz * dz;
      if (distance < best_distance) {
        best_distance = distance;
        best_index = index;
      }
    }
  }

  int best_segment = best_index;
  float best_segment_distance = 1.0e30f;
  float best_t = 0.0f;
  for (int which = 0; which < 2; ++which) {
    int start = core_route_wrap(which == 0 ? best_index : best_index - 1, count);
    int end = core_route_wrap(start + 1, count);
    const float *a = points[start].p;
    const float *b = points[end].p;
    float dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    float horizontal = core_sqrt(dx * dx + dz * dz);
    /* A discontinuous vertical transfer is a warp, not a drivable segment. */
    if (horizontal > 1.0f && core_abs(dy) > 0.85f * horizontal) continue;
    float length_sq = dx * dx + dy * dy + dz * dz;
    float along = (x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz;
    float t = length_sq > 1.0e-9f ? core_clamp(along / length_sq, 0.0f, 1.0f) : 0.0f;
    float px = a[0] + dx * t;
    float py = a[1] + dy * t;
    float pz = a[2] + dz * t;
    float ex = x - px, ey = y - py, ez = z - pz;
    float distance = ex * ex + ey * ey * 0.25f + ez * ez;
    if (distance < best_segment_distance) {
      best_segment_distance = distance;
      best_segment = start;
      best_t = t;
    }
  }

  int a_index = best_segment;
  int b_index = core_route_wrap(a_index + 1, count);
  gf3044_race_route_point *a = &points[a_index];
  gf3044_race_route_point *b = &points[b_index];
  float fx = core_lerp(a->f[0], b->f[0], best_t);
  float fy = core_lerp(a->f[1], b->f[1], best_t);
  float fz = core_lerp(a->f[2], b->f[2], best_t);
  float flen = core_sqrt(fx * fx + fy * fy + fz * fz);
  if (flen < 1.0e-6f) { fx = 0.0f; fy = 0.0f; fz = 1.0f; flen = 1.0f; }
  fx /= flen; fy /= flen; fz /= flen;
  /* Up starts at world-up and is orthogonalized against the route forward. */
  float ux = -fx * fy, uy = 1.0f - fy * fy, uz = -fz * fy;
  float ulen = core_sqrt(ux * ux + uy * uy + uz * uz);
  if (ulen < 1.0e-5f) { ux = 1.0f; uy = 0.0f; uz = 0.0f; ulen = 1.0f; }
  ux /= ulen; uy /= ulen; uz /= ulen;
  float rx = uy * fz - uz * fy;
  float ry = uz * fx - ux * fz;
  float rz = ux * fy - uy * fx;
  float rlen = core_sqrt(rx * rx + ry * ry + rz * rz);
  if (rlen < 1.0e-6f) { rx = fz; ry = 0.0f; rz = -fx; rlen = core_sqrt(rx * rx + rz * rz); }
  if (rlen > 1.0e-6f) { rx /= rlen; ry /= rlen; rz /= rlen; }

  float cx = core_lerp(a->p[0], b->p[0], best_t);
  float cy = core_lerp(a->p[1], b->p[1], best_t);
  float cz = core_lerp(a->p[2], b->p[2], best_t);
  float s0 = a->s;
  float s1 = b->s;
  if (s1 < s0) s1 += s->track_length;
  float progress = s0 + (s1 - s0) * best_t;
  if (s->track_length > 0.0f) {
    while (progress >= s->track_length) progress -= s->track_length;
    while (progress < 0.0f) progress += s->track_length;
  }
  float width = core_lerp(a->half_width > 0.0f ? a->half_width : s->track_half_width,
                          b->half_width > 0.0f ? b->half_width : s->track_half_width,
                          best_t);
  if (width <= 0.0f) width = s->track_half_width;

  out->valid = 1;
  out->index = a_index;
  out->s = progress;
  out->x = cx; out->y = cy; out->z = cz;
  out->fx = fx; out->fy = fy; out->fz = fz;
  out->ux = ux; out->uy = uy; out->uz = uz;
  out->rx = rx; out->ry = ry; out->rz = rz;
  out->lateral = (x - cx) * rx + (z - cz) * rz;
  out->width = width;
  out->on_road = core_abs(out->lateral) <= width;
}

/* --------------------------------------------------------------- vehicle */

#define CORE_FRONT_AXLE 0.435f
#define CORE_REAR_AXLE -0.497f
#define CORE_FRONT_HALF_TRACK 0.460f
#define CORE_REAR_HALF_TRACK 0.434f
#define CORE_SPRING_STRENGTH 2940.0f
#define CORE_REBOUND_DAMPING 588.0f
#define CORE_REST_COMPRESSION 0.5f
#define CORE_CONTACT_HEIGHT 0.5f
#define CORE_VEHICLE_RADIUS 0.80f
#define CORE_STEP_UP 0.65f

static void core_quat_from_euler(float yaw, float pitch, float roll, float *q) {
  float cy = core_cos(yaw * 0.5f), sy = core_sin(yaw * 0.5f);
  float cp = core_cos(pitch * 0.5f), sp = core_sin(pitch * 0.5f);
  float cr = core_cos(roll * 0.5f), sr = core_sin(roll * 0.5f);
  /* Yaw * pitch * roll about the TS body Y/X/Z axes. */
  q[0] = cy * sp * cr + sy * cp * sr;
  q[1] = sy * cp * cr - cy * sp * sr;
  q[2] = cy * cp * sr - sy * sp * cr;
  q[3] = cy * cp * cr + sy * sp * sr;
}

static void core_vehicle_identity(gf3044_race_session *s) {
  gf3044_race_vehicle *v = &s->vehicle;
  v->version = GF3044_RACE_ABI_VERSION;
  v->step = 0;
  v->time = 0.0f;
  v->quat_w = 1.0f;
  v->support_height = 0.0f;
  v->gauge01 = 0.0f;
}

static void core_camera_reset(gf3044_race_session *s) {
  gf3044_race_camera *c = &s->camera;
  core_zero(c, sizeof(*c));
  c->fov = s->cfg.camera_fov > 0.0f ? s->cfg.camera_fov : 62.0f;
  s->camera_roll = 0.0f;
}

static void core_race_identity(gf3044_race_session *s) {
  gf3044_race_state *r = &s->race;
  core_zero(r, sizeof(*r));
  r->laps_target = (int)s->cfg.laps;
  r->best_lap = 1.0e30f;
  r->off_course = 0.0f;
  r->route_hint = 0;
}

static void core_reset_forces(gf3044_race_session *s) {
  core_zero(&s->forces, sizeof(s->forces));
  core_zero(&s->drift, sizeof(s->drift));
  core_zero(&s->motion, sizeof(s->motion));
  core_zero(&s->support, sizeof(s->support));
  for (int wheel = 0; wheel < 4; ++wheel) {
    s->support.previous[wheel] = 0.5f;
    s->support.signs[wheel][0] = wheel % 2 ? -1.0f : 1.0f;
    s->support.signs[wheel][1] = wheel < 2 ? 1.0f : -1.0f;
  }
  s->vehicle.angvel_x = 0.0f;
  s->vehicle.angvel_z = 0.0f;
  s->input.mini_boost_until_step = 0;
  s->input.drift_was_down = 0;
  s->vehicle.drifting = 0;
  s->vehicle.drift_phase = 0;
  s->vehicle.drift_time = 0.0f;
  s->vehicle.drift_steer = 0.0f;
  s->vehicle.drift_pose = 0;
  s->vehicle.steer = 0.0f;
}

static void core_input_identity(gf3044_race_session *s) {
  core_zero(&s->input, sizeof(s->input));
  core_reset_forces(s);
  s->input.start_boost_window_until = -1.0f;
}

static void core_seed_support_history(gf3044_race_session *s, float x, float y, float z) {
  s->support_surface = y;
  s->road_climb_speed = 0.0f;
  s->crest_separation = 0.0f;
  s->support_surface_valid = 0u;
  if (s->track_triangles == 0u) return;
  core_ground_hit hit;
  core_ground_query(s, x, z, y, y + 2.0f, y - 30.0f, &hit);
  if (!hit.hit || core_abs(hit.y - y) >= 3.0f) return;
  s->support_surface = hit.y;
  s->support_surface_valid = 1u;
  s->road_climb_speed = hit.slope_x * s->vehicle.vx + hit.slope_z * s->vehicle.vz;
}

/* Snap the kart to a route point and clear momentum. Used at race start,
   off-course recovery and the explicit respawn export. */
static void core_place_on_route(gf3044_race_session *s, int index, float lateral,
                                float yaw_override, int reset_motion) {
  if (s->route_points < 2u) return;
  int count = (int)s->route_points;
  index = core_route_wrap(index, count);
  gf3044_race_route_point *p = &core_route()[index];
  float fx = p->f[0], fz = p->f[2];
  float flen = core_sqrt(fx * fx + fz * fz);
  if (flen < 1.0e-6f) { fx = 0.0f; fz = 1.0f; flen = 1.0f; }
  fx /= flen; fz /= flen;
  float rx = fz, rz = -fx;
  gf3044_race_vehicle *v = &s->vehicle;
  v->x = p->p[0] + rx * lateral;
  v->y = p->p[1];
  v->z = p->p[2] + rz * lateral;
  v->yaw = yaw_override == -999.0f ? core_atan2(fx, fz) : yaw_override;
  v->yaw_rate = 0.0f;
  v->roll = 0.0f;
  v->pitch = 0.0f;
  v->vx = 0.0f; v->vy = 0.0f; v->vz = 0.0f;
  v->forward_speed = 0.0f;
  v->lateral_speed = 0.0f;
  v->planar_speed = 0.0f;
  v->world_speed = 0.0f;
  v->vertical_speed = 0.0f;
  v->angvel_x = 0.0f; v->angvel_y = 0.0f; v->angvel_z = 0.0f;
  v->steer = 0.0f;
  v->quat_x = 0.0f;
  v->quat_y = core_sin(v->yaw * 0.5f);
  v->quat_z = 0.0f;
  v->quat_w = core_cos(v->yaw * 0.5f);
  if (reset_motion) {
    core_reset_forces(s);
    s->direction_jump_cooldown = 0.0f;
    s->attitude_roll = 0.0f;
    s->attitude_pitch = 0.0f;
  }
  s->race.route_hint = index;
  s->race.respawn_x = v->x;
  s->race.respawn_y = v->y;
  s->race.respawn_z = v->z;
  s->race.respawn_yaw = v->yaw;
  s->race.off_course = 0.0f;
  core_seed_support_history(s, v->x, v->y, v->z);
}

static void core_begin_boost(gf3044_race_session *s, int kind, float duration) {
  gf3044_race_vehicle *v = &s->vehicle;
  v->boost_kind = kind;
  v->boost_remaining = duration;
  v->boost_elapsed = 0.0f;
  v->boost_count += 1;
  if (kind == 1) {
    core_event_push(s, 3u, duration, 0.0f);
  } else if (kind == 2) {
    v->mini_boost_count += 1;
    core_event_push(s, 4u, duration, 0.0f);
  } else if (kind == 3) {
    v->nitro_count += 1;
    core_event_push(s, 5u, duration, (float)v->n2o);
  } else if (kind == 4) {
    s->mechanic_boost_count += 1u;
    core_event_push(s, 14u, duration, 1.5f);
  }
}

static float core_boost_multiplier(const gf3044_race_session *s) {
  const gf3044_race_vehicle *v = &s->vehicle;
  if (v->boost_remaining <= 0.0f) return 1.0f;
  return s->cfg.boost_accel_factor > 0.0f ? s->cfg.boost_accel_factor : 1.5f;
}

static void core_update_camera(gf3044_race_session *s, float dt, int snap) {
  gf3044_race_vehicle *v = &s->vehicle;
  gf3044_race_camera *c = &s->camera;
  float speed = core_max(0.0f, v->planar_speed);
  float forward = core_max(0.0f, v->forward_speed);
  float slip = speed > 0.25f
    ? core_atan2(v->lateral_speed, core_max(0.1f, forward))
    : 0.0f;
  float motion_blend = core_clamp((speed - 1.0f) / 5.0f, 0.0f, 1.0f);
  float reverse_fade = 1.0f -
    core_clamp((core_abs(slip) - 1.9f) / 0.6f, 0.0f, 1.0f);
  float slip_blend = motion_blend * reverse_fade;
  float effective_slip = core_clamp(slip, -1.75f, 1.75f);
  float drift_pose = v->drift_pose != 0;
  float nose_lead = drift_pose
    ? core_clamp(-effective_slip, -1.4f, 1.4f) * 0.12f * slip_blend
    : 0.0f;
  float ahead = speed > 0.25f
    ? v->yaw + effective_slip * slip_blend + nose_lead
    : v->yaw;
  float distance = (s->cfg.camera_distance > 0.0f ? s->cfg.camera_distance : 5.4f)
    + speed * 0.022f + (v->boost_remaining > 0.0f ? 0.55f : 0.0f);
  float height = (s->cfg.camera_height > 0.0f ? s->cfg.camera_height : 2.15f)
    + speed * 0.004f;
  float tx = v->x, ty = v->y + 1.05f, tz = v->z;
  float bx = -core_sin(ahead), bz = -core_cos(ahead);
  float px = tx + bx * distance;
  float py = ty + height;
  float pz = tz + bz * distance;
  if (!c->initialized || snap) {
    c->x = px; c->y = py; c->z = pz;
    c->yaw = ahead;
    s->camera_roll = 0.0f;
  } else {
    float a = 1.0f - core_exp_neg(-dt / 0.09f);
    float yaw_rate = drift_pose ? 5.5f : 7.0f;
    float ya = 1.0f - core_exp_neg(-dt * yaw_rate);
    c->x += (px - c->x) * a;
    c->y += (py - c->y) * a;
    c->z += (pz - c->z) * a;
    c->yaw += core_wrap(ahead - c->yaw, CORE_PI) * ya;
  }
  float roll_target = drift_pose
    ? core_clamp(0.058f * effective_slip * slip_blend * reverse_fade,
      -5.6f * CORE_DEG_TO_RAD, 5.6f * CORE_DEG_TO_RAD)
    : 0.0f;
  float roll_blend = snap ? 1.0f : 1.0f - core_exp_neg(-dt * 9.0f);
  s->camera_roll += (roll_target - s->camera_roll) * roll_blend;
  c->target_x = tx; c->target_y = ty; c->target_z = tz;
  float fx = tx - c->x, fy = ty - c->y, fz = tz - c->z;
  float flen = core_sqrt(fx * fx + fy * fy + fz * fz);
  if (flen > 1.0e-6f) { fx /= flen; fy /= flen; fz /= flen; }
  else { fx = 0.0f; fy = 0.0f; fz = -1.0f; }
  /* Project world-up off the view forward, then derive the camera right in
     the same right-handed basis Three's lookAt uses. Using forward x right
     (not right x forward) keeps a level chase camera upright. */
  float ux0 = -fx * fy;
  float uy0 = 1.0f - fy * fy;
  float uz0 = -fz * fy;
  float ulen = core_sqrt(ux0 * ux0 + uy0 * uy0 + uz0 * uz0);
  if (ulen > 1.0e-6f) { ux0 /= ulen; uy0 /= ulen; uz0 /= ulen; }
  else { ux0 = 1.0f; uy0 = 0.0f; uz0 = 0.0f; }
  float rx = fy * uz0 - fz * uy0;
  float ry = fz * ux0 - fx * uz0;
  float rz = fx * uy0 - fy * ux0;
  float rlen = core_sqrt(rx * rx + ry * ry + rz * rz);
  if (rlen > 1.0e-6f) { rx /= rlen; ry /= rlen; rz /= rlen; }
  else { rx = 1.0f; ry = 0.0f; rz = 0.0f; }
  float cr = core_cos(s->camera_roll), sr = core_sin(s->camera_roll);
  c->up_x = ux0 * cr + rx * sr;
  c->up_y = uy0 * cr + ry * sr;
  c->up_z = uz0 * cr + rz * sr;
  c->distance = distance;
  c->fov = (s->cfg.camera_fov > 0.0f ? s->cfg.camera_fov : 62.0f)
    + 5.0f * core_clamp(speed / 50.0f, 0.0f, 1.0f)
    + (v->boost_remaining > 0.0f ? 6.0f : 0.0f);
  c->initialized = 1;
  c->owner = 1;
}

static void core_refresh_speeds(gf3044_race_session *s) {
  gf3044_race_vehicle *v = &s->vehicle;
  v->vy = v->vertical_speed;
  if (v->grounded && s->motion.dt > 0.0f) {
    const float *basis = s->motion.basis;
    v->vy += s->motion.velocity.z;
    v->forward_speed = -v->vx * basis[1] + v->vz * basis[4] - v->vy * basis[7];
    v->lateral_speed = v->vx * basis[0] - v->vz * basis[3] + v->vy * basis[6];
  } else {
    float sy = core_sin(v->yaw), cy = core_cos(v->yaw);
    v->forward_speed = v->vx * sy + v->vz * cy;
    v->lateral_speed = v->vx * cy - v->vz * sy;
  }
  v->planar_speed = core_sqrt(v->vx * v->vx + v->vz * v->vz);
  v->world_speed = core_sqrt(v->planar_speed * v->planar_speed + v->vy * v->vy);
}

static int core_reset_plane_query(gf3044_race_session *s, float x, float y, float z) {
  int ix = core_cell_floor(x / CORE_CELL_SIZE);
  int iz = core_cell_floor(z / CORE_CELL_SIZE);
  int *head = core_grid_head();
  for (int dx = -1; dx <= 1; ++dx) {
    for (int dz = -1; dz <= 1; ++dz) {
      int slot = head[core_hash_cell(ix + dx, iz + dz)];
      int guard = 0;
      while (slot >= 0 && guard++ < 2048) {
        unsigned int index = core_grid_entries()[slot].triangle;
        slot = (int)core_grid_entries()[slot].next;
        if (index >= s->track_triangles) continue;
        gf3044_race_triangle *t = &core_track()[index];
        if (t->object_type != 2) continue;
        float u, v, w;
        if (!core_barycentric_xz(t->vertices[0], t->vertices[1], t->vertices[2],
                                 x, z, &u, &v, &w)) continue;
        float py = u * t->vertices[0][1] + v * t->vertices[1][1] + w * t->vertices[2][1];
        if (core_abs(py - y) <= 1.5f) return 1;
      }
    }
  }
  return 0;
}

static void core_respawn(gf3044_race_session *s, int index, int reason) {
  core_place_on_route(s, index, 0.0f, -999.0f, 1);
  s->race.respawn_count += 1;
  s->vehicle.reset_count += 1;
  core_event_push(s, 10u, (float)index, (float)reason);
  core_update_camera(s, 0.016f, 1);
}

static void core_compute_loads(gf3044_race_session *s, float dt, float slope_x, float slope_z) {
  gf3044_race_vehicle *v = &s->vehicle;
  Gf3044NativeAttitude *motion = &s->motion;
  Support *support = &s->support;
  float *basis = motion->basis;
  if (motion->dt == 0.0f) {
    quat_to_basis((NativeQuat){v->quat_w, v->quat_x, -v->quat_z, v->quat_y}, basis);
    motion->position.z = 0.0f;
    motion->velocity.z = 0.0f;
    motion->angular_velocity.x = 0.0f;
    motion->angular_velocity.y = 0.0f;
    for (int wheel = 0; wheel < 4; ++wheel) support->previous[wheel] = 0.5f;
  }
  motion->dt = dt;
  motion->mass = s->cfg.mass;
  motion->inertia_operand[0] = motion->inertia_operand[4] = motion->inertia_operand[8] =
    12.0f / motion->mass;
  motion->position.x = v->x;
  motion->position.y = -v->z;
  motion->velocity.x = v->vx;
  motion->velocity.y = -v->vz;
  motion->angular_velocity.z = v->yaw_rate;
  support->up = (Vec3){basis[2], basis[5], basis[8]};
  support->mass = motion->mass;
  support->gravity.z = -s->cfg.gravity;
  support->dt = dt;
  support->rest = 0.5f;
  support->half_width = s->cfg.support_half_width;
  support->half_length = s->cfg.support_half_length;
  support->spring = 2940.0f;
  support->rebound_damping = 588.0f;
  support->hit_mask = 0;
  float vertical = 1.0f / core_sqrt(1.0f + slope_x * slope_x + slope_z * slope_z);
  Vec3 normal = {-slope_x * vertical, slope_z * vertical, vertical};
  float projection = dot(normal, support->up);
  for (int wheel = 0; wheel < 4; ++wheel) {
    float right = support->signs[wheel][0] * support->half_width * 0.8f;
    float back = -support->signs[wheel][1] * support->half_length * 0.8f;
    float wx = v->x + right * basis[0] + back * basis[1];
    float wz = v->z - right * basis[3] - back * basis[4];
    float wy = v->y + motion->position.z + right * basis[6] + back * basis[7];
    core_ground_hit hit;
    core_ground_query(s, wx, wz, wy, wy + support->up.z, wy - 40.0f, &hit);
    if (!hit.hit || projection <= 0.0f) continue;
    float distance = (hit.y - wy) * vertical / projection;
    if (distance < -support->rest) continue;
    support->hit_mask |= 1u << wheel;
    support->points[wheel] = support_scale(support->up, distance);
    support->normals[wheel] = normal;
  }
  contacts(support);
  loads(support);
  for (int wheel = 0; wheel < 4; ++wheel) {
    support->previous[wheel] = support->compression[wheel];
    v->wheel_travel[wheel] = support->compression[wheel] - support->rest;
  }
  motion->support_normal = (NativeVec3){normal.x, normal.y, normal.z};
}

static void core_integrate_road(gf3044_race_session *s, NativeVec3 drive) {
  gf3044_race_vehicle *v = &s->vehicle;
  Gf3044NativeAttitude *motion = &s->motion;
  const gf3044_core_state *forces = &s->forces;
  const Support *support = &s->support;
  const float *basis = motion->basis;
  const NativeVec3 right = {basis[0], basis[3], basis[6]};
  const NativeVec3 back = {basis[1], basis[4], basis[7]};
  const NativeVec3 tires = add(scale(right, forces->lateral_force), scale(back, forces->corner_draw));
  const NativeVec3 load = {support->force_out.x, support->force_out.y, support->force_out.z};
  float friction = s->cfg.air_friction + s->cfg.drag_factor * v->world_speed;
  NativeVec3 velocity = {forces->c0_x, forces->c0_y, forces->c0_z};
  motion->velocity.x = velocity.x;
  motion->velocity.y = velocity.y;
  motion->force = add(add(drive, tires), add(load, scale(velocity, -friction)));
  NativeVec3 torque = {support->torque_out.x, support->torque_out.y + forces->roll_torque,
                       forces->yaw_torque};
  motion->torque = add(torque, scale(motion->angular_velocity, -s->cfg.air_friction));
  if (s->drift.pose_time > 0.0f) {
    motion->torque.z -= 5.0f * v->yaw_rate / motion->inertia_operand[8];
  }
  integrate_velocity(motion);
  integrate_pose(motion);
  if (motion->position.z < -1.0f) {
    motion->position.z = -1.0f;
    motion->velocity.z = core_max(0.0f, motion->velocity.z);
  } else if (motion->position.z > 0.5f) {
    motion->position.z = 0.5f;
    motion->velocity.z = core_min(0.0f, motion->velocity.z);
  }
  v->x = motion->position.x;
  v->z = -motion->position.y;
  v->vx = motion->velocity.x;
  v->vz = -motion->velocity.y;
  v->angvel_x = motion->angular_velocity.x;
  v->angvel_y = v->yaw_rate = motion->angular_velocity.z;
  v->angvel_z = -motion->angular_velocity.y;
  NativeQuat orientation = basis_to_quat(basis);
  v->quat_w = orientation.w;
  v->quat_x = orientation.x;
  v->quat_y = orientation.z;
  v->quat_z = -orientation.y;
  v->yaw = core_atan2(-basis[1], basis[4]);
  v->roll = core_atan2(basis[6], core_sqrt(1.0f - basis[6] * basis[6]));
  v->pitch = core_atan2(basis[7], core_sqrt(1.0f - basis[7] * basis[7]));
}

static int core_road_forces(gf3044_race_session *s, float dt, float steer,
                            int drift_pressed, int drift_released, float boost_mult,
                            float slope_x, float slope_z) {
  core_compute_loads(s, dt, slope_x, slope_z);
  gf3044_core_state *forces = &s->forces;
  const gf3044_race_config *cfg = &s->cfg;
  gf3044_race_vehicle *v = &s->vehicle;
  forces->dt = dt;
  forces->time_now = (float)(s->substeps * CORE_STEP_MS);
  forces->throttle = v->throttle;
  forces->brake = v->brake;
  forces->steer_mag = core_abs(steer);
  forces->steer_sign = steer < 0.0f ? -1.0f : 1.0f;
  forces->v_forward = v->forward_speed;
  forces->v_lateral = v->lateral_speed;
  forces->speed_world = v->world_speed;
  forces->yaw_rate = v->yaw_rate;
  forces->mass = cfg->mass;
  forces->coef_6f4 = cfg->grip_brake;
  forces->coef_6f8 = cfg->slip_brake;
  forces->field_6bc = cfg->forward_accel * boost_mult;
  forces->field_b44 = 1.0f;
  forces->g_720 = cfg->drift_escape_force * boost_mult;
  forces->g_6c8 = cfg->backward_accel;
  forces->b0c = 1.0f;
  const float *basis = s->motion.basis;
  forces->a38_x = basis[0];
  forces->a38_y = basis[3];
  forces->a38_z = basis[6];
  forces->a44_x = basis[2];
  forces->a44_y = basis[5];
  forces->a44_z = basis[8];
  forces->a50_x = -basis[1];
  forces->a50_y = -basis[4];
  forces->a50_z = -basis[7];
  forces->c9c8_x = s->motion.support_normal.x;
  forces->c9c8_y = s->motion.support_normal.y;
  forces->c9c8_z = s->motion.support_normal.z;
  forces->c0_x = v->vx;
  forces->c0_y = -v->vz;
  forces->c0_z = v->vertical_speed + s->motion.velocity.z;
  forces->acc_x = 0.0f;
  forces->acc_y = 0.0f;
  forces->acc_z = 0.0f;
  forces->max_steer_deg = cfg->max_steer_deg;
  forces->steer_constraint = cfg->steer_constraint;
  forces->steer_factor = 1.0f;
  forces->front_grip = cfg->front_grip;
  forces->rear_grip = cfg->rear_grip;
  forces->corner_draw_factor = cfg->corner_draw_factor;
  forces->drift_trigger_time = cfg->drift_trigger_time;
  forces->drift_trigger_factor = cfg->drift_trigger_factor;
  forces->drift_slip_factor = cfg->drift_slip_factor;
  forces->drift_lean_factor = cfg->drift_lean_factor;
  forces->steer_lean_factor = cfg->steer_lean_factor;
  forces->rec_drift_mul[0] = 1.0f;
  forces->drift_max_gauge = cfg->drift_max_gauge;

  int released_active = drift_released && forces->drift_input != 0.0f;
  if (drift_released) forces->drift_input = 0.0f;
  if (drift_pressed && forces->linger <= 0.0f) {
    forces->drift_input = 1.0f;
    forces->trigger = 1.0f;
    forces->miniboost_latch = v->forward_speed > 0.0f;
    forces->drift_event = 0.0f;
    forces->gauge_elapsed = 0.0f;
  }
  gf3044_a387c0_drivetrain(forces);
  NativeVec3 drive = {forces->acc_x, forces->acc_y, forces->acc_z};
  int trigger = forces->trigger != 0.0f;
  int linger = forces->linger > 0.0f;
  if (released_active) forces->slip_state = 1.0f;
  int window_live = s->substeps < s->input.mini_boost_until_step;
  forces->miniboost_window = window_live
    ? (s->input.mini_boost_until_step - s->substeps) * dt : 0.0f;
  gf3044_a39040_surface0(forces);
  if (!window_live && forces->miniboost_window > 0.0f) {
    s->input.mini_boost_until_step = s->substeps +
      (unsigned int)(forces->miniboost_window / dt + 0.5f);
  }
  v->steer = forces->steer;
  core_integrate_road(s, drive);
  float speed_squared = forces->v_forward * forces->v_forward + forces->v_lateral * forces->v_lateral;
  if (speed_squared <= 25.0f) return 0;
  if (trigger) return 1;
  return forces->drift_input || forces->slip_state || linger ? 2 : 0;
}

static void core_drift_phase(gf3044_race_session *s, int phase, float steer, float dt) {
  gf3044_race_vehicle *v = &s->vehicle;
  if (phase) {
    if (!v->drifting) {
      core_event_push(s, 11u, 0.0f, v->forward_speed);
      s->drift.time = 0.0f;
      s->drift.steer = steer;
      s->drift.pose_time = 0.0f;
    }
    if (steer != 0.0f) s->drift.steer = steer;
    s->drift.time += dt;
    v->drift_time = s->drift.time;
  } else {
    if (v->drifting) {
      core_event_push(s, 12u, s->drift.time, v->gauge);
      if (!v->grounded) s->drift.pose_time = 0.45f;
      s->forces.drift_event = 0.0f;
      s->forces.gauge_elapsed = 0.0f;
    }
    if (v->grounded) s->drift.pose_time = core_max(0.0f, s->drift.pose_time - dt);
  }
  v->drift_phase = phase;
  v->drifting = phase != 0;
  v->drift_pose = v->drifting || s->drift.pose_time > 0.0f;
}

static void core_drift_gauge(gf3044_race_session *s) {
  gf3044_race_vehicle *v = &s->vehicle;
  gf3044_core_state *forces = &s->forces;
  forces->gauge_flag_188 = v->grounded;
  forces->gauge = v->gauge;
  gf3044_gauge_step(forces, v->forward_speed, v->lateral_speed, forces->drift_event);
  v->gauge = forces->gauge;
  if (v->gauge >= forces->drift_max_gauge) {
    v->gauge -= forces->drift_max_gauge;
    if (v->n2o < 2) v->n2o += 1;
    core_event_push(s, 13u, v->gauge, (float)v->n2o);
  }
}

static void core_step_internal(gf3044_race_session *s, float throttle, float brake,
                               float steer, int drift, int boost) {
  gf3044_race_vehicle *v = &s->vehicle;
  gf3044_race_config *cfg = &s->cfg;
  float dt = (float)(CORE_STEP_MS / 1000.0);
  s->substeps += 1u;
  v->step = (int)s->substeps;
  v->time = (float)(s->substeps * CORE_STEP_MS / 1000.0);

  if (v->grounded && s->direction_jump_cooldown > 0.0f) {
    s->direction_jump_cooldown = core_max(0.0f, s->direction_jump_cooldown - dt);
  }

  throttle = core_clamp(throttle, 0.0f, 1.0f);
  brake = core_clamp(brake, 0.0f, 1.0f);
  steer = steer == 0.0f ? 0.0f : core_clamp(steer, -1.0f, 1.0f);
  int throttle_down = throttle > 0.01f;
  int brake_down = brake > 0.01f;
  int throttle_edge = throttle_down && !s->input.throttle_down;
  int boost_edge = boost && !s->input.boost_down;
  int drift_pressed = drift && !s->input.drift_was_down;
  int drift_released = !drift && s->input.drift_was_down;
  s->input.throttle_down = throttle_down;
  s->input.brake_down = brake_down;
  s->input.boost_down = boost;
  s->input.drift_was_down = drift;
  v->throttle = throttle;
  v->brake = brake;

  float sy = core_sin(v->yaw), cy = core_cos(v->yaw);
  float rx = cy, rz = -sy;
  float fx = sy, fz = cy;

  /* ---- four-wheel support ------------------------------------------- */
  float wheel_ground[4];
  int wheel_hit[4];
  float wheel_x[4];
  float wheel_z[4];
  int wheel_count = 0;
  int front_count = 0, rear_count = 0;
  float front_sum = 0.0f, rear_sum = 0.0f;
  float slope_x = 0.0f, slope_z = 0.0f;
  core_ground_hit center;
  center.hit = 0;
  center.y = v->y;
  for (int i = 0; i < 4; ++i) {
    wheel_ground[i] = v->y;
    wheel_hit[i] = 0;
    wheel_x[i] = v->x;
    wheel_z[i] = v->z;
  }
  int center_hit = 0;
  float center_y = v->y;
  if (s->track_triangles > 0u) {
    const float offsets[4][2] = {
      {CORE_FRONT_HALF_TRACK, CORE_FRONT_AXLE},
      {-CORE_FRONT_HALF_TRACK, CORE_FRONT_AXLE},
      {CORE_REAR_HALF_TRACK, CORE_REAR_AXLE},
      {-CORE_REAR_HALF_TRACK, CORE_REAR_AXLE},
    };
    for (int i = 0; i < 4; ++i) {
      float ox = offsets[i][0], oz = offsets[i][1];
      float wx = v->x + rx * ox + fx * oz;
      float wz = v->z + rz * ox + fz * oz;
      float ceiling = v->grounded ? v->y + CORE_STEP_UP : v->y + 0.18f;
      core_ground_hit hit;
      core_ground_query(s, wx, wz, v->y, ceiling, v->y - 40.0f, &hit);
      wheel_hit[i] = hit.hit;
      wheel_ground[i] = hit.hit ? hit.y : v->y;
      wheel_x[i] = wx;
      wheel_z[i] = wz;
      if (hit.hit) {
        wheel_count += 1;
        if (i < 2) { front_sum += hit.y; front_count += 1; }
        else { rear_sum += hit.y; rear_count += 1; }
      }
    }
    core_ground_query(s, v->x, v->z, v->y,
                      v->grounded ? v->y + CORE_STEP_UP : v->y + 0.18f,
                      v->y - 40.0f, &center);
    if (center.hit) {
      center_hit = 1;
      center_y = center.y;
      slope_x = center.slope_x;
      slope_z = center.slope_z;
      v->support_height = center.y;
    }
  }
  /* The contact plane, not the mean of four wheels, is the ride height. At a
     crest the rear axle still sits on the upper deck while the front has
     crossed the lip; averaging keeps the kart glued past the takeoff point. */
  float support_y = v->y;
  if (wheel_count > 0) {
    float front = front_count > 0 ? front_sum / (float)front_count : -1.0e30f;
    float rear = rear_count > 0 ? rear_sum / (float)rear_count : -1.0e30f;
    if (front_count > 0 && rear_count > 0) {
      float slope = (front - rear) / (CORE_FRONT_AXLE - CORE_REAR_AXLE);
      support_y = front - slope * CORE_FRONT_AXLE;
    } else if (front_count > 0) {
      support_y = front;
    } else {
      support_y = rear;
    }
    if (center_hit) {
      support_y = core_clamp(support_y, center_y - 0.09f, center_y + 0.09f);
    }
  }

  /* ---- ground state and vertical motion ----------------------------- */
  int was_grounded = v->grounded;
  if (was_grounded) {
    if (wheel_count > 0 && support_y > v->y - 0.45f) {
      v->y = support_y;
      v->vertical_speed = slope_x * v->vx + slope_z * v->vz;
      v->grounded = 1;
    } else if (wheel_count > 0 && v->planar_speed > 7.0f) {
      v->grounded = 0;
    } else if (wheel_count == 0) {
      /* Keep the last supported vertical velocity; the post-move crest
         check decides whether a smooth lintel becomes a launch. */
      v->grounded = 0;
    }
  } else {
    v->vertical_speed -= (cfg->gravity > 0.0f ? cfg->gravity : 58.8f) * dt;
    v->y += v->vertical_speed * dt;
    /* Evaluate contact at the end-of-substep XZ position. Sampling the old
       position re-grounds a kart on the lip it has already left. Contact
       only counts on the way down. */
    core_ground_hit projected;
    core_ground_query(s, v->x + v->vx * dt, v->z + v->vz * dt,
                      v->y, v->y + 0.18f, v->y - 40.0f, &projected);
    if (projected.hit && v->y <= projected.y + 0.005f &&
        v->vertical_speed <= 0.0f) {
      float impact = core_max(0.0f, -v->vertical_speed);
      v->y = projected.y;
      v->grounded = 1;
      v->support_height = projected.y;
      v->vertical_speed = projected.slope_x * v->vx + projected.slope_z * v->vz;
      s->support_surface = projected.y;
      s->support_surface_valid = 1u;
      s->road_climb_speed = v->vertical_speed;
      s->crest_separation = 0.0f;
      if (impact > 2.0f) core_event_push(s, 2u, impact, projected.y);
    }
  }
  if (v->grounded && wheel_count == 0) v->grounded = 0;

  /* The mechanic state machine is owned here, not in the host. A booster
     surface starts the statically confirmed 1.5x/1500 ms native 0x952040
     state; a direction-jump surface overwrites world velocity and clears
     ground for the following vertical integration. */
  if (s->mechanic_triangles > 0u && v->grounded) {
    unsigned int index = 0;
    int mechanic_jump = 0;
    float center_ground = center.hit ? center.y : v->y;
    if (s->direction_jump_cooldown <= 0.0f) {
      int hit = core_mechanic_find(s, GF3044_RACE_MECHANIC_KIND_DIRECTION_JUMP,
                                   v->x, v->z, center_ground, &index);
      for (int i = 0; !hit && i < 4; ++i) {
        if (!wheel_hit[i]) continue;
        hit = core_mechanic_find(s, GF3044_RACE_MECHANIC_KIND_DIRECTION_JUMP,
                                 wheel_x[i], wheel_z[i], wheel_ground[i], &index);
      }
      if (hit) {
        gf3044_race_mechanic *m = &core_mechanics()[index];
        float scale = (m->kind & GF3044_RACE_MECHANIC_KIND_SCALE_FLAG) ? 1.2f : 1.0f;
        float vx = m->param[0] * scale;
        float vy = m->param[2] * scale;
        float vz = -m->param[1] * scale;
        if (core_is_finite(vx) && core_is_finite(vy) && core_is_finite(vz)) {
          v->vx = vx;
          v->vy = vy;
          v->vz = vz;
          v->vertical_speed = vy;
          v->grounded = 0;
          s->direction_jump_cooldown = 0.3f;
          s->mechanic_jump_count += 1u;
          core_event_push(s, 15u, vy, m->param[0]);
          core_refresh_speeds(s);
          mechanic_jump = 1;
        }
      }
    }
    if (!mechanic_jump && v->boost_kind != 3 && v->boost_kind != 4) {
      int hit = core_mechanic_find(s, GF3044_RACE_MECHANIC_KIND_BOOST_PAD,
                                   v->x, v->z, center_ground, &index);
      for (int i = 0; !hit && i < 4; ++i) {
        if (!wheel_hit[i]) continue;
        hit = core_mechanic_find(s, GF3044_RACE_MECHANIC_KIND_BOOST_PAD,
                                 wheel_x[i], wheel_z[i], wheel_ground[i], &index);
      }
      if (hit) core_begin_boost(s, 4, 1.5f);
    }
  }

  int grounded = v->grounded;
  v->front_contact = (wheel_hit[0] && wheel_hit[1]) ? 1.0f :
    (wheel_hit[0] || wheel_hit[1] ? 0.5f : 0.0f);
  v->rear_contact = (wheel_hit[2] && wheel_hit[3]) ? 1.0f :
    (wheel_hit[2] || wheel_hit[3] ? 0.5f : 0.0f);
  for (int i = 0; i < 4; ++i) {
    float travel = wheel_hit[i] ? wheel_ground[i] - v->y : -0.055f;
    v->wheel_travel[i] = core_clamp(travel, -0.12f, 0.12f);
  }

  /* ---- boost timers -------------------------------------------------- */
  if (v->boost_remaining > 0.0f) {
    v->boost_remaining -= dt;
    v->boost_elapsed += dt;
    if (v->boost_remaining <= 0.0f) {
      v->boost_remaining = 0.0f;
      v->boost_kind = 0;
      v->boost_elapsed = 0.0f;
    }
  }
  float start_window = cfg->start_boost_window > 0.0f ? cfg->start_boost_window : 0.1f;
  if (!s->input.start_boost_consumed &&
      (s->input.start_boost_primed || (throttle_edge && v->time <= start_window)) &&
      v->boost_remaining <= 0.0f) {
    s->input.start_boost_consumed = 1;
    s->input.start_boost_primed = 0;
    core_begin_boost(s, 1, cfg->start_boost_duration > 0.0f ? cfg->start_boost_duration : 0.5f);
  }
  s->input.start_boost_primed = 0;
  if (boost_edge && throttle_down && v->n2o > 0 &&
      (v->boost_kind == 0 || v->boost_kind == 2)) {
    v->n2o -= 1;
    core_begin_boost(s, 3, cfg->boost_duration > 0.0f ? cfg->boost_duration : 3.0f);
  } else if (throttle_edge && v->boost_kind == 0 && s->substeps < s->input.mini_boost_until_step) {
    s->input.mini_boost_until_step = 0;
    core_begin_boost(s, 2, cfg->mini_boost_duration > 0.0f ? cfg->mini_boost_duration : 0.5f);
  }
  float boost_mult = core_boost_multiplier(s);

  /* ---- planar forces ------------------------------------------------- */
  if (grounded) {
    int phase = core_road_forces(s, dt, steer, drift_pressed, drift_released,
                                 boost_mult, slope_x, slope_z);
    core_drift_phase(s, phase, steer, dt);
  } else {
    s->motion.dt = 0.0f;
    core_drift_phase(s, 0, steer, dt);
    s->forces.drift_input = 0.0f;
    s->forces.trigger = 0.0f;
    s->forces.trigger_timer = 0.0f;
    s->forces.linger = 0.0f;
    s->forces.slip_state = 0.0f;
    s->forces.miniboost_latch = 0.0f;
    /* Inferred Web flight response ported from the TS vehicle scheme: when
       the drift has been released, a bounded yaw spring aligns the residual
       drift angle to horizontal travel. The extra damping is an inferred
       stabilizer, not a native GF3044 constant; yaw remains a free state. */
    if (!drift && v->drift_pose) {
      float speed = v->planar_speed;
      float flight_slip = speed > 5.0f && v->forward_speed > 0.0f
        ? core_clamp(v->lateral_speed / speed, -0.5f, 0.5f)
        : 0.0f;
      float flight_yaw = 5.0f;
      v->yaw_rate += (flight_yaw * flight_yaw * flight_slip -
        2.0f * flight_yaw * v->yaw_rate) * dt;
    }
    v->yaw_rate *= core_exp_neg(-dt * 1.25f);
    v->yaw_rate = core_clamp(v->yaw_rate, -5.0f, 5.0f);
    float fwd = v->forward_speed * core_exp_neg(-dt * 0.02f);
    float lat = v->lateral_speed * core_exp_neg(-dt * 0.15f);
    v->vx = fwd * sy + lat * cy;
    v->vz = fwd * cy - lat * sy;
    v->x += v->vx * dt;
    v->z += v->vz * dt;
    v->yaw = core_wrap(v->yaw + v->yaw_rate * dt, CORE_PI);
  }

  /* ---- wall collision ------------------------------------------------ */
  if (s->track_triangles > 0u) {
    core_wall_hit wall;
    core_wall_query(s, v->x, v->y, v->z, CORE_VEHICLE_RADIUS, &wall);
    if (wall.hit) {
      v->x += wall.nx * wall.depth;
      v->z += wall.nz * wall.depth;
      float vn = v->vx * wall.nx + v->vz * wall.nz;
      if (vn < 0.0f) {
        float restitution = cfg->wall_restitution >= 0.0f ? cfg->wall_restitution : 0.5f;
        v->vx -= (1.0f + restitution) * vn * wall.nx;
        v->vz -= (1.0f + restitution) * vn * wall.nz;
        v->vx *= 0.93f;
        v->vz *= 0.93f;
        if (-vn > 1.5f && (int)s->substeps - (int)s->reserved[1] > 20) {
          v->collision_count += 1;
          v->impact_speed = -vn;
          s->reserved[1] = s->substeps;
          core_event_push(s, 1u, -vn, wall.nx);
          if (v->gauge > 0.0f) v->gauge *= 0.5f;
        }
      }
    }
  }

  /* ---- ground follow at the new position ----------------------------- */
  if (v->grounded) {
    core_ground_hit center;
    core_ground_query(s, v->x, v->z, v->y, v->y + CORE_STEP_UP, v->y - 1.0f, &center);
    if (center.hit) {
      float gravity = cfg->gravity > 0.0f ? cfg->gravity : 58.8f;
      float surface = center.y;
      float road_step = s->support_surface_valid ? surface - s->support_surface : 0.0f;
      float road_speed = road_step / dt;
      float road_alpha = 1.0f - core_exp_neg(-dt / 0.04f);
      if (!s->support_surface_valid) {
        s->road_climb_speed = road_speed;
      } else {
        s->road_climb_speed += (road_speed - s->road_climb_speed) * road_alpha;
      }
      /* Ported from the TS Web crest separator (inferred, no native trace):
         compare the filtered road climb against free fall. A smooth constant
         descent keeps the separation near zero; a crest where the deck falls
         away accumulates it and launches with the incoming vertical
         velocity. */
      float crest_velocity = s->road_climb_speed - gravity * dt;
      s->crest_separation += crest_velocity * dt - road_step;
      if (s->crest_separation < -0.2f) s->crest_separation = -0.2f;
      int over_crest = s->support_surface_valid && s->crest_separation > 0.0f;
      int crest_takeoff = over_crest && s->crest_separation > 0.08f &&
        (crest_velocity >= 2.5f ||
         (v->planar_speed >= 20.0f && crest_velocity - road_speed >= 2.5f));
      if (crest_takeoff) {
        v->grounded = 0;
        v->vertical_speed = crest_velocity;
        v->y = surface;
        v->y += crest_velocity * dt;
        s->support_surface_valid = 0u;
        s->crest_separation = 0.0f;
      } else {
        v->y = surface;
        v->support_height = surface;
        v->vertical_speed = center.slope_x * v->vx + center.slope_z * v->vz;
        slope_x = center.slope_x;
        slope_z = center.slope_z;
        s->support_surface = surface;
        s->support_surface_valid = 1u;
        if (s->crest_separation < 0.0f) s->crest_separation = 0.0f;
      }
    } else {
      v->grounded = 0;
      s->support_surface_valid = 0u;
    }
  }

  core_refresh_speeds(s);
  if (grounded && v->drifting) core_drift_gauge(s);
  v->gauge = core_clamp(v->gauge, 0.0f, cfg->drift_max_gauge > 0.0f ? cfg->drift_max_gauge : 4300.0f);
  v->gauge01 = v->gauge / (cfg->drift_max_gauge > 0.0f ? cfg->drift_max_gauge : 4300.0f);
  if (v->grounded != was_grounded) {
    /* Preserve the attitude at the support boundary, then converge. */
    s->attitude_roll = v->roll;
    s->attitude_pitch = v->pitch;
  }
  if (!v->grounded) {
    s->motion.dt = 0.0f;
    /* Keep the drift bank through flight, then let it return to upright.
       The bank is driven by lateral travel, not by the residual yaw rate, so
       a spinning takeoff cannot flip the body. */
    float roll_target = v->drift_pose
      ? core_clamp(-v->lateral_speed * 0.009f, -0.11f, 0.11f)
      : 0.0f;
    float pitch_target = core_clamp(
      -core_atan2(v->vertical_speed, core_max(5.0f, v->planar_speed)),
      -0.5f, 0.5f);
    float attitude_blend = 1.0f - core_exp_neg(-dt * 7.0f);
    s->attitude_roll += (roll_target - s->attitude_roll) * attitude_blend;
    s->attitude_pitch += (pitch_target - s->attitude_pitch) * attitude_blend;
    v->roll = core_clamp(s->attitude_roll, -0.22f, 0.22f);
    v->pitch = core_clamp(s->attitude_pitch, -0.5f, 0.5f);
    core_quat_from_euler(v->yaw, v->pitch, v->roll, &v->quat_x);
    v->angvel_x = 0.0f;
    v->angvel_y = v->yaw_rate;
    v->angvel_z = 0.0f;
  }

  /* ---- route, laps and finish ---------------------------------------- */
  if (s->route_points >= 2u) {
    core_route_sample route;
    core_route_query(s, v->x, v->y, v->z, s->race.route_hint, &route);
    if (route.valid) {
      float previous = s->race.progress;
      float delta = route.s - previous;
      float length = s->track_length > 0.0f ? s->track_length : 1.0f;
      float half = length * 0.5f;
      s->race.route_hint = route.index;
      s->race.progress = route.s;
      s->race.lap_progress = route.s / length;
      s->race.lateral_offset = route.lateral;
      s->race.route_index = route.index;
      s->race.on_road = route.on_road;
      s->race.route_x = route.x;
      s->race.route_y = route.y;
      s->race.route_z = route.z;
      s->race.route_width = route.width;
      s->race.forward[0] = route.fx;
      s->race.forward[1] = route.fy;
      s->race.forward[2] = route.fz;
      s->race.up[0] = route.ux;
      s->race.up[1] = route.uy;
      s->race.up[2] = route.uz;
      s->race.right[0] = route.rx;
      s->race.right[1] = route.ry;
      s->race.right[2] = route.rz;

      if (!s->race.finished) {
        if (!route.on_road && core_abs(route.lateral) > route.width + 6.0f) {
          s->race.off_course += dt;
        } else {
          s->race.off_course = 0.0f;
        }
        if (s->race.off_course > 3.0f || v->y < route.y - 25.0f ||
            core_reset_plane_query(s, v->x, v->y, v->z)) {
          core_respawn(s, route.index, 1);
        } else {
          if (delta > half) s->race.lap_armed = 0;
          if (!s->race.lap_armed && delta > 0.0f && delta <= half &&
              route.s > length * 0.2f && route.s < length * 0.8f) {
            s->race.lap_armed = 1;
          }
          int wrapped = s->race.lap_armed && delta < -half &&
            previous > length * 0.7f && route.s < length * 0.3f;
          s->race.lap_armed = s->race.lap_armed && !wrapped;
          if (wrapped) {
            float lap_time = v->time - s->race.lap_start;
            s->race.lap += 1;
            s->race.last_lap = lap_time;
            if (lap_time < s->race.best_lap) s->race.best_lap = lap_time;
            s->race.lap_start = v->time;
            core_event_push(s, 6u, (float)s->race.lap, lap_time);
            if (s->race.lap >= s->race.laps_target) {
              s->race.finished = 1;
              s->race.finish_time = v->time;
              s->race.finish_count += 1;
              core_event_push(s, 9u, v->time, (float)s->race.lap);
            }
          }
        }

        float route_dot = sy * route.fx + cy * route.fz;
        int wrong = route_dot < -0.35f && core_abs(v->forward_speed) > 3.0f;
        if (wrong != (int)s->race.wrong_way) {
          s->race.wrong_way = wrong;
          core_event_push(s, wrong ? 7u : 8u, route_dot, 0.0f);
        }
      } else {
        s->race.off_course = 0.0f;
        if (s->race.wrong_way) {
          s->race.wrong_way = 0;
          core_event_push(s, 8u, 0.0f, 0.0f);
        }
      }
    }
  }

  core_update_camera(s, dt, 0);
  v->drift_steer = s->drift.steer;
}

/* --------------------------------------------------------------- exports */

#define EXPORT(name) __attribute__((export_name(name)))

static void core_default_config(gf3044_race_config *c) {
  core_zero(c, sizeof(*c));
  c->version = GF3044_RACE_ABI_VERSION;
  c->laps = 2u;
  c->mass = 100.0f;
  c->forward_accel = 2304.0f;
  c->backward_accel = 1775.0f;
  c->grip_brake = 2070.0f;
  c->slip_brake = 1415.0f;
  c->drag_factor = 0.667f;
  c->air_friction = 3.0f;
  c->boost_accel_factor = 1.5f;
  c->max_steer_deg = 10.0f;
  c->drift_max_gauge = 4300.0f;
  c->drift_gauge_scale = 3.7f;
  c->drift_stop_speed = 5.0f;
  c->drift_trigger_time = 0.2f;
  c->mini_boost_duration = 0.5f;
  c->mini_boost_window = 0.5f;
  c->boost_duration = 3.0f;
  c->start_boost_duration = 0.5f;
  c->start_boost_window = 0.1f;
  c->wall_restitution = 0.5f;
  c->half_width = 0.80756f;
  c->half_length = 0.85441f;
  c->gravity = 58.8f;
  c->camera_distance = 5.4f;
  c->camera_height = 2.15f;
  c->camera_fov = 62.0f;
  c->steer_constraint = 24.61f;
  c->front_grip = 49.0f;
  c->rear_grip = 49.0f;
  c->corner_draw_factor = 0.254f;
  c->drift_trigger_factor = 0.2f;
  c->drift_slip_factor = 0.2f;
  c->drift_escape_force = 4200.0f;
  c->drift_lean_factor = 0.06f;
  c->steer_lean_factor = 0.01f;
  c->support_half_width = 0.7667911648750305f;
  c->support_half_length = 0.8172281980514526f;
}

static void core_reset_session(void) {
  gf3044_race_session *s = core_session();
  core_zero(s, sizeof(*s));
  s->magic = 0x47523330u; /* "GR30" */
  s->initialized = 1u;
  core_default_config(&s->cfg);
  core_vehicle_identity(s);
  core_race_identity(s);
  core_input_identity(s);
  core_camera_reset(s);
  core_grid_clear();
}

EXPORT("gf3044RaceAbiVersion") int gf3044_race_abi_version(void) {
  return GF3044_RACE_ABI_VERSION;
}
EXPORT("gf3044RaceConfigSize") int gf3044_race_config_size(void) {
  return (int)sizeof(gf3044_race_config);
}
EXPORT("gf3044RaceStateSize") int gf3044_race_state_size(void) {
  return (int)sizeof(gf3044_race_vehicle);
}
EXPORT("gf3044RaceCameraSize") int gf3044_race_camera_size(void) {
  return (int)sizeof(gf3044_race_camera);
}
EXPORT("gf3044RaceRaceSize") int gf3044_race_race_size(void) {
  return (int)sizeof(gf3044_race_state);
}
EXPORT("gf3044RaceSessionOffset") int gf3044_race_session_offset(void) {
  return (int)GF3044_RACE_SESSION_BASE;
}
EXPORT("gf3044RaceStateOffset") int gf3044_race_vehicle_offset(void) {
  gf3044_race_session *s = core_session();
  return (int)(GF3044_RACE_SESSION_BASE +
    (unsigned int)((unsigned long)&s->vehicle - (unsigned long)s));
}
EXPORT("gf3044RaceCameraOffset") int gf3044_race_camera_offset(void) {
  gf3044_race_session *s = core_session();
  return (int)(GF3044_RACE_SESSION_BASE +
    (unsigned int)((unsigned long)&s->camera - (unsigned long)s));
}
EXPORT("gf3044RaceRaceStateOffset") int gf3044_race_racestate_offset(void) {
  gf3044_race_session *s = core_session();
  return (int)(GF3044_RACE_SESSION_BASE +
    (unsigned int)((unsigned long)&s->race - (unsigned long)s));
}
EXPORT("gf3044RaceConfigOffset") int gf3044_race_config_offset(void) {
  return (int)GF3044_RACE_CONFIG_BASE;
}
EXPORT("gf3044RaceTrackOffset") int gf3044_race_track_offset(void) {
  return (int)GF3044_RACE_TRACK_BASE;
}
EXPORT("gf3044RaceTrackCapacity") int gf3044_race_track_capacity(void) {
  return (int)GF3044_RACE_TRACK_CAPACITY;
}
EXPORT("gf3044RaceRouteOffset") int gf3044_race_route_offset(void) {
  return (int)GF3044_RACE_ROUTE_BASE;
}
EXPORT("gf3044RaceRouteCapacity") int gf3044_race_route_capacity(void) {
  return (int)GF3044_RACE_ROUTE_CAPACITY;
}
EXPORT("gf3044RaceMechanicOffset") int gf3044_race_mechanic_offset(void) {
  return (int)GF3044_RACE_MECHANIC_BASE;
}
EXPORT("gf3044RaceMechanicCapacity") int gf3044_race_mechanic_capacity(void) {
  return (int)GF3044_RACE_MECHANIC_CAPACITY;
}
EXPORT("gf3044RaceMechanicCommit") int gf3044_race_mechanic_commit(unsigned int count) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  if (count > GF3044_RACE_MECHANIC_CAPACITY) return -2;
  gf3044_race_mechanic *items = core_mechanics();
  for (unsigned int i = 0; i < count; ++i) {
    gf3044_race_mechanic *m = &items[i];
    int kind = core_mechanic_kind(m);
    if (kind != GF3044_RACE_MECHANIC_KIND_BOOST_PAD &&
        kind != GF3044_RACE_MECHANIC_KIND_DIRECTION_JUMP) {
      return -3;
    }
    for (int v = 0; v < 3; ++v) {
      for (int axis = 0; axis < 3; ++axis) {
        if (!core_is_finite(m->vertices[v][axis])) return -4;
      }
    }
    for (int axis = 0; axis < 3; ++axis) {
      if (!core_is_finite(m->normal[axis]) || !core_is_finite(m->param[axis])) {
        return -4;
      }
    }
    if (core_abs(m->normal[1]) < 1.0e-6f) return -5;
  }
  core_mechanic_commit_state(s, count);
  return (int)count;
}
EXPORT("gf3044RaceMechanicCount") int gf3044_race_mechanic_count(void) {
  return (int)core_session()->mechanic_triangles;
}
EXPORT("gf3044RaceMechanicStatus") int gf3044_race_mechanic_status_export(void) {
  return core_mechanic_status(core_session());
}
EXPORT("gf3044RaceMechanicBoostCount") int gf3044_race_mechanic_boost_count(void) {
  return (int)core_session()->mechanic_boost_count;
}
EXPORT("gf3044RaceMechanicDirectionJumpCount")
int gf3044_race_mechanic_direction_jump_count(void) {
  return (int)core_session()->mechanic_jump_count;
}
EXPORT("gf3044RaceMechanicDirectionJumpCooldown")
float gf3044_race_mechanic_direction_jump_cooldown(void) {
  return core_session()->direction_jump_cooldown;
}
EXPORT("gf3044RaceEventOffset") int gf3044_race_event_offset(void) {
  gf3044_race_session *s = core_session();
  return (int)(GF3044_RACE_SESSION_BASE +
    (unsigned int)((unsigned long)&s->events[0] - (unsigned long)s));
}
EXPORT("gf3044RaceEventCount") int gf3044_race_event_count(void) {
  return (int)core_session()->event_count;
}
EXPORT("gf3044RaceEventHead") int gf3044_race_event_head(void) {
  return (int)core_session()->event_head;
}
EXPORT("gf3044RaceReset") int gf3044_race_reset(void) {
  core_reset_session();
  return 0;
}
EXPORT("gf3044RaceConfigCommit") int gf3044_race_config_commit(void) {
  gf3044_race_session *s = core_session();
  gf3044_race_config *incoming =
    (gf3044_race_config *)(unsigned long)GF3044_RACE_CONFIG_BASE;
  if (!s->initialized) core_reset_session();
  if (incoming->version != GF3044_RACE_ABI_VERSION ||
      !core_is_finite(incoming->steer_constraint) || incoming->steer_constraint <= 0.0f ||
      !core_is_finite(incoming->front_grip) || !core_is_finite(incoming->rear_grip) ||
      !core_is_finite(incoming->corner_draw_factor) ||
      !core_is_finite(incoming->drift_trigger_factor) ||
      !core_is_finite(incoming->drift_trigger_time) || incoming->drift_trigger_time <= 0.0f ||
      !core_is_finite(incoming->drift_slip_factor) ||
      !core_is_finite(incoming->drift_escape_force) ||
      !core_is_finite(incoming->drift_lean_factor) ||
      !core_is_finite(incoming->steer_lean_factor) ||
      !core_is_finite(incoming->support_half_width) || incoming->support_half_width <= 0.0f ||
      !core_is_finite(incoming->support_half_length) || incoming->support_half_length <= 0.0f) return -1;
  s->cfg = *incoming;
  if (s->cfg.laps == 0u) s->cfg.laps = 2u;
  if (!core_is_finite(s->cfg.mass) || s->cfg.mass <= 0.0f) s->cfg.mass = 100.0f;
  if (!core_is_finite(s->cfg.gravity) || s->cfg.gravity <= 0.0f) s->cfg.gravity = 58.8f;
  if (!core_is_finite(s->cfg.camera_fov) || s->cfg.camera_fov <= 0.0f) s->cfg.camera_fov = 62.0f;
  s->race.laps_target = (int)s->cfg.laps;
  s->camera.fov = s->cfg.camera_fov;
  return 0;
}
EXPORT("gf3044RaceTrackCommit") int gf3044_race_track_commit(unsigned int count) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  if (count > GF3044_RACE_TRACK_CAPACITY) return -2;
  s->track_triangles = count;
  s->reserved[0] = 0u;
  core_grid_clear();
  for (unsigned int i = 0; i < count; ++i) core_grid_add(i);
  return (int)count;
}
EXPORT("gf3044RaceRouteCommit")
int gf3044_race_route_commit(unsigned int count, float length, float half_width) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  if (count > GF3044_RACE_ROUTE_CAPACITY) return -2;
  if (!core_is_finite(length) || length <= 0.0f) return -3;
  s->route_points = count;
  s->track_length = length;
  s->track_half_width = core_is_finite(half_width) && half_width > 0.0f ? half_width : 12.0f;
  s->race.progress = 0.0f;
  s->race.lap_progress = 0.0f;
  s->race.route_hint = 0;
  return (int)count;
}
EXPORT("gf3044RaceSetPose")
int gf3044_race_set_pose(float x, float y, float z, float yaw) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  gf3044_race_vehicle *v = &s->vehicle;
  v->x = x; v->y = y; v->z = z; v->yaw = core_wrap(yaw, CORE_PI);
  v->vx = 0.0f; v->vy = 0.0f; v->vz = 0.0f;
  v->forward_speed = 0.0f; v->lateral_speed = 0.0f;
  v->planar_speed = 0.0f; v->world_speed = 0.0f;
  v->yaw_rate = 0.0f; v->vertical_speed = 0.0f;
  v->roll = 0.0f; v->pitch = 0.0f;
  v->steer = 0.0f;
  v->grounded = 1;
  v->quat_x = 0.0f;
  v->quat_y = core_sin(v->yaw * 0.5f);
  v->quat_z = 0.0f;
  v->quat_w = core_cos(v->yaw * 0.5f);
  core_reset_forces(s);
  s->direction_jump_cooldown = 0.0f;
  s->attitude_roll = 0.0f;
  s->attitude_pitch = 0.0f;
  s->race.off_course = 0.0f;
  if (s->track_triangles > 0u) {
    core_ground_hit hit;
    core_ground_query(s, x, z, y, y + 2.0f, y - 30.0f, &hit);
    if (hit.hit && core_abs(hit.y - y) < 3.0f) {
      v->y = hit.y;
      v->support_height = hit.y;
    }
  }
  core_seed_support_history(s, v->x, v->y, v->z);
  if (s->route_points >= 2u) {
    core_route_sample route;
    core_route_query(s, v->x, v->y, v->z, s->race.route_hint, &route);
    if (route.valid) {
      s->race.route_hint = route.index;
      s->race.route_index = route.index;
      s->race.lateral_offset = route.lateral;
      s->race.route_x = route.x; s->race.route_y = route.y; s->race.route_z = route.z;
      s->race.route_width = route.width;
    }
  }
  core_update_camera(s, 0.016f, 1);
  return 0;
}
EXPORT("gf3044RacePrimeStartBoost") int gf3044_race_prime_start_boost(void) {
  gf3044_race_session *s = core_session();
  s->input.start_boost_primed = 1;
  return 1;
}
EXPORT("gf3044RaceCancelStartBoost") int gf3044_race_cancel_start_boost(void) {
  gf3044_race_session *s = core_session();
  s->input.start_boost_primed = 0;
  return 0;
}
EXPORT("gf3044RaceBeginFinishCoast") int gf3044_race_begin_finish_coast(void) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  s->vehicle.boost_remaining = 0.0f;
  s->vehicle.boost_kind = 0;
  s->vehicle.boost_elapsed = 0.0f;
  core_reset_forces(s);
  s->input.start_boost_primed = 0;
  s->input.throttle_down = 0;
  s->input.brake_down = 0;
  s->input.boost_down = 0;
  s->direction_jump_cooldown = 0.0f;
  return 0;
}
EXPORT("gf3044RacePark") int gf3044_race_park(void) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  gf3044_race_vehicle *v = &s->vehicle;
  v->vx = 0.0f; v->vy = 0.0f; v->vz = 0.0f;
  v->forward_speed = 0.0f;
  v->lateral_speed = 0.0f;
  v->planar_speed = 0.0f;
  v->world_speed = 0.0f;
  v->vertical_speed = 0.0f;
  v->yaw_rate = 0.0f;
  v->steer = 0.0f;
  v->angvel_x = 0.0f;
  v->angvel_y = 0.0f;
  v->angvel_z = 0.0f;
  core_reset_forces(s);
  v->boost_elapsed = 0.0f;
  s->direction_jump_cooldown = 0.0f;
  return 0;
}
EXPORT("gf3044RaceResetFrameAccumulator") int gf3044_race_reset_frame_accumulator(void) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  s->frame_accumulator = 0.0;
  return 0;
}
EXPORT("gf3044RaceSetPoseWithSpeed")
int gf3044_race_set_pose_with_speed(float x, float y, float z, float yaw, float speed) {
  gf3044_race_set_pose(x, y, z, yaw);
  gf3044_race_session *s = core_session();
  if (!core_is_finite(speed)) speed = 0.0f;
  s->vehicle.vx = core_sin(s->vehicle.yaw) * speed;
  s->vehicle.vz = core_cos(s->vehicle.yaw) * speed;
  core_refresh_speeds(s);
  core_seed_support_history(s, s->vehicle.x, s->vehicle.y, s->vehicle.z);
  return 0;
}
EXPORT("gf3044RacePrimeThrottleHeld") int gf3044_race_prime_throttle_held(int held) {
  gf3044_race_session *s = core_session();
  s->input.throttle_down = held ? 1 : 0;
  return 0;
}
EXPORT("gf3044RaceSetRouteHint") int gf3044_race_set_route_hint(int index) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  if (index >= 0 && s->route_points > 0u) {
    s->race.route_hint = index % (int)s->route_points;
  }
  return s->race.route_hint;
}
EXPORT("gf3044RaceQueueInput")
int gf3044_race_queue_input(unsigned int at_step, float throttle, float brake, float steer,
                            int drift, int boost) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  if (at_step < s->substeps || at_step > 0x7fffffffu) return -1;
  if (!core_is_finite(throttle) || !core_is_finite(brake) || !core_is_finite(steer)) return -2;
  gf3044_race_command keys = { at_step, throttle, brake, steer, drift, boost };
  unsigned int tail = (s->input_head + s->input_count) % GF3044_RACE_INPUT_CAPACITY;
  if (s->input_count) {
    unsigned int last = (tail + GF3044_RACE_INPUT_CAPACITY - 1u) % GF3044_RACE_INPUT_CAPACITY;
    if (at_step < s->commands[last].at_step) return -1;
    if (at_step == s->commands[last].at_step) {
      s->commands[last] = keys;
      return 0;
    }
  }
  if (s->input_count == GF3044_RACE_INPUT_CAPACITY) return -3;
  s->commands[tail] = keys;
  s->input_count++;
  return 0;
}

static void core_live_input(gf3044_race_session *s, float throttle, float brake,
                            float steer, int drift, int boost) {
  if (!s->initialized) core_reset_session();
  s->input_count = 0;
  s->held = (gf3044_race_command){ s->substeps, throttle, brake, steer, drift, boost };
}

static void core_drive(gf3044_race_session *s) {
  if (s->input_count && s->commands[s->input_head].at_step == s->substeps) {
    s->held = s->commands[s->input_head];
    s->input_head = (s->input_head + 1u) % GF3044_RACE_INPUT_CAPACITY;
    s->input_count--;
  }
  const gf3044_race_command *keys = &s->held;
  core_step_internal(s, keys->throttle, keys->brake, keys->steer, keys->drift, keys->boost);
}

static int core_advance(gf3044_race_session *s, double elapsed_ms, int capture) {
  if (!__builtin_isfinite(elapsed_ms) || elapsed_ms <= 0.0) return 0;
  double max_elapsed = GF3044_RACE_FRAME_STEPS * CORE_STEP_MS;
  if (elapsed_ms > max_elapsed) elapsed_ms = max_elapsed;
  s->frame_accumulator += elapsed_ms;
  unsigned int steps = 0;
  while (s->frame_accumulator + CORE_CLOCK_EPSILON_MS >= CORE_STEP_MS &&
         steps < GF3044_RACE_FRAME_STEPS) {
    core_drive(s);
    s->frame_accumulator -= CORE_STEP_MS;
    if (capture) {
      gf3044_race_sample *sample = &s->samples[steps];
      sample->vehicle = s->vehicle;
      sample->camera = s->camera;
      sample->race = s->race;
    }
    steps++;
  }
  return (int)steps;
}

EXPORT("gf3044RaceReplayOffset") int gf3044_race_replay_offset(void) {
  return (int)(unsigned long)&core_session()->samples[0];
}
EXPORT("gf3044RaceReplayStride") int gf3044_race_replay_stride(void) {
  return (int)sizeof(gf3044_race_sample);
}
EXPORT("gf3044RaceAdvanceReplay")
int gf3044_race_advance_replay(double elapsed_ms) {
  gf3044_race_session *s = core_session();
  if (!s->initialized) core_reset_session();
  return core_advance(s, elapsed_ms, 1);
}
EXPORT("gf3044RaceStepSubstep")
int gf3044_race_step_substep(float throttle, float brake, float steer, int drift, int boost) {
  gf3044_race_session *s = core_session();
  core_live_input(s, throttle, brake, steer, drift, boost);
  core_drive(s);
  return 0;
}
EXPORT("gf3044RaceStepFrame")
int gf3044_race_step_frame(double elapsed_ms, float throttle, float brake, float steer,
                           int drift, int boost) {
  gf3044_race_session *s = core_session();
  core_live_input(s, throttle, brake, steer, drift, boost);
  return core_advance(s, elapsed_ms, 0);
}
EXPORT("gf3044RaceHash") unsigned int gf3044_race_hash(void) {
  gf3044_race_session *s = core_session();
  const unsigned int *words = (const unsigned int *)&s->vehicle;
  unsigned int count = (unsigned int)(sizeof(s->vehicle) / 4u);
  unsigned int hash = 2166136261u;
  for (unsigned int i = 0; i < count; ++i) {
    hash ^= words[i];
    hash *= 16777619u;
  }
  return hash;
}
EXPORT("gf3044RaceTrackGridEntries") int gf3044_race_track_grid_entries(void) {
  return (int)core_session()->reserved[0];
}
