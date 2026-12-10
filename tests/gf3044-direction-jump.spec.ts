import { expect, test } from "playwright/test";
import { readFileSync } from "node:fs";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import {
  advanceDirectionJumpCooldown,
  directionJumpVelocity,
  DIRECTION_JUMP_COOLDOWN,
} from "../src/game/gf3044-direction-jump";
import type { DirectionJumpProbe } from "../src/game/gf3044-direction-jump";
import { directionJumpProbe } from "../src/game/gf3044-direction-jump-surfaces";
import {
  bindGf3044TrackMechanics,
  GF3044_TRACK_MECHANICS_STATE_SIZE,
  setSharedGf3044TrackMechanics,
  stepGf3044TrackMechanics,
} from "../src/game/gf3044-wasm-track-mechanics";
import { KartVehicle, type VehicleOptions } from "../src/game/vehicle";
import oracle from "./fixtures/gf3044-direction-jump-oracle.json" with { type: "json" };
import { loadTrackUncached } from "./support/drift-course";

const dt = 0.002;
const contact = {
  mesh: 60, first: 90, surface: "DJ0/80/82",
  nativeVelocity: { x: 0, y: 80, z: 82 },
};
const wasmFile = new URL(
  "../experiments/gf3044-track-mechanics/gf3044-track-mechanics.wasm",
  import.meta.url,
);

async function loadKernel() {
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmFile));
  return bindGf3044TrackMechanics(instance.exports);
}

async function nemoOptions(): Promise<VehicleOptions> {
  let probe: DirectionJumpProbe | null = null;
  const { collision } = await loadTrackUncached("nemo_I01", undefined, undefined, (gltf) => {
    probe = directionJumpProbe(gltf, "nemo_I01");
  });
  if (!probe) throw new Error("Expected authored nemo DJ surfaces");
  return {
    position: { x: 274.7, y: 40, z: -525 },
    speed: 20,
    yaw: Math.PI,
    directionJumpAt: probe,
    groundHeightAt: (x, z, _progress, height, ceiling) => collision.groundHeight(x, height, z, ceiling),
    sweepGround: collision.sweepGround.bind(collision),
    wallContactAt: collision.queryWall.bind(collision),
  };
}

test("DJ replaces the world velocity, with the native f32 scale on all three axes", () => {
  expect(directionJumpVelocity(contact.nativeVelocity, false)).toEqual({ x: 0, y: 82, z: -80 });
  expect(directionJumpVelocity(contact.nativeVelocity, true)).toEqual({
    x: 0, y: 98.4000015258789, z: -96,
  });
  expect(directionJumpVelocity({ x: -15, y: -43, z: 90 }, false)).toEqual({
    x: -15, y: 90, z: 43,
  });
  let cooldown = DIRECTION_JUMP_COOLDOWN;
  for (let step = 0; step < 149; step++) cooldown = advanceDirectionJumpCooldown(cooldown, dt);
  expect(cooldown).toBeGreaterThan(0);
  expect(advanceDirectionJumpCooldown(cooldown, dt)).toBe(0);
});

test("the WASM and TS authored assignments and cooldown branches match GF3044 x86 bit for bit", async () => {
  const bits = (values: number[]) => Array.from(new Uint32Array(new Float32Array(values).buffer));
  const kernel = (await loadKernel()).directionJump!;
  for (const { surface, native, scale, assigned, cooldown } of oracle.assignments) {
    const [x, y, z] = native;
    const want = [assigned[0], assigned[2], -assigned[1], cooldown];
    const web = directionJumpVelocity({ x, y, z }, scale);
    expect(bits([web.x, web.y, web.z, DIRECTION_JUMP_COOLDOWN]), surface).toEqual(bits(want));
    const wasm = kernel.assign({ x, y, z }, scale);
    expect(bits([wasm.velocity.x, wasm.velocity.y, wasm.velocity.z, wasm.cooldown]), surface).toEqual(bits(want));
  }
  for (const { before, dt, after } of oracle.cooldowns) {
    expect(bits([advanceDirectionJumpCooldown(before, dt)])).toEqual(bits([after]));
    expect(bits([kernel.advanceCooldown(before, dt)])).toEqual(bits([after]));
  }
});

