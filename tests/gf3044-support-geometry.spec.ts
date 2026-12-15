import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";
import {
  GF3044_SUPPORT_GEOMETRY,
  GF3044_SUPPORT_GEOMETRY_STATS,
} from "../src/game/gf3044-support-geometry";
import { ORIGINAL_SUPPORT_DIMENSIONS } from "../src/game/contact-force";
import { resolveKartTuning } from "../src/game/kart-tuning";
import { KartVehicle } from "../src/game/vehicle";
import type { KartMeta } from "../src/types";

const ROOT = process.cwd();
const KARTS_ROOT = path.join(ROOT, "public/assets/karts");
const VITE_PORT = 4371;

function loadKartMeta(kartId: string): KartMeta {
  return JSON.parse(
    readFileSync(path.join(KARTS_ROOT, kartId, "kart_meta.json"), "utf8"),
  ) as KartMeta;
}

function targetDimensions(kartId: string) {
  const tuning = resolveKartTuning("cn-s7", kartId, loadKartMeta(kartId)).tuning;
  expect(tuning.supportDimensions, `${kartId} must have sourced dimensions`).toBeTruthy();
  return tuning.supportDimensions!;
}

test("GF3044 support geometry inventory covers sourced selectable karts and keeps missing evidence on fallback", () => {
  const catalog = JSON.parse(
    readFileSync(path.join(KARTS_ROOT, "index.json"), "utf8"),
  ) as { karts: Array<{ id: string; status: string }> };
  const selectable = catalog.karts.filter((kart) => kart.status === "exported");
  const missing = catalog.karts.filter((kart) => kart.status === "missing_model");

  expect(GF3044_SUPPORT_GEOMETRY_STATS).toEqual({
    catalog: 1545,
    selectable: 1424,
    selectableExtracted: 1424,
    extracted: 1456,
    assetsOnlyExtracted: 32,
    missingModel: 89,
    parseErrors: 0,
    invalidBounds: 0,
    widthClamped: 282,
    runtimeEntries: 1299,
    selectableFallback: 125,
  });
  expect(selectable).toHaveLength(1424);
  expect(selectable.filter((kart) => GF3044_SUPPORT_GEOMETRY[kart.id])).toHaveLength(1299);
  expect(selectable.filter((kart) => !GF3044_SUPPORT_GEOMETRY[kart.id])).toHaveLength(125);
  expect(missing).toHaveLength(89);
  expect(missing.every((kart) => GF3044_SUPPORT_GEOMETRY[kart.id] === undefined)).toBe(true);
  expect(Object.keys(GF3044_SUPPORT_GEOMETRY)).toHaveLength(1299);

  expect(targetDimensions("cotton1")).toEqual({
    halfWidth: 0.8075599670410156,
    halfLength: 0.8544110059738159,
  });
  expect(targetDimensions("cotton6")).toEqual({
    halfWidth: 0.8389550447463989,
    halfLength: 1.1673752069473267,
  });
  expect(targetDimensions("panda2")).toEqual({
    halfWidth: 0.7774195075035095,
    halfLength: 0.9777606725692749,
  });
  expect(targetDimensions("shefferV1")).toEqual({
    halfWidth: 0.7625786066055298,
    halfLength: 1.0661582946777344,
  });

  // addModelFolder models inherit their source model's rootBounds.
  expect(GF3044_SUPPORT_GEOMETRY.plasma13).toEqual(GF3044_SUPPORT_GEOMETRY.plasma12);
  // 282 models exceed the native 0.98 m lateral cap.
  expect(GF3044_SUPPORT_GEOMETRY.nordic1.halfWidth).toBe(0.9800000190734863);
  expect(GF3044_SUPPORT_GEOMETRY.disorder2.halfWidth).toBe(0.9800000190734863);

  expect(
    resolveKartTuning("cn-s7", "redFoot_R", null).tuning.supportDimensions,
  ).toBeUndefined();
  expect(
    new KartVehicle({ tuning: resolveKartTuning("cn-s7", "redFoot_R", null).tuning })
      .tuning.supportDimensions,
  ).toBeUndefined();
  expect(ORIGINAL_SUPPORT_DIMENSIONS).toEqual({
    halfWidth: 0.7667911648750305,
    halfLength: 0.8172281980514526,
  });
});

