/*
 * GF3044 ChaseCameraman WASM checks.
 *
 * The camera update is the statically located GF3044 function 0xA6CC20.
 * The native oracle is Unicorn execution of that function from the dump
 * (oracle.py); the four traces are committed in native-trace.json.
 *
 * 1. dependency-free ABI v3 module;
 * 2. default TS path is bit-identical to the pre-WASM golden;
 * 3. four native traces match position/target/FOV/roll/pitch/yaw;
 * 4. missing/throwing WASM falls back bit-identically;
 * 5. landscape 844x390 keeps the horizon and kart framed without NaN.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Matrix4, PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "playwright/test";
import { chromium, type Browser, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import {
  CAMERA_ABI_VERSION,
  CAMERA_STATE_SIZE,
  OFFSETS,
} from "../experiments/gf3044-camera/layout.mjs";
import {
  ChaseCamera,
  gf3044PresentationFov,
} from "../src/game/chase-camera";
import {
  setSharedGf3044Camera,
  type Gf3044WasmCameraModule,
} from "../src/game/gf3044-wasm-camera";
import { KartVehicle, type VehicleState } from "../src/game/vehicle";
import { startIsolatedViteServer } from "./support/isolated-vite";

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
const LANDSCAPE = { width: 844, height: 390 };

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
    // The native 0xEB9340 normalization is a fitted reciprocal-sqrt, so the
    // basis is intentionally not exact to 1e-6.
    const basisTolerance = 2e-3;
    expect(Math.abs(forward.length() - 1)).toBeLessThan(basisTolerance);
    expect(Math.abs(up.length() - 1)).toBeLessThan(basisTolerance);
    expect(Math.abs(right.length() - 1)).toBeLessThan(basisTolerance);
    expect(Math.abs(forward.dot(up))).toBeLessThan(basisTolerance);
    expect(Math.abs(forward.dot(right))).toBeLessThan(basisTolerance);
    expect(Math.abs(up.dot(right))).toBeLessThan(basisTolerance);
    // The approximate normalization also perturbs the composed handedness by
    // up to ~1.1e-3 on filtered frames; a reflection would be near -1.
    expect(
      new Vector3().crossVectors(right, up).dot(forward.clone().negate()),
    ).toBeGreaterThan(1 - 3e-3);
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
  camera.quaternion.setFromRotationMatrix(
    new Matrix4().makeBasis(right, up, back),
  );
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

test("the camera WASM builds dependency-free and matches ABI v3", () => {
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
  expect((instance.exports.gf3044CameraAbiVersion as () => number)()).toBe(
    CAMERA_ABI_VERSION,
  );
  expect(CAMERA_STATE_SIZE).toBe(0x160);
  expect(CAMERA_ABI_VERSION).toBe(3);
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

test("both chase paths use planar landing slip without consuming tilted body velocity", async () => {
  setSharedGf3044Camera(await instantiateCamera());
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const kart = new KartVehicle({ speed: 30, groundHeightAt: () => 0 });
  const state: VehicleState = {
    ...kart.state,
    speed: 24,
    lateralSpeed: 18,
    cameraTravel: { forward: 30, lateral: 0 },
  };
  for (const wasm of [false, true]) {
    const level = new ChaseCamera();
    const recovering = new ChaseCamera();
    level.setWasmCamera(wasm);
    recovering.setWasmCamera(wasm);
    const baseline = level.step(1 / 60, kart.state, flat, null, true);
    const actual = recovering.step(1 / 60, state, flat, null, true);
    expect(recovering.wasmCameraPath).toBe(wasm ? "wasm" : "ts");
    expect(actual).toEqual(baseline);

    const realSlip = recovering.step(1 / 60, {
      ...state,
      cameraTravel: { forward: 30, lateral: 3 },
      velocity: { x: 3, y: 0, z: 30 },
    }, flat, null, true);
    expect(Math.abs(realSlip.yaw - Math.atan2(3, 30))).toBeLessThan(0.01);
    expect(Math.abs(realSlip.roll)).toBeLessThan(1.1 * Math.PI / 180);
  }
});

test("four native GF3044 traces stay inside the measured tolerance", () => {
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
    expect(scenario.maxErrors.position).toBeLessThan(1e-6);
    expect(scenario.maxErrors.target).toBeLessThan(1e-6);
    expect(scenario.maxErrors.fov).toBeLessThan(1e-6);
    expect(scenario.maxErrors.roll).toBeLessThan(1e-5);
    expect(scenario.maxErrors.pitch).toBeLessThan(1e-4);
    expect(scenario.maxErrors.yaw).toBeLessThan(1e-4);
    expect(scenario.maxErrors.rotation).toBeLessThan(1e-6);
  }
});

test("missing or throwing WASM falls back bit-identically to the TS camera", async () => {
  const golden = JSON.parse(readFileSync(goldenPath, "utf8")) as Array<
    Record<string, number>
  >;

  const missing = new ChaseCamera();
  missing.setWasmCamera(true);
  expect(missing.wasmCameraActive).toBe(false);
  expect(missing.wasmCameraPath).toBe("ts-fallback");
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
    abiVersion: () => CAMERA_ABI_VERSION,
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
  expect(fallback.wasmCameraActive).toBe(false);
  expect(fallback.wasmCameraPath).toBe("ts-fallback");
});

test("the WASM camera follows yaw/speed without NaN and widens FOV on boost", async () => {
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
  expect(camera.wasmCameraPath).toBe("wasm");
  expect(camera.wasmCameraVersion).toBe("gf3044-static-a6cc20");
  expect(first.orientation).toBeDefined();
  expectFinitePose(first);
  expect(first.nativeFov).toBe(75);
  expect(first.fov).toBeCloseTo(gf3044PresentationFov(75), 6);
  expect(first.positionY - still.state.y).toBeCloseTo(3, 3);
  expect(
    Math.hypot(
      first.positionX - still.state.x,
      first.positionZ - still.state.z,
    ),
  ).toBeCloseTo(5.5, 3);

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
  expect(pose.nativeFov).toBeGreaterThanOrEqual(75);
  expect(pose.nativeFov).toBeLessThanOrEqual(110);
  expect(pose.fov).toBeGreaterThanOrEqual(gf3044PresentationFov(75));
  expect(pose.fov).toBeLessThanOrEqual(gf3044PresentationFov(110));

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
  expect(pose.nativeFov).toBeGreaterThan(90);
  expect(pose.nativeFov).toBeLessThanOrEqual(110);
  expect(pose.fov).toBeGreaterThan(gf3044PresentationFov(90));
  expect(pose.fov).toBeLessThanOrEqual(gf3044PresentationFov(110));
});

test("the WASM camera receives the native +0xC0 world velocity vector", () => {
  const memory = new DataView(new ArrayBuffer(0x4000));
  let observed: { x: number; y: number; z: number } | null = null;
  const module: Gf3044WasmCameraModule = {
    memory,
    abiVersion: () => CAMERA_ABI_VERSION,
    stateSize: () => CAMERA_STATE_SIZE,
    run: (base: number) => {
      observed = {
        x: memory.getFloat32(base + OFFSETS.target_velocity, true),
        y: memory.getFloat32(base + OFFSETS.target_velocity + 4, true),
        z: memory.getFloat32(base + OFFSETS.target_velocity + 8, true),
      };
      memory.setFloat32(base + OFFSETS.out_position, 0, true);
      memory.setFloat32(base + OFFSETS.out_position + 4, 0, true);
      memory.setFloat32(base + OFFSETS.out_position + 8, 0, true);
      for (let index = 0; index < 9; index++) {
        memory.setFloat32(
          base + OFFSETS.out_rotation + index * 4,
          index % 4 === 0 ? 1 : 0,
          true,
        );
      }
      memory.setFloat32(base + OFFSETS.out_fov, 75, true);
      memory.setUint32(base + OFFSETS.status, 0, true);
      memory.setFloat32(base + OFFSETS.out_elapsed_ms, 0, true);
      return 0;
    },
  };
  setSharedGf3044Camera(module);

  const base = new KartVehicle({ speed: 30 }).state;
  const state: VehicleState = {
    ...base,
    yaw: 0.7,
    speed: 30,
    lateralSpeed: 5,
    velocity: { x: 12, y: -3, z: 4 },
  };
  const camera = new ChaseCamera();
  camera.setWasmCamera(true);
  camera.step(1 / 60, state, { grade: 0, forwardX: 0, forwardZ: 1 }, null, true);

  expect(observed).not.toBeNull();
  // Native frame is X right, Y back, Z up; Web is Y-up.
  expect(observed!.x).toBeCloseTo(12, 6);
  expect(observed!.y).toBeCloseTo(-4, 6);
  expect(observed!.z).toBeCloseTo(-3, 6);
});

test("the WASM camera frames the horizon and kart on an 844x390 landscape", async () => {
  const module = await instantiateCamera();
  setSharedGf3044Camera(module);
  const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
  const kart = new KartVehicle({ speed: 45 });
  const camera = new ChaseCamera();
  camera.setWasmCamera(true);
  camera.reset(kart.state.yaw, kart.state.y, 0);
  let pose = camera.step(0, kart.state, flat, null, true);
  for (let frame = 0; frame < 180; frame++) {
    const t = frame / 60;
    const state = kart.step(1 / 60, {
      throttle: 1,
      steer: t < 0.8 ? 1 : t < 1.4 ? -1 : 0,
      drift: t < 0.8,
    });
    pose = camera.step(1 / 60, state, flat, null);
    expectFinitePose(pose);
  }

  const lens = new PerspectiveCamera(
    pose.fov,
    LANDSCAPE.width / LANDSCAPE.height,
    0.1,
    2000,
  );
  installCameraBasis(lens, pose);
  const kartPoint = new Vector3(kart.state.x, kart.state.y + 0.4, kart.state.z);
  const projected = kartPoint.clone().project(lens);
  expect(Number.isFinite(projected.x)).toBe(true);
  expect(Number.isFinite(projected.y)).toBe(true);
  expect(Math.abs(projected.x)).toBeLessThan(0.95);
  expect(Math.abs(projected.y)).toBeLessThan(0.95);
  expect(lens.position.y).toBeGreaterThan(kart.state.y);

  const forward = new Vector3(
    pose.orientation!.forwardX,
    pose.orientation!.forwardY,
    pose.orientation!.forwardZ,
  );
  const right = new Vector3(
    pose.orientation!.rightX,
    pose.orientation!.rightY,
    pose.orientation!.rightZ,
  );
  const up = new Vector3(
    pose.orientation!.upX,
    pose.orientation!.upY,
    pose.orientation!.upZ,
  );
  const ahead = lens.position.clone().addScaledVector(forward, 20);
  const rightPoint = ahead.clone().addScaledVector(right, 4).project(lens);
  const upPoint = ahead.clone().addScaledVector(up, 4).project(lens);
  expect(rightPoint.x).toBeGreaterThan(0.05);
  expect(upPoint.y).toBeGreaterThan(0.1);

  const horizon = new Vector3(
    lens.position.x + forward.x * 1000,
    lens.position.y,
    lens.position.z + forward.z * 1000,
  ).project(lens);
  expect(Math.abs(horizon.y)).toBeLessThan(0.9);
  expect(Math.abs(horizon.x)).toBeLessThan(1);
});

test("?gf3044WasmCamera=1 installs in a landscape browser and stays off by default", async () => {
  test.setTimeout(180_000);
  const enterRaceByF5 = async (page: Page) => {
    await page.locator('[data-menu-action="karts"]').first().click();
    await page.locator("[data-kart-search]").fill("cotton6");
    await page.locator('[data-kart-id="cotton6"]').click();
    await page.locator('[data-menu-action="apply"]').click();
    await page.locator('[data-menu-action="tracks"]:visible').first().click();
    await page.locator("[data-search]").fill("village");
    await page.locator('[data-track-id="village"]').click();
    await page.locator('[data-menu-action="apply"]').click();
    await page.keyboard.press("F5");
    await page.waitForFunction(
      () => (window as any).kartGame.snapshot().phase === "countdown",
    );
  };
  let vite: ViteDevServer | null = null;
  let browser: Browser | null = null;
  try {
    vite = await startIsolatedViteServer("gf3044-wasm-camera", {
      logLevel: "silent",
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    const url = vite.resolvedUrls!.local[0];

    const offPage = await browser.newPage({
      viewport: LANDSCAPE,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    offPage.setDefaultTimeout(120_000);
    await offPage.goto(url);
    await offPage.getByRole("button", { name: "单人计时赛" }).click();
    await offPage.waitForFunction(() => !!(window as any).kartGame);
    await enterRaceByF5(offPage);
    await offPage.waitForFunction(
      () => (window as any).kartGame.snapshot().phase === "racing",
    );
    const off = await offPage.evaluate(() =>
      (window as any).kartGame.snapshot(),
    );
    expect(off.wasmCameraPath).toBe("ts");
    expect(off.wasmCameraActive).toBe(false);
    expect(off.wasmCameraVersion).toBe("gf3044-static-a6cc20");
    await offPage.close();

    const onPage = await browser.newPage({
      viewport: LANDSCAPE,
      hasTouch: true,
      reducedMotion: "no-preference",
    });
    onPage.setDefaultTimeout(120_000);
    await onPage.goto(`${url}?gf3044WasmCamera=1`);
    await onPage.getByRole("button", { name: "单人计时赛" }).click();
    await onPage.waitForFunction(() => !!(window as any).kartGame);
    await enterRaceByF5(onPage);
    await onPage.waitForFunction(
      () => (window as any).kartGame.snapshot().phase === "racing",
    );
    await onPage.waitForFunction(
      () => (window as any).kartGame.snapshot().wasmCameraActive,
    );
    await onPage.waitForTimeout(300);
    const view = await onPage.evaluate(() => {
      const camera = (window as any).__kartDebug.camera;
      const snapshot = (window as any).kartGame.snapshot();
      return {
        fov: camera.fov,
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        path: snapshot.wasmCameraPath,
        active: snapshot.wasmCameraActive,
        version: snapshot.wasmCameraVersion,
      };
    });
    expect(view.active).toBe(true);
    expect(view.path).toBe("wasm");
    expect(view.version).toBe("gf3044-static-a6cc20");
    expect(view.fov).toBeCloseTo(gf3044PresentationFov(75), 3);
    for (const value of [...view.position, ...view.quaternion]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    await onPage.close();
  } finally {
    await Promise.all([browser?.close(), vite?.close()]);
  }
});
