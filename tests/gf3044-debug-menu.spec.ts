import { existsSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";
import type { ViteDevServer } from "vite";
import {
  GF3044_DEBUG_FLAGS, GF3044_DEBUG_STORAGE_KEY, getGf3044DebugMode, getGf3044DebugParams,
  gf3044DebugUrl, resolveGf3044DebugQuery, resolveGf3044DebugRuntime, type Gf3044DebugFlag, type Gf3044DebugMode,
} from "../src/game/gf3044-debug-settings";
import { startIsolatedViteServer } from "./support/isolated-vite";

test("debug query keeps all tristates and an explicit URL replaces saved settings", () => {
  const input = new URLSearchParams();
  for (const flag of GF3044_DEBUG_FLAGS) {
    expect(getGf3044DebugMode(input, flag)).toBe("");
    for (const mode of ["1", "0"] as const) {
      input.set(flag.key, mode);
      expect(getGf3044DebugMode(input, flag)).toBe(mode);
    }
    input.delete(flag.key);
  }
  const stored = "gf3044Wasm=1&gf3044WasmCamera=1&gf3044WasmGauge=0&gf3044WasmAttitudeWriter=1&gf3044WasmDriveCamera=0&other=discard";
  const saved = resolveGf3044DebugQuery("?foo=bar", stored);
  expect(Object.fromEntries(saved)).toEqual({
    foo: "bar", gf3044Wasm: "1", gf3044WasmCamera: "1", gf3044WasmGauge: "0",
    gf3044WasmAttitudeWriter: "1", gf3044WasmDriveCamera: "0",
  });
  expect(Object.fromEntries(resolveGf3044DebugQuery("?gf3044WasmCamera=0", stored))).toEqual({ gf3044WasmCamera: "0" });
  expect(resolveGf3044DebugQuery("?gf3044Other=1", stored).toString()).toBe("gf3044Other=1");
  expect(getGf3044DebugParams(resolveGf3044DebugQuery("?foo=bar", null)).size).toBe(0);

  const original = "https://example.test/game?foo=bar&gf3044Wasm=On&gf3044Wasm=0&gf3044Other=1#route";
  const raw = getGf3044DebugParams(new URL(original).searchParams);
  expect(getGf3044DebugMode(raw, GF3044_DEBUG_FLAGS[0])).toBe("1");
  expect(gf3044DebugUrl(original, raw).searchParams.getAll("gf3044Wasm")).toEqual(["On", "0"]);
  const reset = gf3044DebugUrl(original, new URLSearchParams());
  expect(reset.href).toBe("https://example.test/game?foo=bar&gf3044Other=1#route");
  const href = gf3044DebugUrl("https://example.test/?foo=bar", new URLSearchParams(), true);
  expect(resolveGf3044DebugQuery(href.search, stored).has("gf3044Wasm")).toBe(false);
  expect(href.searchParams.get("foo")).toBe("bar");
});

test("effective settings follow each runtime gate and keep camera and frame clock independent", () => {
  const flags = (search: string) => resolveGf3044DebugRuntime(new URLSearchParams(search));
  expect(Object.values(flags(""))).toEqual(Array(GF3044_DEBUG_FLAGS.length).fill(false));
  expect(flags("gf3044Wasm=0&gf3044WasmPhysics=1&gf3044WasmGauge=1&gf3044WasmKernel=1&gf3044WasmDrivetrain=1"))
    .toMatchObject({ gf3044Wasm: false, gf3044WasmPhysics: false, gf3044WasmGauge: false, gf3044WasmKernel: false, gf3044WasmDrivetrain: false });
  expect(flags("gf3044WasmPhysics=0&gf3044WasmKernel=1&gf3044WasmGauge=1"))
    .toMatchObject({ gf3044WasmKernel: false, gf3044WasmGauge: true });
  expect(flags("gf3044Wasm=1&gf3044WasmPhysics=0&gf3044WasmCollision=1&gf3044WasmTrackMechanics=1&gf3044DirectionJump=1"))
    .toMatchObject({ gf3044WasmPhysics: true, gf3044WasmCollision: false, gf3044WasmTrackMechanics: false });
  expect(flags("gf3044WasmTrackMechanics=1&gf3044WasmCollision=1"))
    .toMatchObject({ gf3044WasmTrackMechanics: false, gf3044WasmCollision: true });
  expect(flags("gf3044WasmTrackMechanics=1&gf3044DirectionJump=1"))
    .toMatchObject({ gf3044WasmTrackMechanics: true, gf3044DirectionJump: true });
  expect(flags("gf3044Wasm=0&gf3044WasmCamera=1&gf3044WasmFrameClock=1&gf3044CoreShadow=1"))
    .toMatchObject({ gf3044WasmCamera: true, gf3044WasmFrameClock: true, gf3044CoreShadow: true });
  expect(flags("gf3044WasmCamera=on&gf3044WasmGauge=on"))
    .toMatchObject({ gf3044WasmCamera: false, gf3044WasmGauge: true });
});

test("the isolated legacy controls preserve attitude and Drive URL gates", () => {
  const flags = (search: string) => resolveGf3044DebugRuntime(new URLSearchParams(search), true);
  const writers = "gf3044WasmAttitudeWriter=1&gf3044WasmDriveCamera=1";
  expect(flags(writers)).toMatchObject({ gf3044WasmAttitudeWriter: true, gf3044WasmDriveCamera: true });
  for (const kill of ["gf3044Wasm=0", "gf3044WasmPhysics=0&gf3044Wasm=1", "gf3044WasmPhysics=off"]) {
    expect(flags(`${writers}&${kill}`)).toMatchObject({ gf3044WasmAttitudeWriter: false, gf3044WasmDriveCamera: true });
  }
  expect(flags(`${writers}&gf3044WasmCamera=1`)).toMatchObject({ gf3044WasmCamera: true, gf3044WasmDriveCamera: false });
  expect(flags(`${writers}&gf3044WasmCamera=on`)).toMatchObject({ gf3044WasmCamera: false, gf3044WasmDriveCamera: true });
  expect(flags("gf3044WasmAttitudeWriter=on&gf3044WasmDriveCamera=on"))
    .toMatchObject({ gf3044WasmAttitudeWriter: false, gf3044WasmDriveCamera: false });
});

const legacyWriters = ["gf3044WasmAttitudeWriter", "gf3044WasmDriveCamera", "gf3044WallCountersteer"] as const;
const legacyQuery = legacyWriters.map(key => `${key}=1`).join("&");

test("a race-core request isolates legacy writers even if a kill switch vetoes the core", () => {
  for (const request of ["1", "true", "ON", "%20True%20", "1&gf3044WasmRaceCore=0"]) {
    for (const gate of ["", "&gf3044Wasm=off", "&gf3044WasmPhysics=0", "&gf3044Wasm=1&gf3044WasmPhysics=false"]) {
      const query = new URLSearchParams(`${legacyQuery}&gf3044WasmRaceCore=${request}${gate}`);
      const runtime = resolveGf3044DebugRuntime(query, true);
      expect(runtime.gf3044WasmRaceCore).toBe(!gate);
      for (const key of legacyWriters) {
        expect(runtime[key]).toBe(false);
        expect(query.get(key)).toBe("1");
      }
    }
  }
  for (const request of ["0", "off", "invalid", "0&gf3044WasmRaceCore=1"]) {
    const query = new URLSearchParams(`${legacyQuery}&gf3044WasmRaceCore=${request}`);
    const runtime = resolveGf3044DebugRuntime(query, true);
    expect(runtime.gf3044WasmRaceCore).toBe(false);
    const standard = resolveGf3044DebugRuntime(query);
    for (const key of legacyWriters) {
      expect(runtime[key]).toBe(true);
      expect(standard[key]).toBe(false);
    }
  }
});

const chrome = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"]
  .find((path): path is string => Boolean(path && existsSync(path)));
test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

let vite: ViteDevServer;
let legacyVite: ViteDevServer;
let base: string;
let legacyBase: string;
test.beforeAll(async () => {
  vite = await startIsolatedViteServer("gf3044-debug-menu", { logLevel: "error" });
  legacyVite = await startIsolatedViteServer("gf3044-debug-legacy", { logLevel: "error", mode: "legacy-controls" });
  base = vite.resolvedUrls!.local[0] + "?trial=1";
  legacyBase = legacyVite.resolvedUrls!.local[0] + "?trial=1";
});
test.afterAll(async () => {
  await vite?.close();
  await legacyVite?.close();
});

const open = (page: Page) => page.getByRole("button", { name: "WASM 调试", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "WASM 调试", exact: true });
const field = (page: Page, key: Gf3044DebugFlag) => dialog(page).locator(`[data-debug-flag="${key}"]`);
const radio = (page: Page, key: Gf3044DebugFlag, mode: Gf3044DebugMode) =>
  field(page, key).locator(`input[type="radio"][value="${mode}"]`);
const segment = (page: Page, key: Gf3044DebugFlag, mode: Gf3044DebugMode) =>
  field(page, key).locator(`input[value="${mode}"] + label`);
const status = (page: Page, key: Gf3044DebugFlag) => dialog(page).locator(`[data-debug-effective="${key}"]`);
const warnings = (page: Page) => dialog(page).locator("[data-debug-warnings]");

function observe(page: Page) {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.resourceType() === "fetch" && path.endsWith(".wasm")) requests.push(path);
  });
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  return { requests, errors };
}

