/*
 * JavaScript f32 reference for the GF3044 0xA39040 surface-0 kernel.
 *
 * This is NOT an oracle; it is an independent re-transcription of the same
 * Ghidra/capstone evidence with Math.fround applied at every operation, used
 * to catch transcription mistakes in wasm-src/gf3044_a39040_surface0.c.
 * Validation against the native x86 function has not happened on this
 * machine (no GF3044 debugger/trace oracle locally; speedometer-only native
 * fixtures do not carry force samples).
 */

import { FIELDS } from "./layout.mjs";

const f = Math.fround;

const INT_FIELDS = new Set(["drift_cnt_limit", "status", "drift_event_fired"]);

/*
 * Mirror the ABI: the TypeScript side stores f32 fields in linear memory, so
 * the kernel only ever sees f32 values. Quantize every float input once at
 * entry; with f32 operands, `Math.fround(a op b)` is bit-identical to the
 * wasm f32 op (verified against a wasm div/sqrt/add/sub/mul module over 2M
 * random f32 samples per op), so no double rounding can leak in.
 */
function quantize(s) {
  for (const name of FIELDS) {
    if (!INT_FIELDS.has(name)) s[name] = f(s[name] ?? 0);
  }
}

const PI_F = f(3.1415920258);       /* 0xffc950 */
const DEG_F = f(180.0);             /* 0x1000d24 */
const LN2_HI = 6.93147180369123816490e-01;
const LN2_LO = 1.90821492927058770002e-10;
const LOG2E = 1.44269504088896340736;

/* Mirror of gf3044_expd in the C kernel: same degree-16 Taylor + 2^n
   scaling, every op in double. JS doubles and wasm f64 ops are both IEEE
   round-to-nearest, so the two stay bit-identical. */
export function expdRef(x) {
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019412) return 0;
  const n = Math.floor(x * LOG2E + 0.5);
  const r = (x - n * LN2_HI) - n * LN2_LO;
  let p = 4.7794773323873855e-14;   /* 1/16! */
  p = p * r + 7.6471637318198164e-13;  /* 1/15! */
  p = p * r + 1.1470745597729725e-11;  /* 1/14! */
  p = p * r + 1.6059043836821613e-10;  /* 1/13! */
  p = p * r + 2.087675698786810e-9;    /* 1/12! */
  p = p * r + 2.5052108385441720e-8;   /* 1/11! */
  p = p * r + 2.7557319223985893e-7;   /* 1/10! */
  p = p * r + 2.7557319223985893e-6;   /* 1/9! */
  p = p * r + 2.4801587301587302e-5;   /* 1/8! */
  p = p * r + 1.9841269841269841e-4;   /* 1/7! */
  p = p * r + 1.3888888888888889e-3;   /* 1/6! */
  p = p * r + 8.3333333333333332e-3;   /* 1/5! */
  p = p * r + 4.1666666666666664e-2;   /* 1/4! */
  p = p * r + 1.6666666666666666e-1;   /* 1/3! */
  p = p * r + 5.0e-1;
  p = p * r + 1.0;
  p = p * r + 1.0;
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, p, false);
  const u = view.getBigUint64(0, false) + (BigInt(n) << 52n);
  view.setBigUint64(0, u, false);
  return view.getFloat64(0, false);
}

/* 0x603520 min / 0x603500 max, minss/maxss semantics */
const minf = (a, b) => (a <= b ? a : b);
const maxf = (a, b) => (b <= a ? a : b);
const absf = (x) => Math.abs(x);

export function rawSteerRef(s) {
  const sign = f(s.steer_sign);
  const mag = f(s.steer_mag);
  const maxDeg = f(s.max_steer_deg);
  const scale = f(f(PI_F * maxDeg) / DEG_F);
  return f(f(sign * mag) * scale);
}

