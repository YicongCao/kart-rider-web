import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "playwright/test";
import {
  ATTITUDE_BASE, ATTITUDE_FIELDS, ATTITUDE_F32_START, ATTITUDE_IDLE, ATTITUDE_JUMP,
  ATTITUDE_OFFSETS, ATTITUDE_SIZE, ATTITUDE_VERSION, STATE_SIZE,
} from "../experiments/gf3044-shared-state/layout.mjs";
import { bindGf3044CoreShadow, setSharedGf3044CoreShadow } from "../src/game/gf3044-core-shadow";
import { gf3044Export } from "../src/game/gf3044-core-io";
import { integrateAngularVelocity, integratePose } from "../src/game/original-kinematics";
import { DEFAULT_TUNING, KartVehicle } from "../src/game/vehicle";
import { startIsolatedViteServer } from "./support/isolated-vite";

const core = readFileSync(join(import.meta.dirname, "../experiments/gf3044-shared-state/gf3044-core-shared.wasm"));
const f32 = Math.fround;

async function instantiate() {
  const { instance, module: compiled } = await WebAssembly.instantiate(core);
  const module = bindGf3044CoreShadow(instance.exports);
  expect(WebAssembly.Module.imports(compiled)).toEqual([]);
  expect(module.attitude).toBeTruthy();
  return { module, attitude: module.attitude!, fn: (name: string) => gf3044Export(instance.exports, `gf3044Core${name}`) };
}

function writeInput(memory: DataView, base: number, values: Record<string, number>) {
  for (const field of ATTITUDE_FIELDS) {
    const offset = ATTITUDE_OFFSETS[field];
    const value = values[field] ?? 0;
    if (offset < ATTITUDE_F32_START) memory.setUint32(base + offset, value, true);
    else memory.setFloat32(base + offset, value, true);
  }
}

function bytes(memory: DataView, base: number, length: number) {
  return Buffer.from(new Uint8Array(memory.buffer, base, length));
}

const validInput = { dt: 0.002, mass: 100, inverse_inertia: 0.12, qw: 1, rest_compression: 0.5 };

test("attitude ABI v1 leaves the six canonical slots, trace and scene disjoint", async () => {
  const { module, attitude, fn } = await instantiate();
  const { memory } = module;
  const ptr = module.stateOffset();
  expect(fn("AbiVersion")()).toBe(1);
  expect([ptr, module.stateSize(), module.traceOffset(), memory.byteLength]).toEqual([0x20000, 588, 0x20f10, 0x30000]);
  expect(fn("AttitudeVersion")()).toBe(ATTITUDE_VERSION);
  expect(fn("AttitudeSize")()).toBe(ATTITUDE_SIZE);
  expect([ATTITUDE_BASE, ATTITUDE_SIZE, ATTITUDE_F32_START]).toEqual([0x21200, 220, 32]);
  expect(ATTITUDE_BASE).toBeGreaterThan(0x21000 + 6 * 36);
  expect(ATTITUDE_BASE + 6 * ATTITUDE_SIZE).toBeLessThan(0x23000);

  const slots = Array.from({ length: 6 }, (_, slot) => ptr + slot * STATE_SIZE);
  for (const [slot, address] of slots.entries()) {
    const base = attitude.offset(address);
    expect(base).toBe(ATTITUDE_BASE + slot * ATTITUDE_SIZE);
    writeInput(memory, base, { ...validInput, px: slot + 1, was_grounded: 0, grounded: 1, contact_mask: 15 });
    expect(attitude.step(address)).toBe(0);
    expect(memory.getUint32(base + ATTITUDE_OFFSETS.landing, true)).toBe(1);
    memory.setUint32(address, slot + 1, true);
  }
  const original = slots.map((address) => bytes(memory, attitude.offset(address), ATTITUDE_SIZE));
  for (const invalid of [-1, 0, ptr - STATE_SIZE, ptr + 4, ptr + 6 * STATE_SIZE,
    module.traceOffset(), ATTITUDE_BASE, memory.byteLength]) {
    expect(attitude.offset(invalid)).toBe(-2);
    expect(attitude.reset(invalid)).toBe(-2);
    expect(attitude.step(invalid)).toBe(-2);
  }
  for (const [slot, address] of slots.entries()) {
    expect(bytes(memory, attitude.offset(address), ATTITUDE_SIZE)).toEqual(original[slot]);
    expect(attitude.reset(address)).toBe(0);
    expect(bytes(memory, attitude.offset(address), ATTITUDE_SIZE)).toEqual(Buffer.alloc(ATTITUDE_SIZE));
    expect(memory.getUint32(address, true)).toBe(slot + 1);
    for (let other = slot + 1; other < 6; other++) {
      expect(bytes(memory, attitude.offset(slots[other]), ATTITUDE_SIZE)).toEqual(original[other]);
    }
    writeInput(memory, attitude.offset(address), validInput);
    expect(attitude.step(address)).toBe(0);
    expect(module.resetAt(address)).toBe(0);
    expect(bytes(memory, attitude.offset(address), ATTITUDE_SIZE)).toEqual(Buffer.alloc(ATTITUDE_SIZE));
    expect(bytes(memory, address, STATE_SIZE)).toEqual(Buffer.alloc(STATE_SIZE));
  }
  for (const invalid of [{ dt: 0 }, { dt: 0.003 }, { mass: 0 }, { fx: Infinity }, { px: Number.NaN },
    { contact_mask: 16 }, { grounded: 2 }, { qw: 0 }, { wy: 3e38, inverse_inertia: 3e38, ty: 3e38 }]) {
    writeInput(memory, attitude.offset(ptr), { ...validInput, ...invalid });
    const before = bytes(memory, attitude.offset(ptr), ATTITUDE_SIZE);
    expect(attitude.step(ptr), JSON.stringify(invalid)).toBe(-3);
    expect(bytes(memory, attitude.offset(ptr), ATTITUDE_SIZE)).toEqual(before);
  }
});