async function waitForRoomPreview(page: Page) {
  await page.waitForFunction(() => (window as any).kartGame?.selectedCharacter() &&
    document.querySelector('[data-screen="room"] [data-equipment-preview][data-preview-state="ready"]'));
}

async function f5Drive(page: Page) {
  await expect(page.getByRole("button", { name: "开始 F5", exact: true })).toBeEnabled();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing", null, { timeout: 60_000 });
  await page.keyboard.down("ArrowUp");
  try {
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 35);
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  return page.evaluate(() => {
    const api = (window as any).kartGame;
    return {
      camera: api.snapshot().cameraOwner,
      frameClock: api.frameClock(),
      wasm: api.gf3044WasmStats(),
      shadow: api.gf3044CoreShadowStats(),
      attitude: api.gf3044NativeAttitudeStats(),
      drive: api.gf3044DriveCameraStats(),
      wallTrial: (window as any).__kartDebug.game.vehicle.wallCountersteerTrial,
      vehicleStep: api.gf3044VehicleStepStats(),
      sceneRay: api.gf3044SceneRayStats(),
      support: api.gf3044NativeSupportStats(),
      raceCore: api.gf3044RaceCoreStats(),
      instantiates: (window as any).__testWasmInstantiates,
    };
  });
}

async function countWasmInstantiations(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { __testWasmInstantiates: 0 });
    function countCalls<T extends (...args: any[]) => unknown>(method: T): T {
      return new Proxy(method, {
        apply(target, context, args) {
          (window as any).__testWasmInstantiates++;
          return Reflect.apply(target, context, args);
        },
      });
    }
    WebAssembly.instantiate = countCalls(WebAssembly.instantiate);
    WebAssembly.instantiateStreaming = countCalls(WebAssembly.instantiateStreaming);
  });
}

test("default F5 issues zero WASM requests and executes no WASM kernels", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage();
  const evidence = observe(page);
  await countWasmInstantiations(page);
  try {
    await page.goto(base);
    const runtime = await f5Drive(page);
    expect(runtime).toMatchObject({
      instantiates: 0, camera: "chase-ts", frameClock: { enabled: false, active: false }, shadow: null, attitude: null,
      raceCore: null, vehicleStep: null, sceneRay: null, support: null,
      wasm: { lateral: { executedByMode: [0, 0, 0] }, drivetrain: { executed: 0 }, gauge: { executed: 0 } },
    });
    expect(evidence).toEqual({ requests: [], errors: [] });
    writeFileSync(testInfo.outputPath("default-f5.json"), JSON.stringify({ ...evidence, runtime }, null, 2));
  } finally {
    await page.close();
  }
});

test("retired writers stay inert on old links, saved settings and a fresh F5", async ({ page }) => {
  test.setTimeout(90_000);
  const evidence = observe(page);
  await countWasmInstantiations(page);
  await page.goto(`${base}&${legacyQuery}`);
  await waitForRoomPreview(page);
  await open(page).click();
  for (const key of legacyWriters) {
    await expect(radio(page, key, "1")).toBeChecked();
    await expect(status(page, key)).toHaveText("已停用");
  }
  await Promise.all([page.waitForEvent("load"), dialog(page).getByRole("button", { name: "应用并刷新" }).click()]);
  await waitForRoomPreview(page);
  expect(await page.evaluate(key => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY)).toBe(legacyQuery);
  await page.goto(base);
  await waitForRoomPreview(page);
  await open(page).click();
  for (const key of legacyWriters) await expect(radio(page, key, "1")).toBeChecked();
  await page.keyboard.press("Escape");
  const runtime = await f5Drive(page);
  expect(runtime).toMatchObject({
    instantiates: 0, raceCore: null, attitude: null, drive: null, wallTrial: false, camera: "chase-ts",
  });
  expect(evidence).toEqual({ requests: [], errors: [] });
});

