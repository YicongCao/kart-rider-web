import { distance, round } from "./passage-geometry.mjs";

function along(point, gate) {
  return (point[0] - gate.position[0]) * gate.forward[0] +
    (point[2] - gate.position[2]) * gate.forward[1];
}

function crossing(first, next, gate) {
  const before = along(first, gate);
  const after = along(next, gate);
  if (before > 0 || after <= 0) return null;
  const fraction = -before / (after - before);
  const deltaX = first[0] + (next[0] - first[0]) * fraction - gate.position[0];
  const deltaZ = first[2] + (next[2] - first[2]) * fraction - gate.position[2];
  const offset = deltaX * gate.forward[1] - deltaZ * gate.forward[0];
  if (offset < gate.min || offset > gate.max) return null;
  const height = gate.heights?.[Math.floor(offset - gate.min)] ?? gate.position[1];
  if (Math.abs(first[1] + (next[1] - first[1]) * fraction - height) > 1.25) return null;
  return fraction;
}

export function witness(gates, travel) {
  if (gates.length < 2) return null;
  let target = 0;
  let start;
  for (let index = 1; index < travel.length; index++) {
    const previous = travel[index - 1];
    const point = travel[index];
    if (previous[4] !== point[4] || distance(previous, point) > 4 || point[7] <= previous[7]) {
      target = 0;
      continue;
    }
    let lastFraction = -1;
    while (target < gates.length) {
      const gate = gates[target];
      const fraction = crossing(previous, point, gate);
      if (fraction === null || fraction < lastFraction) {
        if (target && (along(point, gate) > 3 || along(point, gates[target - 1]) < -6)) target = 0;
        break;
      }
      if ((target === 0 || target === gates.length - 1) && !(point[6] && previous[6])) {
        target = 0;
        break;
      }
      if (!target) start = index - 1;
      target++;
      lastFraction = fraction;
      if (target === gates.length) return { start, end: index, at: [round(travel[start][7]), round(point[7])] };
    }
  }
  return null;
}

function pose(state, progress) {
  return [state.x, state.y, state.z, progress, 0, 0, Number(state.suspension.grounded), state.time];
}

function drive(scene, plan, speed) {
  const { route, collision, vehicle, recoveryDelay } = scene;
  const path = [...plan.approach, ...plan.gates, ...plan.exit];
  const [start] = path;
  const [worldX, worldY, worldZ] = start.position;
  const floor = collision.groundHeight(worldX, worldY, worldZ);
  if (floor === null || Math.abs(floor - worldY) > 1.25) return { speed, reason: "no-start" };
  const yaw = Math.atan2(...start.forward);
  const kart = vehicle({ x: worldX, y: floor, z: worldZ }, yaw, speed);
  const travel = [pose(kart.state, 0)];
  const length = path.slice(1).reduce((sum, gate, index) => sum + distance(path[index].position, gate.position), 0);
  let hint = -1;
  let target = 0;
  let advancedAt = 0;
  let offCourse = 0;
  let reason = "timeout";
  const frames = Math.ceil(50 * (length / 5 + 5));
  for (let frame = 0; frame < frames; frame++) {
    const state = kart.state;
    const current = travel.at(-1);
    while (target < path.length && along(current, path[target]) > 0) {
      target++;
      advancedAt = frame;
    }
    if (target === path.length) {
      reason = "missed-gate";
      break;
    }
    const handoff = plan.info.kind === "branch" &&
      (target === plan.approach.length || target === plan.approach.length + plan.gates.length);
    const frameLimit = handoff ? 750 : 150;
    if (frame - advancedAt > frameLimit || distance(current, path[target].position) > (handoff ? 160 : 40)) {
      reason = frame - advancedAt > frameLimit ? "stalled" : "left-line";
      break;
    }
    let preview = target;
    const lookahead = 4 + Math.max(0, state.speed) * 0.35;
    while (preview < path.length - 1 && distance(current, path[preview].position) < lookahead) preview++;
    const aim = path[preview].position;
    const difference = Math.atan2(aim[0] - state.x, aim[2] - state.z) - state.yaw;
    const error = Math.atan2(Math.sin(difference), Math.cos(difference));
    const steer = Math.abs(error) > 0.025 ? Math.sign(error) : 0;
    const limit = Math.abs(error) > 0.45 ? Math.min(12, speed) : speed;
    const next = kart.step(0.02, {
      throttle: Number(state.speed < limit - 0.5), brake: Number(state.speed > limit + 1), steer,
    });
    const invalid = ["x", "y", "z", "yaw", "speed", "lateralSpeed"].filter(key => !Number.isFinite(next[key]));
    if (invalid.length) return { speed, reason: "non-finite-state", invalid, frame: frame + 1,
      at: current.slice(0, 3).map(round), seconds: round(state.time), target, total: path.length };
    const sample = route.query(next.x, next.z, hint, next.y);
    hint = sample.index;
    travel.push(pose(next, sample.s));
    const delay = recoveryDelay(route, sample, next);
    offCourse = Number.isFinite(delay) ? offCourse + 0.02 : 0;
    if (offCourse > delay) {
      reason = "auto-reset";
      break;
    }
    if (route.crossesWarp(current, travel.at(-1))) {
      if (plan.info.kind === "warp") {
        const warp = route.data.warp;
        kart.resetPose(...warp.to, warp.yaw, Math.hypot(next.speed, next.lateralSpeed));
        for (let after = 1; after <= 75; after++) {
          const state = kart.step(0.02, { throttle: 1 });
          const forward = (state.x - warp.to[0]) * Math.sin(warp.yaw) + (state.z - warp.to[2]) * Math.cos(warp.yaw);
          const height = collision.groundHeight(state.x, state.y, state.z);
          if (forward >= 6 && state.suspension.grounded && height !== null && Math.abs(state.y - height) < 0.65) {
            return { speed, reason: "transferred", frame: frame + 1, after,
              at: [state.x, state.y, state.z].map(round), collisions: state.collisionCount };
          }
        }
        return { speed, reason: "warp-landing-unconfirmed", frame: frame + 1 };
      }
      reason = "warp-gate";
      break;
    }
  }
  const state = kart.state;
  const result = { speed, reason, collisions: state.collisionCount, at: travel.at(-1).slice(0, 3).map(round),
    seconds: round(state.time), target, total: path.length };
  if (reason === "auto-reset" || reason === "warp-gate") return result;
  const match = witness(checkpoints(plan), travel);
  if (match) return { ...result, reason: "crossed", match };
  if (plan.info.kind === "branch") result.interior = witness(plan.gates, travel);
  return result;
}