test("DJ and legacy stroke mechanics share one module without overwriting the legacy ABI", async () => {
  const module = await loadKernel();
  const legacy = stepGf3044TrackMechanics(module, {
    dt, nowMs: 0, strokeJ: true, strokeB: false, strokeD: false, strokeIndex: 5,
    strokeFlagOk: false, rail: false, railDirectionOk: false, stateByte: 0,
    timerMs: 0, multiplier: 1, railActive: false, speed: 10,
  });
  expect(legacy).toMatchObject({ stateByte: 14, multiplier: 1.5, timerMs: 1500, event: 2 });
  const legacyBytes = new Uint8Array(module.memory.buffer, 0, GF3044_TRACK_MECHANICS_STATE_SIZE);
  const previous = legacyBytes.slice();
  module.directionJump!.assign(contact.nativeVelocity, true);
  module.directionJump!.advanceCooldown(DIRECTION_JUMP_COOLDOWN, dt);
  expect(legacyBytes).toEqual(previous);
});

test("same inputs on the authored nemo approach match WASM, disabled and missing through landing", async () => {
  const options = await nemoOptions();
  const module = await loadKernel();
  const wasm = new KartVehicle({ ...options, useWasmDirectionJump: true });
  const missing = new KartVehicle({ ...options, useWasmDirectionJump: true });
  const off = new KartVehicle(options);
  let landed = false;
  try {
    for (let substep = 0; substep < 1450; substep++) {
      const input = { throttle: substep < 300 ? 1 : 0 };
      setSharedGf3044TrackMechanics(module);
      const expected = off.step(dt, input);
      const actual = wasm.step(dt, input);
      setSharedGf3044TrackMechanics(null);
      expect(missing.step(dt, input), `missing substep ${substep}`).toStrictEqual(expected);
      expect(actual, `WASM substep ${substep}`).toStrictEqual(expected);
      landed ||= actual.directionJump?.last !== null && actual.suspension?.grounded === true && actual.y > 84;
    }
  } finally {
    setSharedGf3044TrackMechanics(null);
  }
  expect(landed).toBe(true);
  expect(wasm.state.directionJump?.last?.surface).toBe("DJ0/80/82");
  expect(wasm.directionJumpExecution).toEqual({
    wasmAssignments: 1, tsAssignments: 0, wasmCooldownSteps: 150, tsCooldownSteps: 0,
  });
  expect(missing.directionJumpExecution).toEqual(off.directionJumpExecution);
  expect(missing.directionJumpExecution).toEqual({
    wasmAssignments: 0, tsAssignments: 1, wasmCooldownSteps: 0, tsCooldownSteps: 150,
  });
  expect(Object.isFrozen(wasm.directionJumpExecution)).toBe(true);
  wasm.resetPose(274.7, 40, -525, Math.PI);
  expect(wasm.state.directionJump).toEqual({ last: null, cooldown: 0 });
  expect(wasm.directionJumpExecution.wasmAssignments).toBe(1);
  expect(new KartVehicle(options).directionJumpExecution.wasmAssignments).toBe(0);
});

test("nemo's second authored board assigns on its upper deck and leaves the lower layer alone", async () => {
  const options = await nemoOptions();
  const module = await loadKernel();
  expect(options.groundHeightAt?.(456, -840, 0, 85, 85.65)).toBeNull();
  expect(options.groundHeightAt?.(456, -840, 0, 70, 70.65)).toBeCloseTo(70, 2);
  const placedAt = (y: number) => new KartVehicle({
    ...options, position: { x: 525, y, z: -840 }, yaw: Math.PI / 2, useWasmDirectionJump: true,
  });
  const upper = placedAt(85);
  const lower = placedAt(70);
  try {
    setSharedGf3044TrackMechanics(module);
    expect(upper.step(dt, {}).directionJump?.last).toMatchObject({
      surface: "DJ80/0/32", mesh: 60, assigned: { x: 80, y: 32, z: -0 },
    });
    expect(lower.step(dt, {}).directionJump?.last).toBeNull();
  } finally {
    setSharedGf3044TrackMechanics(null);
  }
  expect(upper.directionJumpExecution.wasmAssignments).toBe(1);
  expect(lower.directionJumpExecution.wasmAssignments).toBe(0);
});