for (const failure of ["load", "step", "veto"] as const) {
  test(`race core with legacy flags stays isolated on ${failure} failure`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const evidence = observe(page);
    await countWasmInstantiations(page);
    if (failure === "load") {
      await page.route(/gf3044-race-core[^/]*\.wasm$/, route =>
        route.fulfill({ status: 200, contentType: "application/wasm", body: "invalid module" }));
    }
    const extra = failure === "veto" ? "&gf3044WasmPhysics=off" : "";
    await page.goto(`${base}&gf3044WasmRaceCore=on&${legacyQuery}${extra}`);
    const initial = await f5Drive(page);
    expect(initial).toMatchObject({ attitude: null, drive: null, wallTrial: false });
    if (failure === "step") {
      expect(initial.camera).toBe("race-core-wasm");
      expect(initial.raceCore.substeps).toBeGreaterThan(0);
      await page.evaluate(() => {
        (window as any).__kartDebug.game.raceCore.stepFrame = () => { throw new Error("test race-core step"); };
      });
      await page.waitForFunction(() => (window as any).kartGame.gf3044RaceCoreFault() === "step-exception");
    } else {
      expect(initial.raceCore).toBeNull();
    }
    await page.keyboard.down("ArrowUp");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 60);
    await page.keyboard.up("ArrowUp");
    const fallback = await page.evaluate(() => {
      const api = (window as any).kartGame;
      return {
        core: api.gf3044RaceCoreStats(), camera: api.snapshot().cameraOwner, drive: api.gf3044DriveCameraStats(),
        attitude: api.gf3044NativeAttitudeStats(), wallTrial: (window as any).__kartDebug.game.vehicle.wallCountersteerTrial,
      };
    });
    expect(fallback).toEqual({ core: null, camera: "chase-ts", drive: null, attitude: null, wallTrial: false });
    expect(evidence.requests).toEqual(failure === "veto" ? [] : [expect.stringMatching(/\/gf3044-race-core\.wasm$/)]);
    expect(initial.instantiates).toBe(failure === "veto" ? 0 : 1);
    expect(evidence.errors).toEqual([]);
    writeFileSync(testInfo.outputPath("fallback.json"), JSON.stringify({ ...evidence, initial, fallback }, null, 2));
  });
}

for (const [mode, brokenWasm] of [["compute-only", false], ["compute-only", true], ["writer", false], ["writer", true]] as const) {
  test(`native attitude F5 ${mode} ${brokenWasm ? "keeps driving when the module is invalid" : "executes WASM"}`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const page = await browser.newPage();
    const evidence = observe(page);
    await countWasmInstantiations(page);
    if (brokenWasm) {
      await page.route(/gf3044-native-attitude[^/]*\.wasm(?:\?.*)?$/, (route) => {
        if (route.request().resourceType() !== "fetch") return route.continue();
        return route.fulfill({ status: 200, contentType: "application/wasm", body: "invalid module" });
      });
    }
    try {
      const flag = mode === "writer" ? "gf3044WasmAttitudeWriter" : "gf3044WasmAttitude";
      await page.goto(`${mode === "writer" ? legacyBase : base}&${flag}=1`);
      expect(evidence.requests).toEqual([]);
      await f5Drive(page);
      await page.waitForFunction((broken) => {
        const stats = (window as any).kartGame.gf3044NativeAttitudeStats();
        return broken ? stats?.load === "failed" : stats?.executed >= 100;
      }, brokenWasm);
      const runtime = await page.evaluate(() => {
        const api = (window as any).kartGame;
        return {
          attitude: api.gf3044NativeAttitudeStats(), camera: api.snapshot().cameraOwner,
          phase: api.snapshot().phase, speedKmh: api.snapshot().speedKmh,
          instantiates: (window as any).__testWasmInstantiates,
        };
      });
      expect(runtime).toMatchObject({ phase: "racing", camera: "chase-ts", instantiates: 1 });
      expect(runtime.attitude).toMatchObject({ mode, load: brokenWasm ? "failed" : "ready" });
      if (brokenWasm) {
        expect(runtime.attitude).toMatchObject({ calls: 0, executed: 0, rejected: 0, last: null });
      } else {
        const { executed, twoMsSteps, groundedSteps, last } = runtime.attitude;
        expect(runtime.attitude).toMatchObject({ calls: executed, rejected: 0 });
        expect(groundedSteps).toBeGreaterThan(0);
        if (mode === "writer") expect(runtime.attitude.applied).toBe(executed);
        expect(twoMsSteps).toBeGreaterThanOrEqual(100);
        expect(last.basis).toHaveLength(9);
        expect([...last.position, ...last.velocity, ...last.angularVelocity, ...last.basis].every(Number.isFinite)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath("attitude-f5.png") });
      }
      if (mode === "writer" && !brokenWasm) {
        await page.keyboard.press("r");
        await expect(page.locator("[data-reset-flash]")).toBeVisible();
        const afterReset = await page.evaluate(() => {
          const api = (window as any).kartGame;
          return { stats: api.gf3044NativeAttitudeStats(), snapshot: api.snapshot() };
        });
        expect(afterReset.stats.applied).toBeLessThan(runtime.attitude.applied);
        expect(afterReset.snapshot.phase).toBe("racing");
        expect(afterReset.snapshot.speedKmh).toBeLessThan(2);
        writeFileSync(testInfo.outputPath("attitude-writer-key-reset.json"), JSON.stringify(afterReset, null, 2));
      }
      expect(evidence.requests).toHaveLength(1);
      expect(evidence.requests[0]).toMatch(/gf3044-native-attitude.*\.wasm$/);
      expect(evidence.errors).toEqual([]);
      writeFileSync(testInfo.outputPath("attitude-f5.json"), JSON.stringify({ ...evidence, runtime }, null, 2));
    } finally {
      await page.close();
    }
  });
}

