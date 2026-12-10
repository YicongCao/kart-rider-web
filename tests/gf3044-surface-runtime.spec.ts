/*
 * Authored GF3044 road surface -> wheel contact -> optional A39040 mode path.
 *
 * The normal-race portion uses factory_R01, whose `surface=slip` triangles sit
 * on the exported centreline. factory_I02 is assets-only (ToRoad seam 41->2
 * is 81.5535 m), so its known triangle is covered by an offline integration
 * fixture and is explicitly not an F5 acceptance track.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import { MeshBasicMaterial } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  Gf3044VehicleKernel,
  setSharedGf3044Kernel,
  type Gf3044WasmModule,
} from "../src/game/gf3044-wasm-kernel";
import {
  getGf3044WasmStats,
  resetGf3044WasmStats,
} from "../src/game/gf3044-wasm-stats";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { TrackCollision } from "../src/game/track-collision";
import {
  FIXED_STEP_SECONDS,
  KartVehicle,
  type VehicleTuning,
} from "../src/game/vehicle";
import type { KartMeta } from "../src/types";
import { startIsolatedViteServer } from "./support/isolated-vite";
import type { ViteDevServer } from "vite";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(repo, "public/assets");
const wasmPath = join(repo, "experiments/gf3044-core/gf3044-core.wasm");
const KARTS_ROOT = path.resolve(process.cwd(), "public/assets/karts");

test.setTimeout(120_000);

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((candidate) => candidate && existsSync(candidate));

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

async function loadCollision(track: string): Promise<TrackCollision> {
  const folder = join(assets, "tracks", track);
  const scene = readFileSync(join(folder, "track.gltf"), "utf8");
  const binary = readFileSync(join(folder, "track.bin"));
  const loader = new GLTFLoader().register((parser) => ({
    name: `surfaceRuntime-${track}`,
    loadBufferView: async (index: number) => {
      const view = parser.json.bufferViews[index];
      const start = view.byteOffset ?? 0;
      return Uint8Array.from(binary.subarray(start, start + view.byteLength)).buffer;
    },
    loadMaterial: async (index: number) =>
      new MeshBasicMaterial({ name: parser.json.materials[index].name }),
  }));
  return new TrackCollision(await loader.parseAsync(scene, ""), track);
}

function cottonTuning(overrides: Partial<VehicleTuning> = {}): VehicleTuning {
  const meta = JSON.parse(
    readFileSync(join(KARTS_ROOT, "cotton6", "kart_meta.json"), "utf8"),
  ) as KartMeta;
  return {
    ...resolveKartTuning("cn-s7", "cotton6", meta).tuning,
    gf3044RoadForces: true,
    ...overrides,
  };
}

function instantiateKernel(): Gf3044WasmModule {
  execFileSync("node", [join(repo, "wasm-src", "build.mjs")], {
    stdio: "ignore",
  });
  const module = new WebAssembly.Module(readFileSync(wasmPath));
  const instance = new WebAssembly.Instance(module);
  return {
    memory: new DataView((instance.exports.memory as WebAssembly.Memory).buffer),
    run: instance.exports.gf3044A39040Surface0 as (ptr: number) => number,
  };
}

function stepVehicle(
  vehicle: KartVehicle,
  steps: number,
  input: { throttle?: number; steer?: number; drift?: boolean } = { throttle: 0.8 },
) {
  for (let step = 0; step < steps; step++) {
    vehicle.step(FIXED_STEP_SECONDS, input);
  }
}

test("the authored sidecar intersects playable tracks without fabricating mode 1", () => {
  const sidecar = JSON.parse(
    readFileSync(join(repo, "src/game/surface-mesh-ranges.json"), "utf8"),
  ) as Record<string, Record<string, { surface: string; mode?: number }[]>>;
  const catalog = JSON.parse(
    readFileSync(join(assets, "tracks.json"), "utf8"),
  ) as { id: string; route?: string }[];
  const manifest = JSON.parse(
    readFileSync(join(repo, "docs/track-export/manifest.json"), "utf8"),
  ) as {
    tracks: Record<string, {
      status: string;
      route: { status: string; unsupportedJoins?: { gap: number }[] };
    }>;
  };
  const playable = new Set(catalog.map((track) => track.id));
  const slip = Object.entries(sidecar)
    .filter(([, meshes]) =>
      Object.values(meshes).some((rows) =>
        rows.some((row) => row.surface === "slip"),
      ),
    )
    .map(([track]) => track)
    .sort();
  expect(slip).toEqual(["factory_I02", "factory_I07", "factory_R01"]);
  expect(slip.filter((track) => playable.has(track))).toEqual([
    "factory_I07",
    "factory_R01",
  ]);
  expect(slip.filter((track) => !playable.has(track))).toEqual(["factory_I02"]);
  expect(manifest.tracks.factory_I02.status).toBe("assets_only");
  expect(manifest.tracks.factory_I02.route.status).toBe("unsupported_course_gap");
  expect(manifest.tracks.factory_I02.route.unsupportedJoins).toEqual([
    expect.objectContaining({ gap: 81.5535 }),
  ]);
  for (const meshes of Object.values(sidecar)) {
    for (const rows of Object.values(meshes)) {
      for (const row of rows) {
        if (row.surface === "slip") expect(row.mode).toBe(2);
        else expect(row.mode).toBeUndefined();
      }
    }
  }
});

test("factory_I02's known slip triangle reports mode 2 with face identity (offline fixture)", async () => {
  const collision = await loadCollision("factory_I02");
  const contact = collision.groundContact(834.4294230, 56.4860916, -451.7044271);
  expect(contact).not.toBeNull();
  expect(contact!.surfaceMode).toBe(2);
  expect(contact!.surface).toBe("slip");
  expect(contact!.faceKey).toMatch(/^28:/);
  expect(contact!.y).toBeCloseTo(collision.groundHeight(834.4294230, 56.4860916, -451.7044271)!, 9);
  console.log("FACTORY_I02_CONTACT", JSON.stringify(contact));
});

test("factory_R01 and factory_I07 expose the same authored slip binding on playable roads", async () => {
  const factoryR01 = await loadCollision("factory_R01");
  const r01 = factoryR01.groundContact(1139.21, 87.5, -377.25);
  expect(r01).not.toBeNull();
  expect(r01!.surfaceMode).toBe(2);
  expect(r01!.surface).toBe("slip");
  expect(r01!.faceKey).toMatch(/^29:/);

  const factoryI07 = await loadCollision("factory_I07");
  const i07 = factoryI07.groundContact(781.93, 97.31, -197.64);
  expect(i07).not.toBeNull();
  expect(i07!.surfaceMode).toBe(2);
  expect(i07!.surface).toBe("slip");
  expect(i07!.faceKey).toMatch(/^24:/);
  console.log("PLAYABLE_SLIP_CONTACTS", JSON.stringify({ r01, i07 }));
});

test("bcharge stays an event label and ordinary road keeps the mode-0 fallback", async () => {
  const beach = await loadCollision("beach_R03");
  const boost = beach.groundContact(645.41, 24.28, -731.36);
  expect(boost).not.toBeNull();
  expect(boost!.surface).toBe("bcharge");
  expect(boost!.surfaceMode).toBeUndefined();

  const village = await loadCollision("village_R14");
  const plain = village.groundContact(735.6725, 117.3333, -850.2529);
  expect(plain).not.toBeNull();
  expect(plain!.surfaceMode).toBeUndefined();
  console.log("CONTROL_CONTACTS", JSON.stringify({ boost, plain }));
});

test("groundContact preserves groundHeight selection on legacy exports", async () => {
  for (const track of ["village", "factory_R01", "factory_I07"]) {
    const collision = await loadCollision(track);
    const route = JSON.parse(
      readFileSync(join(assets, "tracks", track, "route.json"), "utf8"),
    ) as { points: { p: [number, number, number] }[] };
    let compared = 0;
    for (const point of route.points) {
      const [x, y, z] = point.p;
      const height = collision.groundHeight(x, y, z);
      const contact = collision.groundContact(x, y, z);
      expect(contact?.y ?? null).toBe(height);
      if (height !== null) compared++;
    }
    expect(compared).toBeGreaterThan(100);
    console.log(`GROUND_SELECTION_EQUAL ${track} ${compared}`);
  }
});

test("actual suspension contacts select mode 2 and execute the optional WASM kernel", async () => {
  const collision = await loadCollision("factory_R01");
  const contact = collision.groundContact(1139.21, 87.5, -377.25);
  expect(contact?.surfaceMode).toBe(2);

  const kernel = instantiateKernel();
  setSharedGf3044Kernel(kernel);
  resetGf3044WasmStats();
  try {
    const vehicle = new KartVehicle({
      position: { x: 1139.21, y: contact!.y, z: -377.25 },
      yaw: 0,
      speed: 18,
      tuning: cottonTuning({ gf3044WasmKernel: true }),
      groundHeightAt: (x, z, _progress, height, ceiling) =>
        collision.groundHeight(x, height, z, ceiling),
      groundContactAt: (x, z, _progress, height, ceiling) =>
        collision.groundContact(x, height, z, ceiling),
      surfaceAt: () => ({}),
      surfaceTrace: true,
    });
    stepVehicle(vehicle, 10);
    const trace = vehicle.getSurfaceTrace();
    expect(trace.length).toBe(10);
    expect(trace.every((entry) => entry.mode === 2)).toBe(true);
    expect(trace.every((entry) => entry.modeSource === "wheel-contact")).toBe(true);
    expect(trace.every((entry) => entry.selectedWheel !== null)).toBe(true);
    expect(trace.every((entry) => entry.wasm.executed)).toBe(true);
    expect(trace[0].surfaceLabel).toBe("slip");
    expect(trace[0].faceKey).toMatch(/^29:/);
    expect(trace[0].surfaceRecord?.frontAdd).toBe(-2);
    expect(getGf3044WasmStats().lateral.executedByMode[2]).toBe(10);
    console.log("WHEEL_MODE2_TRACE", JSON.stringify(trace.slice(0, 3)));
  } finally {
    setSharedGf3044Kernel(null);
  }
});

test("mode 1 remains unsupported instead of receiving fabricated row values", () => {
  const kernel = instantiateKernel();
  const adapter = new Gf3044VehicleKernel(kernel);
  expect(adapter.supportsSurface(0)).toBe(true);
  expect(adapter.supportsSurface(1)).toBe(false);
  expect(adapter.supportsSurface(2)).toBe(true);
});

let vite: ViteDevServer;
let url: string;

test.beforeAll(async () => {
  vite = await startIsolatedViteServer("gf3044-surface-runtime", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const address = vite.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Vite did not expose a loopback address");
  expect(address.address).toBe("127.0.0.1");
  expect(address.port).not.toBe(5173);
  url = `http://127.0.0.1:${address.port}/`;
  console.log(`[gf3044-surface-runtime] isolated Vite ${url}`);
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

async function saveShot(
  page: Page,
  testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> },
  name: string,
): Promise<void> {
  const body = await page.screenshot();
  await testInfo.attach(name, { body, contentType: "image/png" });
  const dir = process.env.GF3044_SURFACE_SCREENSHOT_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.png`), body);
  }
}

async function startNormalRace(page: Page, trackId: string): Promise<void> {
  await page.goto(`${url}?gf3044Wasm=1`);
  const start = page.locator('[data-menu-action="start"]');
  await expect(start).toBeEnabled({ timeout: 30_000 });

  await page.locator('[data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill("cotton6");
  await page.locator('[data-kart-id="cotton6"]').click();
  await page.locator('[data-menu-action="apply"]').click();

  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill(trackId);
  await page.locator(`[data-track-id="${trackId}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
  await expect(start).toBeEnabled();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
  await page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    game.vehicle.setSurfaceTrace(true);
    game.vehicle.clearSurfaceTrace();
  });
}

test("normal F5 factory_R01 run hits slip with mode 2 and optional WASM", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await startNormalRace(page, "factory_R01");
  const snapshot = await page.evaluate(() => (window as any).kartGame.snapshot());
  expect(snapshot.track).toBe("factory_R01");
  expect(snapshot.kart).toBe("cotton6");
  // Ordinary start-line ground: no authored surface label, so mode 0 is the
  // unchanged fallback. Keep this as a separate F5 control from the slip face.
  await page.waitForTimeout(500);
  await saveShot(page, testInfo, "factory_R01-f5-start-line");
  const base = await page.evaluate(() => {
    const trace = (window as any).__kartDebug.game.vehicle.getSurfaceTrace();
    const entry = trace.find((row: any) => row.mode === 0 && row.modeSource === "default");
    return entry ? {
      mode: entry.mode,
      modeSource: entry.modeSource,
      surfaceLabel: entry.surfaceLabel ?? null,
      faceKey: entry.faceKey ?? null,
      speedDeltaKmh: entry.speedDeltaKmh,
      time: entry.time,
    } : {
      mode: null,
      modeSource: null,
      count: trace.length,
      modes: trace.slice(0, 10).map((row: any) => row.mode),
    };
  });
  // Let the start banner finish so the contact screenshot shows the road and
  // HUD rather than the fade-in overlay.
  await page.waitForTimeout(1_500);
  // The F5 launch above is the normal entry. This fixture repositioning only
  // skips the 5.7 km drive to the authored face; the mode selection below is
  // still produced by the four real suspension contacts.
  const setup = await page.evaluate(() => {
    const game = (window as any).__kartDebug.game;
    const route = game.world.route;
    let index = 0;
    for (let i = 0; i < route.points.length; i++) {
      if (Math.abs(route.points[i].s - 2933) <
          Math.abs(route.points[index].s - 2933)) index = i;
    }
    const point = route.points[index];
    const y = game.world.collision.groundHeight(point.p[0], point.p[1], point.p[2]);
    const yaw = Math.atan2(point.f[0], point.f[2]);
    game.routeHint = index;
    game.previousProgress = point.s;
    game.lastGroundedRouteIndex = index;
    game.vehicle.resetPose(point.p[0], y, point.p[2], yaw, 18);
    game.vehicle.clearSurfaceTrace();
    return { s: point.s, x: point.p[0], y, z: point.p[2], yaw };
  });
  await page.keyboard.down("ArrowUp");
  await page.waitForFunction(
    () => (window as any).__kartDebug.game.vehicle
      .getSurfaceTrace()
      .some((entry: any) => entry.mode === 2 && entry.wasm.executed),
    null,
    { timeout: 15_000 },
  );
  await saveShot(page, testInfo, "factory_R01-f5-slip-contact");
  await page.keyboard.up("ArrowUp");
  const result = await page.evaluate(() => {
    const trace = (window as any).__kartDebug.game.vehicle.getSurfaceTrace();
    const hit = trace.find((entry: any) => entry.mode === 2)!;
    return {
      hit,
      stats: (window as any).kartGame.gf3044WasmStats(),
      count: trace.length,
      modes: trace.slice(0, 80).map((entry: any) => ({
        t: entry.time,
        mode: entry.mode,
        source: entry.modeSource,
        label: entry.surfaceLabel,
        face: entry.faceKey,
      })),
    };
  });
  console.log("NORMAL_RACE_MODES", JSON.stringify({ setup, base, ...result }));
  expect(result.hit.mode).toBe(2);
  expect(result.hit.modeSource).toBe("wheel-contact");
  expect(result.hit.selectedWheel).not.toBeNull();
  expect(result.hit.surfaceLabel).toBe("slip");
  expect(result.hit.faceKey).toMatch(/^29:/);
  expect(result.hit.wasm.executed).toBe(true);
  expect(result.stats.lateral.executedByMode[2]).toBeGreaterThan(0);
  expect(base.mode).toBe(0);
  expect(base.modeSource).toBe("default");
  expect(errors).toEqual([]);
  console.log("NORMAL_RACE_SURFACE", JSON.stringify({ setup, ...result }));
  await page.close();
});
