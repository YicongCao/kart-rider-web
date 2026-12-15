import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";
import type { ViteDevServer } from "vite";
import { bindDriveCamera, type DriveCameraInput } from "../src/game/gf3044-drive-camera";
import { startIsolatedViteServer } from "./support/isolated-vite";

const driveFlag = "gf3044WasmDriveCamera=1";
const driveAsset = /gf3044-drive-camera[^/]*\.wasm(?:\?.*)?$/;
const chrome = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"]
  .find((path): path is string => Boolean(path && existsSync(path)));
test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

let vite: ViteDevServer;
let base: string;
test.beforeAll(async () => {
  vite = await startIsolatedViteServer("gf3044-drive-camera", { logLevel: "error", mode: "legacy-controls" });
  base = vite.resolvedUrls!.local[0];
});
test.afterAll(async () => { await vite?.close(); });

const input: DriveCameraInput = {
  nowMs: 100, mode: 0, flags: 0, orientationResponseMs: 400,
  anchor: [10, -20, 3], targetOrientation: [1, 0, 0, 0], velocity: [0, 0, 0],
  scale: [1, 1, 1], pitchEffect: 0, fovEffect: 0, heightEffect: 0,
};

test("host ABI writes a synthetic native pose, preserves clock and rejects invalid slots", async () => {
  const module = new WebAssembly.Module(readFileSync(new URL("../experiments/gf3044-drive-camera/gf3044-drive-camera.wasm", import.meta.url)));
  const exports = new WebAssembly.Instance(module).exports;
  const offset = (exports.gf3044DriveCameraOffset as () => number)();
  const memory = exports.memory as WebAssembly.Memory;
  const slot = new DataView(memory.buffer, offset);
  const step = bindDriveCamera(exports);
  const first = step(input, true);
  expect(first).toEqual({
    position: { x: 10, y: -14.5, z: 6 },
    rotation: [1, 0, 0, 0, Math.fround(Math.cos(0.25)), Math.fround(-Math.sin(0.25)),
      0, Math.fround(Math.sin(0.25)), Math.fround(Math.cos(0.25))],
    fovDeg: 75,
  });
  const later = step({ ...input, nowMs: 150, anchor: [10, -20, 5] }, false);
  expect(later?.position.z).toBe(7);
  expect([0x78, 0x7c, 0x80].map((word) => slot.getUint32(word, true))).toEqual([100, 150, 50]);
  expect(step({ ...input, anchor: [0, NaN, 0] }, false)).toBeNull();
  expect(step({ ...input, targetOrientation: [0, 0, 0, 0] }, false)).toBeNull();
  expect(step({ ...input, nowMs: 200, anchor: [10, -20, 5] }, true)?.position.z).toBe(8);
  expect([0x78, 0x7c, 0x80].map((word) => slot.getUint32(word, true))).toEqual([200, 200, 0]);
  expect(() => bindDriveCamera({ ...exports, gf3044DriveCameraOffset: () => memory.buffer.byteLength })).toThrow(/ABI/);
  expect(bindDriveCamera({ ...exports, gf3044DriveCameraStep: () => 0 })(input, true)).toBeNull();
});

async function startF5(page: Page) {
  await expect(page.getByRole("button", { name: "开始 F5", exact: true })).toBeEnabled();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing", null, { timeout: 60_000 });
  await page.keyboard.down("ArrowUp");
  try {
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 35);
  } finally {
    await page.keyboard.up("ArrowUp");
  }
}

function browserEvidence(page: Page) {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.resourceType() === "fetch" && path.endsWith(".wasm")) requests.push(path);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  return { requests, errors };
}

async function checkWarmFallback(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const api = (window as any).kartGame;
    const { camera, game } = (window as any).__kartDebug;
    const pose = (window as any).expectedChasePose;
    return api.snapshot().cameraOwner === "drive-ts-fallback" && pose &&
      camera.position.toArray().every((v: number, i: number) => v === [pose.positionX, pose.positionY, pose.positionZ][i]) &&
      game.cameraTarget.toArray().every((v: number, i: number) => v === [pose.targetX, pose.targetY, pose.targetZ][i]) &&
      Math.abs(camera.fov - pose.fov) < 0.001;
  })).toBe(true);
}

async function observeChasePose(page: Page) {
  await page.waitForFunction(() => Boolean((window as any).__kartDebug?.game?.chaseCamera));
  await page.evaluate(() => {
    const chase = (window as any).__kartDebug.game.chaseCamera;
    const original = chase.step.bind(chase);
    chase.step = (...args: unknown[]) => {
      const pose = original(...args);
      (window as any).expectedChasePose = pose;
      return pose;
    };
  });
}

