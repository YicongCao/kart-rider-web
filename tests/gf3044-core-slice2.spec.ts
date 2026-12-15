import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "playwright/test";
import { Triangle, Vector3 } from "three";
import { bindGf3044CoreShadow, setSharedGf3044CoreShadow } from "../src/game/gf3044-core-shadow";
import { gf3044Export, type Gf3044SceneTriangle } from "../src/game/gf3044-core-io";
import roadRanges from "../src/game/road-mesh-ranges.json" with { type: "json" };
import { DEFAULT_TUNING, FIXED_STEP_SECONDS, KartVehicle, type VehicleInput } from "../src/game/vehicle";
import { OFFSETS } from "../experiments/gf3044-shared-state/layout.mjs";
import { startIsolatedViteServer } from "./support/isolated-vite";

const repo = join(import.meta.dirname, "..");
const core = readFileSync(join(repo, "experiments/gf3044-shared-state/gf3044-core-shared.wasm"));

async function instantiate() {
  const { instance } = await WebAssembly.instantiate(core);
  return {
    module: bindGf3044CoreShadow(instance.exports),
    fn: (name: string) => gf3044Export(instance.exports, `gf3044Core${name}`),
  };
}

function villageRoadTriangles() {
  const dir = join(repo, "public/assets/tracks/village");
  const gltf = JSON.parse(readFileSync(join(dir, "track.gltf"), "utf8"));
  const bin = readFileSync(join(dir, "track.bin"));
  const [meshIndex, ranges] = Object.entries(roadRanges.village).find(([, rows]) => rows[0][1] >= 12)!;
  const primitive = gltf.meshes[Number(meshIndex)].primitives[0];
  const positions = gltf.accessors[primitive.attributes.POSITION];
  const indices = gltf.accessors[primitive.indices];
  expect(positions.componentType).toBe(5126);
  expect(indices.componentType).toBe(5125);
  const offset = (accessor: typeof positions) =>
    (gltf.bufferViews[accessor.bufferView].byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const positionOffset = offset(positions);
  const indexOffset = offset(indices);
  const firstIndex = ranges[0][0];
  const vertex = (index: number): [number, number, number] => {
    const start = positionOffset + bin.readUInt32LE(indexOffset + index * 4) * 12;
    return [bin.readFloatLE(start), bin.readFloatLE(start + 4), bin.readFloatLE(start + 8)];
  };
  const triangles: Gf3044SceneTriangle[] = [];
  for (let index = firstIndex; index < firstIndex + 12; index += 3) {
    const vertices = [vertex(index), vertex(index + 1), vertex(index + 2)] as const;
    const [a, b, c] = vertices.map((point) => new Vector3(...point));
    const face = new Triangle(a, b, c);
    const normal = face.getNormal(new Vector3()).toArray().map(Math.fround) as [number, number, number];
    expect(face.getArea()).toBeGreaterThan(0);
    triangles.push({ vertices, normal, surface: -1, objectType: -1, stroke: -1 });
  }
  return { meshIndex, firstIndex, triangles };
}

test("scene upload round-trips four exported road triangles and rejects invalid ranges", async ({}, testInfo) => {
  const { module, fn } = await instantiate();
  const { meshIndex, firstIndex, triangles } = villageRoadTriangles();
  const { io, memory } = module;
  const stage = io.sceneStagingOffset;
  const published = stage + io.sceneCapacity * 64;
  expect(stage % 64).toBe(0);
  expect(published + io.sceneCapacity * 64).toBe(memory.byteLength);
  expect(module.stateOffset() + module.storageBytes()).toBeLessThan(stage);
  expect(fn("SceneTriangleAt")(0)).toBe(-2);

  io.uploadScene(triangles);
  expect(io.readScene()).toEqual(triangles);
  const readWord = fn("SceneTriangleWord");
  const expected = Buffer.alloc(64);
  for (const [index, triangle] of triangles.entries()) {
    [...triangle.vertices.flat(), ...triangle.normal].forEach((value, word) => {
      expected.writeFloatLE(value, word * 4);
    });
    [triangle.surface, triangle.objectType, triangle.stroke].forEach((value, word) => {
      expected.writeInt32LE(value, 48 + word * 4);
    });
    expect(fn("SceneTriangleAt")(index)).toBe(published + index * 64);
    for (let word = 0; word < 16; word++) {
      expect(readWord(index, word) >>> 0).toBe(expected.readUInt32LE(word * 4));
    }
  }
  const commit = fn("SceneCommit");
  expect(commit(stage + 4, triangles.length)).toBe(-2);
  expect(commit(module.stateOffset(), triangles.length)).toBe(-2);
  expect(commit(stage, -1)).toBe(-2);
  expect(commit(stage, io.sceneCapacity + 1)).toBe(-2);
  expect(fn("SceneTriangleAt")(-1)).toBe(-2);
  expect(fn("SceneTriangleAt")(triangles.length)).toBe(-2);
  expect(() => io.uploadScene([triangles[0], { ...triangles[1], normal: [Infinity, 0, 0] }])).toThrow(RangeError);
  expect(() => io.uploadScene([{ ...triangles[0], objectType: 2 ** 31 }])).toThrow(RangeError);
  expect(io.readScene()).toEqual(triangles);
  io.uploadScene(Array.from({ length: io.sceneCapacity }, () => triangles[0]));
  expect(fn("SceneTriangleAt")(io.sceneCapacity - 1) + 64).toBe(memory.byteLength);
  expect(io.readScene()).toHaveLength(io.sceneCapacity);
  io.uploadScene([]);
  expect(io.readScene()).toEqual([]);

  writeFileSync(testInfo.outputPath("scene-readback.json"), JSON.stringify({
    track: "village", meshIndex, firstIndex, triangles, stage, published,
    stride: 64, capacity: io.sceneCapacity, memoryBytes: memory.byteLength,
    exactWords: triangles.length * 16,
  }, null, 2));
});

test("event observations detect edges, isolate slots and clear history at restart", async ({}, testInfo) => {
  const { module, fn } = await instantiate();
  const slot = module.stateOffset();
  const other = slot + module.stateSize();
  const observe = (step: number, signals: number) => module.io.readStepEvents(slot, step, signals);
  expect(observe(0, 2)).toEqual([]); // Starting on the ground.
  expect(observe(1, 0)).toEqual([]);
  const events = observe(2, 7);
  expect(events).toEqual([
    { kind: "collision", step: 2 }, { kind: "landing", step: 2 }, { kind: "boost", step: 2 },
  ]);
  expect(observe(3, 7)).toEqual([]);
  expect(module.io.readStepEvents(other, 0, 2)).toEqual([]);
  expect(fn("ObserveEvents")(slot + 4, 4, 7)).toBe(-2);
  expect(fn("ObserveEvents")(slot, 4, 8)).toBe(-2);
  expect(fn("EventOffset")(slot + 4)).toBe(-2);
  expect(module.resetAt(other)).toBe(0);
  expect(observe(5, 7)).toEqual([]);
  expect(module.resetAt(slot)).toBe(0);
  expect(observe(0, 2)).toEqual([]);
  const fresh = observe(1, 3);
  expect(fresh).toEqual([{ kind: "collision", step: 1 }]);
  writeFileSync(testInfo.outputPath("synthetic-events.json"), JSON.stringify({ events, fresh }, null, 2));
});

test("canonical slot validates pointers and exposes the same state at all four stages", async () => {
  const { module, fn } = await instantiate();
  const slot = module.stateOffset();
  const stateSize = module.stateSize();
  const memory = module.memory;
  const other = slot + stateSize;
  memory.setInt32(other, 0x12345678, true);
  expect(module.resetAt(slot)).toBe(0);
  expect(memory.getInt32(other, true)).toBe(0x12345678);
  for (const invalid of [-1, 0, slot + 1, slot + 4, slot + stateSize * 6, memory.byteLength]) {
    expect(module.resetAt(invalid)).toBe(-2);
    expect(module.stepAt(invalid)).toBe(-2);
    expect(module.stepAtWithGaugeInputs!(invalid, 1, 2, 1)).toBe(-2);
    expect(fn("LateralAt")(invalid)).toBe(-2);
  }
  expect(memory.getInt32(other, true)).toBe(0x12345678);

  setSharedGf3044CoreShadow(module);
  try {
    const vehicle = new KartVehicle({ speed: 25, tuning: { ...DEFAULT_TUNING, gf3044RoadForces: true, gf3044CoreShadow: true } });
    vehicle.stepSubstep(0.002, { throttle: 1, steer: 1, drift: true });
    const stats = vehicle.gf3044CoreShadowStats()!;
    expect(stats.shared.calls).toEqual({ drivetrain: 1, lateral: 1, window: 1, gauge: 1 });
    expect(stats.shared.completeSteps).toBe(1);
    expect(stats.shared.continuityMismatches).toBe(0);
    expect(stats.boundaryBytes.cInternal).toBe(0);
    const trace = stats.lastTrace!;
    expect([trace.drive_ptr, trace.lateral_ptr, trace.window_ptr, trace.gauge_ptr]).toEqual(Array(4).fill(slot));
    expect(trace.drive_acc_z).toBe(trace.lateral_in_acc_z);
    expect(trace.window_out_latch).toBe(memory.getFloat32(slot + OFFSETS.miniboost_latch, true));
    expect(trace.window_out_seconds).toBe(memory.getFloat32(slot + OFFSETS.miniboost_window, true));
    expect(trace.lateral_drift_event).toBe(trace.gauge_in_drift_event);
    expect(trace.gauge_elapsed).toBe(memory.getFloat32(slot + OFFSETS.gauge_elapsed, true));
  } finally {
    setSharedGf3044CoreShadow(null);
  }
});

test("deterministic replay hashes every 2 ms state and clears queued edges on pause and restart", async ({}, testInfo) => {
  const inputs: VehicleInput[] = Array.from({ length: 720 }, (_, step) =>
    step < 120 ? { throttle: 1 } : step < 420 ? { throttle: 1, steer: 0.65, drift: true } : { throttle: 1 });

  async function replay() {
    const { module } = await instantiate();
    const bytes = () => new Uint8Array(module.memory.buffer, module.stateOffset(), module.stateSize()).slice();
    const digest = () => createHash("sha256").update(bytes()).digest("hex");
    const newKart = () => new KartVehicle({ speed: 25, tuning: { ...DEFAULT_TUNING, gf3044RoadForces: true, gf3044CoreShadow: true } });
    const hashes: string[] = [];
    setSharedGf3044CoreShadow(module);
    try {
      const control = newKart();
      control.primeStartBoost();
      control.stepSubstep(FIXED_STEP_SECONDS, {});
      expect(control.state.boostKind).toBe("start");
      expect(control.gf3044CoreShadowStats()!.events.counts.boost).toBe(1);

      const kart = newKart();
      kart.stepSubstep(FIXED_STEP_SECONDS, inputs[0]);
      hashes.push(digest());
      for (const input of inputs.slice(1)) {
        kart.stepSubstep(FIXED_STEP_SECONDS, input);
        hashes.push(digest());
      }
      const beforePause = digest();
      const pausedAt = kart.state.time;
      kart.primeStartBoost();
      // Same vehicle calls as the normal practice-room pause boundary.
      kart.resetFrameAccumulator();
      kart.cancelStartBoostRequest();
      expect(kart.state.time).toBe(pausedAt);
      expect(digest()).toBe(beforePause);
      const previousBoosts = kart.state.boostCount;
      kart.stepSubstep(FIXED_STEP_SECONDS, {});
      expect(kart.state.boostCount).toBe(previousBoosts);
      hashes.push(digest());
      const pausedStats = kart.gf3044CoreShadowStats()!;
      expect(pausedStats.steps).toBe(721);
      expect(pausedStats.shared.continuityMismatches).toBe(0);
      expect(pausedStats.shared.gaugeApplied).toBeGreaterThan(0);

      // A race restart replaces the vehicle. A pending press and drift held
      // by the old instance cannot survive the new canonical state reset.
      kart.stepSubstep(FIXED_STEP_SECONDS, { throttle: 1, drift: true, steer: 0.8 });
      kart.primeStartBoost();
      const restarted = newKart();
      restarted.stepSubstep(FIXED_STEP_SECONDS, inputs[0]);
      expect(restarted.state.boostCount).toBe(0);
      expect(restarted.state.driftPhase).toBe("none");
      expect(restarted.gf3044CoreShadowStats()!.steps).toBe(1);
      const afterRestart = digest();
      expect(afterRestart).toBe(hashes[0]);
      return { hashes, beforePause, afterRestart, stages: pausedStats.shared };
    } finally {
      setSharedGf3044CoreShadow(null);
    }
  }

  const first = await replay();
  const second = await replay();
  expect(first).toEqual(second);
  expect(new Set(first.hashes).size).toBe(first.hashes.length);
  const sequenceSha256 = createHash("sha256").update(first.hashes.join("\n")).digest("hex");
  writeFileSync(testInfo.outputPath("deterministic-replay.json"), JSON.stringify({
    dtMs: 2, steps: first.hashes.length, sequenceSha256, first, second,
  }, null, 2));
  console.log(`Shared replay: ${first.hashes.length} steps, SHA-256 ${sequenceSha256}`);
});

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));
test.use({ launchOptions: { executablePath: chrome } });

