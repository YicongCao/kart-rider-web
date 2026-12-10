typedef struct {
  float x, y, z;
} Vector;

typedef struct {
  Vector position, projected, tangent, normal;
  float basis[9];
  float elapsed, dt, rail, mode, flag, exit_timer;
} Projection;

static Vector difference(Vector left, Vector right) {
  return (Vector){left.x - right.x, left.y - right.y, left.z - right.z};
}

static float dot(Vector left, Vector right) {
  return (left.x * right.x + left.y * right.y) + left.z * right.z;
}

static Vector cross(Vector left, Vector right) {
  return (Vector){
    left.y * right.z - left.z * right.y,
    left.z * right.x - left.x * right.z,
    left.x * right.y - left.y * right.x,
  };
}

static float length(Vector vector) {
  return (float)__builtin_sqrt((double)dot(vector, vector));
}

__attribute__((export_name("rail_pending")))
int rail_pending(float *timers, int mode, float speed) {
  if (mode == 2 || mode == 3) return mode;
  float speed_kmh = speed * 3.6f;
  timers[0] = 1.618f;
  if (speed_kmh < 100.0f) {
    float gap = 100.0f - speed_kmh;
    timers[0] += gap * gap / 1000.0f;
  }
  timers[1] = 0.01f;
  timers[2] = 0.0f;
  return 1;
}

__attribute__((export_name("rail_entry")))
int rail_entry(const Vector *points, float limit) {
  return limit > length(difference(points[0], points[1])) &&
         points[0].z + 1.0f > points[1].z;
}

__attribute__((export_name("rail_projection")))
int rail_projection(Projection *state) {
  if (!state->rail) {
    state->mode = 6;
    state->exit_timer = 0.1f;
    return 0;
  }
  Vector travel = difference(state->projected, state->position);
  if (length(travel) < 0.3f || !(dot(travel, state->tangent) >= 0.0f)) {
    state->elapsed += state->dt;
    if (state->elapsed > 0.5f) state->flag = 1;
    return 0;
  }
  Vector column1 = {-state->tangent.x, -state->tangent.y, -state->tangent.z};
  Vector column0 = cross(column1, state->normal);
  Vector column2 = cross(column0, column1);
  state->basis[0] = column0.x;
  state->basis[1] = column1.x;
  state->basis[2] = column2.x;
  state->basis[3] = column0.y;
  state->basis[4] = column1.y;
  state->basis[5] = column2.y;
  state->basis[6] = column0.z;
  state->basis[7] = column1.z;
  state->basis[8] = column2.z;
  state->elapsed = 0;
  return 1;
}

__attribute__((export_name("rail_clamp")))
void rail_clamp(Vector *vectors, float minimum, float maximum) {
  float speed = length(vectors[0]);
  if (speed < minimum) speed = minimum;
  else if (speed > maximum) speed = maximum;
  Vector direction = vectors[1];
  vectors[0] = (Vector){direction.x * speed, direction.y * speed, direction.z * speed};
}