test("native attitude observations leave the TS trajectory exactly unchanged", async ({ page }) => {
  await page.goto(base);
  const vehicles = await page.evaluateHandle(async () => {
    const vehicleModule = "/src/game/vehicle.ts";
    const { KartVehicle } = await import(vehicleModule);
    const start = { speed: 24, groundHeightAt: () => 0 };
    const baseline = new KartVehicle(start);
    const shadow = new KartVehicle({ ...start, nativeAttitudeShadow: true });
    shadow.prepareGf3044Wasm();
    return { baseline, shadow };
  });
  await page.waitForFunction(({ shadow }) => shadow.gf3044NativeAttitudeStats()?.load === "ready", vehicles);
  const result = await vehicles.evaluate(({ baseline, shadow }) => {
    let exact = 0;
    for (let step = 0; step < 800; ++step) {
      const input = { throttle: 1, steer: step < 500 ? 1 : -1, drift: step >= 150 && step < 450 };
      baseline.stepSubstep(0.002, input);
      shadow.stepSubstep(0.002, input);
      if (JSON.stringify(baseline.physicsSnapshot) === JSON.stringify(shadow.physicsSnapshot)) exact++;
    }
    const stats = shadow.gf3044NativeAttitudeStats();
    shadow.resetPose(0, 0, 0, 0);
    return { exact, stats, afterReset: shadow.gf3044NativeAttitudeStats() };
  });
  expect(result.exact).toBe(800);
  expect(result.stats).toMatchObject({ calls: 800, executed: 800, rejected: 0, twoMsSteps: 800 });
  expect(result.afterReset).toMatchObject({ calls: 0, executed: 0, last: null });
});

test("landscape dialog is keyboard accessible and shows overrides and dependencies", async ({ browser }, testInfo) => {
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  const evidence = observe(page);
  try {
    await page.goto(base);
    await open(page).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("radiogroup")).toHaveCount(GF3044_DEBUG_FLAGS.length);
    await expect(dialog(page).getByRole("radio")).toHaveCount(GF3044_DEBUG_FLAGS.length * 3);
    await expect(dialog(page).locator("select")).toHaveCount(0);
    for (const { key, label } of GF3044_DEBUG_FLAGS) {
      const group = dialog(page).getByRole("radiogroup", { name: label, exact: true });
      await expect(group.getByRole("radio", { name: "默认", exact: true })).toBeChecked();
      await expect(group.getByRole("radio", { name: "开启", exact: true })).not.toBeChecked();
      await expect(group.getByRole("radio", { name: "关闭", exact: true })).not.toBeChecked();
      await expect(radio(page, key, "")).toBeChecked();
    }
    await expect(radio(page, "gf3044Wasm", "")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(radio(page, "gf3044WasmPhysics", "")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(radio(page, "gf3044WasmPhysics", "1")).toBeFocused();
    await expect(radio(page, "gf3044WasmPhysics", "1")).toBeChecked();
    await expect(segment(page, "gf3044WasmPhysics", "1")).toHaveCSS("outline-style", "solid");
    await expect(status(page, "gf3044WasmPhysics")).toHaveText("开启");
    await page.keyboard.press("ArrowLeft");
    await expect(radio(page, "gf3044WasmPhysics", "")).toBeChecked();
    await expect(status(page, "gf3044WasmPhysics")).toHaveText("关闭");
    await page.keyboard.press("F5");
    await expect(dialog(page)).toBeVisible();
    expect(await page.evaluate(() => (window as any).kartGame.snapshot().phase)).toBe("menu");
    await expect(dialog(page).getByText("实际生效", { exact: true })).toHaveCount(2);
    const body = dialog(page).locator(".gf3044-debug-body");
    expect(await body.evaluate((element) => element.scrollHeight)).toBe(
      await body.evaluate((element) => element.clientHeight),
    );
    await page.screenshot({ path: testInfo.outputPath("wasm-debug-844x390.png") });

    await segment(page, "gf3044WasmTrackMechanics", "1").click();
    await expect(warnings(page)).toContainText("赛道机制未生效，方向跳板未开启。");
    await segment(page, "gf3044DirectionJump", "1").tap();
    await expect(radio(page, "gf3044DirectionJump", "1")).toBeChecked();
    await expect(status(page, "gf3044DirectionJump")).toHaveText("开启");
    await expect(status(page, "gf3044WasmTrackMechanics")).toHaveText("开启");
    await expect(warnings(page)).toBeHidden();
    await segment(page, "gf3044WasmCollision", "1").click();
    await segment(page, "gf3044WasmPhysics", "0").click();
    await segment(page, "gf3044WasmKernel", "1").click();
    await expect(warnings(page)).toContainText("物理对已覆盖横向力 A39040。");
    await expect(warnings(page)).toContainText("碰撞未生效，物理对已关闭。");
    await expect(warnings(page)).toContainText("赛道机制未生效，物理对已关闭。");
    await segment(page, "gf3044WasmPhysics", "1").click();
    await segment(page, "gf3044Wasm", "0").click();
    await segment(page, "gf3044WasmGauge", "1").click();
    await segment(page, "gf3044CoreShadow", "1").click();
    await expect(warnings(page)).toContainText("三核总开关关闭已覆盖物理对、集气、横向力 A39040。");
    await expect(warnings(page)).toContainText("碰撞未生效，三核总开关已关闭。");
    await expect(warnings(page)).toContainText("赛道机制未生效，三核总开关已关闭。");
    await expect(radio(page, "gf3044WasmGauge", "1")).toBeChecked();
    await expect(status(page, "gf3044WasmGauge")).toHaveText("关闭");
    await expect(status(page, "gf3044CoreShadow")).toHaveText("仅诊断");
    const layout = await dialog(page).evaluate((frame) => {
      const rect = frame.getBoundingClientRect();
      const body = frame.querySelector(".gf3044-debug-body")!;
      const footer = frame.querySelector("footer")!.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom,
        innerWidth, innerHeight, bodyWidth: body.clientWidth, bodyScrollWidth: body.scrollWidth, footerBottom: footer.bottom };
    });
    expect(layout.x).toBeGreaterThanOrEqual(0);
    expect(layout.y).toBeGreaterThanOrEqual(0);
    expect(layout.right).toBeLessThanOrEqual(layout.innerWidth);
    expect(layout.bottom).toBeLessThanOrEqual(layout.innerHeight);
    expect(layout.footerBottom).toBeLessThanOrEqual(layout.bottom);
    expect(layout.bodyScrollWidth).toBe(layout.bodyWidth);
    await page.screenshot({ path: testInfo.outputPath("wasm-debug-warnings-844x390.png") });
    await page.setViewportSize({ width: 600, height: 390 });
    const narrowLayout = await body.evaluate((element) => {
      const [core, track] = Array.from(element.querySelectorAll("table"), (table) => table.getBoundingClientRect());
      return {
        stacked: core.x === track.x && core.bottom < track.top,
        scrollsVertically: element.scrollHeight > element.clientHeight,
        overflowsHorizontally: element.scrollWidth > element.clientWidth,
      };
    });
    expect(narrowLayout).toEqual({ stacked: true, scrollsVertically: true, overflowsHorizontally: false });
    await field(page, "gf3044WasmDriveCamera").scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("wasm-debug-600x390.png") });
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(open(page)).toBeFocused();
    expect(evidence).toEqual({ requests: [], errors: [] });
  } finally {
    await page.close();
  }
});

