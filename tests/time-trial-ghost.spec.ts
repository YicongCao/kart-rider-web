import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import {
  GHOST_SAMPLE_INTERVAL_MS,
  GHOST_STORAGE_KEY_PREFIX,
  GhostRecorder,
  GhostStore,
  continuousCourseDelta,
  ghostStorageKey,
  parseGhostRun,
  type GhostRun,
} from "../src/game/time-trial-ghost";
import { startIsolatedViteServer } from "./support/isolated-vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((path): path is string => !!path && existsSync(path));

test.use({ launchOptions: { executablePath: chrome, args: ["--ignore-gpu-blocklist"] } });

let vite: ViteDevServer;

test.beforeAll(async () => {
  vite = await startIsolatedViteServer("time-trial-ghost", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

const baseUrl = () => vite.resolvedUrls!.local[0];

class MemoryStorage {
  private data = new Map<string, string>();
  limit = Number.POSITIVE_INFINITY;
  denyNewWhenPresent: string | null = null;
  removeCalls: string[] = [];

  get length() {
    return this.data.size;
  }

  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }

  getItem(key: string) {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    if (this.denyNewWhenPresent && key !== this.denyNewWhenPresent &&
        this.data.has(this.denyNewWhenPresent)) {
      const error = new Error("quota could only accept the new key after deletion");
      error.name = "QuotaExceededError";
      throw error;
    }
    const next = new Map(this.data);
    next.set(key, value);
    const chars = [...next.values()].reduce((total, entry) => total + entry.length, 0);
    if (chars > this.limit) {
      const error = new Error("quota exceeded");
      error.name = "QuotaExceededError";
      throw error;
    }
    this.data = next;
  }

  removeItem(key: string) {
    this.removeCalls.push(key);
    this.data.delete(key);
  }

  totalChars() {
    return [...this.data.values()].reduce((total, value) => total + value.length, 0);
  }

  keys() {
    return [...this.data.keys()];
  }

  has(key: string) {
    return this.data.has(key);
  }
}

function storedRun(trackId: string, recordedAt: number, sampleCount = 8): GhostRun {
  const samples: number[] = [];
  for (let index = 0; index < sampleCount; index += 1) {
    const time = index * 1_000;
    samples.push(time, index * 100, 0, 0, 0, 0, index * 100);
  }
  return {
    version: 1,
    trackId,
    kartId: "cotton6",
    characterId: "dao",
    channel: "cn-s7",
    laps: 1,
    totalMs: (sampleCount - 1) * 1_000,
    lapCrossingTimesMs: [(sampleCount - 1) * 1_000],
    intervalMs: 1_000,
    samples,
    recordedAt,
  };
}

function syntheticGhost(
  trackId: string,
  options: {
    totalMs: number;
    laps: number;
    lapCrossingTimesMs?: number[];
    recordedAt?: number;
    kartId?: string;
    characterId?: string;
  },
): GhostRun {
  const route = JSON.parse(readFileSync(
    resolve(process.cwd(), "public/assets/tracks", trackId, "route.json"),
    "utf8",
  )) as {
    length: number;
    points: Array<{ s: number; p: [number, number, number]; f: [number, number, number] }>;
  };
  const samples: number[] = [];
  const times: number[] = [];
  for (let time = 0; time < options.totalMs; time += 250) times.push(time);
  times.push(options.totalMs);
  for (const time of times) {
    const progress = time / options.totalMs;
    const lapDistance = progress * options.laps;
    const along = lapDistance % 1;
    const target = along * route.length;
    let low = 0;
    let high = route.points.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (route.points[middle].s <= target) low = middle;
      else high = middle - 1;
    }
    const point = route.points[low];
    samples.push(
      Math.round(time),
      Math.round(point.p[0] * 100),
      Math.round(point.p[1] * 100),
      Math.round(point.p[2] * 100),
      Math.round(Math.atan2(point.f[0], point.f[2]) * 1_000),
      0,
      Math.round(lapDistance * route.length * 100),
    );
  }
  return {
    version: 1,
    trackId,
    kartId: options.kartId ?? "cotton6",
    characterId: options.characterId ?? "dao",
    channel: "cn-s7",
    laps: options.laps,
    totalMs: options.totalMs,
    lapCrossingTimesMs: options.lapCrossingTimesMs ?? [options.totalMs],
    intervalMs: 250,
    samples,
    recordedAt: options.recordedAt ?? Date.now(),
  };
}

async function installGhost(page: Page, run: GhostRun) {
  const payload = { version: 1, run };
  await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, value);
  }, {
    key: ghostStorageKey(run.trackId),
    value: JSON.stringify(payload),
  });
}

