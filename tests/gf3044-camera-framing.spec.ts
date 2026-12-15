/*
 * GF3044 chase-camera framing calibration.
 *
 * The native 0xA6CC20 FOV is horizontal. Three consumes a vertical FOV, so
 * the presentation converts the native 75/110 degrees at the verified 4:3
 * reference aspect and keeps that vertical field on wider viewports (hor+).
 * The native pose math is untouched; the same-frame A/B below renders the
 * identical camera position/orientation with native versus presentation FOV.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PerspectiveCamera, Matrix4, Vector3 } from "three";
import { expect, test } from "playwright/test";
import type { Browser, Page } from "playwright";
import type { ViteDevServer } from "vite";
import {
  ChaseCamera,
  gf3044PresentationFov,
  type ChaseCameraPose,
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
const shotDir = process.env.GF3044_CAMERA_FRAMING_SHOT_DIR;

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

test.use({
  launchOptions: {
    executablePath: chromeExecutable(),
    args: ["--ignore-gpu-blocklist"],
  },
});

async function instantiateCamera(): Promise<Gf3044WasmCameraModule> {
  execFileSync("node", [join(repo, "wasm-src", "build-camera.mjs")], {
    stdio: "inherit",
  });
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

function installPose(
  camera: PerspectiveCamera,
  pose: ChaseCameraPose,
  fov: number,
) {
  const orientation = pose.orientation!;
  const right = new Vector3(
    orientation.rightX,
    orientation.rightY,
    orientation.rightZ,
  );
  const up = new Vector3(
    orientation.upX,
    orientation.upY,
    orientation.upZ,
  );
  const back = new Vector3(
    -orientation.forwardX,
    -orientation.forwardY,
    -orientation.forwardZ,
  );
  camera.position.set(pose.positionX, pose.positionY, pose.positionZ);
  camera.quaternion.setFromRotationMatrix(
    new Matrix4().makeBasis(right, up, back),
  );
  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

/** Screen-space height of a kart-sized box around the vehicle. */
function projectedBodyHeightFraction(
  camera: PerspectiveCamera,
  state: { x: number; y: number; z: number },
) {
  const corners: Vector3[] = [];
  for (const dx of [-0.65, 0.65]) {
    for (const dy of [0.05, 2.45]) {
      for (const dz of [-1.0, 1.0]) {
        corners.push(
          new Vector3(state.x + dx, state.y + dy, state.z + dz).project(
            camera,
          ),
        );
      }
    }
  }
  const ys = corners.map((point) => point.y);
  return (Math.max(...ys) - Math.min(...ys)) / 2;
}

function horizonFraction(camera: PerspectiveCamera) {
  const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const horizontal = new Vector3(forward.x, 0, forward.z).normalize();
  const depth = horizontal.dot(forward);
  const upComponent = horizontal.dot(up);
  const ndc =
    upComponent / Math.max(1e-6, depth) /
    Math.tan((camera.fov * Math.PI) / 360);
  return (1 - ndc) / 2;
}

test("the presentation FOV converts native horizontal 75/110 at the 4:3 reference", () => {
  const normal = gf3044PresentationFov(75);
  const wide = gf3044PresentationFov(110);
  expect(normal).toBeCloseTo(59.84, 2);
  expect(wide).toBeCloseTo(93.93, 1);
  expect(normal).toBeLessThan(75);
  expect(wide).toBeLessThan(110);
  expect(gf3044PresentationFov(75)).toBe(normal);
  expect(gf3044PresentationFov(Number.NaN)).toBeNaN();
});