for (const width of [844, 600]) {
  test(`enable all applies every flag and resets in landscape at ${width}x390`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const page = await browser.newPage({ viewport: { width, height: 390 }, isMobile: true, hasTouch: true });
    const evidence = observe(page);
    const enableAll = dialog(page).getByRole("button", { name: "全部开启", exact: true });
    const reset = dialog(page).getByRole("button", { name: "恢复默认", exact: true });
    const saved = () => page.evaluate(key => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY);
    const expected = GF3044_DEBUG_FLAGS.map(({ key }) => [key, "1"]);
    try {
      await page.goto(`${base}&foo=bar&gf3044Wasm=0#room`);
      await waitForRoomPreview(page);
      await open(page).tap();
      await segment(page, "gf3044WasmPhysics", "0").tap();
      await expect(enableAll).toBeInViewport({ ratio: 1 });
      if (width === 600) {
        await reset.focus();
        await page.keyboard.press("Tab");
        await expect(enableAll).toBeFocused();
        await expect(enableAll).toHaveCSS("outline-style", "solid");
      }
      await Promise.all([page.waitForEvent("load"), width === 600 ? page.keyboard.press("Enter") : enableAll.tap()]);
      const url = new URL(page.url());
      expect(url.searchParams.get("foo")).toBe("bar");
      expect(url.hash).toBe("#room");
      expect([...getGf3044DebugParams(url.searchParams)]).toEqual(expected);
      expect([...new URLSearchParams(await saved() ?? "")]).toEqual(expected);

      await waitForRoomPreview(page);
      await page.reload();
      await waitForRoomPreview(page);
      await open(page).tap();
      for (const { key } of GF3044_DEBUG_FLAGS) await expect(radio(page, key, "1")).toBeChecked();
      for (const key of legacyWriters) await expect(status(page, key)).toHaveText("已停用");
      await expect(warnings(page)).toContainText("竞赛内核接管后将覆盖集气、横向力 A39040、纵向驱动 A387C0");
      await expect(warnings(page)).not.toContainText("方向跳板");
      await expect(status(page, "gf3044DirectionJump")).toHaveText("开启");
      await expect(enableAll).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`enable-all-${width}x390.png`) });
      const layout = await dialog(page).locator(".gf3044-debug-body").evaluate(element => {
        const [core, track] = element.querySelectorAll("table");
        return {
          stacked: core.getBoundingClientRect().bottom < track.getBoundingClientRect().top,
          scrolls: element.scrollHeight > element.clientHeight,
          overflow: element.scrollWidth - element.clientWidth,
        };
      });
      expect(layout).toEqual({ stacked: width === 600, scrolls: width === 600, overflow: 0 });

      if (width === 600) {
        await page.goto(`${base}&foo=bar#room`);
        await waitForRoomPreview(page);
        await open(page).tap();
        for (const { key } of GF3044_DEBUG_FLAGS) await expect(radio(page, key, "1")).toBeChecked();
      }
      await Promise.all([page.waitForEvent("load"), reset.tap()]);
      await waitForRoomPreview(page);
      expect(page.url()).toBe(`${base}&foo=bar#room`);
      expect(await saved()).toBeNull();
      await open(page).tap();
      for (const { key } of GF3044_DEBUG_FLAGS) await expect(radio(page, key, "")).toBeChecked();
      await expect(warnings(page)).toBeHidden();
      expect(evidence.errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}

test("race core only replaces a saved mixed configuration and starts one instance", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });
  try {
    const evidence = observe(page);
    await countWasmInstantiations(page);
    await page.goto(`${base}&tag=keep#room`);
    await waitForRoomPreview(page);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value),
      [GF3044_DEBUG_STORAGE_KEY, `${legacyQuery}&gf3044WasmPhysics=0&gf3044WasmFrameClock=1`]);
    await page.reload();
    await waitForRoomPreview(page);
    await open(page).tap();
    await expect(radio(page, "gf3044WasmPhysics", "0")).toBeChecked();
    await segment(page, "gf3044WasmSupport", "1").tap();
    const only = dialog(page).getByRole("button", { name: "仅竞赛内核", exact: true });
    await expect(only).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("race-core-only-667x375.png") });
    await Promise.all([page.waitForURL(`${base}&tag=keep&gf3044WasmRaceCore=1#room`), only.tap()]);
    await waitForRoomPreview(page);
    expect(await page.evaluate(key => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY)).toBe("gf3044WasmRaceCore=1");
    await page.goto(`${base}&tag=keep#room`);
    await waitForRoomPreview(page);
    evidence.requests.length = 0;
    const runtime = await f5Drive(page);
    expect(runtime).toMatchObject({
      instantiates: 1, camera: "race-core-wasm", frameClock: { enabled: false, active: false },
      drive: null, attitude: null, wallTrial: false, shadow: null, support: null, vehicleStep: null, sceneRay: null,
    });
    expect(runtime.raceCore.substeps).toBeGreaterThan(0);
    expect(evidence.requests).toEqual([expect.stringMatching(/\/gf3044-race-core\.wasm$/)]);
    expect(evidence.errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("race core and observers keep tristates, gates and overrides through sharing and reset", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 844, height: 390 });
  const evidence = observe(page);
  const gated = ["gf3044WasmRaceCore", "gf3044WasmVehicleStep", "gf3044WasmSceneRay", "gf3044WasmSupport"] as const;
  const keys = [...gated, "gf3044WasmAttitude"] as const;
  const labels = ["竞赛内核", "车辆子步观察", "场景射线观察", "四轮支撑观察", "姿态计算观察"];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value: string) => Object.assign(window, { __copiedDebug: value }) },
    });
  });
  const original = `${base}&tag=keep#room`;
  await page.goto(original);
  await waitForRoomPreview(page);
  await open(page).click();
  for (const [index, key] of keys.entries()) {
    await expect(dialog(page).getByRole("radiogroup", { name: labels[index], exact: true })).toBeVisible();
    await expect(radio(page, key, "")).toBeChecked();
    await expect(status(page, key)).toHaveText("关闭");
    for (const mode of ["1", "0", "", "1"] as const) {
      await segment(page, key, mode).click();
      await expect(radio(page, key, mode)).toBeChecked();
      await expect(status(page, key)).toHaveText(mode === "1" ? "开启" : "关闭");
    }
  }
  for (const [key, reason] of [["gf3044Wasm", "总开关"], ["gf3044WasmPhysics", "物理对"]] as const) {
    await segment(page, key, "0").click();
    for (const gatedKey of gated) {
      await expect(status(page, gatedKey)).toHaveText(`${reason}已关闭`);
      await expect(radio(page, gatedKey, "1")).toBeChecked();
    }
    await expect(status(page, "gf3044WasmAttitude")).toHaveText("开启");
    await segment(page, key, "").click();
  }
  await segment(page, "gf3044WasmAttitudeWriter", "1").click();
  await segment(page, "gf3044WasmDriveCamera", "1").click();
  await segment(page, "gf3044WallCountersteer", "1").click();
  for (const key of legacyWriters) {
    await expect(radio(page, key, "1")).toBeChecked();
    await expect(status(page, key)).toHaveText("已停用");
  }
  await expect(status(page, "gf3044WasmAttitude")).toHaveText("开启");
  await expect(warnings(page)).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("race-core-overrides.png") });
  await segment(page, "gf3044WasmRaceCore", "0").click();
  for (const key of legacyWriters) await expect(status(page, key)).toHaveText("已停用");
  await expect(warnings(page)).toBeHidden();
  await segment(page, "gf3044WasmRaceCore", "1").click();
  for (const key of legacyWriters) await segment(page, key, "").click();
  await dialog(page).getByRole("button", { name: "复制调试链接" }).click();
  await expect(dialog(page).getByRole("status")).toHaveText("已复制调试链接。");
  const copied = await page.evaluate(() => (window as any).__copiedDebug as string);
  const selected = Object.fromEntries(keys.map((key) => [key, "1"]));
  expect(Object.fromEntries(new URL(copied).searchParams)).toEqual({ trial: "1", tag: "keep", ...selected });
  await Promise.all([page.waitForURL(copied), dialog(page).getByRole("button", { name: "应用并刷新" }).click()]);
  for (const href of [copied, original]) {
    if (href === original) await page.goto(original);
    await waitForRoomPreview(page);
    await open(page).click();
    for (const key of keys) await expect(radio(page, key, "1")).toBeChecked();
    const stored = await page.evaluate((key) => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY);
    expect(Object.fromEntries(new URLSearchParams(stored ?? ""))).toEqual(selected);
  }
  await page.goto(copied);
  await waitForRoomPreview(page);
  await open(page).click();
  await segment(page, "gf3044WasmRaceCore", "0").click();
  await expect(dialog(page).locator("[data-effective-heading]").first()).toHaveText("应用后生效");
  await segment(page, "gf3044WasmRaceCore", "1").click();
  await expect(dialog(page).locator("[data-effective-heading]").first()).toHaveText("实际生效");
  await Promise.all([page.waitForURL(original), dialog(page).getByRole("button", { name: "恢复默认" }).click()]);
  await waitForRoomPreview(page);
  await open(page).click();
  for (const key of keys) await expect(radio(page, key, "")).toBeChecked();
  expect(await page.evaluate((key) => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY)).toBeNull();
  expect(evidence.errors).toEqual([]);
});