async function waitForPhase(page: Page, phase: string) {
  await page.waitForFunction((expected) =>
    (window as any).kartGame.snapshot().phase === expected, phase);
}

async function openRoom(page: Page) {
  await page.goto(baseUrl(), { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function chooseTrack(page: Page, id: string, touch = false) {
  const open = page.locator('[data-screen="room"] [data-menu-action="tracks"]').first();
  if (touch) await open.tap();
  else await open.click();
  await page.locator("[data-search]").fill(id);
  const row = page.locator(`[data-track-id="${id}"]`);
  if (touch) await row.tap();
  else await row.click();
  const apply = page.locator('[data-menu-action="apply"]');
  if (touch) await apply.tap();
  else await apply.click();
}

async function chooseKart(page: Page, id: string, touch = false) {
  const open = page.locator('[data-screen="room"] [data-menu-action="karts"]').first();
  if (touch) await open.tap();
  else await open.click();
  await page.locator("[data-kart-search]").fill(id);
  const row = page.locator(`[data-kart-id="${id}"]`);
  if (touch) await row.tap();
  else await row.click();
  const apply = page.locator('[data-menu-action="apply"]');
  if (touch) await apply.tap();
  else await apply.click();
}

async function startRace(page: Page, touch = false) {
  const start = page.locator('[data-screen="room"] [data-menu-action="start"]');
  if (touch) await start.tap();
  else await page.keyboard.press("F5");
  await waitForPhase(page, "countdown");
}

async function positionOnLap(page: Page, progress: number, time?: number) {
  await page.evaluate(({ progress, time }) => {
    const { game, world: { route, collision } } = (window as any).__kartDebug;
    const index = route.points.findIndex((point: { s: number }) =>
      point.s >= progress * route.length);
    const { p: [x, height, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, height, z);
    if (y === null) throw new Error(`Missing road at ${progress} on ${route.length} m test route`);
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]));
    if (time !== undefined) game.vehicle.elapsedSeconds = time;
  }, { progress, time });
  await page.waitForFunction((expected) => {
    const { game, world: { route } } = (window as any).__kartDebug;
    return Math.abs(game.previousProgress / route.length - expected) < 0.012;
  }, progress);
}

async function crossLine(page: Page, seconds: number) {
  await positionOnLap(page, 0.48);
  await positionOnLap(page, 0.96);
  await positionOnLap(page, 0.02, seconds);
}

async function setRaceTime(page: Page, seconds: number) {
  await page.evaluate((value) => {
    (window as any).__kartDebug.game.vehicle.elapsedSeconds = value;
  }, seconds);
  await page.waitForFunction((value) =>
    (window as any).kartGame.snapshot().time >= value - 0.25, seconds);
}

async function snapshot(page: Page) {
  return page.evaluate(() => (window as any).kartGame.snapshot());
}

async function savedRun(page: Page, trackId: string): Promise<GhostRun | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  }, ghostStorageKey(trackId)).then((stored) => stored ? parseGhostRun(stored.run) : null);
}

async function saveShot(
  page: Page,
  testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> },
  name: string,
) {
  const body = await page.screenshot();
  await testInfo.attach(name, { body, contentType: "image/png" });
  const directory = process.env.GHOST_ARTIFACT_DIR;
  if (directory) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, `${name}.png`), body);
  }
}

async function waitForRoom(page: Page) {
  await page.locator("[data-finish-times]").waitFor({ state: "visible", timeout: 30_000 });
  await page.keyboard.press("F5");
  await page.locator('[data-screen="room"]').waitFor({ state: "visible", timeout: 30_000 });
}

async function standingsHud(page: Page) {
  return page.evaluate(() => {
    const place = document.querySelector<HTMLElement>(".race-place");
    const driverBadge = document.querySelector<HTMLElement>(".race-driver i");
    const totalBadge = place?.querySelector<HTMLElement>("i") ?? null;
    const style = (element: HTMLElement | null, pseudo?: string) =>
      element ? getComputedStyle(element, pseudo) : null;
    const placeBefore = style(place, "::before");
    const driverBefore = style(driverBadge, "::before");
    const total = style(totalBadge);
    return {
      position: Number(place?.dataset.standingPosition ?? NaN),
      total: Number(place?.dataset.standingTotal ?? NaN),
      aria: place?.getAttribute("aria-label") ?? "",
      bigPositionX: placeBefore?.backgroundPositionX ?? "",
      smallPositionX: driverBefore?.backgroundPositionX ?? "",
      totalPositionX: total?.backgroundPositionX ?? "",
    };
  });
}