test("Drive F5 writes finite views, falls back on corrupt outputs and resumes with a fresh slot", async ({ page }, info) => {
  test.setTimeout(90_000);
  const evidence = browserEvidence(page);
  await page.addInitScript(() => {
    const globals = window as any;
    globals.driveBoots = 0;
    const instantiate = WebAssembly.instantiate;
    (WebAssembly as any).instantiate = async (...args: unknown[]) => {
      const result = await Reflect.apply(instantiate, WebAssembly, args);
      const exports = result.instance?.exports;
      if (!exports?.gf3044DriveCameraStep) return result;
      const run = exports.gf3044DriveCameraStep;
      const step = () => {
        const view = new DataView(exports.memory.buffer, exports.gf3044DriveCameraOffset());
        if (view.getUint32(0x90, true) === 0) globals.driveBoots++;
        const status = run();
        if (globals.driveDamage === "nan") view.setFloat32(0x134, NaN, true);
        if (globals.driveDamage === "uninitialized") view.setUint32(0x90, 0, true);
        return status;
      };
      return { ...result, instance: { exports: { ...exports, gf3044DriveCameraStep: step } } };
    };
  });
  await page.goto(`${base}?${driveFlag}`);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await observeChasePose(page);
  expect(evidence.requests).toEqual([]);
  await startF5(page);
  await page.waitForFunction(() => (window as any).kartGame.gf3044DriveCameraStats()?.applied >= 20);
  const frames = await page.evaluate(() => (window as any).kartGame.cameraTrace());
  expect(frames.some((frame: any) => frame.owner === "drive-wasm")).toBe(true);
  expect(frames.every((frame: any) => [...frame.position, ...frame.quaternion, frame.fov].every(Number.isFinite))).toBe(true);
  await page.screenshot({ path: info.outputPath("drive-f5.png") });

  for (const damage of ["nan", "uninitialized"]) {
    await page.evaluate((value) => { (window as any).driveDamage = value; }, damage);
    await checkWarmFallback(page);
    await page.evaluate(() => { (window as any).driveDamage = null; });
    await page.waitForFunction(() => (window as any).kartGame.snapshot().cameraOwner === "drive-wasm");
  }
  const coldStarts = await page.evaluate(() => (window as any).driveBoots);
  await page.keyboard.press("r");
  await expect(page.locator("[data-reset-flash]")).toBeVisible();
  await page.waitForFunction((prior) => (window as any).driveBoots > prior && (window as any).kartGame.snapshot().cameraOwner === "drive-wasm", coldStarts);
  const stats = await page.evaluate(() => (window as any).kartGame.gf3044DriveCameraStats());
  expect(stats.rejected).toBeGreaterThanOrEqual(2);
  expect(evidence.requests).toEqual([expect.stringMatching(driveAsset)]);
  expect(evidence.errors).toEqual([]);
  writeFileSync(info.outputPath("drive-f5.json"), JSON.stringify({ ...evidence, frames, stats }, null, 2));
});

test("invalid module preserves the current TS view on F5", async ({ page }) => {
  test.setTimeout(90_000);
  const evidence = browserEvidence(page);
  let intercepted = 0;
  await page.route(driveAsset, (route) => {
    if (route.request().resourceType() !== "fetch") return route.continue();
    intercepted++;
    return route.fulfill({ status: 200, contentType: "application/wasm", body: "invalid module" });
  });
  await page.goto(`${base}?${driveFlag}`);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await observeChasePose(page);
  await startF5(page);
  await checkWarmFallback(page);
  expect(await page.evaluate(() => (window as any).kartGame.gf3044DriveCameraStats()))
    .toMatchObject({ load: "failed", applied: 0 });
  expect(intercepted).toBe(1);
  expect(evidence.errors).toEqual([]);
});

test("an explicit Chase opt-in keeps ownership when Drive is also requested", async ({ page }) => {
  test.setTimeout(90_000);
  const evidence = browserEvidence(page);
  await page.goto(`${base}?${driveFlag}&gf3044WasmCamera=1`);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await startF5(page);
  await page.waitForFunction(() => (window as any).kartGame.snapshot().cameraOwner === "chase-wasm");
  expect(await page.evaluate(() => (window as any).kartGame.gf3044DriveCameraStats())).toBeNull();
  expect(evidence.requests).toEqual([expect.stringMatching(/gf3044-camera[^/]*\.wasm$/)]);
  expect(evidence.errors).toEqual([]);
});