test("vehicle step alone runs on F5 from saved room settings", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const evidence = observe(page);
  await page.goto(base);
  await waitForRoomPreview(page);
  await open(page).click();
  await segment(page, "gf3044WasmVehicleStep", "1").click();
  await Promise.all([page.waitForURL(`${base}&gf3044WasmVehicleStep=1`),
    dialog(page).getByRole("button", { name: "应用并刷新" }).click()]);
  await waitForRoomPreview(page);
  await page.goto(base);
  await waitForRoomPreview(page);
  const runtime = await f5Drive(page);
  writeFileSync(testInfo.outputPath("vehicle-step-f5.json"), JSON.stringify({ ...evidence, runtime }, null, 2));
  await page.screenshot({ path: testInfo.outputPath("vehicle-step-f5.png") });
  expect(runtime.vehicleStep).toMatchObject({ status: "ready", rejected: 0 });
  expect(runtime.vehicleStep.frames).toBeGreaterThan(0);
  expect(evidence.requests).toEqual(["/experiments/gf3044-vehicle-step/gf3044-vehicle-step.wasm"]);
  expect(runtime).toMatchObject({ raceCore: null, sceneRay: null, support: null, attitude: null, shadow: null,
    camera: "chase-ts", frameClock: { enabled: false, active: false },
    wasm: { lateral: { executedByMode: [0, 0, 0] }, drivetrain: { executed: 0 }, gauge: { executed: 0 } } });
  expect(evidence.errors).toEqual([]);
});