function checkpoints(plan) {
  return [plan.approach[0], ...plan.gates, plan.exit.at(-1)].filter(Boolean);
}

export function auditPlan(scene, plan, attempts) {
  if (plan.error) return { ...plan.info, status: "unverified", reason: plan.error };
  const gates = checkpoints(plan);
  const entry = plan.position.map(round);
  const exit = plan.gates.at(-1)?.position.map(round);
  const result = { ...plan.info, entry, exit, gates: gates.length, status: "review" };
  if (result.kind === "warp") {
    const warp = scene.route.data.warp;
    result.exit = warp.to.map(round);
    for (const [attempt, { travel }] of attempts.entries()) {
      const index = travel.findIndex((point, ordinal) => ordinal && point[4] === travel[ordinal - 1][4]
        && distance(travel[ordinal - 1], warp.from) < 22 && distance(point, warp.to) < 3);
      if (index > 0) return { ...result, status: "race", attempt, index };
    }
    if (!plan.approach.length) return { ...result, status: "unverified", reason: "warp-not-observed" };
    const probe = drive(scene, plan, 16);
    return { ...result, status: probe.reason === "transferred" ? "local" : "review", probes: [probe] };
  }
  if (!plan.gates.length || gates.length < 2) {
    return { ...result, status: "unverified", reason: "no-directed-span" };
  }
  const joined = plan.approach.length > 0 && plan.exit.length > 0;
  result.joined = joined;
  for (const [attempt, { travel }] of attempts.entries()) {
    const match = witness(gates, travel);
    if (match) return { ...result, status: joined ? "race" : "interior", attempt, match };
  }
  result.probes = [];
  const speeds = result.kind === "branch" ? [16, 10, 30, 42] : result.kind === "gap" ? [16, 30, 42] : [16, 30];
  for (const speed of speeds) {
    const probe = drive(scene, plan, speed);
    result.probes.push(probe);
    if (probe.reason === "crossed") {
      result.status = joined ? "local" : "interior";
      break;
    }
    if (probe.reason === "no-start") break;
  }
  if (result.kind === "branch" && result.status === "review") {
    if (result.probes.some(probe => probe.interior)) result.status = "interior";
    else {
      for (const speed of [16, 30]) {
        const probe = drive(scene, { ...plan, approach: [], exit: [] }, speed);
        result.probes.push({ ...probe, interiorOnly: true });
        if (probe.reason === "crossed") {
          result.status = "interior";
          break;
        }
        if (probe.reason === "no-start") break;
      }
    }
  }
  return result;
}