test("the first wheel decides; on that contact the raw assignment precedes integration", () => {
  const wheelProbes: number[] = [];
  const kart = new KartVehicle({
    speed: 16, groundHeightAt: () => 0,
    directionJumpAt: (x) => {
      wheelProbes.push(x);
      return x > 0 ? contact : null;
    },
  });
  const state = kart.step(dt, {});
  expect(wheelProbes).toHaveLength(1);
  expect(state.directionJump!.last).toMatchObject({
    wheel: 0, first: 90, assigned: { x: 0, y: 82, z: -80 },
  });
  expect(state.directionJump!.last!.after.y).toBeCloseTo(81.8824, 6);
  expect(state.directionJump!.cooldown).toBe(DIRECTION_JUMP_COOLDOWN);
  expect(kart.step(dt, {}).directionJump!.cooldown).toBe(DIRECTION_JUMP_COOLDOWN);
  expect(wheelProbes).toHaveLength(1);
  kart.resetPose(0, 0, 0, 0);
  expect(kart.state.directionJump).toEqual({ cooldown: 0, last: null });
  expect(kart.step(dt, {}).directionJump!.last!.count).toBe(1);
});

test("an ordinary first wheel suppresses a later DJ wheel and cooldown blocks a repeat on the same pad", () => {
  let queries = 0;
  const otherWheelOnly = new KartVehicle({
    groundHeightAt: () => 0,
    directionJumpAt: (x) => {
      queries++;
      return x < 0 ? contact : null;
    },
  });
  expect(otherWheelOnly.step(dt, {}).directionJump!.last).toBeNull();
  expect(queries).toBe(1);

  const kart = new KartVehicle({
    groundHeightAt: () => 0,
    directionJumpAt: () => ({ ...contact, nativeVelocity: { x: 1, y: 0, z: 1 } }),
  });
  let state = kart.step(dt, {});
  expect(state.directionJump!.last!.count).toBe(1);
  while (!state.suspension!.grounded && state.time < 0.2) state = kart.step(dt, {});
  expect(state.suspension!.grounded).toBe(true);
  expect(state.directionJump!.cooldown).toBe(DIRECTION_JUMP_COOLDOWN);
  for (let step = 0; step < 149; step++) state = kart.step(dt, {});
  expect(state.directionJump!.last!.count).toBe(1);
  expect(kart.step(dt, {}).directionJump!.last!.count).toBe(2);
});

test("a DJ authored above a deck stays within its wheel reach and XZ footprint", () => {
  const vertices = new Float32BufferAttribute([-5, 5, 0, 5, 5, 0, 0, 5, 10], 3);
  const indices = Array.from({ length: 108 }, (_, index) => index % 3);
  const geometry = new BufferGeometry().setAttribute("position", vertices).setIndex(indices);
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  const scene = new Group();
  scene.add(mesh);
  const parser = { associations: new Map([[mesh, { meshes: 60 }]]) };
  const gltf = { scene, parser } as unknown as GLTF;
  expect(directionJumpProbe(gltf, "forest")).toBeNull();
  const probe = directionJumpProbe(gltf, "nemo_I01")!;
  expect(probe(0, 4.99, 2, 5)).not.toBeNull();
  expect(probe(0, 0, 2, 0.65)).toBeNull();
  expect(probe(0, 6, 2, 6.65)).toBeNull();
  expect(probe(6, 4.99, 2, 5)).toBeNull();
});
