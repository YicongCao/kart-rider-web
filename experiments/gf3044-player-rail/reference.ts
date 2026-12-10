type Vector = number[];
type Projection = {
  rail: boolean;
  position: Vector;
  projected: Vector;
  tangent: Vector;
  normal: Vector;
  basis: number[];
  elapsed: number;
  dt: number;
  mode: number;
  flag: number;
  exit_timer: number;
};

const f32 = Math.fround;
const add = (a: number, b: number) => f32(f32(a) + f32(b));
const sub = (a: number, b: number) => f32(f32(a) - f32(b));
const mul = (a: number, b: number) => f32(f32(a) * f32(b));
const difference = (a: Vector, b: Vector) => a.map((value, index) => sub(value, b[index]));
const dot = (a: Vector, b: Vector) => add(add(mul(a[0], b[0]), mul(a[1], b[1])), mul(a[2], b[2]));
const length = (v: Vector) => f32(Math.sqrt(dot(v, v)));

function cross(a: Vector, b: Vector) {
  return [
    sub(mul(a[1], b[2]), mul(a[2], b[1])),
    sub(mul(a[2], b[0]), mul(a[0], b[2])),
    sub(mul(a[0], b[1]), mul(a[1], b[0])),
  ];
}

export function railPending(mode: number, speed: number, timers: number[]) {
  if (mode === 2 || mode === 3) return { mode, timers };
  const speedKmh = mul(speed, 3.6);
  const gap = sub(100, speedKmh);
  const delay = speedKmh < 100 ? f32(mul(gap, gap) / 1000) : 0;
  return { mode: 1, timers: [add(1.618, delay), f32(0.01), 0] };
}

export function railEntry(position: Vector, projected: Vector, limit: number) {
  return Number(f32(limit) > length(difference(position, projected)) &&
    add(position[2], 1) > f32(projected[2]));
}

export function railProjection(input: Projection) {
  const { rail, position, projected, tangent, normal, dt, mode, flag, basis } = input;
  const elapsed = f32(input.elapsed);
  const exit_timer = f32(input.exit_timer);
  if (!rail) return { accepted: 0, elapsed, mode: 6, flag, basis, exit_timer: f32(0.1) };
  const travel = difference(projected, position);
  if (length(travel) < f32(0.3) || !(dot(travel, tangent) >= 0)) {
    const next = add(elapsed, dt);
    return { accepted: 0, elapsed: next, mode, flag: next > 0.5 ? 1 : flag, basis, exit_timer };
  }
  const column1 = tangent.map(value => -f32(value));
  const column0 = cross(column1, normal);
  const column2 = cross(column0, column1);
  return {
    accepted: 1, elapsed: 0, mode, flag, exit_timer,
    basis: column0.flatMap((value, index) => [value, column1[index], column2[index]]),
  };
}

export function railClamp(velocity: Vector, direction: Vector, bounds: number[]) {
  const [minimum, maximum] = bounds.map(f32);
  const speed = Math.max(minimum, Math.min(maximum, length(velocity)));
  return direction.map(value => mul(value, speed));
}

export function aiRailMultiplier(rail: boolean, milliseconds: number, before: number) {
  if (rail) return 2;
  return milliseconds === 0 ? 1 : before;
}
