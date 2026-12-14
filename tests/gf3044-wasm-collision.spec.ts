/*
 * GF3044 0xA3C250 wall-collision-response WASM checks.
 *
 * Covered:
 *  1. the committed WASM rebuilds and matches the flat ABI size;
 *  2. the adapter module is Node-safe (no Vite ?url / fetch imports);
 *  3. native Unicorn oracle: 78 response states + 56 tri-box + 56 pick;
 *  4. the adapter maps the native frame: head-on restitution 0.7, oblique
 *     tangential preservation, event count/gauge scaling, low-speed +0xd4;
 *  5. `gf3044WasmCollision` off/not-loaded is bit-identical to the TS-only
 *     vehicle; on, the kernel is called and preserves the collision event.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "playwright/test";
import {
  STATE_SIZE,
} from "../experiments/gf3044-collision/layout.mjs";
import { resolveGf3044DebugRuntime } from "../src/game/gf3044-debug-settings";
import {
  setSharedGf3044Collision,
  stepGf3044Collision,
  type Gf3044CollisionModule,
} from "../src/game/gf3044-wasm-collision";
import {
  DEFAULT_TUNING,
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleTuning,
} from "../src/game/vehicle";
import { loadTrack, loadTrackUncached } from "./support/drift-course";
import { withoutNode } from "./support/gf3044-wall-probes";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(
  repo, "experiments", "gf3044-collision", "gf3044-collision.wasm",
);
const adapterPath = join(repo, "src", "game", "gf3044-wasm-collision.ts");

test.afterEach(() => setSharedGf3044Collision(null));

function build() {
  execFileSync("node", [join(repo, "wasm-src", "build-collision.mjs")], {
    stdio: "inherit",
  });
}

function instantiate(): Gf3044CollisionModule & { stateSize: () => number } {
  build();
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044A3C250Collision as (ptr: number) => number,
    stateSize: instance.exports.gf3044CollisionStateSize as () => number,
  };
}

function baseInput() {
  return {
    velocity: { x: 0, y: 0, z: 20 },
    normal: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    forward: { x: 0, y: 0, z: 1 },
    velCc: 0,
    velD0: 0,
    dt: FIXED_STEP_SECONDS,
    throttle: 0,
    steer: 0,
    steerInvert: false,
    assistEligible: false,
    driftInput: false,
    yawSteer: 0,
    gaugeGate: false,
    gaugeScale: 1,
    gauge: 0,
    gaugeBalance: 0,
    wallContact: false,
    gaugeActive: false,
    miniboostLatch: false,
    outEnabled: true,
    suppressEvent: false,
    forcedDeep: true,
    timeMs: 0,
    eventCooldownMs: -1,
    wallCount: 0,
  };
}

function tuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  return { ...DEFAULT_TUNING, ...overrides };
}

test("the collision WASM builds dependency-free and matches the ABI", () => {
  const source = readFileSync(adapterPath, "utf8");
  expect(source).not.toContain("?url");
  expect(source).not.toContain("fetch(");
  const kernel = instantiate();
  expect(kernel.stateSize()).toBe(STATE_SIZE);
});

test("native oracle covers the response, tri-box and pick kernels", () => {
  execFileSync("node", [join(repo, "experiments", "gf3044-collision", "run.mjs"),
    "--skip-build"], { stdio: "inherit" });
  const response = JSON.parse(readFileSync(
    join(repo, "experiments", "gf3044-collision", "compare-summary.json"),
    "utf8",
  ));
  expect(response.compared).toBe(78);
  expect(response.mismatches).toBe(0);
  expect(response.summary.every(
    (row: { total: number; exact: number; maxUlp: number }) =>
      row.total === row.exact && row.maxUlp === 0,
  )).toBe(true);
  const pick = JSON.parse(readFileSync(
    join(repo, "experiments", "gf3044-collision", "compare-pick-summary.json"),
    "utf8",
  ));
  expect(pick.triCompared).toBe(56);
  expect(pick.pickCompared).toBe(56);
  expect(pick.hitStates).toBe(48);
  expect(pick.triMismatches + pick.pickMismatches).toBe(0);
});

test("adapter preserves native restitution, slide and assist semantics", () => {
  const kernel = instantiate();

  const headOn = stepGf3044Collision(kernel, baseInput());
  expect(headOn.collision).toBe(true);
  expect(headOn.deepWall).toBe(true);
  expect(headOn.velocity).toEqual({ x: 0, y: 0, z: -14 });
  expect(headOn.penetration).toBeCloseTo(20, 6);

  const oblique = stepGf3044Collision(kernel, {
    ...baseInput(),
    velocity: { x: 15, y: 0, z: 20 },
    up: { x: 0.6, y: 0, z: 0.8 },
  });
  expect(oblique.velocity).toEqual({ x: 15, y: 0, z: -14 });

  const shallow = stepGf3044Collision(kernel, {
    ...baseInput(),
    velocity: { x: 0, y: 0, z: 9.9 },
    normal: { x: 0, y: 0, z: -1 },
    up: { x: 0, y: 0, z: 1 },
    wallCount: 5,
    gaugeGate: true,
    gaugeScale: 0.5,
    gauge: 2,
    throttle: 1,
    steer: 1,
    assistEligible: true,
    forcedDeep: false,
  });
  expect(shallow.deepWall).toBe(false);
  expect(shallow.shallowWall).toBe(true);
  expect(shallow.outFlag).toBe(true);
  expect(shallow.wallCount).toBe(6);
  expect(shallow.gauge).toBeCloseTo(1, 6);
  expect(shallow.gaugeActive).toBe(true);
  expect(shallow.assistFlag).toBe(true);
  expect(shallow.yawSteer).toBeCloseTo(8, 6);
  expect(shallow.assistStrength).toBeCloseTo(0.4, 6);
});

test("collision switch off/not loaded is bit-identical to the TS path", () => {
  setSharedGf3044Collision(null);
  const make = (overrides: Partial<VehicleTuning>) => {
    let contactPasses = 1;
    return new KartVehicle({
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
      speed: 20,
      tuning: tuning(overrides),
      wallContactAt: () => {
        if (contactPasses-- <= 0) return null;
        return { normalX: 0, normalZ: -1, depth: 0.1 };
      },
    });
  };
  const baseline = make({});
  const unloaded = make({ gf3044WasmCollision: true });
  for (let step = 0; step < 250; step++) {
    baseline.step(FIXED_STEP_SECONDS, { throttle: 1 });
    unloaded.step(FIXED_STEP_SECONDS, { throttle: 1 });
  }
  expect(JSON.stringify(unloaded.state)).toBe(JSON.stringify(baseline.state));
});

test("collision switch on replaces the velocity response and keeps events", () => {
  const kernel = instantiate();
  let calls = 0;
  const measured: Gf3044CollisionModule = {
    memory: kernel.memory,
    run: (ptr) => {
      calls++;
      return kernel.run(ptr);
    },
  };
  setSharedGf3044Collision(measured);

  const run = (wasm: boolean) => {
    let contactPasses = 1;
    const vehicle = new KartVehicle({
      position: { x: 0, y: 0, z: 0 },
      yaw: 0,
      speed: 20,
      tuning: tuning(wasm ? { gf3044WasmCollision: true } : {}),
      wallContactAt: () => {
        if (contactPasses-- <= 0) return null;
        return { normalX: 0, normalZ: -1, depth: 0.1 };
      },
    });
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 1 });
    return vehicle.state;
  };

  calls = 0;
  const off = run(false);
  expect(calls).toBe(0);
  calls = 0;
  const on = run(true);
  expect(calls).toBe(1);

  // Both paths report one collision at the same point and keep the slide
  // direction; the native 0.7 restitution leaves more rebound than TS 0.5.
  expect(on.collisionCount).toBe(off.collisionCount);
  expect(on.x).toBeCloseTo(off.x, 9);
  expect(on.z).toBeCloseTo(off.z, 9);
  expect(on.lateralOffset).toBeCloseTo(off.lateralOffset, 9);
  expect(on.speed).toBeLessThan(0);
  expect(off.speed).toBeLessThan(0);
  expect(Math.abs(on.speed)).toBeGreaterThan(Math.abs(off.speed));
  setSharedGf3044Collision(null);
});

test("real wall probe A/B reports impact point, speed loss and slide error", async () => {
  const kernel = instantiate();
  setSharedGf3044Collision(kernel);
  const { collision } = await loadTrack("factory_R02");
  const x = 172.24, y = 102.829, z = -347.83, yaw = Math.PI / 2;
  const contact = collision.queryWall(
    x, y, z, yaw, DEFAULT_TUNING.vehicleHalfWidth,
    DEFAULT_TUNING.vehicleHalfLength,
  );
  expect(contact).not.toBeNull();

  const run = (wasm: boolean) => {
    const vehicle = new KartVehicle({
      position: { x, y, z },
      yaw,
      speed: 12,
      tuning: tuning(wasm ? { gf3044WasmCollision: true } : {}),
      wallContactAt: collision.queryWall.bind(collision),
    });
    vehicle.step(FIXED_STEP_SECONDS, { throttle: 1 });
    return vehicle.state;
  };
  const off = run(false);
  const on = run(true);
  const offHeading = Math.atan2(off.lateralSpeed, off.speed);
  const onHeading = Math.atan2(on.lateralSpeed, on.speed);
  const slideErrorDeg = Math.abs(
    Math.atan2(Math.sin(offHeading - onHeading), Math.cos(offHeading - onHeading)),
  ) * 180 / Math.PI;
  const speedLossOff = 12 - Math.hypot(off.speed, off.lateralSpeed);
  const speedLossOn = 12 - Math.hypot(on.speed, on.lateralSpeed);
  console.log("[gf3044-collision-ab]", JSON.stringify({
    track: "factory_R02",
    probe: "001 container",
    contact: { x: off.x, z: off.z, normalX: contact!.normalX,
      normalZ: contact!.normalZ, depth: contact!.depth },
    off: { speed: off.speed, lateral: off.lateralSpeed,
      collisionCount: off.collisionCount, impactSpeed: off.impactSpeed,
      speedLoss: speedLossOff },
    on: { speed: on.speed, lateral: on.lateralSpeed,
      collisionCount: on.collisionCount, impactSpeed: on.impactSpeed,
      speedLoss: speedLossOn },
    slideErrorDeg,
  }));
  expect(on.collisionCount).toBe(off.collisionCount);
  expect(off.x).toBeCloseTo(on.x, 9);
  expect(off.z).toBeCloseTo(on.z, 9);
  setSharedGf3044Collision(null);
});

test("retired countersteer links preserve the factory wall trajectory with or without a WASM response", async () => {
  const { collision } = await loadTrack("factory_R02");
  const kernel = instantiate();
  const drive = (mode: "off" | "unloaded" | "miss" | "hit", requested: boolean, legacy?: boolean) => {
    const query = new URLSearchParams({
      gf3044WasmCollision: mode === "off" ? "0" : "1",
      gf3044WallCountersteer: requested ? "1" : "0",
    });
    const flags = resolveGf3044DebugRuntime(query, legacy);
    let calls = 0;
    let hits = 0;
    setSharedGf3044Collision(mode === "unloaded" ? null : {
      memory: kernel.memory,
      run(pointer) {
        calls++;
        const result = mode === "miss" ? 0 : kernel.run(pointer);
        if (result) hits++;
        return result;
      },
    });
    const vehicle = new KartVehicle({
      position: { x: 172.24, y: 102.829, z: -347.83 },
      yaw: Math.PI / 2,
      speed: 12,
      tuning: tuning({ gf3044WasmCollision: flags.gf3044WasmCollision }),
      wallCountersteerTrial: flags.gf3044WallCountersteer,
      wallContactAt: collision.queryWall.bind(collision),
    });
    const states = Array.from({ length: 100 }, () => vehicle.step(FIXED_STEP_SECONDS, { throttle: 1, steer: -1 }));
    expect(states[0].collisionCount).toBe(1);
    expect(calls > 0).toBe(mode === "miss" || mode === "hit");
    expect(hits > 0).toBe(mode === "hit");
    return states;
  };
  const baseline = drive("off", false);
  expect(drive("off", true, true)).not.toEqual(baseline);
  for (const mode of ["off", "unloaded", "miss", "hit"] as const) {
    const reference = drive(mode, false);
    expect(drive(mode, true)).toEqual(reference);
    if (mode !== "hit") expect(reference).toEqual(baseline);
    else expect(reference).not.toEqual(baseline);
  }
});

test("castle_I02 authored rail calls the WASM once and removing the rail removes the hit", async () => {
  const { collision } = await loadTrack("castle_I02");
  const control = await loadTrackUncached("castle_I02", undefined, withoutNode("castle_I02", 698));
  const kernel = instantiate();
  let calls = 0;
  setSharedGf3044Collision({
    memory: kernel.memory,
    run(pointer) {
      calls++;
      return kernel.run(pointer);
    },
  });
  const run = (mesh: typeof collision) => {
    const vehicle = new KartVehicle({
      position: { x: 727.98, y: 69.47, z: -846.85 },
      yaw: Math.PI / 2,
      speed: 12,
      tuning: tuning({ gf3044WasmCollision: true }),
      wallContactAt: mesh.queryWall.bind(mesh),
    });
    return vehicle.step(FIXED_STEP_SECONDS, { throttle: 1 });
  };
  const hit = run(collision);
  expect(hit.collisionCount).toBe(1);
  expect(hit.speed).toBeLessThan(0);
  expect(calls).toBe(1);
  const clear = run(control.collision);
  expect(clear.collisionCount).toBe(0);
  expect(clear.speed).toBeGreaterThan(0);
  expect(calls).toBe(1);
});

test("wall WASM stays idle on both bridge levels and across the village crest", async () => {
  const { collision } = await loadTrack("village");
  const kernel = instantiate();
  let calls = 0;
  setSharedGf3044Collision({
    memory: kernel.memory,
    run(pointer) {
      calls++;
      return kernel.run(pointer);
    },
  });
  const run = (position: { x: number; y: number; z: number }, yaw: number,
    speed: number, steps: number, throttle: number, enabled: boolean, stopX = -Infinity) => {
    const vehicle = new KartVehicle({
      position, yaw, speed,
      tuning: tuning({ gf3044WasmCollision: enabled }),
      groundHeightAt: (x, z, _progress, y, ceiling) => collision.groundHeight(x, y, z, ceiling),
      wallContactAt: collision.queryWall.bind(collision),
      sweepGround: collision.sweepGround.bind(collision),
    });
    let airborne = false;
    for (let step = 0; step < steps && vehicle.state.x > stopX; step++) {
      const state = vehicle.step(FIXED_STEP_SECONDS, { throttle });
      expect(state.collisionCount).toBe(0);
      airborne ||= state.suspension?.grounded === false;
    }
    return { state: vehicle.state, airborne };
  };
  for (const y of [46.85, 66.85]) {
    const position = { x: 854.5761, y, z: -1270.8476 };
    const on = run(position, Math.PI / 2, 8, 100, 0, true);
    expect(on.state.x).toBeGreaterThan(position.x + 1);
    expect(on.state.y).toBeCloseTo(y, 2);
    expect(on.airborne).toBe(false);
    expect(on).toEqual(run(position, Math.PI / 2, 8, 100, 0, false));
  }
  const crest = { x: 363.3644, y: 68.593, z: -338.3881 };
  const flight = run(crest, -1.5657503433, 27, 1800, 1, true, 260);
  expect(flight.state.x).toBeLessThanOrEqual(260);
  expect(flight.airborne).toBe(true);
  expect(flight.state.suspension?.grounded).toBe(true);
  expect(flight).toEqual(run(crest, -1.5657503433, 27, 1800, 1, false, 260));
  expect(calls).toBe(0);
});
