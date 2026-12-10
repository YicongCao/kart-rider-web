import { expect, test } from "playwright/test";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import {
  advanceDirectionJumpCooldown,
  directionJumpVelocity,
  DIRECTION_JUMP_COOLDOWN,
} from "../src/game/gf3044-direction-jump";
import { directionJumpProbe } from "../src/game/gf3044-direction-jump-surfaces";
import { KartVehicle } from "../src/game/vehicle";
import oracle from "./fixtures/gf3044-direction-jump-oracle.json" with { type: "json" };

const dt = 0.002;
const contact = {
  mesh: 60, first: 90, surface: "DJ0/80/82",
  nativeVelocity: { x: 0, y: 80, z: 82 },
};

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

test("the authored assignments and cooldown branches match GF3044 x86 bit for bit", () => {
  const bits = (values: number[]) => Array.from(new Uint32Array(new Float32Array(values).buffer));
  for (const { surface, native, scale, assigned, cooldown } of oracle.assignments) {
    const [x, y, z] = native;
    const want = [assigned[0], assigned[2], -assigned[1], cooldown];
    const web = directionJumpVelocity({ x, y, z }, scale);
    expect(bits([web.x, web.y, web.z, DIRECTION_JUMP_COOLDOWN]), surface).toEqual(bits(want));
  }
  for (const { before, dt, after } of oracle.cooldowns) {
    expect(bits([advanceDirectionJumpCooldown(before, dt)])).toEqual(bits([after]));
  }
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
