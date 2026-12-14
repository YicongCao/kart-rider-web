import assert from "node:assert/strict";

export const round = value => Math.round(value * 1000) / 1000;
export const distance = (first, second) => Math.hypot(
  first[0] - second[0], first[1] - second[1], first[2] - second[2],
);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const mix = (first, second, ratio) => first.map((value, axis) => value + (second[axis] - value) * ratio);

function direction(from, to) {
  const deltaX = to[0] - from[0];
  const deltaZ = to[2] - from[2];
  const length = Math.hypot(deltaX, deltaZ);
  return length > 0.001 ? [deltaX / length, deltaZ / length] : null;
}

export function probeRoad(collision, tuning, wheels, position, forward) {
  const [worldX, worldY, worldZ] = position;
  const [sin, cos] = forward;
  const floor = collision.groundHeight(worldX, worldY, worldZ, worldY + 0.9);
  if (floor === null || floor < worldY - 1.6) return "no-floor";
  const { vehicleHalfWidth, vehicleHalfLength, collisionCenterForward } = tuning;
  const wall = collision.queryWall(worldX + sin * collisionCenterForward, floor,
    worldZ + cos * collisionCenterForward, Math.atan2(sin, cos), vehicleHalfWidth, vehicleHalfLength);
  if (wall?.depth > 0) return "wall";
  for (const [side, front] of wheels) {
    const height = collision.groundHeight(worldX + cos * side + sin * front, floor,
      worldZ - sin * side + cos * front, floor + 0.65);
    if (height === null || Math.abs(height - floor) > 0.65) return "wheel-gap";
  }
  return floor;
}

function shift(position, forward, offset) {
  return [position[0] + forward[1] * offset, position[1], position[2] - forward[0] * offset];
}

function scanRow(row, width, probe) {
  const failures = {};
  let lane = null;
  for (let offset = -width; offset <= width; offset++) {
    const floor = probe(shift(row.position, row.forward, offset), row.forward);
    if (typeof floor !== "number") {
      failures[floor] = (failures[floor] ?? 0) + 1;
      lane = null;
      continue;
    }
    if (!lane || Math.abs(floor - lane.heights.at(-1)) > 0.65) {
      lane = { min: offset, max: offset, heights: [], parents: [], children: [] };
      row.lanes.push(lane);
    }
    lane.max = offset;
    lane.heights.push(floor);
  }
  row.failures = failures;
  return row.lanes.length ? "road" : "gap";
}

function atLane(row, lane, offset) {
  const position = shift(row.position, row.forward, offset);
  position[1] = lane.heights[offset - lane.min];
  return position;
}

function adjacent(previous, from, next, to, probe) {
  const low = Math.max(from.min, to.min);
  const high = Math.min(from.max, to.max);
  if (low > high + 1) return false;
  const offset = Math.round((low + high) / 2);
  const start = atLane(previous, from, clamp(offset, from.min, from.max));
  const end = atLane(next, to, clamp(offset, to.min, to.max));
  if (distance(start, end) > 2.5) return false;
  const floor = probe(mix(start, end, 0.5), next.forward);
  return typeof floor === "number" && Math.abs(start[1] - floor) <= 0.65 && Math.abs(end[1] - floor) <= 0.65;
}

