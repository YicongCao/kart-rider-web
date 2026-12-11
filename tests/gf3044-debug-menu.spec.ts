import { existsSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "playwright/test";
import type { ViteDevServer } from "vite";
import {
  GF3044_DEBUG_FLAGS, GF3044_DEBUG_STORAGE_KEY, getGf3044DebugMode, getGf3044DebugParams,
  gf3044DebugUrl, resolveGf3044DebugQuery, resolveGf3044DebugRuntime, type Gf3044DebugFlag, type Gf3044DebugMode,
} from "../src/game/gf3044-debug-settings";
import { startIsolatedViteServer } from "./support/isolated-vite";

test("debug query keeps all twelve tristates and an explicit URL replaces saved settings", () => {
  const input = new URLSearchParams();
  for (const flag of GF3044_DEBUG_FLAGS) {
    expect(getGf3044DebugMode(input, flag)).toBe("");
    for (const mode of ["1", "0"] as const) {
      input.set(flag.key, mode);
      expect(getGf3044DebugMode(input, flag)).toBe(mode);
    }
    input.delete(flag.key);
  }
  const stored = "gf3044Wasm=1&gf3044WasmCamera=1&gf3044WasmGauge=0&other=discard";
  const saved = resolveGf3044DebugQuery("?foo=bar", stored);
  expect(Object.fromEntries(saved)).toEqual({ foo: "bar", gf3044Wasm: "1", gf3044WasmCamera: "1", gf3044WasmGauge: "0" });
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
  expect(Object.values(flags(""))).toEqual(Array(12).fill(false));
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

const chrome = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"]
  .find((path): path is string => Boolean(path && existsSync(path)));
test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

let vite: ViteDevServer;
let base: string;
test.beforeAll(async () => {
  vite = await startIsolatedViteServer("gf3044-debug-menu", { logLevel: "error" });
  base = vite.resolvedUrls!.local[0];
});
test.afterAll(async () => {
  await vite?.close();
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
      wasm: { lateral: { executedByMode: [0, 0, 0] }, drivetrain: { executed: 0 }, gauge: { executed: 0 } },
    });
    expect(evidence).toEqual({ requests: [], errors: [] });
    writeFileSync(testInfo.outputPath("default-f5.json"), JSON.stringify({ ...evidence, runtime }, null, 2));
  } finally {
    await page.close();
  }
});

for (const brokenWasm of [false, true]) {
  test(`native attitude F5 ${brokenWasm ? "keeps driving when the module is invalid" : "executes the compute-only WASM"}`, async ({ browser }, testInfo) => {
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
      await page.goto(`${base}?gf3044WasmAttitude=1`);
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
      expect(runtime.attitude).toMatchObject({ mode: "compute-only", load: brokenWasm ? "failed" : "ready" });
      if (brokenWasm) {
        expect(runtime.attitude).toMatchObject({ calls: 0, executed: 0, rejected: 0, last: null });
      } else {
        const { executed, twoMsSteps, groundedSteps, last } = runtime.attitude;
        expect(runtime.attitude).toMatchObject({ calls: executed, rejected: 0 });
        expect(groundedSteps).toBeGreaterThan(0);
        expect(twoMsSteps).toBeGreaterThanOrEqual(100);
        expect(last.basis).toHaveLength(9);
        expect([...last.position, ...last.velocity, ...last.angularVelocity, ...last.basis].every(Number.isFinite)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath("attitude-f5.png") });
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
    await expect(dialog(page).getByRole("radiogroup")).toHaveCount(12);
    await expect(dialog(page).getByRole("radio")).toHaveCount(36);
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
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(open(page)).toBeFocused();
    expect(evidence).toEqual({ requests: [], errors: [] });
  } finally {
    await page.close();
  }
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
    await page.goto(`${base}?tag=keep#room`);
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
      tag: "keep", gf3044WasmCamera: "1", gf3044WasmFrameClock: "1", gf3044WasmKernel: "1",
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
    const resetHref = `${base}?tag=keep#room`;
    await page.goto(resetHref);
    await waitForRoomPreview(page);
    await open(page).click();
    await expect(radio(page, "gf3044WasmCamera", "1")).toBeChecked();
    await page.goto(`${base}?tag=keep&gf3044WasmCamera=0#room`);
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