async function expectStandingsHud(
  page: Page,
  testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> },
  position: number,
  shot: string,
) {
  await expect(page.locator(".race-place"))
    .toHaveAttribute("data-standing-position", String(position));
  await expect(page.locator(".race-place")).toHaveAttribute("data-standing-total", "2");
  await expect(page.locator(".race-place"))
    .toHaveAttribute("aria-label", `第 ${position} 名，共 2 位车手`);
  const hud = await standingsHud(page);
  expect(hud.position).toBe(position);
  expect(hud.total).toBe(2);
  expect(hud.bigPositionX).not.toBe("");
  expect(hud.smallPositionX).not.toBe("");
  expect(hud.totalPositionX).not.toBe("");
  await saveShot(page, testInfo, shot);
  return hud;
}

async function runStandingsSequence(
  page: Page,
  testInfo: { attach: (name: string, options: { body: Buffer; contentType: string }) => Promise<void> },
  era: "early" | "late",
) {
  const shots = era === "early"
    ? ["05-early-1of2", "06-early-2of2", "07-early-1of2-again"]
    : ["08-late-1of2", "09-late-2of2", "10-late-1of2-again"];
  await installGhost(page, syntheticGhost("village_R03", { totalMs: 60_000, laps: 1 }));
  await openRoom(page);
  if (era === "late") {
    await page.locator('[data-room-hud-era="late"]').click();
    await expect(page.locator('[data-room-hud-era="late"]')).toHaveAttribute("aria-pressed", "true");
  }
  await chooseTrack(page, "village_R03");
  await startRace(page);
  await expect(page.locator(".race-place")).toHaveAttribute("data-standing-total", "2");
  await waitForPhase(page, "racing");

  await positionOnLap(page, 0.3, 10);
  await expect.poll(async () => (await snapshot(page)).standingPosition).toBe(1);
  const first = await expectStandingsHud(page, testInfo, 1, shots[0]);

  await setRaceTime(page, 30);
  await expect.poll(async () => (await snapshot(page)).standingPosition).toBe(2);
  const second = await expectStandingsHud(page, testInfo, 2, shots[1]);
  expect(second.bigPositionX).not.toBe(first.bigPositionX);
  expect(second.smallPositionX).not.toBe(first.smallPositionX);
  const firstBigX = Number.parseFloat(first.bigPositionX);
  const firstSmallX = Number.parseFloat(first.smallPositionX);
  expect(firstBigX).toBeLessThan(0);
  expect(firstSmallX).toBeLessThan(0);
  expect(Number.parseFloat(second.bigPositionX)).toBeCloseTo(firstBigX * 2, 1);
  expect(Number.parseFloat(second.smallPositionX)).toBeCloseTo(firstSmallX * 2, 1);

  await positionOnLap(page, 0.7, 30);
  await expect.poll(async () => (await snapshot(page)).standingPosition).toBe(1);
  const third = await expectStandingsHud(page, testInfo, 1, shots[2]);
  expect(third.bigPositionX).toBe(first.bigPositionX);
  expect(third.smallPositionX).toBe(first.smallPositionX);

  // The total-count badge is independent of the player's live position.
  expect(second.totalPositionX).toBe(first.totalPositionX);
  expect(third.totalPositionX).toBe(first.totalPositionX);

  await page.keyboard.press("Escape");
  await waitForPhase(page, "paused");
  await page.locator('[data-modal-action="quit"]').click();
  await expect(page.locator('[data-screen="room"]')).toBeVisible();
}

