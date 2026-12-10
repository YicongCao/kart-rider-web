/*
 * Deterministic inputs for the GF3044 0xA6CC20 native/WASM trace.
 *
 * The original target basis is row-major with columns [right, back, up].
 * Columns 1/2 are what 0xA6CC20 extracts for the lead point and camera
 * offset; the native camera sits at focus + back*distance + up*height.
 */

const DT = 1 / 60;

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(value, min, max) {
  const t = clamp((value - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
}

function mul(a, b) {
  return {
    x: a.x * b.x + a.y * b.y + a.z * b.z,
    y: a.x * b.y - a.y * b.x,
  };
}

function basis(yaw, pitch = 0, roll = 0) {
  let right = { x: 1, y: 0, z: 0 };
  let back = { x: 0, y: 1, z: 0 };
  let up = { x: 0, y: 0, z: 1 };
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  right = { x: cy, y: sy, z: 0 };
  back = { x: -sy, y: cy, z: 0 };
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const pitchedBack = {
    x: back.x * cp + up.x * sp,
    y: back.y * cp + up.y * sp,
    z: back.z * cp + up.z * sp,
  };
  const pitchedUp = {
    x: -back.x * sp + up.x * cp,
    y: -back.y * sp + up.y * cp,
    z: -back.z * sp + up.z * cp,
  };
  back = pitchedBack;
  up = pitchedUp;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const rolledRight = {
    x: right.x * cr + up.x * sr,
    y: right.y * cr + up.y * sr,
    z: right.z * cr + up.z * sr,
  };
  const rolledUp = {
    x: -right.x * sr + up.x * cr,
    y: -right.y * sr + up.y * cr,
    z: -right.z * sr + up.z * cr,
  };
  return {
    right: rolledRight,
    back,
    up: rolledUp,
    forward: { x: -back.x, y: -back.y, z: -back.z },
  };
}

function matrixOf(b) {
  return [
    b.right.x, b.back.x, b.up.x,
    b.right.y, b.back.y, b.up.y,
    b.right.z, b.back.z, b.up.z,
  ];
}

function wrap(angle) {
  let value = angle % (Math.PI * 2);
  if (value > Math.PI) value -= Math.PI * 2;
  if (value < -Math.PI) value += Math.PI * 2;
  return value;
}

function makeScenario(name, frames) {
  return { name, frames };
}

function straight() {
  const frames = [];
  let position = { x: 0, y: 0, z: 0 };
  for (let index = 0; index < 240; index++) {
    const t = index / 60;
    const speed = 5 + 55 * smoothstep(index, 0, 210);
    const b = basis(0.06 * Math.sin(t * 0.7), 0, 0.02 * Math.sin(t * 1.3));
    position = {
      x: position.x + b.forward.x * speed * DT,
      y: position.y + b.forward.y * speed * DT,
      z: position.z + b.forward.z * speed * DT,
    };
    const wide = index >= 180;
    frames.push({
      input: {
        timeNowMs: 1000 + index * 16,
        dtScalar: 0,
        targetPosition: position,
        targetBasis: matrixOf(b),
        targetVelocity: {
          x: b.forward.x * speed,
          y: b.forward.y * speed,
          z: b.forward.z * speed,
        },
        targetScale: 0.35 + 0.9 * smoothstep(index, 30, 210),
        wideFovA: wide,
        wideFovB: false,
        wideFovC: index >= 220,
      },
    });
  }
  return makeScenario("straight", frames);
}

function driftEntry() {
  const frames = [];
  let position = { x: 10, y: -20, z: 0.5 };
  for (let index = 0; index < 180; index++) {
    const t = index / 60;
    const yaw = 0.55 * smoothstep(index, 20, 120) + 0.08 * Math.sin(t * 4.2);
    const pitch = -0.04 * smoothstep(index, 50, 150);
    const roll = -0.12 * smoothstep(index, 25, 100) + 0.025 * Math.sin(t * 7);
    const b = basis(yaw, pitch, roll);
    const speed = 42 + 8 * Math.sin(t * 2.1);
    position = {
      x: position.x + b.forward.x * speed * DT,
      y: position.y + b.forward.y * speed * DT,
      z: position.z + b.forward.z * speed * DT,
    };
    frames.push({
      input: {
        timeNowMs: 5000 + index * 16,
        dtScalar: index >= 15 && index <= 45 ? -0.35 : 0,
        targetPosition: position,
        targetBasis: matrixOf(b),
        targetVelocity: {
          x: b.forward.x * speed + b.right.x * 5.5 * smoothstep(index, 20, 90),
          y: b.forward.y * speed + b.right.y * 5.5 * smoothstep(index, 20, 90),
          z: b.forward.z * speed + b.right.z * 5.5 * smoothstep(index, 20, 90),
        },
        targetScale: 1.4 - 0.55 * smoothstep(index, 80, 160),
        wideFovA: index >= 20 && index < 80,
        wideFovB: index >= 80 && index < 120,
        wideFovC: index >= 120 && index < 150,
      },
    });
  }
  return makeScenario("drift-entry", frames);
}

function driftRelease() {
  const frames = [];
  let position = { x: 24, y: -45, z: 0.4 };
  for (let index = 0; index < 150; index++) {
    const t = index / 60;
    const yaw = 0.55 * (1 - smoothstep(index, 10, 60)) - 0.06 * Math.sin(t * 5);
    const pitch = 0.02 * Math.sin(t * 2.5);
    const roll = -0.09 * (1 - smoothstep(index, 0, 35)) + 0.015 * Math.sin(t * 9);
    const b = basis(yaw, pitch, roll);
    const speed = 50 - 35 * smoothstep(index, 20, 110);
    position = {
      x: position.x + b.forward.x * speed * DT,
      y: position.y + b.forward.y * speed * DT,
      z: position.z + b.forward.z * speed * DT,
    };
    frames.push({
      input: {
        timeNowMs: 9000 + index * 16,
        dtScalar: 0,
        targetPosition: position,
        targetBasis: matrixOf(b),
        targetVelocity: {
          x: b.forward.x * speed,
          y: b.forward.y * speed,
          z: b.forward.z * speed,
        },
        targetScale: 0.85 - 0.5 * smoothstep(index, 30, 120),
        wideFovA: false,
        wideFovB: index < 20,
        wideFovC: false,
      },
    });
  }
  return makeScenario("drift-release", frames);
}

function downhill() {
  const frames = [];
  let position = { x: -30, y: 80, z: 12 };
  for (let index = 0; index < 180; index++) {
    const t = index / 60;
    const grade = 0.16 + 0.06 * Math.sin(t * 0.8);
    const yaw = 0.18 + 0.05 * Math.sin(t * 1.4);
    const pitch = -Math.atan(grade);
    const b = basis(yaw, pitch, 0.03 * Math.sin(t * 2.2));
    const speed = 38 + 18 * smoothstep(index, 20, 150);
    position = {
      x: position.x + b.forward.x * speed * DT,
      y: position.y + b.forward.y * speed * DT,
      z: position.z + b.forward.z * speed * DT - grade * speed * DT,
    };
    frames.push({
      input: {
        timeNowMs: 13000 + index * 16,
        dtScalar: 0,
        targetPosition: position,
        targetBasis: matrixOf(b),
        targetVelocity: {
          x: b.forward.x * speed,
          y: b.forward.y * speed,
          z: b.forward.z * speed - grade * speed,
        },
        targetScale: 1.0 + 0.75 * smoothstep(index, 30, 150),
        wideFovA: index >= 100,
        wideFovB: index >= 100,
        wideFovC: false,
        reset: index === 80,
      },
    });
  }
  return makeScenario("downhill", frames);
}

export function generateScenarios() {
  return [straight(), driftEntry(), driftRelease(), downhill()];
}

export { basis, matrixOf, wrap };