test("P3563-only channel keeps the shared support fallback even for a sourced GF3044 kart", () => {
  const kr = resolveKartTuning("kr-retro-l3", "cotton6", loadKartMeta("cotton6"));
  expect(kr.tuning.supportDimensions).toBeUndefined();
  const vehicle = new KartVehicle({ tuning: kr.tuning });
  expect(vehicle.tuning.supportDimensions).toBeUndefined();
});

test("P3563-only selectable kart keeps the shared support fallback on the GF3044 channel", () => {
  expect(GF3044_SUPPORT_GEOMETRY.sledgeXUN).toBeUndefined();
  const kr = resolveKartTuning("cn-s7", "sledgeXUN", loadKartMeta("sledgeXUN"));
  expect(kr.tuning.supportDimensions).toBeUndefined();
  expect(ORIGINAL_SUPPORT_DIMENSIONS).toEqual({
    halfWidth: 0.7667911648750305,
    halfLength: 0.8172281980514526,
  });
});

test("native x86 rootBounds oracle is bit-exact for every state", () => {
  const base = path.join(ROOT, "experiments/gf3044-support/native-oracle");
  const summary = JSON.parse(
    readFileSync(path.join(base, "compare-summary.json"), "utf8"),
  ) as {
    states: number;
    compared: number;
    widthBitExact: number;
    lengthBitExact: number;
    failures: unknown[];
  };
  expect(summary).toEqual({
    states: 408,
    compared: 408,
    widthBitExact: 408,
    lengthBitExact: 408,
    failures: [],
  });
});

test("inventory separates GF3044 byte-identical models from P3563-only and missing evidence", () => {
  const summary = JSON.parse(
    readFileSync(
      path.join(ROOT, "docs/gf3044-support-geometry.json"),
      "utf8",
    ),
  ) as {
    stats: Record<string, number>;
    source: {
      reference: {
        packs: Record<string, { sha256: string; size: number }>;
      };
    };
    targets: Record<
      string,
      {
        sourceEvidence: string;
        referenceMatch: string;
        referenceModelSha256: string;
        modelSha256: string;
      }
    >;
  };

  expect(summary.stats).toMatchObject({
    selectable: 1424,
    selectableExtracted: 1424,
    selectableGf3044ByteIdentical: 1299,
    selectableP3563Only: 125,
    selectableModelHashDiffers: 0,
    missingModelWithReference: 84,
  });
  expect(summary.source.reference.packs["kart_00000.rho5"].sha256).toBe(
    "35736c4cf38c9c5d6900fe0a528d5f3675e0739adaaac2f952c61fe256049044",
  );
  for (const kartId of ["cotton1", "cotton6", "panda2", "shefferV1"]) {
    expect(summary.targets[kartId].sourceEvidence, kartId).toBe(
      "gf3044-byte-identical",
    );
    expect(summary.targets[kartId].referenceMatch, kartId).toBe(
      "byte-identical",
    );
    expect(summary.targets[kartId].referenceModelSha256, kartId).toBe(
      summary.targets[kartId].modelSha256,
    );
  }
});

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((value): value is string => !!value && existsSync(value));
}

function action(page: Page, name: string) {
  return page.locator(`[data-menu-action="${name}"]`);
}