test("the legacy comparison server keeps selections through overrides, sharing and reset", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 844, height: 390 });
  const evidence = observe(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value: string) => Object.assign(window, { __copiedDebug: value }) },
    });
  });
  const original = `${legacyBase}&tag=keep#room`;
  await page.goto(original);
  await waitForRoomPreview(page);
  await open(page).click();
  for (const key of ["gf3044WasmAttitudeWriter", "gf3044WasmDriveCamera"] as const) {
    await segment(page, key, "1").click();
    await expect(radio(page, key, "1")).toBeChecked();
    await expect(status(page, key)).toHaveText("开启");
  }
  await segment(page, "gf3044WasmAttitude", "1").click();
  await expect(warnings(page)).toContainText("姿态写回优先于姿态计算观察");
  await segment(page, "gf3044WasmRaceCore", "1").click();
  await expect(status(page, "gf3044WasmAttitudeWriter")).toHaveText("与内核互斥");
  await expect(status(page, "gf3044WasmDriveCamera")).toHaveText("与内核互斥");
  await expect(warnings(page)).toBeHidden();
  await segment(page, "gf3044WasmRaceCore", "").click();
  await segment(page, "gf3044WasmAttitude", "").click();
  await segment(page, "gf3044Wasm", "0").click();
  await expect(status(page, "gf3044WasmAttitudeWriter")).toHaveText("总开关已关闭");
  await segment(page, "gf3044Wasm", "").click();
  await expect(status(page, "gf3044WasmAttitudeWriter")).toHaveText("开启");
  await segment(page, "gf3044WasmPhysics", "0").click();
  await expect(status(page, "gf3044WasmAttitudeWriter")).toHaveText("物理对已关闭");
  await segment(page, "gf3044WasmCamera", "1").click();
  await expect(status(page, "gf3044WasmDriveCamera")).toHaveText("Chase 已覆盖");
  await expect(radio(page, "gf3044WasmAttitudeWriter", "1")).toBeChecked();
  await expect(radio(page, "gf3044WasmDriveCamera", "1")).toBeChecked();
  const body = dialog(page).locator(".gf3044-debug-body");
  expect(await body.evaluate((el) => ({ x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight })))
    .toEqual({ x: 0, y: 0 });
  await page.screenshot({ path: testInfo.outputPath("wasm-debug-writer-overrides-844x390.png") });
  await dialog(page).getByRole("button", { name: "复制调试链接" }).click();
  await expect(dialog(page).getByRole("status")).toHaveText("已复制调试链接。");
  const copied = await page.evaluate(() => (window as any).__copiedDebug as string);
  const url = new URL(copied);
  expect(url.hash).toBe("#room");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    trial: "1", tag: "keep", gf3044WasmPhysics: "0", gf3044WasmAttitudeWriter: "1", gf3044WasmDriveCamera: "1", gf3044WasmCamera: "1",
  });
  await Promise.all([page.waitForURL(copied), dialog(page).getByRole("button", { name: "应用并刷新" }).click()]);
  await waitForRoomPreview(page);
  await page.reload();
  await waitForRoomPreview(page);
  await open(page).click();
  await expect(radio(page, "gf3044WasmAttitudeWriter", "1")).toBeChecked();
  await expect(radio(page, "gf3044WasmDriveCamera", "1")).toBeChecked();
  await page.goto(original);
  await waitForRoomPreview(page);
  await open(page).click();
  await expect(radio(page, "gf3044WasmAttitudeWriter", "1")).toBeChecked();
  await expect(radio(page, "gf3044WasmDriveCamera", "1")).toBeChecked();
  await page.goto(`${legacyBase}&tag=keep&gf3044WasmDriveCamera=0#room`);
  await waitForRoomPreview(page);
  await open(page).click();
  await expect(radio(page, "gf3044WasmAttitudeWriter", "")).toBeChecked();
  await expect(radio(page, "gf3044WasmDriveCamera", "0")).toBeChecked();
  await Promise.all([page.waitForURL(original), dialog(page).getByRole("button", { name: "恢复默认" }).click()]);
  await waitForRoomPreview(page);
  await open(page).click();
  await expect(radio(page, "gf3044WasmAttitudeWriter", "")).toBeChecked();
  await expect(radio(page, "gf3044WasmDriveCamera", "")).toBeChecked();
  expect(await page.evaluate((key) => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY)).toBeNull();
  expect([...new Set(evidence.requests)]).toEqual([expect.stringMatching(/\/gf3044-camera\.wasm$/)]);
  expect(evidence.errors).toEqual([]);
});

test("camera and frame clock share, apply, reload, execute and reset together", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const evidence = observe(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value: string) => Object.assign(window, { __copiedDebug: value }) },
    });
  });
  try {
    await page.goto(`${base}&tag=keep#room`);
    await waitForRoomPreview(page);
    await open(page).click();
    for (const key of ["gf3044WasmCamera", "gf3044WasmFrameClock", "gf3044WasmKernel"] as const) {
      await segment(page, key, "1").click();
      await expect(radio(page, key, "1")).toBeChecked();
      await expect(status(page, key)).toHaveText("开启");
    }
    await expect(warnings(page)).toBeHidden();
    await dialog(page).getByRole("button", { name: "复制调试链接" }).click();
    await expect(dialog(page).getByRole("status")).toHaveText("已复制调试链接。");
    const copied = await page.evaluate(() => (window as any).__copiedDebug as string);
    const href = new URL(copied);
    expect(href.hash).toBe("#room");
    expect(Object.fromEntries(href.searchParams)).toEqual({
      trial: "1", tag: "keep", gf3044WasmCamera: "1", gf3044WasmFrameClock: "1", gf3044WasmKernel: "1",
    });
    await Promise.all([
      page.waitForURL(copied),
      dialog(page).getByRole("button", { name: "应用并刷新" }).click(),
    ]);
    const stored = await page.evaluate((key) => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY);
    expect(getGf3044DebugParams(href.searchParams).toString()).toBe(stored);

    await waitForRoomPreview(page);
    await page.reload();
    await waitForRoomPreview(page);
    await open(page).click();
    await expect(radio(page, "gf3044WasmCamera", "1")).toBeChecked();
    await expect(radio(page, "gf3044WasmFrameClock", "1")).toBeChecked();
    await expect(warnings(page)).toBeHidden();
    await page.keyboard.press("Escape");
    const runtime = await f5Drive(page);
    expect(runtime.camera).toBe("chase-wasm");
    expect(runtime.frameClock).toMatchObject({ enabled: true, active: true });
    expect(runtime.wasm.lateral.executedByMode[0]).toBeGreaterThan(0);
    for (const name of ["gf3044-camera", "gf3044-frame-clock", "gf3044-core"]) {
      expect(evidence.requests.some((path) => path.endsWith(`/${name}.wasm`)), name).toBe(true);
    }
    const enabled = [...new Set(evidence.requests)];

    // No debug URL parameter uses storage. An explicit external URL replaces the whole saved configuration.
    const resetHref = `${base}&tag=keep#room`;
    await page.goto(resetHref);
    await waitForRoomPreview(page);
    await open(page).click();
    await expect(radio(page, "gf3044WasmCamera", "1")).toBeChecked();
    await page.goto(`${base}&tag=keep&gf3044WasmCamera=0#room`);
    await waitForRoomPreview(page);
    await open(page).click();
    await expect(radio(page, "gf3044WasmCamera", "0")).toBeChecked();
    await expect(radio(page, "gf3044WasmFrameClock", "")).toBeChecked();
    await expect(radio(page, "gf3044WasmKernel", "")).toBeChecked();
    await Promise.all([
      page.waitForURL(resetHref),
      dialog(page).getByRole("button", { name: "恢复默认" }).click(),
    ]);
    expect(await page.evaluate((key) => localStorage.getItem(key), GF3044_DEBUG_STORAGE_KEY)).toBeNull();
    await waitForRoomPreview(page);
    await open(page).click();
    for (const { key } of GF3044_DEBUG_FLAGS) await expect(radio(page, key, "")).toBeChecked();
    expect(evidence.errors).toEqual([]);
    writeFileSync(testInfo.outputPath("debug-enabled-f5.json"), JSON.stringify({ copied, stored, enabled, runtime }, null, 2));
  } finally {
    await page.close();
  }
});