test("GhostStore writes per-track entries, sees newer same-origin runs, and keeps old ghosts when a save cannot fit", () => {
  const storage = new MemoryStorage();
  const pageA = new GhostStore(storage);
  const pageB = new GhostStore(storage);
  const runA = storedRun("track-a", 1_000, 3);
  const runB = storedRun("track-b", 2_000, 3);
  expect(pageA.save(runA)).toBe("persisted");
  expect(pageB.save(runB)).toBe("persisted");
  expect(storage.keys().sort()).toEqual([
    ghostStorageKey("track-a"),
    ghostStorageKey("track-b"),
  ].sort());

  expect(pageA.get("track-b")?.recordedAt).toBe(2_000);
  const refreshed = new GhostStore(storage);
  expect(refreshed.get("track-a")?.trackId).toBe("track-a");
  expect(refreshed.get("track-b")?.trackId).toBe("track-b");

  const newerA = storedRun("track-a", 9_000, 3);
  expect(pageB.save(newerA)).toBe("persisted");
  expect(pageA.get("track-a")?.recordedAt).toBe(9_000);

  // Browser capacity, not an artificial total-count or total-char threshold,
  // decides when a track is dropped.
  for (let index = 0; index < 70; index += 1) {
    expect(pageA.save(storedRun(`track-${index}`, 100 + index, 3))).toBe("persisted");
  }
  expect(storage.keys().filter((key) => key.startsWith(GHOST_STORAGE_KEY_PREFIX))).toHaveLength(72);

  // Quota pressure first shrinks the newly finished run and keeps older tracks.
  const quotaStorage = new MemoryStorage();
  const quotaStore = new GhostStore(quotaStorage);
  const kept = storedRun("quota-kept", 1, 2);
  expect(quotaStore.save(kept)).toBe("persisted");
  quotaStorage.limit = quotaStorage.totalChars() + 4_000;
  const downsampleable = storedRun("quota-new", 2, 400);
  expect(quotaStore.save(downsampleable)).toBe("persisted");
  expect(quotaStorage.getItem(ghostStorageKey("quota-kept"))).not.toBeNull();
  expect(quotaStorage.getItem(ghostStorageKey("quota-new"))).not.toBeNull();
});

test("a quota failure never deletes another track and keeps the new run only in memory", () => {
  const storage = new MemoryStorage();
  const store = new GhostStore(storage);
  const kept = storedRun("survivor", 1, 2);
  expect(store.save(kept)).toBe("persisted");
  const keptKey = ghostStorageKey("survivor");
  const keptRaw = storage.getItem(keptKey);
  storage.denyNewWhenPresent = keptKey;

  const impossible = storedRun("too-large", 2, 16);
  expect(store.save(impossible)).toBe("memory");
  expect(storage.removeCalls).toEqual([]);
  expect(storage.getItem(keptKey)).toBe(keptRaw);
  expect(storage.getItem(ghostStorageKey("too-large"))).toBeNull();
  expect(store.get("survivor")).toMatchObject({ trackId: "survivor" });
  expect(store.get("too-large")).toMatchObject({ trackId: "too-large" });

  const refreshed = new GhostStore(storage);
  expect(refreshed.get("survivor")).toMatchObject({ trackId: "survivor" });
  expect(refreshed.get("too-large")).toBeNull();
});

test("GhostRecorder stores cumulative crossings and accepts a faster second lap", () => {
  const recorder = new GhostRecorder({
    trackId: "lap-track",
    kartId: "cotton6",
    characterId: "dao",
    channel: "cn-s7",
    laps: 2,
  }, GHOST_SAMPLE_INTERVAL_MS);
  recorder.sample(0, 0, 0, 0, 0, 0, true);
  recorder.sample(20_000, 1_000, 0, 0, 0, 1_000, true);
  const run = recorder.build(70_000, [40_000, 70_000], {
    x: 2_000,
    y: 0,
    z: 0,
    yaw: 0,
    distance: 2_000,
  });
  expect(run).not.toBeNull();
  expect(parseGhostRun(run)).not.toBeNull();
  expect(run!.lapCrossingTimesMs).toEqual([40_000, 70_000]);
  expect(run!.lapCrossingTimesMs[1] - run!.lapCrossingTimesMs[0]).toBe(30_000);
});

test("continuous progress subtracts a reverse start crossing and never adds a phantom lap", () => {
  const length = 1_000;
  expect(continuousCourseDelta(0, length * 0.96, length)).toBeCloseTo(-40, 6);
  expect(continuousCourseDelta(length * 0.96, length * 0.02, length)).toBeCloseTo(60, 6);
  let distance = 0;
  let previous = 0;
  for (const next of [0.96, 0.02, 0.96, 0.02]) {
    distance += continuousCourseDelta(previous * length, next * length, length);
    previous = next;
  }
  expect(distance).toBeGreaterThanOrEqual(0);
  expect(distance).toBeLessThan(length);
});