export function scanRoute(route, probe) {
  const rows = [];
  const spans = [];
  for (const [index, point] of route.points.entries()) {
    const next = route.pointAt(index + 1);
    const warp = route.warpIndex === index;
    const forward = warp ? direction(route.pointAt(index - 1).p, point.p) : direction(point.p, next.p);
    const steps = warp ? 1 : Math.max(1, Math.ceil(distance(point.p, next.p) / 1.25));
    const end = index === route.points.length - 1 ? route.length : next.s;
    for (let step = 0; step < steps; step++) {
      const row = {
        position: mix(point.p, next.p, step / steps),
        forward, lanes: [], metres: point.s + (end - point.s) * step / steps,
      };
      row.kind = warp ? "warp" : !forward ? "vertical" : scanRow(row, Math.floor(route.halfWidth), probe);
      rows.push(row);
    }
  }
  for (const [index, row] of rows.entries()) {
    const previous = rows.at(index - 1);
    for (const from of previous.lanes) {
      for (const to of row.lanes) {
        if (!adjacent(previous, from, row, to, probe)) continue;
        from.children.push(to);
        to.parents.push(from);
      }
    }
  }
  for (const [index, row] of rows.entries()) {
    if (!row.lanes.length) {
      const last = spans.at(-1);
      if (last?.kind === row.kind) last.last = index;
      else spans.push({ first: index, last: index, kind: row.kind });
    }
    for (const [laneIndex, lane] of row.lanes.entries()) {
      const [parent] = lane.parents;
      let span = parent?.span;
      if (!span || lane.parents.length !== 1 || parent.children.length !== 1 ||
          row.metres - rows[span.first].metres >= 100) {
        span = { first: index, laneIndex, lanes: [], kind: "road" };
        spans.push(span);
      }
      span.last = index;
      span.lanes.push(lane);
      lane.span = span;
    }
  }
  return { rows, spans };
}

function laneGate(row, lane) {
  const offset = Math.round(clamp(0, lane.min + 1.5, lane.max - 1.5));
  const target = lane.max - lane.min < 3 ? Math.round((lane.min + lane.max) / 2) : offset;
  return {
    position: atLane(row, lane, target), forward: row.forward, offset: target,
    min: lane.min - target - 0.5, max: lane.max - target + 0.5,
    heights: lane.heights,
  };
}

function context(rows, index, step, gate, limit, lane) {
  const gates = [];
  let last = gate;
  for (let count = 1; count < rows.length; count++) {
    const row = rows[(index + count * step + rows.length) % rows.length];
    if (!row.lanes.length) break;
    let best = null;
    let nearest = Infinity;
    let chosen;
    const adjacentLanes = lane ? (step < 0 ? lane.parents : lane.children) : row.lanes;
    for (const candidate of adjacentLanes) {
      const offset = clamp(last.offset ?? 0, candidate.min, candidate.max);
      const position = atLane(row, candidate, offset);
      const gap = distance(position, last.position);
      if (gap < nearest) {
        chosen = candidate;
        best = { ...laneGate(row, candidate), position, offset,
          min: candidate.min - offset - 0.5, max: candidate.max - offset + 0.5 };
        nearest = gap;
      }
    }
    if (nearest > 3) break;
    gates.push(best);
    lane = chosen;
    last = best;
    if (distance(last.position, gate.position) >= limit) break;
  }
  return gates;
}

export function routePlans(route, { rows, spans }) {
  const plans = [];
  for (const { first, last, kind, lanes, laneIndex } of spans) {
    const start = rows[first];
    const end = rows[last];
    const info = {
      kind, from: round(start.metres), to: round(rows[last + 1]?.metres ?? route.length),
      samples: last - first + 1,
    };
    if (!start.lanes.length) {
      const failures = {};
      const gates = [];
      for (let index = first; index <= last; index++) {
        const row = rows[index];
        for (const [reason, count] of Object.entries(row.failures ?? {})) failures[reason] = (failures[reason] ?? 0) + count;
        if (row.forward) gates.push({ position: row.position, forward: row.forward,
          min: -route.halfWidth, max: route.halfWidth });
      }
      const approach = context(rows, first, -1, start, 26).reverse();
      const exit = context(rows, last, 1, end, 8);
      plans.push({ info: { ...info, failures }, gates, approach, exit, position: start.position });
      continue;
    }
    const lane = lanes[0];
    const gates = lanes.map((band, index) => laneGate(rows[first + index], band));
    const parents = lane.parents.length;
    const children = lanes.at(-1).children.length;
    const offCentre = lanes.every(band => band.max < 0 || band.min > 0);
    const narrow = lanes.some(band => band.max - band.min < 3);
    info.kind = parents > 1 || children > 1 || lane.parents.some(band => band.children.length > 1)
      || lanes.at(-1).children.some(band => band.parents.length > 1) ? "split"
      : offCentre ? "offset" : narrow ? "narrow" : "main";
    plans.push({
      info: { ...info, lane: laneIndex + 1, offsets: [lane.min, lane.max], parents, children, narrow, offCentre },
      gates, position: gates[0].position,
      approach: context(rows, first, -1, gates[0], 8, lane).reverse(),
      exit: context(rows, last, 1, gates.at(-1), 5, lanes.at(-1)),
    });
  }
  return plans;
}