test("same native pose: presentation FOV enlarges the kart without moving it", async () => {
  const module = await instantiateCamera();
  setSharedGf3044Camera(module);
  try {
    const flat = { grade: 0, forwardX: 0, forwardZ: 1 };
    const kart = new KartVehicle({ speed: 120 / 3.6 });
    const camera = new ChaseCamera();
    camera.setWasmCamera(true);
    camera.reset(kart.state.yaw, kart.state.y, 0);
    let pose = camera.step(0, kart.state, flat, null, true);
    for (let frame = 0; frame < 180; frame++) {
      const t = frame / 60;
      const state = kart.step(1 / 60, {
        throttle: 1,
        steer: t < 0.7 ? 1 : t < 1.3 ? -1 : 0,
        drift: t < 0.7,
      });
      pose = camera.step(1 / 60, state, flat, null);
    }
    expect(pose.nativeFov).toBe(75);
    expect(pose.fov).toBeCloseTo(gf3044PresentationFov(75), 6);

    const nativeLens = new PerspectiveCamera(pose.nativeFov!, 4 / 3, 0.1, 2000);
    const presentationLens = new PerspectiveCamera(pose.fov, 4 / 3, 0.1, 2000);
    installPose(nativeLens, pose, pose.nativeFov!);
    installPose(presentationLens, pose, pose.fov);
    expect(nativeLens.position.toArray()).toEqual(
      presentationLens.position.toArray(),
    );
    expect(nativeLens.quaternion.toArray()).toEqual(
      presentationLens.quaternion.toArray(),
    );

    const state = kart.state;
    const nativeHeight = projectedBodyHeightFraction(nativeLens, state);
    const presentationHeight = projectedBodyHeightFraction(
      presentationLens,
      state,
    );
    expect(nativeHeight).toBeGreaterThan(0.12);
    expect(nativeHeight).toBeLessThan(0.24);
    expect(presentationHeight).toBeGreaterThan(0.17);
    expect(presentationHeight).toBeLessThan(0.34);
    expect(presentationHeight / nativeHeight).toBeCloseTo(
      Math.tan((pose.nativeFov! * Math.PI) / 360) /
        Math.tan((pose.fov * Math.PI) / 360),
      2,
    );

    expect(horizonFraction(nativeLens)).toBeGreaterThan(0);
    expect(horizonFraction(nativeLens)).toBeLessThan(1);
    expect(horizonFraction(presentationLens)).toBeGreaterThan(0);
    expect(horizonFraction(presentationLens)).toBeLessThan(1);
  } finally {
    setSharedGf3044Camera(null);
  }
});

let vite: ViteDevServer;
let browser: Browser;
let url: string;

