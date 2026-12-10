/*
 * GF3044 ChaseCameraman WASM checks.
 *
 * The native GF3044/P3563 vftable and per-frame trace are still P3-A
 * deliverables. These tests cover the parts that are executable today:
 *  1. the module builds dependency-free and exposes the ABI;
 *  2. the default TS camera is bit-identical to the pre-change golden;
 *  3. four recovered scenarios match the independent reference trace;
 *  4. missing/throwing WASM falls back bit-identically;
 *  5. the WASM path stays finite and projects on a 390x844 viewport.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "playwright/test";
import { chromium, type Browser } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import {
  CAMERA_STATE_SIZE,
} from "../experiments/gf3044-camera/layout.mjs";
import { ChaseCamera } from "../src/game/chase-camera";
import {
  setSharedGf3044Camera,
  type Gf3044WasmCameraModule,
} from "../src/game/gf3044-wasm-camera";
import { KartVehicle, type VehicleState } from "../src/game/vehicle";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(
  repo,
  "experiments",
  "gf3044-camera",
  "gf3044-camera.wasm",
);
const validationPath = join(
  repo,
  "experiments",
  "gf3044-camera",
  "validation.json",
);
const goldenPath = join(
  repo,
  "tests",
  "fixtures",
  "gf3044-camera-off-golden.json",
);

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((candidate): candidate is string =>
    !!candidate && existsSync(candidate));
}

function build() {
  execFileSync("node", [join(repo, "wasm-src", "build-camera.mjs")], {
    stdio: "inherit",
  });
}

async function instantiateCamera(): Promise<Gf3044WasmCameraModule> {
  build();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath));
  return {
    memory: new DataView(
      (instance.exports.memory as WebAssembly.Memory).buffer,
    ),
    run: instance.exports.gf3044CameraStep as (ptr: number) => number,
    abiVersion: instance.exports.gf3044CameraAbiVersion as () => number,
    stateSize: instance.exports.gf3044CameraStateSize as () => number,
  };
}

function runOffScenario() {
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const downhill = { grade: -0.22, forwardX: 0, forwardZ: 1 };
  const kart = new KartVehicle({ speed: 40 });
  const camera = new ChaseCamera();
  camera.reset(kart.state.yaw, kart.state.y, 0);
  const frames: Array<Record<string, number>> = [];
  frames.push({ ...camera.step(0, kart.state, flat, null, true) });
  for (let frame = 0; frame < 180; frame++) {
    const t = frame / 60;
    const state = kart.step(1 / 60, {
      throttle: 1,
      steer: t < 0.7 ? 1 : t < 1.3 ? -1 : 0,
      drift: t < 0.7,
    });
    frames.push({
      ...camera.step(1 / 60, state, frame > 120 ? downhill : flat, null),
    });
  }
  return frames;
}

function expectFinitePose(pose: ReturnType<ChaseCamera["step"]>) {
  for (const [key, value] of Object.entries(pose)) {
    if (typeof value === "number") {
      expect(Number.isFinite(value), key).toBe(true);
    }
  }
  if (pose.orientation) {
    for (const [key, value] of Object.entries(pose.orientation)) {
      expect(Number.isFinite(value), key).toBe(true);
    }
    const forward = new Vector3(
      pose.orientation.forwardX,
      pose.orientation.forwardY,
      pose.orientation.forwardZ,
    );
    const up = new Vector3(
      pose.orientation.upX,
      pose.orientation.upY,
      pose.orientation.upZ,
    );
    const right = new Vector3(
      pose.orientation.rightX,
      pose.orientation.rightY,
      pose.orientation.rightZ,
    );
    expect(forward.length()).toBeCloseTo(1, 5);
    expect(up.length()).toBeCloseTo(1, 5);
    expect(right.length()).toBeCloseTo(1, 5);
    expect(forward.dot(up)).toBeCloseTo(0, 5);
    expect(forward.dot(right)).toBeCloseTo(0, 5);
    expect(up.dot(right)).toBeCloseTo(0, 5);
    expect(
      new Vector3().crossVectors(right, up).dot(forward.clone().negate()),
    ).toBeCloseTo(1, 5);
  }
}

function installCameraBasis(
  camera: PerspectiveCamera,
  pose: ReturnType<ChaseCamera["step"]>,
) {
  const orientation = pose.orientation!;
  const right = new Vector3(
    orientation.rightX,
    orientation.rightY,
    orientation.rightZ,
  );
  const up = new Vector3(orientation.upX, orientation.upY, orientation.upZ);
  const back = new Vector3(
    -orientation.forwardX,
    -orientation.forwardY,
    -orientation.forwardZ,
  );
  camera.position.set(pose.positionX, pose.positionY, pose.positionZ);
  camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, back));
  camera.fov = pose.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

test.beforeEach(() => {
  setSharedGf3044Camera(null);
});

test.afterEach(() => {
  setSharedGf3044Camera(null);
});

test("the camera WASM builds dependency-free and matches the ABI", () => {
  build();
  expect(existsSync(wasmPath)).toBe(true);
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  expect(WebAssembly.Module.imports(module)).toEqual([]);
  expect(WebAssembly.Module.exports(module).map((entry) => entry.name).sort())
    .toEqual([
      "gf3044CameraAbiVersion",
      "gf3044CameraStateSize",
      "gf3044CameraStep",
      "memory",
    ]);
  const instance = new WebAssembly.Instance(module);
  expect((instance.exports.gf3044CameraStateSize as () => number)()).toBe(
    CAMERA_STATE_SIZE,
  );
  expect((instance.exports.gf3044CameraAbiVersion as () => number)()).toBe(2);
});

test("the default camera path is bit-identical to the pre-WASM golden", () => {
  const golden = JSON.parse(readFileSync(goldenPath, "utf8")) as Array<
    Record<string, number>
  >;
  const actual = runOffScenario();
  expect(actual).toHaveLength(golden.length);
  for (let frame = 0; frame < golden.length; frame++) {
    for (const key of Object.keys(golden[frame])) {
      expect(actual[frame][key], `frame ${frame} ${key}`).toBe(
        golden[frame][key],
      );
    }
    expect(actual[frame].orientation).toBeUndefined();
  }
});

test("four recovered camera traces stay within the reference tolerance", () => {
  build();
  execFileSync(
    "node",
    [join(repo, "experiments", "gf3044-camera", "verify.mjs")],
    { stdio: "inherit" },
  );
  const report = JSON.parse(readFileSync(validationPath, "utf8")) as {
    scenarios: Array<{
      name: string;
      frames: number;
      statusFailures: number;
      nonFinite: number;
      maxErrors: Record<string, number>;
    }>;
  };
  expect(report.scenarios.map((scenario) => scenario.name)).toEqual([
    "straight",
    "drift-entry",
    "drift-release",
    "downhill",
  ]);
  for (const scenario of report.scenarios) {
    expect(scenario.frames).toBeGreaterThan(100);
    expect(scenario.statusFailures).toBe(0);
    expect(scenario.nonFinite).toBe(0);
    expect(scenario.maxErrors.position).toBeLessThan(1e-4);
    expect(scenario.maxErrors.target).toBeLessThan(1e-4);
    expect(scenario.maxErrors.fov).toBeLessThan(1e-6);
    expect(scenario.maxErrors.roll).toBeLessThan(1e-3);
    expect(scenario.maxErrors.pitch).toBeLessThan(1e-3);
    expect(scenario.maxErrors.yaw).toBeLessThan(1e-3);
  }
});

test("missing or throwing WASM falls back bit-identically to the TS camera", async () => {
  const golden = JSON.parse(readFileSync(goldenPath, "utf8")) as Array<
    Record<string, number>
  >;

  const missing = new ChaseCamera();
  missing.setWasmCamera(true);
  expect(missing.wasmCameraActive).toBe(false);
  const missingPose = {
    ...missing.step(
      0,
      new KartVehicle({ speed: 40 }).state,
      { grade: 0, forwardX: 0, forwardZ: 1 },
      null,
      true,
    ),
  };
  for (const key of Object.keys(golden[0])) {
    expect(missingPose[key], key).toBe(golden[0][key]);
  }

  const throwing: Gf3044WasmCameraModule = {
    memory: new DataView(new ArrayBuffer(0x4000)),
    run: () => {
      throw new Error("synthetic camera failure");
    },
    abiVersion: () => 2,
    stateSize: () => CAMERA_STATE_SIZE,
  };
  setSharedGf3044Camera(throwing);
  const fallback = new ChaseCamera();
  fallback.setWasmCamera(true);
  const fallbackPose = {
    ...fallback.step(
      0,
      new KartVehicle({ speed: 40 }).state,
      { grade: 0, forwardX: 0, forwardZ: 1 },
      null,
      true,
    ),
  };
  for (const key of Object.keys(golden[0])) {
    expect(fallbackPose[key], key).toBe(golden[0][key]);
  }
  expect(fallback.wasmCameraActive).toBe(true);
});

test("the WASM camera follows kart yaw/speed without NaN and widens FOV on boost", async () => {
  const module = await instantiateCamera();
  setSharedGf3044Camera(module);
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const kart = new KartVehicle({ speed: 40 });
  const still = new KartVehicle({ speed: 0 });
  const camera = new ChaseCamera();
  camera.setWasmCamera(true);
  camera.reset(still.state.yaw, still.state.y, 0);

  const first = camera.step(0, still.state, flat, null, true);
  expect(camera.wasmCameraActive).toBe(true);
  expect(first.orientation).toBeDefined();
  expectFinitePose(first);
  expect(first.fov).toBe(75);
  expect(first.positionY).toBeCloseTo(3, 4);
  expect(Math.hypot(first.positionX - still.state.x, first.positionZ - still.state.z))
    .toBeCloseTo(5.5, 3);

  let pose = first;
  for (let frame = 0; frame < 240; frame++) {
    const t = frame / 60;
    const state = kart.step(1 / 60, {
      throttle: 1,
      steer: t < 0.8 ? 1 : t < 1.5 ? -1 : 0,
      drift: t < 0.8,
    });
    pose = camera.step(1 / 60, state, flat, null);
    expectFinitePose(pose);
  }
  expect(pose.fov).toBeGreaterThanOrEqual(75);
  expect(pose.fov).toBeLessThanOrEqual(110);

  const boosting: VehicleState = {
    ...kart.state,
    boosting: true,
    boostKind: "nitro",
    boostRemaining: 2,
  };
  const boostStart = kart.state.time;
  for (let frame = 0; frame < 120; frame++) {
    pose = camera.step(
      1 / 60,
      { ...boosting, time: boostStart + (frame + 1) / 60 },
      flat,
      null,
    );
  }
  expectFinitePose(pose);
  expect(pose.fov).toBeGreaterThan(90);
  expect(pose.fov).toBeLessThanOrEqual(110);
});

test("the WASM camera basis projects the kart on a 390x844 viewport", async () => {
  const module = await instantiateCamera();
  setSharedGf3044Camera(module);
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const kart = new KartVehicle({ speed: 45 });
  const camera = new ChaseCamera();
  camera.setWasmCamera(true);
  camera.reset(kart.state.yaw, kart.state.y, 0);
  const pose = camera.step(0, kart.state, flat, null, true);
  expectFinitePose(pose);

  const lens = new PerspectiveCamera(pose.fov, 390 / 844, 0.1, 2000);
  installCameraBasis(lens, pose);
  const kartPoint = new Vector3(kart.state.x, kart.state.y + 0.4, kart.state.z);
  const projected = kartPoint.clone().project(lens);
  expect(Number.isFinite(projected.x)).toBe(true);
  expect(Number.isFinite(projected.y)).toBe(true);
  expect(Number.isFinite(projected.z)).toBe(true);
  expect(Math.abs(projected.x)).toBeLessThan(1);
  expect(Math.abs(projected.y)).toBeLessThan(1);
  expect(lens.position.y).toBeGreaterThan(kart.state.y);
  // With a right-handed Three camera behind a kart facing +Z, the kart's
  // right-hand side (+X) is on screen-left. This distinguishes a proper basis
  // from the raw D3D view matrix mapped one-to-one.
  expect(pose.orientation!.rightX).toBeLessThan(-0.9);
  const kartRight = new Vector3(kart.state.x + 2, kart.state.y + 0.4, kart.state.z)
    .project(lens);
  expect(kartRight.x).toBeLessThan(0);

  // A vertical 75-degree lens must keep a point 6 m ahead above the bottom
  // edge; this catches an accidental horizontal-FOV interpretation.
  const ahead = new Vector3(
    kart.state.x + Math.sin(kart.state.yaw) * 6,
    kart.state.y + 0.2,
    kart.state.z + Math.cos(kart.state.yaw) * 6,
  ).project(lens);
  expect(ahead.y).toBeGreaterThan(-1);
  expect(ahead.y).toBeLessThan(1);
});

test("?gf3044WasmCamera=1 installs in the browser and stays off by default", async () => {
  test.setTimeout(180_000);
  let vite: ViteDevServer | null = null;
  let browser: Browser | null = null;
  try {
    vite = await createServer({
      logLevel: "silent",
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    });
    await vite.listen();
    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    const url = vite.resolvedUrls!.local[0];

    const offPage = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      reducedMotion: "reduce",
    });
    await offPage.goto(url);
    await offPage.waitForFunction(() => !!(window as any).kartGame);
    expect(
      await offPage.evaluate(
        () => !!(window as any).__kartDebug.game.chaseCamera.wasmCameraEnabled,
      ),
    ).toBe(false);
    await offPage.close();

    const onPage = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      reducedMotion: "no-preference",
    });
    onPage.setDefaultTimeout(120_000);
    await onPage.goto(`${url}?gf3044WasmCamera=1`);
    await onPage.waitForFunction(() => !!(window as any).kartGame);
    await onPage.evaluate(() =>
      (window as any).kartGame.startTrack("village", "cotton6", "cn-s7"));
    await onPage.waitForFunction(
      () => (window as any).kartGame.snapshot().phase === "countdown",
    );
    await onPage.waitForFunction(
      () => (window as any).kartGame.snapshot().phase === "racing",
    );
    await onPage.waitForFunction(
      () => !!(window as any).__kartDebug.game.chaseCamera.wasmCameraActive,
    );
    await onPage.waitForTimeout(300);
    const view = await onPage.evaluate(() => {
      const camera = (window as any).__kartDebug.camera;
      return {
        fov: camera.fov,
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        active: (window as any).__kartDebug.game.chaseCamera.wasmCameraActive,
      };
    });
    expect(view.active).toBe(true);
    expect(view.fov).toBeCloseTo(75, 3);
    for (const value of [...view.position, ...view.quaternion]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    await onPage.close();
  } finally {
    await Promise.all([browser?.close(), vite?.close()]);
  }
});
