import { expect, test } from "playwright/test";
import { WHEEL_OFFSETS } from "../src/game/suspension";
import { DEFAULT_TUNING } from "../src/game/vehicle";
import { auditPlan, witness } from "../scripts/support/passage-drive.mjs";
import { branchPlans, probeRoad, routePlans, scanRoute, unlistedPlans } from "../scripts/support/passage-geometry.mjs";

const gate = (metres: number) => ({ position: [metres, 0, 0], forward: [1, 0], min: -1, max: 1 });
const gates = [gate(1), gate(3), gate(5)];
const trajectory = () => Array.from({ length: 7 }, (_, index) => [index, 0, 0, index, 0, 0, 1, index * 0.04]);
const route = {
  points: Array.from({ length: 12 }, (_, index) => ({ p: [index, 0, 0], s: index })),
  length: 12, halfWidth: 4, warpIndex: 11,
  pointAt(index: number) { return this.points[(index + this.points.length) % this.points.length]; },
  query() { return { index: 1, s: 1 }; },
};

test("passage witnesses require forward crossings on one layer, without reset or teleport", () => {
  expect(witness(gates, trajectory())).toMatchObject({ start: 1, end: 6 });
  expect(witness(gates, trajectory().reverse().map((point, index) => [...point.slice(0, 7), index]))).toBeNull();
  for (const field of [1, 2, 4]) {
    const travel = trajectory();
    for (const point of travel.slice(3)) point[field] = 2;
    expect(witness(gates, travel)).toBeNull();
  }
  const flight = trajectory();
  flight.at(-1)![6] = 0;
  expect(witness(gates, flight)).toBeNull();
  expect(witness(gates, [trajectory()[0], trajectory()[6]])).toBeNull();
  expect(witness(gates, [trajectory()[0], trajectory()[4], trajectory()[6]])).toBeTruthy();
});

test("wall clearance uses kart dimensions, forward offset, wheel support and deck height", () => {
  const probe = (floor: (worldX: number) => number | null, wall = 0) => probeRoad({
    groundHeight: floor,
    queryWall(worldX: number, height: number, worldZ: number, yaw: number, width: number, length: number) {
      expect(worldX).toBeCloseTo(DEFAULT_TUNING.collisionCenterForward);
      expect([width, length]).toEqual([DEFAULT_TUNING.vehicleHalfWidth, DEFAULT_TUNING.vehicleHalfLength]);
      return { depth: wall };
    },
  }, DEFAULT_TUNING, WHEEL_OFFSETS, [0, 0, 0], [1, 0]);
  expect(probe(() => 0)).toBe(0);
  expect(probe(() => -3)).toBe("no-floor");
  expect(probe(() => 0, 0.01)).toBe("wall");
  expect(probe(worldX => worldX < 0 ? null : 0)).toBe("wheel-gap");
});

test("a divider creates two independently witnessed corridors and no chord over a transfer", () => {
  const scan = scanRoute(route, ([along, , side]: number[]) =>
    along >= 4 && along <= 7 && Math.abs(side) < 1.5 ? "wall" : 0);
  const plans = routePlans(route, scan);
  const split = plans.filter((plan: any) => plan.info.from === 4);
  expect(split.map((plan: any) => plan.info.offsets)).toEqual([[-4, -2], [2, 4]]);
  expect(plans.filter((plan: any) => plan.info.kind === "warp")).toHaveLength(1);
  const travel = Array.from({ length: 12 }, (_, index) => [index, 0, 3, index, 0, 0, 1, index]);
  expect(witness(split[0].gates, travel)).toBeTruthy();
  expect(witness(split[1].gates, travel)).toBeNull();
});

test("a transverse wall and a thin gap between rows interrupt connectivity", () => {
  const scan = scanRoute(route, ([along]: number[]) => along === 4 ? "wall" : along === 7.5 ? "no-floor" : 0);
  const plans = routePlans(route, scan);
  expect(plans.find((plan: any) => plan.info.kind === "gap").info.failures.wall).toBe(9);
  expect(plans.find((plan: any) => plan.info.from === 8).info.parents).toBe(0);
});