export function steerAttenuateRef(forward, constraint, factor) {
  const fn = f(forward);
  const cn = f(constraint);
  const fac = f(factor);
  let v = f(fn / cn);
  v = f(v * fac);
  v = absf(v);
  v = -v; /* xorps sign flip */
  return f(expdRef(v));
}

export function steerUpdateRef(s) {
  let steer = f(rawSteerRef(s) *
    steerAttenuateRef(s.v_forward, s.steer_constraint, s.steer_factor));
  if (s.throttle !== 0) {
    if (f(s.steer_prev * steer) > 0) {
      if (absf(s.steer_prev) < absf(steer)) steer = s.steer_prev;
    }
  }
  s.steer_prev = steer;
  s.steer = steer;
}

function driftCounterGateRef(s) {
  const limit = f((s.drift_cnt_limit >>> 0));
  if (absf(s.drift_cnt) < f(f(0.11) * limit)) {
    s.drift_cnt = f(f(f(0.002) * s.drift_cnt_rate) + s.drift_cnt);
  }
}

export function kernelRef(s) {
  quantize(s);
  const dt = s.dt;
  const speed = f(Math.sqrt(
    f(f(s.v_forward * s.v_forward) + f(s.v_lateral * s.v_lateral)),
  ));
  const travelSign = s.v_forward > 0 ? 1 : -1;

  steerUpdateRef(s);

  const wasActiveOrSlip = s.drift_input !== 0 || s.slip_state !== 0 ? 1 : 0;
  s.slip_state = 0;

  let front = 0;
  let rear = 0;
  let roll = 0;
  let surfaced = 0;
  let cornerDraw = 0;

  if (speed > 5) {
    const yawTerm = f(f(s.yaw_rate * f(0.5)) / speed);
    let latTerm = f(s.v_lateral / speed);

    if (s.flag_6b9 !== 0) {
      let t = absf(s.drift_cnt);
      t = f(t * f(2));
      t = minf(t, f(0.99));
      latTerm = f(latTerm / f(f(f(0.9000000357627869) * t) + f(1.14)));
    }

    if (s.drift_input === 0 && s.trigger === 0) {
      const fwd = absf(s.v_forward);
      const lat = absf(s.v_lateral);
      if (f(fwd * f(1.2)) < lat && f(15) < speed) s.slip_state = 1;
    }

    if (s.trigger !== 0) {
      cornerDraw = 0;
      const raw = rawSteerRef(s);
      const rearScale = f(raw * s.drift_trigger_factor);
      front = 0;
      rear = f(f(-s.mass * s.front_grip) * rearScale);
      if (s.flag_6b9 !== 0) rear = f(rear * f(1.08));
      if (s.trigger_timer > 0) {
        s.trigger_timer = f(s.trigger_timer - dt);
        if (s.trigger_timer <= 0) {
          s.trigger_timer = 0;
          s.trigger = 0;
          if (s.drift_event === 0) s.drift_event = 1;
          s.drift_event_fired = (s.drift_event_fired | 0) + 1;
        }
        if (s.flag_6b9 !== 0) driftCounterGateRef(s);
      } else {
        s.trigger_timer = s.drift_trigger_time;
        s.linger = f(s.trigger_timer * f(2));
        s.drift_cnt_rate = s.steer_mag;
      }
    } else if (s.drift_input !== 0 || s.linger > 0 || s.slip_state !== 0 ||
               s.slip_force_640 > 0) {
      cornerDraw = 0;
      s.time_prev_drift = s.time_now | 0;
      if (s.surface_mode !== 0) surfaced = 1;
      if (s.drift_input !== 0) {
        const raw = rawSteerRef(s);
        const gripFront = f(s.front_grip + s.rec_front_add);
        const gripRear = f(s.rear_grip + s.rec_rear_add);
        front = f(f(s.mass * gripFront) *
          f(f(f(raw * travelSign) - latTerm) - yawTerm));
        rear = f(f(s.mass * gripRear) *
          f(f(-latTerm) + yawTerm));
        front = f(f(s.drift_slip_factor * s.rec_drift_mul) * front);
        rear = f(f(s.drift_slip_factor * s.rec_drift_mul) * rear);
      } else {
        front = f(f(s.mass * s.front_grip) *
          f(f(f(s.steer * travelSign) - latTerm) - yawTerm));
        rear = f(f(s.mass * s.rear_grip) *
          f(f(-latTerm) + yawTerm));
        front = f(s.drift_slip_factor * front);
        rear = f(s.drift_slip_factor * rear);
      }
      if (s.speed_world <= 10) {
        roll = f(f(f(-f(front + rear)) * s.drift_lean_factor) * f(0.5));
      } else {
        roll = f(f(-f(front + rear)) * s.drift_lean_factor);
      }
      if (s.flag_6b9 !== 0) {
        driftCounterGateRef(s);
        roll = f(roll * f(-0.35));
        s.drift_intensity = absf(roll);
      }
      s.linger = maxf(f(s.linger - dt), 0);
    } else {
      s.drift_intensity = 0;
      if (s.drift_cnt <= 0) {
        if (s.drift_cnt < 0) {
          s.drift_cnt = minf(f(s.drift_cnt + f(0.002)), 0);
        }
      } else {
        s.drift_cnt = maxf(f(s.drift_cnt - f(0.002)), 0);
      }
      if (s.surface_mode !== 0) surfaced = 1;
      front = f(f(s.mass * s.front_grip) *
        f(f(f(s.steer * travelSign) - latTerm) - yawTerm));
      rear = f(f(s.mass * s.rear_grip) *
        f(f(-latTerm) + yawTerm));
      if (s.flag_6b9 !== 0) {
        const elapsedU = ((s.time_now | 0) - (s.time_prev_drift | 0)) >>> 0;
        if (elapsedU <= 0x2bc) {
          roll = 0;
        } else {
          roll = f(f(f(-f(front + rear)) * s.steer_lean_factor) * f(-4));
        }
      } else {
        roll = f(f(-f(front + rear)) * s.steer_lean_factor);
      }
      cornerDraw = f(f(-absf(f(front + rear))) * s.corner_draw_factor);
    }
  } else {
    s.drift_intensity = 0;
    if (s.drift_cnt <= 0) {
      if (s.drift_cnt < 0) {
        s.drift_cnt = minf(f(s.drift_cnt + f(0.004)), 0);
      }
    } else {
      s.drift_cnt = maxf(f(s.drift_cnt - f(0.004)), 0);
    }
    s.drift_input = 0;
    s.linger = 0;
    s.trigger = 0;
    s.trigger_timer = 0;
    s.miniboost_latch = 0;
    s.drift_event = 0;
    const yawTerm5 = f(f(s.yaw_rate * f(0.5)) / f(5));
    const latTerm5 = f(s.v_lateral / f(5));
    const steerLow = speed >= f(0.5) ? f(s.steer * travelSign) : 0;
    front = f(f(s.mass * s.front_grip) *
      f(f(steerLow - latTerm5) - yawTerm5));
    rear = f(f(s.mass * s.rear_grip) *
      f(f(-latTerm5) + yawTerm5));
    roll = 0;
    cornerDraw = 0;
  }

  if (s.miniboost_latch !== 0 && wasActiveOrSlip !== 0 &&
      s.drift_input === 0 && s.slip_state === 0) {
    if (s.miniboost_window === 0) {
      s.miniboost_latch = 0;
      s.miniboost_window = f(0.5);
      s.miniboost_latch = s.v_forward > 0 ? 1 : 0;
    }
  }

  s.front_force = front;
  s.rear_force = rear;
  s.lateral_force = f(front + rear);
  s.yaw_torque = f(f(f(0.5) * front) - f(f(0.5) * rear));
  s.roll_torque = roll;
  s.corner_draw = cornerDraw;
  s.status = surfaced ? -1 : 0;
  return s.status;
}