test("rounded input vectors agree with the TS pose equations and replay exactly", async ({}, testInfo) => {
  const { module, attitude } = await instantiate();
  const ptr = module.stateOffset(), base = attitude.offset(ptr), view = module.memory;
  const cases = Array.from({ length: 192 }, (_, index) => {
    const a = index * 0.075;
    return {
      ...validInput, px: 320 * Math.sin(a), py: 27, pz: -52 * Math.cos(a),
      qx: Math.sin(a), qy: 0, qz: 0, qw: Math.cos(a),
      wx: 2 * Math.cos(a), wy: 1.3 * Math.sin(a), wz: -0.85 * Math.cos(a),
      vx: 45 * Math.sin(a), vy: 9 * Math.cos(a), vz: 45 * Math.cos(a),
      displacement: (index % 3) * 0.8 - 1.2, suspension_y: 70, support_vertical_speed: -2,
      was_grounded: index & 1, grounded: Number(index % 3 !== 0),
      contact_mask: index % 16, previous_contact_mask: (index * 3) % 16,
      flags: index % 4, damping: 4.5, fx: 1600, fy: -5900, fz: -245,
      tx: -635, ty: 191 * Math.sin(a), tz: 93, jump_vx: 28, jump_vz: -1.5,
      correction_x: 0.25, correction_z: -0.25, wall_yaw_delta: 0.02,
      velocity_correction_x: 1.5, velocity_correction_z: -3.5,
    };
  });
  const hash = () => {
    expect(attitude.reset(ptr)).toBe(0);
    const seq = createHash("sha256");
    let comparisons = 0, signedZeros = 0;
    for (const input of cases) {
      writeInput(view, base, input);
      const d = Object.fromEntries(Object.entries(input).map(([name, value]) => [name, f32(value)]));
      const omega = integrateAngularVelocity({ x: d.wx, y: d.wy, z: d.wz }, {
        x: d.tx - d.wx * d.damping, y: d.ty - d.wy * d.damping, z: d.tz - d.wz * d.damping,
      }, d.inverse_inertia, d.dt);
      const jump = (d.flags & ATTITUDE_JUMP) !== 0;
      const idle = (d.flags & ATTITUDE_IDLE) !== 0;
      const linear = {
        x: jump ? d.jump_vx : d.vx + d.fx / d.mass * d.dt,
        y: jump ? 0 : d.vy + (d.was_grounded ? d.fy / d.mass * d.dt : 0),
        z: jump ? d.jump_vz : d.vz + d.fz / d.mass * d.dt,
      };
      const pose = integratePose({ x: d.px, y: jump ? 0 : d.displacement, z: d.pz }, {
        x: d.qx, y: d.qy, z: d.qz, w: d.qw,
      }, linear, omega, d.dt);
      let travel = pose.position.y;
      if (d.was_grounded && travel <= -2 * d.rest_compression) {
        travel = -2 * d.rest_compression;
        linear.y = Math.max(0, linear.y);
      } else if (d.was_grounded && travel >= d.rest_compression) {
        travel = d.rest_compression;
        linear.y = Math.min(0, linear.y);
      }
      if (!d.grounded) travel = linear.y = 0;
      const reference = {
        px: pose.position.x + d.correction_x, py: d.suspension_y + travel, pz: pose.position.z + d.correction_z,
        qx: pose.orientation.x, qy: pose.orientation.y, qz: pose.orientation.z, qw: pose.orientation.w,
        wx: idle ? 0 : pose.angularVelocity.x, wy: (idle ? 0 : pose.angularVelocity.y) + d.wall_yaw_delta,
        wz: idle ? 0 : pose.angularVelocity.z, displacement: travel,
        vx: (idle ? 0 : linear.x) + d.velocity_correction_x, vy: linear.y + d.support_vertical_speed,
        vz: (idle ? 0 : linear.z) + d.velocity_correction_z,
      };
      expect(attitude.step(ptr)).toBe(0);
      for (const [field, value] of Object.entries(reference)) {
        const actual = view.getFloat32(base + ATTITUDE_OFFSETS[field], true);
        if (actual === 0 && value === 0 && !Object.is(actual, value)) signedZeros++;
        expect(actual === f32(value), `${field} in input ${JSON.stringify(input)}`).toBe(true);
        comparisons++;
      }
      expect(view.getUint32(base + ATTITUDE_OFFSETS.landing, true)).toBe(Number(!d.was_grounded && d.grounded));
      seq.update(bytes(view, base, ATTITUDE_SIZE));
    }
    return { sha256: seq.digest("hex"), comparisons, signedZeros, maxUlp: 0 };
  };
  const first = hash();
  expect(hash()).toEqual(first);
  writeFileSync(testInfo.outputPath("attitude-vectors.json"), JSON.stringify({ steps: cases.length, ...first }, null, 2));
});

