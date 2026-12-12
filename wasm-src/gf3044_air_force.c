#include "gf3044_air_force_v1.h"

static AirInput input;
static AirOutput output;

__attribute__((export_name("air_input"))) AirInput *air_input(void) { return &input; }
__attribute__((export_name("air_output"))) AirOutput *air_output(void) { return &output; }

static int finite_fields(const void *block, size_t start, size_t bytes) {
    for (size_t offset = start; offset < bytes; offset += sizeof(float)) {
        float value;
        __builtin_memcpy(&value, (const unsigned char *)block + offset, sizeof(value));
        if (!__builtin_isfinite(value)) return 0;
    }
    return 1;
}

static enum AirReason compute(AirOutput *result, uint32_t input_bytes, uint32_t capacity) {
    if (input_bytes != INPUT_BYTES || capacity < OUTPUT_BYTES || input.bytes != INPUT_BYTES) return SIZE;
    if (input.version != AIR_VERSION) return VERSION;
    if (input.contact_mask > 15 || input.special > 255 || input.db0 > 255 ||
        input.contact_188 > 255 || input.af0 > 255 || input.a74 > 255 ||
        input.a7c > 255 || input.a88 > 255) return FLAGS;
    for (unsigned index = 0; index < TAG_CAPACITY; ++index) {
        if (input.tag[index] > 0xffff) return FLAGS;
    }
    if (!finite_fields(&input, offsetof(AirInput, dt), INPUT_BYTES)) return NONFINITE;
    if (input.dt <= 0) return DT;

    int air = !input.contact_mask && !input.db0 && !input.special;
    if (air && input.divisor_dc4 == 0) return DIVISOR;
    result->a74 = air ? 0 : input.a74;
    result->a7c = air ? 0 : input.a7c;
    result->a88 = air ? 0 : input.a88;
    result->a28 = air ? 0.0f : input.a28;
    for (unsigned axis = 0; axis < 3; ++axis) {
        result->join_force[axis] = input.force[axis];
        result->join_torque[axis] = input.torque[axis];
        if (air) {
            result->join_force[axis] += input.vector_5ec[axis] * input.decoded_644 / input.divisor_dc4;
            result->join_torque[axis] -= input.omega[axis] * 30.0f;
        }
    }
    if (air && (input.af0 || input.mode_1cc == 4 || input.mode_1cc == 6)) {
        if (input.a4c < 0.5f)
            result->join_torque[1] += (1.0f - input.a4c) * (input.a40 > 0 ? 90.0f : -90.0f);
        if (input.a58 > 0.5f)
            result->join_torque[0] = (input.a58 + 1.0f) * 90.0f + result->join_torque[0];
        else if (input.a58 < -0.5f)
            result->join_torque[0] -= (1.0f - input.a58) * 90.0f;
    }

    int quadratic = input.special || input.contact_188;
    int scaled = quadratic && input.tag_length == 5 && input.tag[0] == 'D' &&
                 input.tag[1] == 'F' && input.tag[3] == '.';
    float scale = 1.0f, speed = 0.0f;
    if (scaled)
        scale = ((int)input.tag[2] - '0') + ((int)input.tag[4] - '0') * 0.1f;
    if (quadratic) {
        const float *velocity = input.velocity;
        float squared = velocity[0] * velocity[0] + velocity[1] * velocity[1] + velocity[2] * velocity[2];
        speed = (float)__builtin_sqrt((double)squared);
    }
    for (unsigned axis = 0; axis < 3; ++axis) {
        float drag = 0.0f - input.velocity[axis] * input.decoded_6d4;
        if (quadratic) {
            float term = input.velocity[axis] * speed * input.decoded_6e0 * input.decoded_b20;
            drag -= scaled ? term * scale : term;
        }
        result->drag_force[axis] = drag;
        result->drag_torque[axis] = 0.0f - input.omega[axis] * input.decoded_6d4;
        result->force[axis] = result->join_force[axis] + drag;
        result->torque[axis] = result->join_torque[axis] + result->drag_torque[axis];
    }
    return finite_fields(result, offsetof(AirOutput, a28), OUTPUT_BYTES) ? OK : OVERFLOW;
}

__attribute__((export_name("air_run")))
uint32_t air_run(uint32_t input_bytes, uint32_t output_capacity) {
    AirOutput candidate;
    enum AirReason reason = compute(&candidate, input_bytes, output_capacity);
    if (reason == OK) {
        candidate.version = AIR_VERSION;
        candidate.bytes = OUTPUT_BYTES;
        candidate.valid = 1;
        candidate.reason = OK;
        output = candidate;
    } else {
        output = (AirOutput){ .version = AIR_VERSION, .bytes = OUTPUT_BYTES, .reason = reason };
    }
    return reason;
}