test.beforeAll(async ({ browser: fixtureBrowser }) => {
  browser = fixtureBrowser;
  vite = await startIsolatedViteServer("gf3044-camera-framing", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = vite.resolvedUrls!.local[0];
  console.log(`[gf3044-camera-framing] Vite listening at ${url}`);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

async function enterRace(page: Page) {
  await page.goto(`${url}?gf3044Wasm=1&gf3044WasmCamera=1`, {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.locator('[data-screen="room"]')).toBeVisible();
  await page.locator('[data-menu-action="tracks"]').first().click();
  await page.locator('[data-track-id="village"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.locator('[data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill("cotton6");
  await page.locator('[data-kart-id="cotton6"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.keyboard.press("F5");
  await page.waitForFunction(
    () => (window as any).kartGame.snapshot().phase === "racing",
    null,
    { timeout: 120_000 },
  );
  await page.waitForFunction(
    () => (window as any).kartGame.snapshot().wasmCameraPath === "wasm",
    null,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(300);
}

interface FramingMeasurement {
  viewport: { width: number; height: number };
  nativeFov: number;
  presentationFov: number;
  distance: number;
  horizonPx: number;
  horizonFraction: number;
  baselineHeight: number;
  candidateHeight: number;
  baselineBox: { width: number; height: number };
  candidateBox: { width: number; height: number };
  position: number[];
  quaternion: number[];
  baselineImage: string;
  candidateImage: string;
}

async function measureFraming(
  page: Page,
  width: number,
  height: number,
): Promise<FramingMeasurement> {
  return page.evaluate(
    async ({ width, height }) => {
      const { game, world, camera, kartView } = (window as any).__kartDebug;
      const route = world.route;
      const chase = game.chaseCamera;
      const collision = world.collision;
      cancelAnimationFrame(game.animationFrame);
      game.animationFrame = 0;
      await new Promise((resolve) => setTimeout(resolve, 120));
      cancelAnimationFrame(game.animationFrame);
      if (!chase.__framingHooked) {
        const original = chase.step.bind(chase);
        chase.step = (...args: any[]) => {
          const pose = original(...args);
          (window as any).__framingPose = pose;
          return pose;
        };
        chase.__framingHooked = true;
      }

      const findPoint = (targetS: number) => {
        const index = route.points.findIndex(
          (point: any) => point.s > targetS,
        );
        const a = route.points[Math.max(0, index - 1)];
        const b = route.points[index];
        const fraction = (targetS - a.s) / Math.max(1e-9, b.s - a.s);
        return {
          x: a.p[0] + (b.p[0] - a.p[0]) * fraction,
          y: a.p[1] + (b.p[1] - a.p[1]) * fraction,
          z: a.p[2] + (b.p[2] - a.p[2]) * fraction,
          yaw: Math.atan2(b.p[0] - a.p[0], b.p[2] - a.p[2]),
          index: Math.max(1, index),
        };
      };

      const point = findPoint(120);
      game.vehicle.resetPose(point.x, point.y, point.z, point.yaw, 120 / 3.6);
      game.routeHint = point.index;
      const sample = route.query(point.x, point.z, point.index, point.y);
      game.routeGrade = route.sampleGrade(sample);
      game.routeForward = sample.forward;
      const base = game.vehicle.state;
      const state: VehicleState = {
        ...base,
        x: point.x,
        y: point.y,
        z: point.z,
        yaw: point.yaw,
        speed: 120 / 3.6,
        planarSpeed: 120 / 3.6,
        worldSpeed: 120 / 3.6,
        lateralSpeed: 0,
        drifting: false,
        driftPhase: "none",
        boosting: false,
        boostKind: "none",
        time: 1000,
        suspension: base.suspension
          ? {
              ...base.suspension,
              grounded: true,
              pitch: 0,
              roll: 0,
              heave: 0,
              verticalSpeed: 0,
              surfaceHeight: point.y,
            }
          : null,
      };
      const applyKart = () => {
        kartView.resetTrail();
        kartView.update(
          state,
          1 / 60,
          sample,
          0,
          collision?.groundHeight?.bind(collision) ?? null,
          true,
          false,
        );
      };
      applyKart();
      game.updateChaseCamera(0, state, true);
      for (let frame = 0; frame < 180; frame++) {
        state.time += 1 / 60;
        game.updateChaseCamera(1 / 60, state);
      }
      applyKart();
      world.render();

      const pose = (window as any).__framingPose;
      const gl = world.renderer.getContext();
      const drawingWidth = gl.drawingBufferWidth;
      const drawingHeight = gl.drawingBufferHeight;
      const readPixels = () => {
        world.render();
        const pixels = new Uint8Array(drawingWidth * drawingHeight * 4);
        gl.readPixels(
          0,
          0,
          drawingWidth,
          drawingHeight,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          pixels,
        );
        return pixels;
      };
      const diffBox = (a: Uint8Array, b: Uint8Array) => {
        let minX = drawingWidth;
        let maxX = -1;
        let minY = drawingHeight;
        let maxY = -1;
        for (let y = 0; y < drawingHeight; y++) {
          for (let x = 0; x < drawingWidth; x++) {
            const index = (y * drawingWidth + x) * 4;
            const delta =
              Math.abs(a[index] - b[index]) +
              Math.abs(a[index + 1] - b[index + 1]) +
              Math.abs(a[index + 2] - b[index + 2]);
            if (delta > 24) {
              minX = Math.min(minX, x);
              maxX = Math.max(maxX, x);
              minY = Math.min(minY, y);
              maxY = Math.max(maxY, y);
            }
          }
        }
        return {
          width: maxX >= minX ? maxX - minX + 1 : 0,
          height: maxY >= minY ? maxY - minY + 1 : 0,
        };
      };
      const measureFov = (fov: number) => {
        camera.fov = fov;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const solid = readPixels();
        const rootVisible = kartView.root.visible;
        const shadowVisible = kartView.shadow?.visible ?? false;
        const trailVisible = kartView.trailMesh?.visible ?? false;
        kartView.root.visible = false;
        if (kartView.shadow) kartView.shadow.visible = false;
        if (kartView.trailMesh) kartView.trailMesh.visible = false;
        const clean = readPixels();
        kartView.root.visible = rootVisible;
        if (kartView.shadow) kartView.shadow.visible = shadowVisible;
        if (kartView.trailMesh) kartView.trailMesh.visible = trailVisible;
        world.render();
        return {
          box: diffBox(solid, clean),
          image: world.renderer.domElement.toDataURL("image/png"),
        };
      };

      const nativeFov = pose.nativeFov;
      const presentationFov = pose.fov;
      const baseline = measureFov(nativeFov);
      const candidate = measureFov(presentationFov);
      const forward = camera.position
        .clone()
        .set(0, 0, -1)
        .applyQuaternion(camera.quaternion);
      const up = camera.position
        .clone()
        .set(0, 1, 0)
        .applyQuaternion(camera.quaternion);
      const horizontal = camera.position
        .clone()
        .set(forward.x, 0, forward.z)
        .normalize();
      const ndc =
        horizontal.dot(up) /
        Math.max(1e-6, horizontal.dot(forward)) /
        Math.tan((presentationFov * Math.PI) / 360);
      const horizonPx = ((1 - ndc) / 2) * drawingHeight;
      return {
        viewport: { width, height },
        nativeFov,
        presentationFov,
        distance: Math.hypot(camera.position.x - state.x, camera.position.z - state.z),
        horizonPx,
        horizonFraction: horizonPx / height,
        baselineHeight: baseline.box.height / drawingHeight,
        candidateHeight: candidate.box.height / drawingHeight,
        baselineBox: baseline.box,
        candidateBox: candidate.box,
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        baselineImage: baseline.image,
        candidateImage: candidate.image,
      };
    },
    { width, height },
  );
}

for (const viewport of [
  { width: 1024, height: 768, touch: false },
  { width: 844, height: 390, touch: true },
  { width: 667, height: 375, touch: true },
]) {
  test(`real F5 framing at ${viewport.width}x${viewport.height}`, async () => {
    test.setTimeout(180_000);
    const page = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.touch,
      hasTouch: viewport.touch,
      deviceScaleFactor: 1,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await enterRace(page);
      const measured = await measureFraming(
        page,
        viewport.width,
        viewport.height,
      );
      expect(measured.nativeFov).toBe(75);
      expect(measured.presentationFov).toBeCloseTo(
        gf3044PresentationFov(75),
        5,
      );
      expect(measured.baselineHeight).toBeGreaterThan(0.17);
      expect(measured.baselineHeight).toBeLessThan(0.24);
      expect(measured.candidateHeight).toBeGreaterThan(0.24);
      expect(measured.candidateHeight).toBeLessThan(0.34);
      expect(measured.candidateHeight).toBeGreaterThan(
        measured.baselineHeight * 1.25,
      );
      expect(measured.horizonFraction).toBeGreaterThan(0.1);
      expect(measured.horizonFraction).toBeLessThan(0.35);
      expect(measured.distance).toBeGreaterThan(6.8);
      expect(measured.distance).toBeLessThan(7.2);
      for (const value of [
        measured.nativeFov,
        measured.presentationFov,
        measured.horizonPx,
        ...measured.position,
        ...measured.quaternion,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(errors).toEqual([]);

      const dir = shotDir && join(shotDir, `${viewport.width}x${viewport.height}`);
      if (dir) {
        mkdirSync(dir, { recursive: true });
        for (const [name, image] of [
          ["theoretical-native", measured.baselineImage],
          ["production-presentation", measured.candidateImage],
        ] as const) {
          writeFileSync(
            join(dir, `${name}.png`),
            Buffer.from(image.replace(/^data:image\/png;base64,/, ""), "base64"),
          );
        }
        writeFileSync(
          join(dir, "metrics.json"),
          JSON.stringify(
            { ...measured, baselineImage: undefined, candidateImage: undefined },
            null,
            2,
          ),
        );
      }
      const candidateShot = Buffer.from(
        measured.candidateImage.replace(/^data:image\/png;base64,/, ""),
        "base64",
      );
      await test.info().attach(
        `${viewport.width}x${viewport.height}-presentation`,
        { body: candidateShot, contentType: "image/png" },
      );
    } finally {
      await page.close();
    }
  });
}

test("missing camera WASM falls back to the TS camera in the real F5 entry", async () => {
  test.setTimeout(120_000);
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    isMobile: true,
    hasTouch: true,
  });
  await page.route("**/gf3044-camera.wasm*", (route) => route.abort());
  try {
    await page.goto(`${url}?gf3044Wasm=1&gf3044WasmCamera=1`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await expect(page.locator('[data-screen="room"]')).toBeVisible();
    await page.keyboard.press("F5");
    await page.waitForFunction(
      () => (window as any).kartGame.snapshot().phase === "racing",
      null,
      { timeout: 120_000 },
    );
    await page.waitForFunction(
      () => (window as any).kartGame.snapshot().wasmCameraPath === "ts-fallback",
      null,
      { timeout: 30_000 },
    );
    const view = await page.evaluate(() => {
      const camera = (window as any).__kartDebug.camera;
      return {
        fov: camera.fov,
        position: camera.position.toArray(),
        path: (window as any).kartGame.snapshot().wasmCameraPath,
        active: (window as any).kartGame.snapshot().wasmCameraActive,
      };
    });
    expect(view.path).toBe("ts-fallback");
    expect(view.active).toBe(false);
    expect(view.fov).toBeGreaterThan(58);
    expect(view.fov).toBeLessThan(64);
    for (const value of view.position) {
      expect(Number.isFinite(value)).toBe(true);
    }
  } finally {
    await page.close();
  }
});