test("old and trapped attitude modules leave the normal TS state exact", async () => {
  const { module, attitude } = await instantiate();
  const make = (shadow: boolean) => new KartVehicle({ speed: 25, tuning: {
    ...DEFAULT_TUNING, gf3044RoadForces: true, gf3044CoreAttitudeShadow: shadow,
  } });
  try {
    for (const badAttitude of [null, { ...attitude, step: () => { throw new Error("attitude trap"); } }]) {
      setSharedGf3044CoreShadow({ ...module, attitude: badAttitude });
      const [base, shadow] = [make(false), make(true)];
      for (let index = 0; index < 10; index++) {
        expect(shadow.stepSubstep(0.002, { throttle: 1 })).toEqual(base.stepSubstep(0.002, { throttle: 1 }));
        expect(shadow.physicsSnapshot).toEqual(base.physicsSnapshot);
      }
      const stats = shadow.gf3044CoreAttitudeStats()!;
      if (badAttitude) expect(stats.comparison).toMatchObject({ failedSteps: 1, unavailableSteps: 9, steps: 0 });
      else expect(stats).toMatchObject({ unavailableSteps: 10, comparison: null });
      expect(shadow.gf3044CoreAttitudeTrace()).toEqual([]);
    }
  } finally {
    setSharedGf3044CoreShadow(null);
  }
});

const chrome = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"]
  .find((path): path is string => Boolean(path && existsSync(path)));
test.use({ launchOptions: { executablePath: chrome } });

