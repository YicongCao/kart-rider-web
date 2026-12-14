#ifndef GF3044_CORE_KERNELS_H
#define GF3044_CORE_KERNELS_H

#include "gf3044_core_shared_abi.h"
#include "gf3044_abi.h"
#include "gf3044_drivetrain_abi.h"

#define GF3044_SHARED_BUILD
#define gf3044_drivetrain_state gf3044_core_state
#define gf_minf gf3044_drivetrain_minf
#define g_6bc field_6bc
#define g_b44 field_b44
#define st_e00 phase_e00
#define st_a7c slip_state
#define a74 drift_input
#define branch drivetrain_branch
#define status drivetrain_status
#include "gf3044_a387c0_drivetrain.c"
#undef status
#undef branch
#undef a74
#undef st_a7c
#undef st_e00
#undef g_b44
#undef g_6bc
#undef gf_minf
#undef gf3044_drivetrain_state

#define gf3044_state gf3044_core_state
#define status lateral_status
#define acc5fc_x acc_x
#define acc5fc_y acc_y
#define acc5fc_z acc_z
#define e00_phase phase_e00
#include "gf3044_a39040_surface0.c"
#undef e00_phase
#undef acc5fc_z
#undef acc5fc_y
#undef acc5fc_x
#undef status
#define gauge_state_e00 phase_e00
#include "gf3044_a35d60_gauge.c"
#undef gauge_state_e00
#undef gf3044_state
#undef GF3044_SHARED_BUILD

#endif
