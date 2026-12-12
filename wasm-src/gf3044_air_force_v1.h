#pragma once

#include <stddef.h>
#include <stdint.h>

enum { AIR_VERSION = 1, INPUT_BYTES = 168, OUTPUT_BYTES = 104, TAG_CAPACITY = 5 };
enum AirReason { OK, VERSION, SIZE, FLAGS, NONFINITE, DT, DIVISOR, OVERFLOW };

typedef struct {
    uint32_t version, bytes, contact_mask, special, db0, contact_188, af0, mode_1cc;
    uint32_t a74, a7c, a88, tag_length, tag[TAG_CAPACITY];
    float dt, velocity[3], omega[3], vector_5ec[3], force[3], torque[3];
    float decoded_644, divisor_dc4, decoded_6d4, decoded_6e0, decoded_b20;
    float a40, a4c, a58, a28;
} AirInput;

typedef struct {
    uint32_t version, bytes, valid, reason, a74, a7c, a88;
    float a28, join_force[3], join_torque[3], drag_force[3], drag_torque[3];
    float force[3], torque[3];
} AirOutput;

_Static_assert(sizeof(AirInput) == INPUT_BYTES && sizeof(AirOutput) == OUTPUT_BYTES, "v1 size");
#define OFFSET(type, field, position) _Static_assert(offsetof(type, field) == position, #field)
OFFSET(AirInput, contact_mask, 8);
OFFSET(AirInput, a74, 32);
OFFSET(AirInput, tag_length, 44);
OFFSET(AirInput, tag, 48);
OFFSET(AirInput, dt, 68);
OFFSET(AirInput, velocity, 72);
OFFSET(AirInput, omega, 84);
OFFSET(AirInput, vector_5ec, 96);
OFFSET(AirInput, force, 108);
OFFSET(AirInput, torque, 120);
OFFSET(AirInput, decoded_644, 132);
OFFSET(AirInput, a40, 152);
OFFSET(AirInput, a28, 164);
OFFSET(AirOutput, valid, 8);
OFFSET(AirOutput, a74, 16);
OFFSET(AirOutput, a28, 28);
OFFSET(AirOutput, join_force, 32);
OFFSET(AirOutput, join_torque, 44);
OFFSET(AirOutput, drag_force, 56);
OFFSET(AirOutput, drag_torque, 68);
OFFSET(AirOutput, force, 80);
OFFSET(AirOutput, torque, 92);

AirInput *air_input(void);
AirOutput *air_output(void);
uint32_t air_run(uint32_t input_bytes, uint32_t output_capacity);