async function openRoom(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function selectTrack(page: Page, trackId: string) {
  await action(page, "tracks").click();
  const picker = page.getByRole("dialog", { name: "选择赛道" });
  await picker.getByRole("searchbox").fill(trackId.toUpperCase());
  const card = picker.locator(`[data-track-id=${trackId}]`);
  await expect(card).toBeVisible();
  await card.click();
  await picker.getByRole("button", { name: "确认" }).click();
  await expect.poll(
    () => page.evaluate(() => localStorage.getItem("kart-rider-remake.menu-track.v1")),
  ).toBe(trackId);
}

async function selectKart(page: Page, kartId: string) {
  await action(page, "karts").click();
  const dialog = page.getByRole("dialog", { name: "我的物品" });
  await dialog.getByRole("searchbox", { name: "搜索车辆" }).fill(kartId);
  const card = dialog.locator(`[data-kart-id=${kartId}]`);
  await expect(card).toBeVisible();
  await card.click();
  await dialog.getByRole("button", { name: "确定" }).click();
}

async function waitForRacing(page: Page) {
  await page.waitForFunction(
    () => (window as any).kartGame?.snapshot().phase === "racing",
    null,
    { timeout: 20_000 },
  );
}

async function captureSupport(page: Page) {
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(500);
  await page.keyboard.up("ArrowUp");
  await page.waitForTimeout(100);
  return page.evaluate(() => {
    const debug = (window as any).__kartDebug;
    const game = debug.game;
    const snapshot = (window as any).kartGame.snapshot();
    return {
      kart: snapshot.kart,
      track: snapshot.track,
      phase: snapshot.phase,
      speedKmh: snapshot.speedKmh,
      grounded: snapshot.suspension?.grounded ?? null,
      tuning: snapshot.tuning?.supportDimensions ?? null,
      probes: game.vehicle.supportProbes(),
    };
  });
}

test.describe("GF3044 room kart changes expose per-kart four-wheel support samples", () => {
  test.describe.configure({ mode: "serial" });
  let vite: ViteDevServer;
  let url = "";

  test.beforeAll(async () => {
    vite = await createServer({
      logLevel: "silent",
      optimizeDeps: { noDiscovery: true, include: [] },
      cacheDir: path.join(tmpdir(), "kart-rider-web-b05-vite-test-cache"),
      server: { host: "127.0.0.1", port: VITE_PORT, strictPort: true, hmr: false, watch: null },
    });
    await vite.listen();
    const address = vite.httpServer?.address();
    expect(address).toMatchObject({ address: "127.0.0.1", port: VITE_PORT });
    url = vite.resolvedUrls!.local[0];
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    await vite?.close();
  });

  test("cotton1 and shefferV1 sample different half extents after menu selection and F5", async ({}, testInfo) => {
    test.setTimeout(120_000);
    const browser: Browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await openRoom(page, url + "?gf3044Wasm=0");
      await selectTrack(page, "village_I02");
      await selectKart(page, "cotton1");
      await page.keyboard.press("F5");
      await waitForRacing(page);
      const cotton1 = await captureSupport(page);

      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => (window as any).kartGame?.snapshot().phase === "paused",
      );
      await page.getByRole("button", { name: "菜单，返回练习房" }).click();
      await page.waitForFunction(
        () => (window as any).kartGame?.snapshot().phase === "menu",
      );
      await selectKart(page, "shefferV1");
      await page.keyboard.press("F5");
      await waitForRacing(page);
      const sheffer = await captureSupport(page);

      const expected = {
        cotton1: targetDimensions("cotton1"),
        shefferV1: targetDimensions("shefferV1"),
      };
      expect(cotton1).toMatchObject({
        kart: "cotton1",
        track: "village_I02",
        phase: "racing",
        tuning: expected.cotton1,
      });
      expect(sheffer).toMatchObject({
        kart: "shefferV1",
        track: "village_I02",
        phase: "racing",
        tuning: expected.shefferV1,
      });
      expect(cotton1.tuning.halfWidth).not.toBe(sheffer.tuning.halfWidth);
      expect(cotton1.tuning.halfLength).not.toBe(sheffer.tuning.halfLength);

      for (const [name, capture] of [
        ["cotton1", cotton1],
        ["shefferV1", sheffer],
      ] as const) {
        expect(capture.probes, name).toHaveLength(4);
        expect(capture.probes.map((probe: any) => [probe.side, probe.end])).toEqual([
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ]);
        for (const probe of capture.probes) {
          expect(Number.isFinite(probe.position.x), name).toBe(true);
          expect(Number.isFinite(probe.position.y), name).toBe(true);
          expect(Number.isFinite(probe.position.z), name).toBe(true);
          expect(probe.active, name).toBe(true);
          expect(probe.compression, name).toBeGreaterThanOrEqual(0);
          expect(probe.compression, name).toBeLessThanOrEqual(1);
        }
        const dimensions = capture.tuning;
        const probes = capture.probes;
        const inset = 0.8;
        expect(probes[0].right - probes[1].right, name).toBeCloseTo(
          2 * dimensions.halfWidth * inset,
          6,
        );
        expect(probes[2].right - probes[3].right, name).toBeCloseTo(
          2 * dimensions.halfWidth * inset,
          6,
        );
        expect(probes[0].forward - probes[2].forward, name).toBeCloseTo(
          2 * dimensions.halfLength * inset,
          6,
        );
        expect(probes[1].forward - probes[3].forward, name).toBeCloseTo(
          2 * dimensions.halfLength * inset,
          6,
        );
      }
      expect(errors).toEqual([]);
      await testInfo.attach("gf3044-support-samples.json", {
        body: JSON.stringify({ cotton1, shefferV1: sheffer }, null, 2),
        contentType: "application/json",
      });
    } finally {
      await page.close();
      await browser.close();
    }
  });
});