function authoredRoad(meta, node) {
  assert.equal(node.name, "road");
  const spec = Object.fromEntries(node.attributes.map(({ name, value }) => [name, value]));
  const reverse = /^(1|true)$/i.test(spec.reverse);
  const entries = meta.roads.map((road, index) => ({ road, index }))
    .filter(({ road }) => road.objName.toLowerCase() === spec.name.toLowerCase());
  assert(entries.length, `Missing road ${spec.name}`);
  if (reverse) entries.reverse();
  const named = (entry, gate) => entry.road.name?.toLowerCase() === gate.toLowerCase();
  const starts = entries.filter(entry => named(entry, spec.start));
  assert(starts.length <= 1, `Ambiguous start ${spec.start}`);
  const start = starts[0] ? entries.indexOf(starts[0]) : 0;
  const ordered = entries.slice(start).concat(entries.slice(0, start));
  const end = ordered.findIndex(entry => named(entry, spec.end));
  const selected = ordered.slice(0, end < 0 ? entries.length - start : end + 1);
  const positions = selected.flatMap(({ road }) => {
    assert(road.frames?.length >= 2, `Missing frames ${spec.name}`);
    const points = road.frames.map(frame => frame.position);
    return reverse ? points.reverse() : points;
  });
  return {
    spec, reverse, implicit: [...(!starts.length ? ["start"] : []), ...(end < 0 ? ["end"] : [])],
    records: selected.map(entry => entry.index), positions,
  };
}

function roadGates(positions) {
  const gates = [];
  for (let index = 1; index < positions.length; index++) {
    const start = positions[index - 1];
    const end = positions[index];
    const forward = direction(start, end);
    if (distance(start, end) <= 0.001) continue;
    if (!forward) {
      assert(gates.length, "No horizontal branch entrance");
      gates.push({ ...gates.at(-1), position: start, vertical: true });
      continue;
    }
    const steps = Math.ceil(distance(start, end) / 3);
    for (let step = 0; step < steps; step++) {
      gates.push({ position: mix(start, end, step / steps), forward, min: -3, max: 3 });
    }
  }
  assert(gates.length, "Empty branch");
  gates.push({ ...gates.at(-1), position: positions.at(-1) });
  return gates;
}

function junction(route, position, target, step) {
  const sample = route.query(position[0], position[2], -1, position[1]);
  let anchor = sample.index;
  const limit = Math.min(150, distance(position, target) + 6);
  for (let offset = 1; offset < route.points.length; offset++) {
    const index = sample.index + step * offset;
    const point = route.pointAt(index);
    if ((index + route.points.length) % route.points.length === route.warpIndex ||
        ((point.s - sample.s) * step + route.length) % route.length > limit) break;
    if (distance(point.p, target) < distance(route.pointAt(anchor).p, target)) anchor = index;
  }
  const gates = [];
  for (let count = 1; count < route.points.length; count++) {
    const index = anchor + step * count;
    if ((index + route.points.length) % route.points.length === route.warpIndex) break;
    const point = route.pointAt(index);
    const forward = direction(point.p, route.pointAt(index + 1).p);
    if (!forward) break;
    gates.push({ position: point.p, forward, min: -route.halfWidth, max: route.halfWidth });
    if (distance(point.p, route.pointAt(anchor).p) >= 24) break;
  }
  return step === -1 ? gates.reverse() : gates;
}