test("authored branches retain reverse direction, original records and missing-source evidence", () => {
  const road = (name: string, reverse: string) => ({ name: "course", children: [{
    name: "road", attributes: Object.entries({ name, start: "gate", end: "gate", reverse })
      .map(([name, value]) => ({ name, value })),
  }] });
  const manifest = { route: { branches: [{ count: 2, selected: 0 }],
    selected: { sections: [{ records: [0] }, { object: "next", records: [2] }] } } };
  const meta = {
    course: { children: [{ name: "branch", children: [road("road", "false"), road("side", "true")] }] },
    roads: ["road", "side", "next"].map((objName, index) => ({
      objName, name: "gate", frames: [[2, 7], [7, 2], [7, 10]][index]
        .map(along => ({ position: [along, 0, index] })),
    })),
  };
  const plans = branchPlans(route, manifest, meta);
  expect(plans[1].error).toBeUndefined();
  expect(plans[1].info).toMatchObject({ reverse: true, published: false, records: [1] });
  expect(plans[1].gates[0].position).toEqual([2, 0, 1]);
  expect(plans[1].gates.at(-1).position).toEqual([7, 0, 1]);
  const missing = branchPlans(route, manifest, null);
  expect(missing).toHaveLength(2);
  for (const plan of missing) expect(auditPlan({}, plan, []).status).toBe("unverified");
});

test("a non-finite local run records the last finite position without aborting the map", () => {
  const state = { x: 0, y: 0, z: 0, speed: 10, yaw: 0, time: 0, suspension: { grounded: true } };
  const scene = { collision: { groundHeight: () => 0 }, vehicle: () => ({
    state, step: () => ({ ...state, speed: NaN, lateralSpeed: 0 }),
  }) };
  const result = auditPlan(scene, { info: { kind: "main" }, position: [1, 0, 0],
    gates, approach: [gate(0)], exit: [gate(6)] }, []);
  expect(result.status).toBe("review");
  expect(result.probes[0]).toMatchObject({ reason: "non-finite-state", frame: 1, at: [0, 0, 0], invalid: ["speed"] });
});

test("unreferenced objects stay separate from declared gates and cannot bridge a gap", () => {
  const records = (objName: string, start: number) => ({
    objName, frames: [start, start + 5].map(metres => ({ position: [metres, 0, 0] })),
  });
  const candidates = unlistedPlans({
    course: { children: [{ name: "road", attributes: [{ name: "name", value: "MAIN" }] }] },
    roads: [records("main", 0), records("other", 0), records("other", 5), records("other", 20)],
  });
  expect(candidates.map((plan: any) => plan.info.records)).toEqual([[1, 2], [3]]);
  expect(candidates[0].gates.at(-1).position[0]).toBe(10);
  const travel = Array.from({ length: 13 }, (_, index) => [index - 1, 0, 0, index, 0, 0, 1, index]);
  expect(auditPlan({}, candidates[0], [{ travel }]).status).toBe("interior");
});

test("a warp needs a witnessed transfer on the same reset counter", () => {
  const plan = { info: { kind: "warp" }, position: [0, 0, 0], gates: [], approach: [], exit: [] };
  const scene = { route: { data: { warp: { from: [0, 0, 0], to: [100, 20, 0] } } } };
  const travel = [[0, 0, 0, 50, 0], [100, 20, 0, 51, 1]];
  expect(auditPlan(scene, plan, [{ travel }]).status).toBe("unverified");
  travel[1][4] = 0;
  expect(auditPlan(scene, plan, [{ travel }]).status).toBe("race");
});

test("a local warp probe must land and advance beyond the exit", () => {
  const warp = { from: [1, 0, 0], to: [100, 0, 0], yaw: Math.PI / 2 };
  const plan = { info: { kind: "warp" }, position: warp.from, gates: [gate(1)], approach: [gate(0)], exit: [] };
  function run(grounded: boolean, advance: number) {
    const state = { x: 0, y: 0, z: 0, yaw: warp.yaw, time: 0, speed: 16, lateralSpeed: 0,
      suspension: { grounded: true }, collisionCount: 0 };
    const scene = {
      route: { ...route, data: { warp }, crossesWarp: () => state.x >= 1 },
      collision: { groundHeight: () => 0 }, recoveryDelay: () => Infinity,
      vehicle: () => ({
        state,
        resetPose(...args: number[]) {
          expect(args).toEqual([...warp.to, warp.yaw, state.speed]);
          state.x = warp.to[0];
          state.suspension.grounded = grounded;
        },
        step(seconds: number) {
          state.x += state.x < warp.to[0] ? 1 : advance;
          state.time += seconds;
          return state;
        },
      }),
    };
    return auditPlan(scene, plan, []);
  }
  expect(run(false, 1).status).toBe("review");
  expect(run(true, 0).status).toBe("review");
  expect(run(true, 1)).toMatchObject({ status: "local", probes: [{ reason: "transferred", after: 6 }] });
});