test("formal first run is 1/1, persists, replays a semi-transparent ghost, and never collides with it", async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(20_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await openRoom(page);
    await chooseTrack(page, "village_R03");
    await chooseKart(page, "cotton6");
    const ghostRow = page.locator(".practice-ghost");
    await expect(ghostRow).toHaveAttribute("data-ghost-state", "none");
    await expect(ghostRow).toContainText("无纪录");

    await startRace(page);
    await expect(page.locator(".race-place")).toHaveAttribute("data-standing-position", "1");
    await expect(page.locator(".race-place")).toHaveAttribute("data-standing-total", "1");
    await waitForPhase(page, "racing");
    const firstIdentity = await snapshot(page);
    expect(firstIdentity).toMatchObject({
      track: "village_R03",
      kart: "cotton6",
      standingPosition: 1,
      standingTotal: 1,
      ghostVisible: false,
    });
    const playerSides = await page.evaluate(() => {
      const sides: number[] = [];
      (window as any).__kartDebug.kartView.root.traverse((object: any) => {
        if (!object.material) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) sides.push(material.side);
      });
      return sides.sort((a: number, b: number) => a - b);
    });

    await crossLine(page, 37);
    await waitForPhase(page, "finished");
    const firstFinish = await snapshot(page);
    expect(firstFinish).toMatchObject({
      lap: 1,
      totalLaps: 1,
      standingPosition: 1,
      standingTotal: 1,
      ghostPersisted: true,
    });
    const firstRun = await savedRun(page, "village_R03");
    expect(firstRun).not.toBeNull();
    expect(firstRun).toMatchObject({
      trackId: "village_R03",
      kartId: "cotton6",
      characterId: firstIdentity.characterId,
      laps: 1,
    });
    expect(firstRun!.totalMs).toBeGreaterThanOrEqual(37_000);
    expect(firstRun!.totalMs).toBeLessThan(37_500);
    expect(firstRun!.lapCrossingTimesMs).toHaveLength(1);
    await saveShot(page, testInfo, "01-first-finish-1of1");

    await waitForRoom(page);
    await expect(ghostRow).toHaveAttribute("data-ghost-state", "available");
    await expect(ghostRow).toContainText("可用");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
    await expect(ghostRow).toHaveAttribute("data-ghost-state", "available");
    await chooseKart(page, "shefferV1");
    await startRace(page);
    await expect(page.locator(".race-place")).toHaveAttribute("data-standing-total", "2");
    await waitForPhase(page, "racing");
    await expect.poll(async () => (await snapshot(page)).standingPosition).toBe(2);
    const replay = await snapshot(page);
    expect(replay).toMatchObject({
      kart: "shefferV1",
      ghostKartId: "cotton6",
      ghostLoadedKartId: "cotton6",
      ghostCharacterId: firstIdentity.characterId,
      ghostTotalMs: firstRun!.totalMs,
      ghostVisible: true,
      ghostPersisted: true,
      standingTotal: 2,
    });
    const ghostCharacter = await page.evaluate(() =>
      (window as any).__kartDebug.ghostView.rigInfo?.characterId ?? null);
    expect(ghostCharacter).toBe(firstIdentity.characterId);

    const ghostMaterials = await page.evaluate(() => {
      const materials: Array<{
        side: number;
        opacity: number;
        transparent: boolean;
        depthWrite: boolean;
        ghost: boolean;
      }> = [];
      (window as any).__kartDebug.ghostView.root.traverse((object: any) => {
        if (!object.material) return;
        const list = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of list) {
          materials.push({
            side: material.side,
            opacity: material.opacity,
            transparent: material.transparent,
            depthWrite: material.depthWrite,
            ghost: material.userData?.ghost === true,
          });
        }
      });
      return materials;
    });
    expect(ghostMaterials.length).toBeGreaterThan(0);
    expect(ghostMaterials.some((material) => material.opacity > 0)).toBe(true);
    for (const material of ghostMaterials) {
      expect(material.transparent).toBe(true);
      expect(material.opacity).toBeLessThanOrEqual(0.42 + 1e-6);
      expect(material.opacity).toBeGreaterThanOrEqual(0);
      expect(material.depthWrite).toBe(false);
      expect(material.ghost).toBe(true);
    }
    expect(ghostMaterials.map((material) => material.side).sort((a, b) => a - b))
      .toEqual(playerSides);

    const ghostOutlineState = await page.evaluate(() => {
      const outlines: Array<{
        opacity: number;
        transparent: boolean;
        depthWrite: boolean;
        color: number;
      }> = [];
      const ghostView = (window as any).__kartDebug.ghostView;
      ghostView.root.traverse((object: any) => {
        if (!object.userData?.outline) return;
        const list = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of list) {
          outlines.push({
            opacity: material.opacity,
            transparent: material.transparent,
            depthWrite: material.depthWrite,
            color: material.color?.getHex?.() ?? -1,
          });
        }
      });
      return {
        outlineCount: ghostView.rigInfo?.outlineCount ?? 0,
        outlines,
      };
    });
    expect(ghostOutlineState.outlineCount).toBeGreaterThan(0);
    expect(ghostOutlineState.outlines.length).toBeGreaterThan(0);
    for (const outline of ghostOutlineState.outlines) {
      expect(outline.transparent).toBe(true);
      expect(outline.opacity).toBeLessThanOrEqual(0.42 + 1e-6);
      expect(outline.depthWrite).toBe(false);
      expect(outline.color).toBe(0x000000);
    }

    await page.evaluate(() => {
      const audio = (window as any).__kartDebug.game.audio;
      const original = audio.sfx.bind(audio);
      (window as any).__ghostSfx = [];
      audio.sfx = (name: string) => {
        (window as any).__ghostSfx.push(name);
        return original(name);
      };
    });
    const collisionBefore = await page.evaluate(() =>
      (window as any).__kartDebug.game.vehicle.state.collisionCount);
    const overlap = await page.evaluate(() => {
      const { game, world: { collision }, ghostView } = (window as any).__kartDebug;
      const ghost = ghostView.root.position;
      const y = collision.groundHeight(ghost.x, ghost.y, ghost.z) ?? ghost.y;
      game.vehicle.resetPose(ghost.x, y, ghost.z, game.vehicle.state.yaw);
      return { x: ghost.x, y, z: ghost.z };
    });
    await page.waitForTimeout(600);
    const overlapAfter = await snapshot(page);
    expect(Math.hypot(overlapAfter.x - overlap.x, overlapAfter.z - overlap.z)).toBeLessThan(8);
    expect(await page.evaluate(() =>
      (window as any).__kartDebug.game.vehicle.state.collisionCount)).toBe(collisionBefore);
    expect(overlapAfter.speedKmh).toBeLessThan(2);
    const ghostSfx: string[] = await page.evaluate(() => (window as any).__ghostSfx);
    expect(ghostSfx.filter((name) => /collide|crash|finish/.test(name))).toEqual([]);
    await saveShot(page, testInfo, "02-ghost-overlap-no-collision");
    await page.evaluate(() => {
      (window as any).__kartDebug.kartView.setVisible(false);
    });
    await page.waitForTimeout(150);
    await saveShot(page, testInfo, "02b-ghost-overlap-player-hidden");
    await page.evaluate(() => {
      (window as any).__kartDebug.kartView.setVisible(true);
    });

    await positionOnLap(page, 0.1, 10);
    await crossLine(page, 10);
    await waitForPhase(page, "finished");
    const overtook = await snapshot(page);
    expect(overtook).toMatchObject({
      lap: 1,
      standingPosition: 1,
      standingTotal: 2,
    });
    const secondRun = await savedRun(page, "village_R03");
    expect(secondRun!.totalMs).toBeGreaterThanOrEqual(10_000);
    expect(secondRun!.totalMs).toBeLessThan(10_500);
    await waitForRoom(page);

    const rawBeforeAbort = await page.evaluate((key) => localStorage.getItem(key),
      ghostStorageKey("village_R03"));
    await startRace(page);
    await waitForPhase(page, "racing");
    await positionOnLap(page, 0.2, 2);
    await page.keyboard.press("Escape");
    await waitForPhase(page, "paused");
    await page.locator('[data-modal-action="restart"]').click();
    await waitForPhase(page, "countdown");
    await waitForPhase(page, "racing");
    await page.keyboard.press("Escape");
    await waitForPhase(page, "paused");
    await page.locator('[data-modal-action="quit"]').click();
    await expect(page.locator('[data-screen="room"]')).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key),
      ghostStorageKey("village_R03"))).toBe(rawBeforeAbort);
    await expect(ghostRow).toHaveAttribute("data-ghost-state", "available");

    await chooseTrack(page, "village_I04");
    await expect(ghostRow).toHaveAttribute("data-ghost-state", "none");
    await expect(ghostRow).toContainText("无纪录");
    await startRace(page);
    await expect(page.locator(".race-place")).toHaveAttribute("data-standing-total", "1");
    const isolated = await snapshot(page);
    expect(isolated).toMatchObject({ track: "village_I04", standingTotal: 1, ghostVisible: false });
    await waitForPhase(page, "racing");
    await page.keyboard.press("Escape");
    await waitForPhase(page, "paused");
    await page.locator('[data-modal-action="quit"]').click();
    expect(pageErrors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("a reverse start crossing stays second, the forward re-cross adds no lap, and the finish uses race time", async ({ browser }) => {
  test.setTimeout(240_000);
  const slowGhost = syntheticGhost("village_R03", {
    totalMs: 60_000,
    laps: 1,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(20_000);
  try {
    await installGhost(page, slowGhost);
    await openRoom(page);
    await chooseTrack(page, "village_R03");
    await startRace(page);
    await waitForPhase(page, "racing");
    await setRaceTime(page, 10);
    await expect.poll(async () => (await snapshot(page)).standingPosition).toBe(2);
    expect(await snapshot(page)).toMatchObject({
      lap: 0,
      courseDistance: 0,
      standingPosition: 2,
      standingTotal: 2,
    });

    await positionOnLap(page, 0.96, 10.1);
    const reversed = await snapshot(page);
    expect(reversed).toMatchObject({ lap: 0, standingPosition: 2, standingTotal: 2 });
    expect(reversed.courseDistance).toBeLessThan(0);

    await positionOnLap(page, 0.02, 10.2);
    const recrossed = await snapshot(page);
    expect(recrossed).toMatchObject({ lap: 0, standingPosition: 2, standingTotal: 2 });
    expect(recrossed.courseDistance).toBeGreaterThan(reversed.courseDistance);
    const routeLength = await page.evaluate(() =>
      (window as any).__kartDebug.world.route.length);
    expect(recrossed.courseDistance).toBeLessThan(routeLength * 0.05);
    expect(await page.locator("[data-lap]").textContent()).toBe("1");

    await positionOnLap(page, 0.3, 10.3);
    await expect.poll(async () => (await snapshot(page)).standingPosition).toBe(1);
    expect((await snapshot(page)).lap).toBe(0);
    await crossLine(page, 30);
    await waitForPhase(page, "finished");
    expect(await snapshot(page)).toMatchObject({
      lap: 1,
      standingPosition: 1,
      standingTotal: 2,
    });
  } finally {
    await page.close();
  }

  const fastGhost = syntheticGhost("village_R03", {
    totalMs: 20_000,
    laps: 1,
  });
  const second = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  second.setDefaultTimeout(20_000);
  try {
    await installGhost(second, fastGhost);
    await openRoom(second);
    await chooseTrack(second, "village_R03");
    await startRace(second);
    await waitForPhase(second, "racing");
    await setRaceTime(second, 25);
    await crossLine(second, 25);
    await waitForPhase(second, "finished");
    expect(await snapshot(second)).toMatchObject({
      lap: 1,
      standingPosition: 2,
      standingTotal: 2,
    });
  } finally {
    await second.close();
  }
});

test("early HUD updates the big badge and the driver-slot rank through 1/2, 2/2, and back to 1/2", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(20_000);
  try {
    await runStandingsSequence(page, testInfo, "early");
    expect(await page.locator(".race-hud").getAttribute("data-hud-era")).toBeNull();
  } finally {
    await page.close();
  }
});

test("late HUD updates the big badge and the driver-slot rank through 1/2, 2/2, and back to 1/2", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(20_000);
  try {
    await runStandingsSequence(page, testInfo, "late");
    await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "late");
  } finally {
    await page.close();
  }
});

