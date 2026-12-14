/*
 * gf3044_race_core_abi.h — single-owner race core ABI.
 *
 * This module is the migration target for the kart simulation. When the host
 * enables it, WASM owns the frame clock, vehicle state, support, forces,
 * collision, camera and race state. TypeScript only supplies input, track
 * geometry and presentation.
 *
 * The structs below are a byte-stable contract. The TypeScript reader mirrors
 * these offsets; tests assert the exported sizes. All values are little-endian
 * 32-bit words (f32 / u32 / i32), no padding beyond the declared reserved
 * fields, and every pointer is an offset into the module's linear memory.
 *
 * Units: metres, seconds, radians, radians/s, newtons, kg, m/s, m/s^2.
 */
#ifndef GF3044_RACE_CORE_ABI_H
#define GF3044_RACE_CORE_ABI_H

#define GF3044_RACE_ABI_VERSION 2

/* Fixed memory map. The clang shadow stack lives below 0x10000. */
#define GF3044_RACE_SESSION_BASE 0x00100000u
#define GF3044_RACE_CONFIG_BASE 0x00110000u
#define GF3044_RACE_TRACK_BASE 0x00200000u
#define GF3044_RACE_TRACK_CAPACITY 65536u
#define GF3044_RACE_TRACK_STRIDE 64u
#define GF3044_RACE_GRID_HEAD_BASE 0x00600000u
#define GF3044_RACE_GRID_BUCKETS 32768u
#define GF3044_RACE_GRID_ENTRY_BASE 0x00620000u
#define GF3044_RACE_GRID_ENTRIES 262144u
#define GF3044_RACE_ROUTE_BASE 0x00900000u
#define GF3044_RACE_ROUTE_CAPACITY 8192u
#define GF3044_RACE_ROUTE_STRIDE 32u
#define GF3044_RACE_MECHANIC_BASE 0x00A00000u
#define GF3044_RACE_MECHANIC_CAPACITY 2048u
#define GF3044_RACE_MECHANIC_STRIDE 64u
#define GF3044_RACE_EVENT_CAPACITY 128u
#define GF3044_RACE_EVENT_STRIDE 16u
#define GF3044_RACE_INPUT_CAPACITY 256u
#define GF3044_RACE_FRAME_STEPS 50u

/* A track triangle record: 9 f32 vertices, 3 f32 normal, then
   surface / object_type / stroke / reserved. object_type is
   0 = ground, 1 = wall, 2 = reset, 3 = overlay ground. */
typedef struct {
  float vertices[3][3];
  float normal[3];
  int surface;
  int object_type;
  int stroke;
  int reserved;
} gf3044_race_triangle;

/* A route point: p[3], f[3], s, half_width. */
typedef struct {
  float p[3];
  float f[3];
  float s;
  float half_width;
} gf3044_race_route_point;

/* One authored static mechanic trigger. kind is one of:
   1 = booster surface (`road.surface=bcharge`),
   2 = direction-jump surface (`road.surface=DJx/y/z`).
   The optional 0x100 bit on kind carries the native 1.2x direction-jump scale.
   For direction jumps param holds the native surface triple (x, y, z); the
   core applies the native-to-Web world mapping. Booster params are zero. */
#define GF3044_RACE_MECHANIC_KIND_BOOST_PAD 1
#define GF3044_RACE_MECHANIC_KIND_DIRECTION_JUMP 2
#define GF3044_RACE_MECHANIC_KIND_SCALE_FLAG 0x100
typedef struct {
  float vertices[3][3];
  float normal[3];
  int kind;
  float param[3];
} gf3044_race_mechanic;

/* Capability/status bits returned by gf3044RaceMechanicStatus. */
#define GF3044_RACE_MECH_STATUS_BOOST_PAD_LOADED 0x1u
#define GF3044_RACE_MECH_STATUS_DIRECTION_JUMP_LOADED 0x2u
#define GF3044_RACE_MECH_STATUS_BOOST_PAD_PLAYER_CHAIN_UNVERIFIED 0x4u
#define GF3044_RACE_MECH_STATUS_DIRECTION_JUMP_VERTICAL_UNVERIFIED 0x8u
#define GF3044_RACE_MECH_STATUS_RAIL_UNSUPPORTED 0x10u
#define GF3044_RACE_MECH_STATUS_MOVING_UNSUPPORTED 0x20u
#define GF3044_RACE_MECH_STATUS_BCHARGE_MAPPING_UNVERIFIED 0x40u

