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
const MAXLOG_F = f(88.72283173);
const MINLOG_F = f(-103.97207642);
const LOG2E_F = f(1.442695041);
const LN2_HI_F = f(0.693359375);
const LN2_LO_F = f(-2.12194440e-4);

/* Same Taylor expf as gf3044_expf in the C kernel; every op is f32. */
export function expfRef(x) {
  if (x > MAXLOG_F) return f(3.402823466e38);
  if (x < MINLOG_F) return f(0);
  const nRound = f(f(x * LOG2E_F) + f(0.5));
  let n = Math.trunc(nRound);
  if (n > nRound) n -= 1; /* mirror the C floor correction */
  let r = f(f(x - f(f(n) * LN2_HI_F)) - f(f(n) * LN2_LO_F));
  let p = f(2.7557319e-7);
  p = f(f(p * r) + f(2.7557319e-6));
  p = f(f(p * r) + f(2.4801587e-5));
  p = f(f(p * r) + f(1.9841270e-4));
  p = f(f(p * r) + f(1.3888889e-3));
  p = f(f(p * r) + f(8.3333333e-3));
  p = f(f(p * r) + f(4.1666667e-2));
  p = f(f(p * r) + f(1.6666667e-1));
  p = f(f(p * r) + f(0.5));
  p = f(f(p * r) + f(1));
  p = f(f(p * r) + f(1));
  /* scale by 2^n through the bits */
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, p, true);
  let bits = view.getUint32(0, true);
  bits = (bits + ((n << 23) >>> 0)) >>> 0;
  view.setUint32(0, bits, true);
  return view.getFloat32(0, true);
}

/* 0x603520 min / 0x603500 max, minss/maxss semantics */
const minf = (a, b) => (a <= b ? b : a);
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
  return expfRef(v);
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
      latTerm = f(latTerm / f(f(f(0.9) * t) + f(1.14)));
    }

    if (s.drift_input === 0 && s.trigger === 0) {
      const fwd = absf(s.v_forward);
      const lat = absf(s.v_lateral);
      if (f(fwd * f(1.2)) < lat && f(15) < speed) s.slip_state = 1;
    }

    if (s.trigger !== 0) {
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
    } else if (s.drift_input !== 0 || s.linger > 0 || s.slip_state !== 0) {
      s.time_prev_drift = s.time_now;
      if (s.surface_mode !== 0) surfaced = 1;
      if (s.drift_input !== 0) {
        const raw = rawSteerRef(s);
        const gripFront = f(s.front_grip + s.rec_front_add);
        const gripRear = f(s.rear_grip + s.rec_rear_add);
        front = f(f(s.mass * gripFront) *
          f(f(f(raw * travelSign) - latTerm) - yawTerm));
        rear = f(f(s.mass * gripRear) *
          f(f(-latTerm) + yawTerm));
        front = f(s.drift_slip_factor * front);
        front = f(s.rec_drift_mul * front);
        rear = f(s.drift_slip_factor * rear);
        rear = f(s.rec_drift_mul * rear);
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
        s.drift_intensity = absf(f(roll * f(-0.35)));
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
      roll = f(f(-f(front + rear)) * s.steer_lean_factor);
    }

    if (s.trigger !== 0 || s.drift_input !== 0 || s.linger > 0 ||
        s.slip_state !== 0) {
      cornerDraw = 0;
    } else {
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
