#include <stdint.h>

typedef struct { float x, y, z; } Vec3;

enum { MAX_CANDIDATES = 256, GROUP_COUNT = 10 };
typedef struct {
    uint32_t group;
    Vec3 a, b, c, normal;
    uint32_t material;
    Vec3 surface, motion;
} Candidate;

typedef struct {
    Vec3 point, normal;
    float t;
    uint32_t material;
    Vec3 surface, motion;
} Hit;

typedef struct {
    Vec3 origin, direction;
    uint32_t flags, count;
    uint32_t kind;
    Hit hit;
    Candidate candidates[MAX_CANDIDATES];
} SceneRay;

_Static_assert(sizeof(Candidate) == 80, "candidate ABI");
_Static_assert(sizeof(Hit) == 56, "hit ABI");
_Static_assert(__builtin_offsetof(SceneRay, candidates) == 92, "scene ray ABI");
static SceneRay slot;

static Vec3 sub(Vec3 a, Vec3 b) {
    return (Vec3){a.x - b.x, a.y - b.y, a.z - b.z};
}

static Vec3 cross(Vec3 a, Vec3 b) {
    return (Vec3){a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x};
}

static float dot(Vec3 a, Vec3 b) {
    return (a.x*b.x + a.y*b.y) + a.z*b.z;
}

/* 968366, 96875A, 9CEC02. All three loops accept either determinant sign. */
static float intersect(const Candidate *row, Vec3 origin, Vec3 direction, uint32_t flags) {
    if (!flags && __builtin_fabsf(row->normal.z) < 0.65f) return -1.0f;
    const Vec3 ab = sub(row->b, row->a);
    const Vec3 ac = sub(row->c, row->a);
    const Vec3 p = cross(direction, ac);
    const float det = dot(ab, p);
    const int near_zero = row->group == 1 ? (double)det < 0.0001 : det < 0.0001f;
    if (det > -0.0001f && near_zero) return -1.0f;
    const float reciprocal = 1.0f / det;
    const Vec3 from_a = sub(origin, row->a);
    const float u = dot(from_a, p) * reciprocal;
    if (!(u >= 0.0f && u <= 1.0f)) return -1.0f;
    const Vec3 q = cross(from_a, ab);
    const float v = dot(direction, q) * reciprocal;
    if (!(v >= 0.0f && u + v <= 1.0f)) return -1.0f;
    const float t = dot(ac, q) * reciprocal;
    return t >= 0.0f && t <= 1.0f ? t : -1.0f;
}

static Hit make_hit(const Candidate *row, float t) {
    const Vec3 origin = slot.origin, direction = slot.direction;
    Hit hit = {
        .point = {origin.x + direction.x*t, origin.y + direction.y*t, origin.z + direction.z*t},
        .normal = row->normal, .t = t, .material = row->material,
        .surface = row->surface, .motion = row->motion,
    };
    if (row->group == 1) hit.motion = (Vec3){0};
    if (row->group >= 2) {
        hit.motion = row->surface;
        hit.surface = (Vec3){0.0f, 0.0f, 1.0f};
        hit.material = 0;
    }
    return hit;
}

static float distance_sq(Hit hit) {
    const Vec3 delta = sub(hit.point, slot.origin);
    return dot(delta, delta);
}

#define EXPORT(name) __attribute__((export_name(#name)))
EXPORT(gf3044SceneRayVersion) uint32_t ray_version(void) { return 1; }
EXPORT(gf3044SceneRaySize) uint32_t ray_size(void) { return sizeof(slot); }
EXPORT(gf3044SceneRayOffset) uintptr_t ray_offset(void) { return (uintptr_t)&slot; }
EXPORT(gf3044SceneRayStep) uint32_t ray_step(void) {
    if (slot.flags > 1 || slot.count > MAX_CANDIDATES) return 1;
    const Candidate *best[GROUP_COUNT] = {0};
    float limits[GROUP_COUNT] = {0};
    for (uint32_t i = 0; i < slot.count; ++i) {
        const Candidate *row = &slot.candidates[i];
        if (row->group >= GROUP_COUNT || (i && row->group < slot.candidates[i - 1].group)) return 1;
        if (row->group == 1 && best[0]) continue;
        const float t = intersect(row, slot.origin, slot.direction, slot.flags);
        if (t < 0.0f) continue;
        const uint32_t group = row->group;
        // The static loop replaces on <=; each dynamic object's loop uses <.
        if (!best[group] || t < limits[group] || (group < 2 && t == limits[group])) {
            best[group] = row;
            limits[group] = t;
        }
    }
    slot.kind = 0;
    slot.hit = (Hit){0};
    const uint32_t static_group = best[0] ? 0 : 1;
    if (best[static_group]) {
        slot.kind = 1;
        slot.hit = make_hit(best[static_group], limits[static_group]);
    }
    // 969620 and 969720 compare squared world distance, both strictly.
    for (uint32_t group = 2; group < GROUP_COUNT; ++group) {
        if (!best[group]) continue;
        const Hit hit = make_hit(best[group], limits[group]);
        if (!slot.kind || distance_sq(hit) < distance_sq(slot.hit)) {
            slot.kind = 2;
            slot.hit = hit;
        }
    }
    return 0;
}