typedef struct {
  unsigned int version;
  unsigned int laps;
  float mass;
  float forward_accel;
  float backward_accel;
  float grip_brake;
  float slip_brake;
  float drag_factor;
  float air_friction;
  float boost_accel_factor;
  float max_steer_deg;
  float drift_max_gauge;
  float drift_gauge_scale;
  float drift_stop_speed;
  float drift_trigger_time;
  float mini_boost_duration;
  float mini_boost_window;
  float boost_duration;
  float start_boost_duration;
  float start_boost_window;
  float wall_restitution;
  float half_width;
  float half_length;
  float gravity;
  float camera_distance;
  float camera_height;
  float camera_fov;
  float steer_constraint;
  float front_grip;
  float rear_grip;
  float corner_draw_factor;
  float drift_trigger_factor;
  float drift_slip_factor;
  float drift_escape_force;
  float drift_lean_factor;
  float steer_lean_factor;
  float support_half_width;
  float support_half_length;
} gf3044_race_config;

/* Vehicle snapshot. Size = 212 bytes. */
typedef struct {
  int version;                /*   0 */
  int step;                   /*   4 */
  float time;                 /*   8 */
  float x;                    /*  12 */
  float y;                    /*  16 */
  float z;                    /*  20 */
  float vx;                   /*  24 */
  float vy;                   /*  28 */
  float vz;                   /*  32 */
  float forward_speed;        /*  36 */
  float lateral_speed;        /*  40 */
  float planar_speed;         /*  44 */
  float world_speed;          /*  48 */
  float yaw;                  /*  52 */
  float yaw_rate;             /*  56 */
  float roll;                 /*  60 */
  float pitch;                /*  64 */
  float quat_x;               /*  68 */
  float quat_y;               /*  72 */
  float quat_z;               /*  76 */
  float quat_w;               /*  80 */
  float angvel_x;             /*  84 */
  float angvel_y;             /*  88 */
  float angvel_z;             /*  92 */
  float gauge;                /*  96 */
  float gauge01;              /* 100 */
  int n2o;                    /* 104 */
  int grounded;               /* 108 */
  float support_height;       /* 112 */
  float vertical_speed;       /* 116 */
  float front_contact;        /* 120 */
  float rear_contact;         /* 124 */
  int drifting;               /* 128 */
  int drift_phase;            /* 132 */
  float drift_time;           /* 136 */
  float drift_steer;          /* 140 */
  float boost_remaining;      /* 144 */
  int boost_kind;             /* 148 */
  int boost_count;            /* 152 */
  int mini_boost_count;       /* 156 */
  int nitro_count;            /* 160 */
  int collision_count;        /* 164 */
  float impact_speed;         /* 168 */
  int reset_count;            /* 172 */
  float wheel_travel[4];      /* 176..191 */
  float steer;                /* 192 */
  float throttle;             /* 196 */
  float brake;                /* 200 */
  int drift_pose;             /* 204, visual stance carried through flight */
  float boost_elapsed;        /* 208, seconds since the active boost began */
} gf3044_race_vehicle;

/* Camera snapshot. Size = 64 bytes. */
typedef struct {
  float x, y, z;              /*   0..8  */
  float target_x, target_y, target_z; /* 12..20 */
  float up_x, up_y, up_z;     /*  24..32 */
  float fov;                  /*  36 */
  int initialized;            /*  40 */
  int owner;                  /*  44, 1 = race core */
  float yaw;                  /*  48 */
  float distance;             /*  52 */
  int reserved[2];            /*  56..63 */
} gf3044_race_camera;

/* Race snapshot. Size = 152 bytes. */
typedef struct {
  int lap;                    /*   0 */
  int laps_target;            /*   4 */
  int lap_armed;              /*   8 */
  int wrong_way;              /*  12 */
  int finished;               /*  16 */
  int finish_count;           /*  20 */
  float progress;             /*  24 */
  float lap_progress;         /*  28 */
  float lateral_offset;       /*  32 */
  float best_lap;             /*  36 */
  float last_lap;             /*  40 */
  float lap_start;            /*  44 */
  float finish_time;          /*  48 */
  float forward[3];           /*  52..60 */
  float up[3];                /*  64..72 */
  float right[3];             /*  76..84 */
  float route_x;              /*  88 */
  float route_y;              /*  92 */
  float route_z;              /*  96 */
  float route_width;          /* 100 */
  int route_index;            /* 104 */
  int on_road;                /* 108 */
  int route_hint;             /* 112 */
  int respawn_count;          /* 116 */
  float respawn_x;            /* 120 */
  float respawn_y;            /* 124 */
  float respawn_z;            /* 128 */
  float respawn_yaw;          /* 132 */
  float off_course;           /* 136 */
  int reserved[3];            /* 140..151 */
} gf3044_race_state;

/* Event record. type values:
   1 collision, 2 landing, 3 boost start, 4 boost drift, 5 boost nitro,
   6 lap, 7 wrong-way enter, 8 wrong-way exit, 9 finish, 10 reset,
   11 drift start, 12 drift end, 13 gauge full,
   14 boost pad, 15 direction jump. */
typedef struct {
  unsigned int type;
  unsigned int step;
  float value;
  float param;
} gf3044_race_event;

#endif
