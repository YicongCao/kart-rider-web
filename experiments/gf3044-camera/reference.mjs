/*
 * Independent double-precision transcription of the recovered ChaseCameraman
 * mode-0 update. It is used only as a trace oracle for the f32 WASM module;
 * it is not the production camera and it does not read the TypeScript camera
 * implementation. Evidence and constants are listed in
 * analysis/CAMERA_RECOVERY_NOTES.md (Star1ight/kartriderdemophysics @ e6d71a7).
 */

export const Constants = Object.freeze({
  followOverheadMs: 400,
  speedRiseMs: 10000,
  speedFallMs: 100,
  fovNarrowDeg: 75,
  fovWideDeg: 110,
  fovNarrowMs: 1500,
  fovWideMs: 1000,
  pitchBase: 0.25,
  pitchDivisor: 400,
  distanceBase: 5.5,
  distanceTermA: 0.015,
  distanceTermB: 0.03,
  heightDivisor: 60,
  heightBase: 3,
  positionZMs: 100,
});

function clampUnit(value) {
  return value < -1 ? -1 : value > 1 ? 1 : value;
}

function normalize(v) {
  const length = Math.hypot(v.x, v.y, v.z);
  if (!(length > 1e-12)) return { x: 1, y: 0, z: 0 };
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function rotateAroundAxis(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = cross(axis, v);
  const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  return {
    x: v.x * c + k.x * s + axis.x * dot * (1 - c),
    y: v.y * c + k.y * s + axis.y * dot * (1 - c),
    z: v.z * c + k.z * s + axis.z * dot * (1 - c),
  };
}

export function basisFromKart({
  yaw,
  grade = 0,
  suspensionPitch = 0,
  suspensionRoll = 0,
  visualBank = 0,
}) {
  let right = { x: Math.cos(yaw), y: Math.sin(yaw), z: 0 };
  let forward = { x: Math.sin(yaw), y: -Math.cos(yaw), z: 0 };
  let up = { x: 0, y: 0, z: 1 };
  const slope = Math.asin(clampUnit(-grade));
  if (Math.abs(slope) > 1e-12) {
    forward = rotateAroundAxis(forward, right, slope);
    up = rotateAroundAxis(up, right, slope);
  }
  if (Math.abs(suspensionPitch) > 1e-12) {
    forward = rotateAroundAxis(forward, right, suspensionPitch);
    up = rotateAroundAxis(up, right, suspensionPitch);
  }
  const roll = suspensionRoll + visualBank;
  if (Math.abs(roll) > 1e-12) {
    right = rotateAroundAxis(right, forward, roll);
    up = rotateAroundAxis(up, forward, roll);
  }
  right = normalize(cross(up, forward));
  up = normalize(cross(forward, right));
  forward = normalize(forward);
  return { right, forward, up };
}

function quatFromBasis(right, forward, up) {
  const m00 = right.x;
  const m01 = -forward.x;
  const m02 = up.x;
  const m10 = right.y;
  const m11 = -forward.y;
  const m12 = up.y;
  const m20 = right.z;
  const m21 = -forward.z;
  const m22 = up.z;
  const trace = m00 + m11 + m22;
  let w;
  let x;
  let y;
  let z;
  let scale;
  if (trace > 0) {
    scale = 2 * Math.sqrt(trace + 1);
    w = 0.25 * scale;
    x = (m21 - m12) / scale;
    y = (m02 - m20) / scale;
    z = (m10 - m01) / scale;
  } else if (m00 > m11 && m00 > m22) {
    scale = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / scale;
    x = 0.25 * scale;
    y = (m01 + m10) / scale;
    z = (m02 + m20) / scale;
  } else if (m11 > m22) {
    scale = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / scale;
    x = (m01 + m10) / scale;
    y = 0.25 * scale;
    z = (m12 + m21) / scale;
  } else {
    scale = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / scale;
    x = (m02 + m20) / scale;
    y = (m12 + m21) / scale;
    z = 0.25 * scale;
  }
  return normalizeQuat({ w, x, y, z });
}

function normalizeQuat(q) {
  const length = Math.hypot(q.w, q.x, q.y, q.z);
  if (!(length > 1e-12)) return { w: 1, x: 0, y: 0, z: 0 };
  return { w: q.w / length, x: q.x / length, y: q.y / length, z: q.z / length };
}

function orientationColumns(q) {
  const xx = q.x * q.x;
  const yy = q.y * q.y;
  const zz = q.z * q.z;
  const xy = q.x * q.y;
  const xz = q.x * q.z;
  const yz = q.y * q.z;
  const wx = q.w * q.x;
  const wy = q.w * q.y;
  const wz = q.w * q.z;
  return {
    right: {
      x: 1 - 2 * (yy + zz),
      y: 2 * (xy + wz),
      z: 2 * (xz - wy),
    },
    forward: {
      x: -2 * (xy - wz),
      y: -(1 - 2 * (xx + zz)),
      z: -2 * (yz + wx),
    },
    up: {
      x: 2 * (xz + wy),
      y: 2 * (yz - wx),
      z: 1 - 2 * (xx + yy),
    },
  };
}

function slerpWeight(t, cosine) {
  const base = 1 - 0.8227968811988831 * cosine;
  const k = 0.5854921936988831 * base * base;
  return ((2 * t - 3) * k * t + 1 + k) * t;
}

function interpolate(a, b, t) {
  const cosine = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  const weight = t > 0.5
    ? 1 - slerpWeight(1 - t, cosine)
    : slerpWeight(t, cosine);
  return normalizeQuat({
    w: a.w + (b.w - a.w) * weight,
    x: a.x + (b.x - a.x) * weight,
    y: a.y + (b.y - a.y) * weight,
    z: a.z + (b.z - a.z) * weight,
  });
}

function alpha(nowMs, previousMs, responseMs) {
  return Math.min(((nowMs - previousMs) >>> 0) / responseMs, 1);
}

export function createReferenceState() {
  return {
    orientation: { w: 1, x: 0, y: 0, z: 0 },
    filteredSpeed: 0,
    cameraPosition: { x: 0, y: 0, z: 0 },
    fovDeg: 0,
    previousMs: 0,
    extraPitch: 0,
    initialized: false,
  };
}

export function referenceStep(state, input) {
  const target = quatFromBasis(input.right, input.forward, input.up);
  const reset = input.reset || !state.initialized;
  let cameraOrientation;

  if (reset) {
    cameraOrientation = target;
    state.orientation = { ...target };
    state.filteredSpeed = Math.abs(input.speed);
    state.fovDeg = Constants.fovNarrowDeg;
    state.extraPitch = 0;
    state.cameraPosition = { ...input.position };
    state.initialized = true;
  } else {
    cameraOrientation = { ...state.orientation };
    const cosine =
      cameraOrientation.w * target.w +
      cameraOrientation.x * target.x +
      cameraOrientation.y * target.y +
      cameraOrientation.z * target.z;
    if (cosine < 0) {
      cameraOrientation = {
        w: -cameraOrientation.w,
        x: -cameraOrientation.x,
        y: -cameraOrientation.y,
        z: -cameraOrientation.z,
      };
    }
    cameraOrientation = interpolate(
      cameraOrientation,
      target,
      alpha(input.timeNowMs, state.previousMs, Constants.followOverheadMs),
    );
    const speedAlpha = alpha(
      input.timeNowMs,
      state.previousMs,
      state.filteredSpeed <= Math.abs(input.speed)
        ? Constants.speedRiseMs
        : Constants.speedFallMs,
    );
    const fovTarget = input.wideView
      ? Constants.fovWideDeg
      : Constants.fovNarrowDeg;
    const fovAlpha = alpha(
      input.timeNowMs,
      state.previousMs,
      input.wideView ? Constants.fovWideMs : Constants.fovNarrowMs,
    );
    state.filteredSpeed =
      Math.abs(input.speed) * speedAlpha +
      (1 - speedAlpha) * state.filteredSpeed;
    state.fovDeg =
      fovTarget * fovAlpha + (1 - fovAlpha) * state.fovDeg;
    state.orientation = { ...cameraOrientation };
  }

  const columns = orientationColumns(cameraOrientation);
  const pitch =
    Math.max(0, state.filteredSpeed) / Constants.pitchDivisor +
    Constants.pitchBase +
    state.extraPitch;
  const pitchCos = Math.cos(pitch);
  const pitchSin = Math.sin(pitch);
  const distance =
    state.filteredSpeed * Constants.distanceTermA +
    state.filteredSpeed * Constants.distanceTermB +
    Constants.distanceBase;
  const height =
    state.filteredSpeed / Constants.heightDivisor + Constants.heightBase;
  const position = {
    x: input.position.x - columns.forward.x * distance + columns.up.x * height,
    y: input.position.y - columns.forward.y * distance + columns.up.y * height,
    z: input.position.z - columns.forward.z * distance + columns.up.z * height,
  };
  if (!reset) {
    const zAlpha = alpha(
      input.timeNowMs,
      state.previousMs,
      Constants.positionZMs,
    );
    position.z =
      position.z * zAlpha + (1 - zAlpha) * state.cameraPosition.z;
  }
  state.cameraPosition = { ...position };
  state.previousMs = input.timeNowMs >>> 0;

  const result = {
    position,
    right: { ...columns.right },
    forward: {
      x: columns.forward.x * pitchCos - columns.up.x * pitchSin,
      y: columns.forward.y * pitchCos - columns.up.y * pitchSin,
      z: columns.forward.z * pitchCos - columns.up.z * pitchSin,
    },
    up: {
      x: columns.forward.x * pitchSin + columns.up.x * pitchCos,
      y: columns.forward.y * pitchSin + columns.up.y * pitchCos,
      z: columns.forward.z * pitchSin + columns.up.z * pitchCos,
    },
    fovDeg: state.fovDeg,
  };
  return result;
}

function smoothstep(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function packFrame(input, expected) {
  return { input, expected };
}

/**
 * Four deterministic input traces used by verify.mjs and the Playwright test.
 * The basis is built here from kart yaw/slope/suspension state, not from the
 * production TypeScript camera.
 */
export function generateScenarios() {
  const dtMs = 16;
  const scenarios = [];

  {
    const frames = [];
    for (let i = 0; i < 240; i++) {
      const speed = i < 180 ? (60 * i) / 179 : 60;
      const basis = basisFromKart({ yaw: 0 });
      frames.push({
        timeNowMs: i * dtMs,
        reset: i === 0,
        position: { x: 0, y: 0, z: 0 },
        speed,
        wideView: false,
        ...basis,
      });
    }
    scenarios.push({ name: "straight", frames });
  }

  {
    const frames = [];
    for (let i = 0; i < 180; i++) {
      const t = i * dtMs;
      const yaw = 1.4 * smoothstep(t / 1200);
      const bank = 0.11 * smoothstep(t / 900);
      const basis = basisFromKart({
        yaw,
        suspensionRoll: 0.02 * smoothstep(t / 900),
        visualBank: bank,
      });
      frames.push({
        timeNowMs: t,
        reset: i === 0,
        position: { x: 2 * smoothstep(t / 1200), y: 0, z: 0 },
        speed: 45,
        wideView: false,
        ...basis,
      });
    }
    scenarios.push({ name: "drift-entry", frames });
  }

  {
    const frames = [];
    for (let i = 0; i < 150; i++) {
      const t = i * dtMs;
      const release = smoothstep(t / 900);
      const yaw = 1.4 - 0.4 * release;
      const basis = basisFromKart({
        yaw,
        suspensionRoll: 0.02 * (1 - release),
        visualBank: 0.11 * (1 - release),
      });
      frames.push({
        timeNowMs: t,
        reset: i === 0,
        position: { x: 2, y: 0, z: 0 },
        speed: 45 - 10 * release,
        wideView: false,
        ...basis,
      });
    }
    scenarios.push({ name: "drift-release", frames });
  }

  {
    const frames = [];
    for (let i = 0; i < 180; i++) {
      const t = i * dtMs;
      const basis = basisFromKart({ yaw: 0, grade: -0.22 });
      frames.push({
        timeNowMs: t,
        reset: i === 0,
        position: { x: 0, y: 0, z: -0.22 * (t / 1000) * 50 },
        speed: 50,
        wideView: false,
        ...basis,
      });
    }
    scenarios.push({ name: "downhill", frames });
  }

  return scenarios.map((scenario) => {
    const state = createReferenceState();
    const frames = scenario.frames.map((input) =>
      packFrame(input, referenceStep(state, input)));
    return { name: scenario.name, frames };
  });
}