test("landscape 844x390 touch starts, races against a ghost, and saves a faster second lap", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const ghost = syntheticGhost("village", {
    totalMs: 60_000,
    laps: 2,
    lapCrossingTimesMs: [30_000, 60_000],
  });
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(20_000);
  try {
    await installGhost(page, ghost);
    await openRoom(page);
    await chooseTrack(page, "village", true);
    const ghostRow = page.locator(".practice-ghost");
    await expect(ghostRow).toHaveAttribute("data-ghost-state", "available");
    await expect(ghostRow).toContainText("可用");
    await startRace(page, true);
    await expect(page.locator(".race-place")).toHaveAttribute("data-standing-total", "2");
    await waitForPhase(page, "racing");
    await expect.poll(async () => (await snapshot(page)).ghostVisible).toBe(true);
    const hudBox = await page.locator(".race-standing").boundingBox();
    expect(hudBox).not.toBeNull();
    expect(hudBox!.x).toBeGreaterThanOrEqual(0);
    expect(hudBox!.y).toBeGreaterThanOrEqual(0);
    expect(hudBox!.x + hudBox!.width).toBeLessThanOrEqual(844);
    expect(hudBox!.y + hudBox!.height).toBeLessThanOrEqual(390);
    await saveShot(page, testInfo, "03-mobile-landscape-ghost");

    await crossLine(page, 40);
    await crossLine(page, 70);
    await waitForPhase(page, "finished");
    const run = await savedRun(page, "village");
    expect(run).not.toBeNull();
    expect(run).toMatchObject({
      trackId: "village",
      laps: 2,
    });
    expect(run!.lapCrossingTimesMs).toHaveLength(2);
    expect(run!.lapCrossingTimesMs[0]).toBeGreaterThanOrEqual(40_000);
    expect(run!.lapCrossingTimesMs[0]).toBeLessThan(40_200);
    expect(run!.lapCrossingTimesMs[1]).toBeGreaterThanOrEqual(70_000);
    expect(run!.lapCrossingTimesMs[1]).toBeLessThan(70_200);
    const firstLap = run!.lapCrossingTimesMs[0];
    const secondLap = run!.lapCrossingTimesMs[1] - run!.lapCrossingTimesMs[0];
    expect(secondLap).toBeLessThan(firstLap);
    expect(await snapshot(page)).toMatchObject({
      lap: 2,
      totalLaps: 2,
      standingPosition: 2,
      standingTotal: 2,
    });
    await saveShot(page, testInfo, "04-mobile-finished-2of2");
  } finally {
    await page.close();
  }
});