for (const shadowEnabled of [false, true]) {
  const mode = shadowEnabled ? "shadow-only" : "default";
  test(`${mode} practice F5 drives and drifts with the TS race path`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const vite = await startIsolatedViteServer(`core-slice2-${mode}`);
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    const wasmRequests: string[] = [];
    page.on("request", (request) => {
      if (request.resourceType() === "fetch" && new URL(request.url()).pathname.endsWith(".wasm")) {
        wasmRequests.push(request.url());
      }
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });
    try {
      const query = shadowEnabled ? "?gf3044CoreShadow=1" : "";
      await page.goto(`${vite.resolvedUrls!.local[0]}${query}`);
      await page.getByRole("button", { name: "单人计时赛" }).click();
      await expect(page.getByRole("button", { name: "开始 F5", exact: true })).toBeEnabled();
      await page.keyboard.press("F5");
      await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
      await page.keyboard.down("ArrowUp");
      await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 100);
      await page.keyboard.down("ShiftLeft");
      await page.keyboard.down("ArrowRight");
      await page.waitForFunction(() => {
        const snapshot = (window as any).kartGame.snapshot();
        return snapshot.driftPhase === "active" && snapshot.gauge > 0;
      });
      const evidence = await page.evaluate(() => {
        const game = (window as any).kartGame;
        const snapshot = game.snapshot();
        return {
          snapshot: {
            phase: snapshot.phase, track: snapshot.track, kart: snapshot.kart,
            speedKmh: snapshot.speedKmh, driftPhase: snapshot.driftPhase,
            gauge: snapshot.gauge, time: snapshot.time,
          },
          wasm: game.gf3044WasmStats(), shadow: game.gf3044CoreShadowStats(),
        };
      });
      expect(evidence.wasm.lateral.executedByMode).toEqual([0, 0, 0]);
      expect(evidence.wasm.drivetrain.executed).toBe(0);
      expect(evidence.wasm.gauge.executed).toBe(0);
      if (shadowEnabled) {
        expect(wasmRequests).toHaveLength(1);
        expect(wasmRequests[0]).toContain("gf3044-core-shared.wasm");
        const { calls, completeSteps, gaugeApplied, continuityMismatches } = evidence.shadow.shared;
        expect(completeSteps).toBeGreaterThan(0);
        expect(Object.values(calls).every((count) => Number(count) >= completeSteps)).toBe(true);
        expect(gaugeApplied).toBeGreaterThan(0);
        expect(continuityMismatches).toBe(0);
      } else {
        expect(evidence.shadow).toBeNull();
        expect(wasmRequests).toEqual([]);
      }
      expect(errors).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`${mode}-f5-drift.png`) });
      writeFileSync(testInfo.outputPath(`${mode}-f5.json`), JSON.stringify({ ...evidence, wasmRequests, errors }, null, 2));
      await page.keyboard.up("ArrowRight");
      await page.keyboard.up("ShiftLeft");
      await page.keyboard.up("ArrowUp");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "菜单", exact: true })).toBeVisible();
    } finally {
      await page.close();
      await vite.close();
    }
  });
}
