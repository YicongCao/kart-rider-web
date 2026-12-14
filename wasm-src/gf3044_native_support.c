#include <stdint.h>

typedef struct { float x, y, z; } Vec3;

typedef struct {
    Vec3 position, up;
    float dt, rest, half_width, half_length, spring, bump_damping, rebound_damping, mass;
    Vec3 gravity, force_in, torque_in;
    float signs[4][2], previous[4];
    Vec3 points[4], normals[4];
    uint32_t hit_mask, was_grounded, raised;
    float compression[4], delta[4];
    Vec3 mean_normal, force_out, torque_out;
    uint32_t contact_mask, landing;
} Support;

_Static_assert(sizeof(Support) == 324, "GF3044 support ABI v1 size");
#ifndef GF3044_RACE_EMBEDDED
static Support slot;
#endif

static float dot(Vec3 a, Vec3 b) {
    return (a.x * b.x + a.y * b.y) + a.z * b.z;
}

static Vec3 add(Vec3 a, Vec3 b) {
    return (Vec3){a.x + b.x, a.y + b.y, a.z + b.z};
}

static Vec3 scale(Vec3 a, float factor) {
    return (Vec3){a.x * factor, a.y * factor, a.z * factor};
}

/* A377AB..A37A1E: consume four already-resolved hits in wheel order. */
static void contacts(Support *s) {
    const float base = dot(s->position, s->up) - s->rest;
    const float limit = s->rest * 2.0f;
    Vec3 sum = {0};
    int count = 0;
    for (int wheel = 0; wheel < 4; ++wheel) {
        s->compression[wheel] = 0.0f;
        s->delta[wheel] = 0.0f;
        if (!(s->hit_mask & (1u << wheel))) continue;

        float depth = dot(s->points[wheel], s->up) - base;
        if (s->raised) depth += 0.001f;
        if (depth > limit) depth = limit;
        const float compression = depth > 0.0f ? depth : 0.0f;
        s->compression[wheel] = compression;
        s->delta[wheel] = compression - s->previous[wheel];
        sum = add(sum, s->normals[wheel]);
        ++count;
    }
    s->mean_normal = count ? (Vec3){sum.x / count, sum.y / count, sum.z / count} : sum;
    s->contact_mask = s->hit_mask;
    s->landing = count > 0 && !s->was_grounded;
}

/* A38550: spring and asymmetric damping, projected load, arm cross load. */
static void loads(Support *s) {
    Vec3 force = s->force_in;
    Vec3 torque = s->torque_in;
    for (int wheel = 0; wheel < 4; ++wheel) {
        float projected = 0.0f;
        if (s->contact_mask & (1u << wheel)) {
            const float delta = s->delta[wheel];
            const float damping = delta > 0.0f ? s->bump_damping : s->rebound_damping;
            const float load = s->spring * s->compression[wheel] + (delta / s->dt) * damping;
            if (load > 0.0f) projected = dot(s->normals[wheel], s->up) * load;
        }
        force = add(force, scale(s->up, projected));
        const float right = s->half_width * s->signs[wheel][0];
        const float back = -s->half_length * s->signs[wheel][1];
        const Vec3 arm_cross_load = {
            back * projected - 0.0f * 0.0f,
            0.0f * 0.0f - right * projected,
            right * 0.0f - back * 0.0f,
        };
        torque = add(torque, scale(arm_cross_load, 0.1f));
    }
    s->force_out = add(force, scale(s->gravity, s->mass));
    s->torque_out = torque;
}

#ifndef GF3044_RACE_EMBEDDED
#define EXPORT(name) __attribute__((export_name(#name)))
EXPORT(gf3044SupportVersion) uint32_t support_version(void) { return 1; }
EXPORT(gf3044SupportSize) uint32_t support_size(void) { return sizeof(slot); }
EXPORT(gf3044SupportOffset) uintptr_t support_offset(void) { return (uintptr_t)&slot; }
EXPORT(gf3044SupportStep) uint32_t support_step(void) {
    if (!(slot.dt > 0.0f) || slot.rest < 0.0f || slot.hit_mask > 15 ||
        slot.was_grounded > 1 || slot.raised > 1) return 1;
    contacts(&slot);
    loads(&slot);
    return 0;
}
#endif
