/* Included by gf3044_core_shared.c. Inferred reference for the Web TS path. */
EXPORT("gf3044CoreAttitudeVersion") int gf3044_core_attitude_version(void) { return ATTITUDE_VERSION; }
EXPORT("gf3044CoreAttitudeSize") int gf3044_core_attitude_size(void) { return sizeof(core_attitude); }
EXPORT("gf3044CoreAttitudeOffset") int gf3044_core_attitude_offset(int ptr) {
  int slot = core_slot(ptr);
  return slot < 0 ? -2 : (int)(unsigned long)attitude_at(slot);
}
EXPORT("gf3044CoreAttitudeResetAt") int gf3044_core_attitude_reset_at(int ptr) {
  int slot = core_slot(ptr);
  if (slot < 0) return -2;
  core_zero(attitude_at(slot), sizeof(core_attitude));
  return 0;
}

/* Web body-local quaternion integration, in xyzw order. Double intermediates
   follow the TS arithmetic after the f32 ABI inputs have been decoded. */
static double attitude_orientation(const float q[4], const double omega[3],
                                   double half_dt, double result[4]) {
  double x = q[0], y = q[1], z = q[2], w = q[3];
  double a = omega[0], b = omega[1], c = omega[2];
  result[0] = x + (y * c + w * a - z * b) * half_dt;
  result[1] = y + (z * a + w * b - x * c) * half_dt;
  result[2] = z + (x * b + w * c - y * a) * half_dt;
  result[3] = w + (-x * a - y * b - z * c) * half_dt;
  double length = __builtin_sqrt(result[0] * result[0] + result[1] * result[1] +
                                result[2] * result[2] + result[3] * result[3]);
  for (int i = 0; i < 4; ++i) result[i] /= length;
  return 1 - 2 * (result[0] * result[0] + result[2] * result[2]);
}

static int attitude_input_valid(const core_attitude *s) {
  if (s->was_grounded > 1 || s->grounded > 1 || s->support_valid > 1 ||
      s->contact_mask > 15 || s->previous_contact_mask > 15 || s->flags > 3 ||
      !(s->dt > 0 && s->dt <= 0.002f) || !(s->mass > 0) ||
      s->inverse_inertia < 0 || s->damping < 0 || s->rest_compression <= 0) return 0;
  for (unsigned int offset = __builtin_offsetof(core_attitude, position);
       offset < sizeof(*s); offset += sizeof(float)) {
    float value;
    __builtin_memcpy(&value, (const char *)s + offset, sizeof(value));
    if (!__builtin_isfinite(value)) return 0;
  }
  return s->quaternion[0] != 0 || s->quaternion[1] != 0 ||
         s->quaternion[2] != 0 || s->quaternion[3] != 0;
}

EXPORT("gf3044CoreAttitudeStepAt") int gf3044_core_attitude_step_at(int ptr) {
  int slot = core_slot(ptr);
  if (slot < 0) return -2;
  core_attitude *s = attitude_at(slot);
  if (!attitude_input_valid(s)) return -3;

  double dt = s->dt, inverse = s->inverse_inertia, damping = s->damping;
  double x = s->angular_velocity[0], y = s->angular_velocity[1], z = s->angular_velocity[2];
  double ix = x * inverse, iy = y * inverse, iz = z * inverse;
  double omega[3] = {
    x + ((s->torque[0] - damping * x) - (y * iz - z * iy)) * (inverse * dt),
    y + ((s->torque[1] - damping * y) - (z * ix - x * iz)) * (inverse * dt),
    z + ((s->torque[2] - damping * z) - (x * iy - y * ix)) * (inverse * dt),
  };
  double q[4];
  double up = attitude_orientation(s->quaternion, omega, dt * 0.5, q);
  for (int retry = 0; retry < 3 && up < 0.5; ++retry) {
    omega[0] *= 0.1;
    omega[2] *= 0.1;
    up = attitude_orientation(s->quaternion, omega, dt * 0.5, q);
  }
  if (up < 0.5) {
    omega[0] = omega[2] = 0;
    attitude_orientation(s->quaternion, omega, dt * 0.5, q);
  }
  if (s->flags & ATTITUDE_IDLE) omega[0] = omega[1] = omega[2] = 0;
  omega[1] += s->wall_yaw_delta;

  double vx = s->velocity[0] + (double)s->force[0] / s->mass * dt;
  double vy = s->velocity[1];
  double vz = s->velocity[2] + (double)s->force[2] / s->mass * dt;
  double travel = s->displacement;
  if (s->was_grounded) vy += (double)s->force[1] / s->mass * dt;
  if (s->flags & ATTITUDE_JUMP) {
    vx = s->jump_velocity[0];
    vz = s->jump_velocity[2];
    travel = vy = 0;
  }
  travel += vy * dt;
  if (s->was_grounded) {
    double rest = s->rest_compression;
    if (travel <= -2 * rest) {
      travel = -2 * rest;
      if (vy < 0) vy = 0;
    } else if (travel >= rest) {
      travel = rest;
      if (vy > 0) vy = 0;
    }
  }
  if (!s->grounded) travel = vy = 0;
  double position[3] = {
    s->position[0] + vx * dt + s->correction_xz[0],
    s->suspension_y + travel,
    s->position[2] + vz * dt + s->correction_xz[1],
  };
  if (s->flags & ATTITUDE_IDLE) vx = vz = 0;
  double velocity[3] = {
    vx + s->velocity_correction_xz[0], vy + s->support_vertical_speed,
    vz + s->velocity_correction_xz[1],
  };

  for (int i = 0; i < 3; ++i) {
    if (!__builtin_isfinite((float)omega[i]) || !__builtin_isfinite((float)position[i]) ||
        !__builtin_isfinite((float)velocity[i]) || !__builtin_isfinite((float)q[i])) return -3;
  }
  if (!__builtin_isfinite((float)q[3]) || !__builtin_isfinite((float)travel)) return -3;
  for (int i = 0; i < 3; ++i) {
    s->angular_velocity[i] = (float)omega[i];
    s->position[i] = (float)position[i];
    s->velocity[i] = (float)velocity[i];
    s->quaternion[i] = (float)q[i];
  }
  s->quaternion[3] = (float)q[3];
  s->displacement = (float)travel;
  s->landing = !s->was_grounded && s->grounded;
  s->valid = 1;
  return 0;
}