test("attitude writer applies a finite pose, preserves flight and settles a released drift", async ({ page }, testInfo) => {
  await page.goto(base);
  const fixture = await page.evaluateHandle(async () => {
    const vehiclePath = "/src/game/vehicle.ts";
    const cameraPath = "/src/game/chase-camera.ts";
    const kinePath = "/src/game/original-kinematics.ts";
    const [{ KartVehicle }, { ChaseCamera }, kinematics] = await Promise.all([
      import(vehiclePath), import(cameraPath), import(kinePath),
    ]);
    const options = { speed: 32, groundHeightAt: () => 0 };
    const writer = new KartVehicle({ ...options, nativeAttitudeWriter: true });
    const baseline = new KartVehicle(options);
    writer.prepareGf3044Wasm();
    return { writer, baseline, chase: new ChaseCamera(), kinematics };
  });
  await page.waitForFunction(({ writer }) => writer.gf3044NativeAttitudeStats()?.load === "ready", fixture);
  const result = await fixture.evaluate(({ writer, baseline, chase, kinematics }) => {
    const { bodyAxes, quatFromYawRoll } = kinematics;
    const grade = { grade: 0, forwardX: 0, forwardZ: 1 };
    for (let i = 0; i < 80; i++) {
      const controls = { throttle: 1, steer: 0.55, drift: true };
      writer.stepSubstep(0.002, controls);
      baseline.stepSubstep(0.002, controls);
    }
    const before = writer.physicsSnapshot;
    const differs = JSON.stringify(before) !== JSON.stringify(baseline.physicsSnapshot);
    const hadDrift = writer.state.drifting;
    // Seed close to the tilt retry threshold and rolling outward at launch.
    writer.orientation = quatFromYawRoll(writer.state.yaw, 58 * Math.PI / 180);
    writer.angularVelocity.z = 4;
    writer.suspension.launch(12, writer.state.planarSpeed);
    let landingStep: number | null = null;
    let noInputDriftSteps = 0;
    let minUp = 1;
    let tiltSteps = 0;
    let maxTiltMs = 0;
    let streak = 0;
    let firstRecoveryMs: number | null = null;
    for (let n = 1; n <= 1300; n++) {
      const state = writer.stepSubstep(0.002, { throttle: 1 });
      const grounded = state.suspension.grounded;
      const cameraPose = chase.step(0.002, state, grade, null, n === 1);
      const axes = bodyAxes(writer.physicsSnapshot.orientation);
      minUp = Math.min(minUp, axes.up.y);
      tiltSteps = axes.up.y <= .5001 ? tiltSteps + 1 : 0;
      maxTiltMs = Math.max(maxTiltMs, tiltSteps * 2);
      if (grounded && landingStep === null) landingStep = n;
      if (landingStep === null) continue;
      noInputDriftSteps += Number(state.drifting);
      const travel = Math.atan2(state.velocity.x, state.velocity.z) - state.yaw;
      const slip = Math.atan2(Math.sin(travel), Math.cos(travel));
      const cameraError = cameraPose.yaw - (state.yaw + slip);
      const yawError = Math.atan2(Math.sin(cameraError), Math.cos(cameraError));
      if (Math.abs(slip) <= 5*Math.PI/180 && Math.abs(yawError) <= 5*Math.PI/180 && Math.abs(cameraPose.roll) <= 2*Math.PI/180) streak++;
      else streak = 0;
      if (streak === 100) firstRecoveryMs ??= (n - landingStep - 99) * 2;
    }
    const stats = writer.gf3044NativeAttitudeStats();
    const finalUp = bodyAxes(writer.physicsSnapshot.orientation).up.y;
    writer.resetPose(0, 0, 0, 0);
    return { differs, hadDrift, landingStep, noInputDriftSteps, minUp, finalUp, maxTiltMs, firstRecoveryMs,
      stats, reset: writer.gf3044NativeAttitudeStats() };
  });
  writeFileSync(testInfo.outputPath("attitude-writer-flight.json"), JSON.stringify(result, null, 2));
  expect(result.differs).toBe(true);
  expect(result.hadDrift).toBe(true);
  expect(result.landingStep).toBeGreaterThan(100);
  expect(result.stats).toMatchObject({ mode: "writer", applied: 1380, rejected: 0 });
  expect(result.stats.appliedAirborne).toBeGreaterThan(100);
  expect(result.reset).toMatchObject({ applied: 0, appliedAirborne: 0, last: null });
  expect(result.noInputDriftSteps).toBe(0);
  expect(result.minUp).toBeLessThan(0.53);
  expect(result.maxTiltMs).toBeLessThan(150);
  expect(result.finalUp).toBeGreaterThan(0.95);
  expect(result.firstRecoveryMs).not.toBeNull();
  expect(result.firstRecoveryMs).toBeLessThanOrEqual(1600);
});

test("native writer clears airborne drift latches and requires a fresh press after contact", async ({ page }) => {
  await page.goto(base);
  const vehicle = await page.evaluateHandle(async () => {
    const modulePath = "/src/game/vehicle.ts";
    const { KartVehicle } = await import(modulePath);
    const kart = new KartVehicle({ speed: 32, groundHeightAt: () => 0, nativeAttitudeWriter: true });
    kart.prepareGf3044Wasm();
    return kart;
  });
  await page.waitForFunction((kart) => kart.gf3044NativeAttitudeStats()?.load === "ready", vehicle);
  const result = await vehicle.evaluate((kart) => {
    const held = { throttle: 1, drift: true };
    kart.stepSubstep(0.002, held);
    const latched = { ...kart.driftState };
    kart.y = 3;
    kart.suspension.launch(4, kart.state.planarSpeed);
    kart.stepSubstep(0.002, held);
    const afterAirStep = { ...kart.driftState };
    // Isolate the synthetic landing press from the independent linger gate.
    Object.assign(kart.driftState, { lingerTimer: 0, triggerTimer: 0 });
    for (let step = 0; step < 400 && !kart.state.suspension.grounded; step++) kart.stepSubstep(0.002, held);
    kart.stepSubstep(0.002, held);
    const afterContact = { ...kart.driftState };
    const grounded = kart.state.suspension.grounded;
    kart.stepSubstep(0.002, { throttle: 1, drift: false });
    kart.stepSubstep(0.002, held);
    return { latched, afterAirStep, afterContact, grounded, repressed: { ...kart.driftState } };
  });
  expect(result.latched).toMatchObject({ inputActive: true, triggerActive: true, entryWasForward: true });
  expect(result.latched.lingerTimer).toBeGreaterThan(0);
  expect(result.afterAirStep).toMatchObject({ inputActive: false, slipDetected: false, triggerActive: false,
    lingerTimer: result.latched.lingerTimer, triggerTimer: result.latched.triggerTimer, entryWasForward: true });
  expect(result.grounded).toBe(true);
  expect(result.afterContact).toMatchObject({ inputActive: false, triggerActive: false });
  expect(result.repressed).toMatchObject({ inputActive: true, triggerActive: true });
});