test("two same-origin pages save different tracks without erasing each other", async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({
    viewport: { width: 960, height: 600 },
    reducedMotion: "reduce",
  });
  const first = await context.newPage();
  const second = await context.newPage();
  first.setDefaultTimeout(20_000);
  second.setDefaultTimeout(20_000);
  try {
    await openRoom(first);
    await chooseTrack(first, "village_R03");
    await startRace(first);
    await waitForPhase(first, "racing");
    await crossLine(first, 21);
    await waitForPhase(first, "finished");
    expect(await savedRun(first, "village_R03")).toMatchObject({ trackId: "village_R03" });
    await first.goto("about:blank");

    await openRoom(second);
    await chooseTrack(second, "factory_R01");
    await startRace(second);
    await waitForPhase(second, "racing");
    await crossLine(second, 23);
    await waitForPhase(second, "finished");
    expect(await savedRun(second, "factory_R01")).toMatchObject({ trackId: "factory_R01" });

    const keys = await second.evaluate((prefix) =>
      Object.keys(localStorage).filter((key) => key.startsWith(prefix)).sort(),
    GHOST_STORAGE_KEY_PREFIX);
    expect(keys).toContain(ghostStorageKey("village_R03"));
    expect(keys).toContain(ghostStorageKey("factory_R01"));
    expect(await savedRun(second, "village_R03")).toMatchObject({ trackId: "village_R03" });

    await first.goto(baseUrl(), { waitUntil: "domcontentloaded" });
    await expect(first.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
    await expect(first.locator(".practice-ghost")).toHaveAttribute("data-ghost-state", "available");
    await second.reload({ waitUntil: "domcontentloaded" });
    await expect(second.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
    await expect(second.locator(".practice-ghost")).toHaveAttribute("data-ghost-state", "available");

    await chooseTrack(first, "factory_R01");
    await expect(first.locator(".practice-ghost")).toHaveAttribute("data-ghost-state", "available");
    await chooseTrack(second, "village_R03");
    await expect(second.locator(".practice-ghost")).toHaveAttribute("data-ghost-state", "available");
  } finally {
    await context.close();
  }
});