for (const mode of ["default", "reserved", "shadow", "missing"] as const) {
  test(`${mode} attitude through ordinary F5`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const vite = await startIsolatedViteServer(`attitude-${mode}`);
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const requests: string[] = [];
    const errors: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "fetch" && new URL(request.url()).pathname.endsWith(".wasm")) requests.push(request.url());
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error" && !(mode === "missing" && message.text().includes("net::ERR_FAILED"))) errors.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });
    await page.addInitScript(() => {
      const tally = { instantiate: 0, instantiateStreaming: 0 };
      Object.assign(window, { attitudeWasmTally: tally });
      const original = WebAssembly.instantiate;
      const streaming = WebAssembly.instantiateStreaming;
      WebAssembly.instantiate = new Proxy(original, {
        apply(target, context, args) {
          tally.instantiate++;
          return Reflect.apply(target, context, args);
        },
      });
      WebAssembly.instantiateStreaming = new Proxy(streaming, {
        apply(target, context, args) {
          tally.instantiateStreaming++;
          return Reflect.apply(target, context, args);
        },
      });
    });
    if (mode === "missing") await page.route("**/gf3044-core-shared.wasm", (route) => route.abort());
    const read = () => page.evaluate(() => ({
      snapshot: (window as any).kartGame.snapshot(),
      stats: (window as any).kartGame.gf3044CoreAttitudeStats(),
      old: (window as any).kartGame.gf3044CoreShadowStats(),
      tally: (window as any).attitudeWasmTally,
    }));
    try {
      const query = mode === "default" ? "" : mode === "reserved" ? "?gf3044WasmAttitude=1" : "?gf3044CoreAttitudeShadow=1";
      await page.goto(`${vite.resolvedUrls!.local[0]}${query}`);
      await expect(page.getByRole("button", { name: "开始 F5", exact: true })).toBeEnabled();
      await page.keyboard.press("F5");
      await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
      await page.keyboard.down("ArrowUp");
      await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 35);
      await page.keyboard.up("ArrowUp");
      const driven = await read();
      expect(driven.old).toBeNull();
      expect(driven.stats.writer).toBe("ts");
      expect(driven.stats.takeover).toBe(mode === "reserved" ? "reserved" : "off");
      if (mode === "shadow") {
        expect(requests).toHaveLength(1);
        expect(driven.tally).toEqual({ instantiate: 1, instantiateStreaming: 0 });
        expect(driven.stats.runtime.comparison).toMatchObject({ failedSteps: 0, failure: null });
        expect(driven.stats.runtime.comparison.steps).toBeGreaterThan(10);
        await page.keyboard.press("Escape");
        const pause = page.getByRole("dialog", { name: "菜单", exact: true });
        await expect(pause).toBeVisible();
        const frozen = await read();
        expect((await read()).stats).toEqual(frozen.stats);
        await page.keyboard.press("Escape");
        await page.waitForFunction((count) => (window as any).kartGame.gf3044CoreAttitudeStats().runtime.comparison.steps > count,
          frozen.stats.runtime.comparison.steps);
        await page.keyboard.press("r");
        await page.waitForFunction((count) => {
          const stats = (window as any).kartGame.gf3044CoreAttitudeStats().runtime?.comparison;
          return stats && stats.steps < count;
        }, driven.stats.runtime.comparison.steps);
        await page.keyboard.press("Escape");
        await pause.getByRole("button", { name: "重新开始" }).click();
        await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
        await page.waitForFunction(() => (window as any).kartGame.gf3044CoreAttitudeTrace()[0]?.step === 1);
        expect(requests).toHaveLength(1);
      } else if (mode === "missing") {
        expect(driven.stats.runtime.comparison).toBeNull();
        expect(driven.stats.runtime.unavailableSteps).toBeGreaterThan(10);
        expect(requests.length).toBeGreaterThan(0);
        expect(driven.tally.instantiate).toBe(0);
      } else {
        expect(driven.stats.runtime).toBeNull();
        expect(requests).toEqual([]);
        expect(driven.tally).toEqual({ instantiate: 0, instantiateStreaming: 0 });
      }
      expect(errors).toEqual([]);
      writeFileSync(testInfo.outputPath(`${mode}-f5.json`), JSON.stringify({ driven, requests, errors }, null, 2));
    } finally {
      await page.close();
      await vite.close();
    }
  });
}