export function branchPlans(route, manifest, meta) {
  const declared = manifest?.route?.branches ?? [];
  if (!declared.length) return [];
  const children = meta?.course?.children ?? [];
  const forks = children.flatMap((node, index) => node.name === "branch" ? [index] : []);
  const sections = manifest.route.selected?.sections;
  return declared.flatMap(({ count, selected }, fork) => Array.from({ length: count }, (_, choice) => {
    const info = { kind: "branch", fork: fork + 1, choice: choice + 1, published: selected === choice };
    try {
      assert(meta, "Missing track_meta.json");
      assert.equal(forks.length, declared.length, "Course tree differs from manifest");
      const index = forks[fork];
      const alternatives = children[index].children;
      assert.equal(alternatives.length, count);
      const roadAt = option => {
        assert.equal(alternatives[option].children.length, 1, "Composite branch requires separate verification");
        return authoredRoad(meta, alternatives[option].children[0]);
      };
      const main = roadAt(selected);
      assert.deepEqual(main.records, sections[index].records, "Wrong course records");
      const { spec, reverse, implicit, records, positions } = roadAt(choice);
      Object.assign(info, { object: spec.name, start: spec.start, end: spec.end, reverse, implicit, records });
      const entry = main.positions[0];
      const following = sections[index + 1];
      const exit = meta.roads[following.records[0]].frames.at(following.reverse ? -1 : 0).position;
      if (spec.name !== following.object) {
        const terminal = meta.roads[records.at(-1)].frames.length;
        let closest = positions.length - 1;
        for (let point = positions.length - terminal; point < positions.length; point++) {
          if (distance(positions[point], exit) < distance(positions[closest], exit)) closest = point;
        }
        if (distance(positions[closest], exit) + 2 < distance(positions.at(-1), exit)) positions.splice(closest + 1);
      }
      const gates = roadGates(positions);
      info.vertical = gates.filter(gate => gate.vertical).length;
      info.length = round(gates.slice(1).reduce((sum, gate, index) => sum + distance(gates[index].position, gate.position), 0));
      info.handoffs = [round(distance(entry, positions[0])), round(distance(positions.at(-1), exit))];
      return { info, gates, position: positions[0],
        approach: junction(route, entry, positions[0], -1), exit: junction(route, exit, positions.at(-1), 1) };
    } catch (error) {
      return { info, error: error.message };
    }
  }));
}

export function unlistedPlans(meta) {
  if (!meta?.course) return [];
  const references = new Set();
  function visit(node) {
    if (node.name === "road") references.add(node.attributes.find(attr => attr.name === "name").value.toLowerCase());
    for (const child of node.children ?? []) visit(child);
  }
  visit(meta.course);
  const objects = new Map();
  for (const [index, road] of meta.roads.entries()) {
    if (references.has(road.objName.toLowerCase())) continue;
    const chains = objects.get(road.objName) ?? [];
    const points = road.frames.map(frame => frame.position);
    let part = chains.at(-1);
    if (!part?.positions.length || !points.length || distance(part.positions.at(-1), points[0]) > 2) {
      part = { positions: [], records: [] };
      chains.push(part);
    }
    part.records.push(index);
    part.positions.push(...points);
    objects.set(road.objName, chains);
  }
  return [...objects].flatMap(([object, chains]) => chains.map(({ positions, records }) => {
    const info = { kind: "unlisted", object, records };
    try {
      const gates = roadGates(positions);
      return { info, position: positions[0], gates, approach: [], exit: [] };
    } catch (error) {
      return { info, error: error.message };
    }
  }));
}
