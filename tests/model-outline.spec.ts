import { existsSync } from "node:fs";
import {
  Bone,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  FrontSide,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Raycaster,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
} from "three";
import { chromium, type Browser } from "playwright";
import { expect, test } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";
import {
  addModelOutlines,
  modelOutlineSupported,
  modelOutlinesEnabled,
} from "../src/game/model-outline";

const PORT = 45174;
const RELOAD_PORT = 45175;
const VIEWPORT_PORT = 45177;
const GHOST_PORT = 45179;

function chromeExecutable() {
  return [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((path): path is string => !!path && existsSync(path));
}

function skinnedTriangle() {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1, 0], 3),
  );
  geometry.setAttribute(
    "normal",
    new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3),
  );
  geometry.setAttribute(
    "skinIndex",
    new Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4),
  );
  geometry.setAttribute(
    "skinWeight",
    new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
  );
  geometry.setIndex([0, 1, 2]);
  const bone = new Bone();
  bone.name = "root";
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  mesh.add(bone);
  mesh.bind(new Skeleton([bone]));
  return mesh;
}

test("outline shell keeps the model material contract", () => {
  const root = new Object3D();
  const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  mesh.name = "body";
  root.add(mesh);

  const [outline] = addModelOutlines(root);
  expect(outline).toBeInstanceOf(Mesh);
  expect(outline.parent).toBe(mesh);
  expect(outline.geometry).toBe(mesh.geometry);
  expect(outline.material.side).toBe(FrontSide);
  expect(outline.material.depthWrite).toBe(false);
  expect(outline.material.depthTest).toBe(true);
  expect(outline.userData).toMatchObject({ role: "model-outline", outline: true });

  const intersections: unknown[] = [];
  outline.raycast(new Raycaster(), intersections);
  expect(intersections).toHaveLength(0);
});

test("transparent, effect, and hidden-role meshes are left alone", () => {
  const root = new Object3D();
  const transparent = new Mesh(
    new BoxGeometry(),
    new MeshBasicMaterial({ transparent: true, opacity: 0.5 }),
  );
  const effect = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  effect.userData.role = "headlamp-halo";
  const overlay = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  overlay.material.userData.role = "headlamp-lens-glow";
  root.add(transparent, effect, overlay);

  expect(addModelOutlines(root)).toHaveLength(0);
});

test("skinned outline shares the skeleton and bind matrices", () => {
  const mesh = skinnedTriangle();
  const [outline] = addModelOutlines(mesh);
  expect(outline).toBeInstanceOf(SkinnedMesh);
  const skinned = outline as SkinnedMesh;
  expect(skinned.skeleton).toBe(mesh.skeleton);
  expect(skinned.bindMatrix.equals(mesh.bindMatrix)).toBe(true);
  expect(skinned.bindMatrixInverse.equals(mesh.bindMatrixInverse)).toBe(true);
});

test("only evidence-backed models are enabled by default", () => {
  expect(modelOutlineSupported({ kind: "kart", id: "cotton1" })).toBe(true);
  expect(modelOutlineSupported({ kind: "kart", id: "cotton6" })).toBe(true);
  expect(modelOutlineSupported({ kind: "kart", id: "stingRayV1" })).toBe(true);
  expect(modelOutlineSupported({ kind: "character", id: "bongyeom" })).toBe(true);
  expect(modelOutlineSupported({ kind: "character", id: "bazzi" })).toBe(true);
  expect(modelOutlineSupported({ kind: "character", id: "dao" })).toBe(true);
  expect(modelOutlineSupported({ kind: "kart", id: "cotton20" })).toBe(false);
  expect(modelOutlineSupported({ kind: "character", id: "rachi" })).toBe(false);

  const root = new Object3D();
  root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
  expect(
    addModelOutlines(root, { scope: { kind: "character", id: "rachi" } }),
  ).toHaveLength(0);
});

test("query kill switch disables the pass", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { search: "?gf3044ModelOutline=0" },
  });
  try {
    expect(modelOutlinesEnabled()).toBe(false);
    const root = new Object3D();
    root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    expect(addModelOutlines(root)).toHaveLength(0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "location", descriptor);
    else delete (globalThis as { location?: unknown }).location;
  }
});

test("real menu preview and race expose outlines on verified equipment", async ({}, testInfo) => {
  test.setTimeout(150_000);
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: PORT, strictPort: true, hmr: false },
    });
    await vite.listen();
    const address = vite.httpServer.address();
    expect(typeof address).toBe("object");
    if (!address || typeof address === "string") throw new Error("Vite bound without an IPv4 address");
    expect(address.address).toBe("127.0.0.1");
    expect(address.port).toBe(PORT);

    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));

    await page.evaluate(() => {
      window.kartGame.selectKart("stingRayV1");
      window.kartGame.selectCharacter("bongyeom");
    });
    await page.waitForFunction(() => {
      const host = document.querySelector<HTMLElement>("[data-equipment-preview]");
      return host?.dataset.previewState === "ready" && Number(host.dataset.outlineCount ?? 0) > 0;
    }, null, { timeout: 30_000 });
    const preview = page.locator("[data-equipment-preview]");
    const previewOn = await preview.screenshot({ path: testInfo.outputPath("preview-on.png") });
    const initialOutlineCount = Number(await preview.getAttribute("data-outline-count"));
    expect(initialOutlineCount).toBeGreaterThan(0);

    const inventory = page.getByRole("button", { name: "我的物品" });
    await inventory.click();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    const dialogPreview = dialog.locator("[data-equipment-preview]");
    await expect(dialogPreview).toHaveAttribute("data-preview-state", "ready", { timeout: 30_000 });
    expect(Number(await dialogPreview.getAttribute("data-outline-count"))).toBe(initialOutlineCount);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(Number(await preview.getAttribute("data-outline-count"))).toBe(initialOutlineCount);

    await inventory.click();
    const reopened = page.getByRole("dialog", { name: "我的物品" });
    const reopenedPreview = reopened.locator("[data-equipment-preview]");
    await expect(reopenedPreview).toHaveAttribute("data-preview-state", "ready", { timeout: 30_000 });
    const reopenedCount = Number(await reopenedPreview.getAttribute("data-outline-count"));
    expect(reopenedCount).toBe(initialOutlineCount);
    expect(reopenedCount).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(reopened).toHaveCount(0);

    await page.goto(`http://127.0.0.1:${PORT}/?gf3044ModelOutline=0`);
    await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));
    await page.waitForFunction(() => {
      const host = document.querySelector<HTMLElement>("[data-equipment-preview]");
      return host?.dataset.previewState === "ready" && host.dataset.outlineCount === "0";
    }, null, { timeout: 30_000 });
    const previewOff = await preview.screenshot({ path: testInfo.outputPath("preview-off.png") });
    expect(previewOn.equals(previewOff)).toBe(false);

    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));
    await page.evaluate(() => window.kartGame.startTrack("village", "cotton6", undefined, "bongyeom"));
    await page.waitForFunction(() => window.kartGame.snapshot().phase === "racing", null, { timeout: 30_000 });
    await page.keyboard.down("ArrowUp");
    await page.waitForTimeout(1_200);
    await page.keyboard.up("ArrowUp");
    await page.waitForTimeout(100);

    const rig = await page.evaluate(() => {
      const { game, kartView, world } = window.__kartDebug;
      cancelAnimationFrame(game.animationFrame);
      world.render();
      let riderOutlines = 0;
      kartView.rider?.traverse((object) => {
        if (object.userData?.outline) riderOutlines += 1;
      });
      return {
        outlineCount: kartView.rigInfo?.outlineCount ?? 0,
        riderOutlines,
        outlineMeshes: (() => {
          const meshes: Array<{ skinned: boolean; role: string | undefined }> = [];
          kartView.root.traverse((object) => {
            if (object.userData?.outline) {
              meshes.push({
                skinned: Boolean((object as { isSkinnedMesh?: boolean }).isSkinnedMesh),
                role: object.material?.userData?.role,
              });
            }
          });
          return meshes;
        })(),
      };
    });
    expect(rig.outlineCount).toBeGreaterThan(0);
    expect(rig.riderOutlines).toBeGreaterThan(0);
    expect(rig.outlineMeshes.length).toBe(rig.outlineCount);
    expect(rig.outlineMeshes.some((mesh) => mesh.skinned)).toBe(true);
    expect(rig.outlineMeshes.every((mesh) => mesh.role === "model-outline")).toBe(true);

    const raceOn = await page.screenshot({ path: testInfo.outputPath("race-on.png") });
    await page.evaluate(() => {
      const { kartView, world } = window.__kartDebug;
      kartView.root.traverse((object) => {
        if (object.userData?.outline) object.visible = false;
      });
      world.render();
    });
    const raceOff = await page.screenshot({ path: testInfo.outputPath("race-off.png") });
    expect(raceOn.equals(raceOff)).toBe(false);
  } finally {
    await browser?.close();
    await vite?.close();
  }
});

test("unverified riders stay unchanged and reloads do not accumulate shells", async () => {
  test.setTimeout(180_000);
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: RELOAD_PORT, strictPort: true, hmr: false },
    });
    await vite.listen();
    const address = vite.httpServer.address();
    if (!address || typeof address === "string") throw new Error("Vite bound without an IPv4 address");
    expect(address.address).toBe("127.0.0.1");
    expect(address.port).toBe(RELOAD_PORT);

    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    await page.goto(`http://127.0.0.1:${RELOAD_PORT}/`);
    await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));

    const startRace = async (characterId: string) => {
      await page.evaluate((id) => window.kartGame.startTrack("village", "cotton6", undefined, id), characterId);
      await page.waitForFunction(() => window.kartGame.snapshot().phase === "racing", null, { timeout: 30_000 });
    };

    await startRace("bongyeom");
    const first = await page.evaluate(() => {
      const { kartView } = window.__kartDebug;
      let shells = 0;
      kartView.root.traverse((object) => {
        if (object.userData?.outline) shells += 1;
      });
      return { outlineCount: kartView.rigInfo?.outlineCount ?? 0, shells };
    });
    expect(first.outlineCount).toBeGreaterThan(0);
    expect(first.shells).toBe(first.outlineCount);

    await page.evaluate(() => window.kartGame.quit());
    await page.waitForFunction(() => window.kartGame.snapshot().phase === "menu");
    await startRace("bongyeom");
    const second = await page.evaluate(() => {
      const { kartView } = window.__kartDebug;
      let shells = 0;
      kartView.root.traverse((object) => {
        if (object.userData?.outline) shells += 1;
      });
      return { outlineCount: kartView.rigInfo?.outlineCount ?? 0, shells };
    });
    expect(second).toEqual(first);

    await page.evaluate(() => window.kartGame.quit());
    await page.waitForFunction(() => window.kartGame.snapshot().phase === "menu");
    await startRace("rachi");
    const unverified = await page.evaluate(() => {
      const { kartView } = window.__kartDebug;
      let riderOutlines = 0;
      kartView.rider?.traverse((object) => {
        if (object.userData?.outline) riderOutlines += 1;
      });
      return {
        outlineCount: kartView.rigInfo?.outlineCount ?? 0,
        riderOutlines,
      };
    });
    expect(unverified.outlineCount).toBeGreaterThan(0);
    expect(unverified.riderOutlines).toBe(0);
  } finally {
    await browser?.close();
    await vite?.close();
  }
});

test("desktop and landscape phone keep CSS-sized outline shells", async ({}, testInfo) => {
  test.setTimeout(120_000);
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: VIEWPORT_PORT, strictPort: true, hmr: false },
    });
    await vite.listen();
    const address = vite.httpServer.address();
    if (!address || typeof address === "string") throw new Error("Vite bound without an IPv4 address");
    expect(address.address).toBe("127.0.0.1");
    expect(address.port).toBe(VIEWPORT_PORT);

    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    for (const [width, height, dpr, mobile] of [
      [1024, 768, 1, false],
      [844, 390, 2, true],
    ] as const) {
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: dpr,
        isMobile: mobile,
        hasTouch: mobile,
      });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${VIEWPORT_PORT}/`);
      await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));
      await page.evaluate(() => {
        window.kartGame.selectKart("cotton6");
        window.kartGame.selectCharacter("bongyeom");
      });
      await page.locator('[data-menu-action="start"]').click();
      await page.waitForFunction(() => window.kartGame.snapshot().phase === "racing", null, { timeout: 60_000 });
      const outline = await page.evaluate(() => {
        const { kartView } = window.__kartDebug;
        let result: { width: number; resolution: number[]; count: number } | null = null;
        let count = 0;
        kartView.root.traverse((object) => {
          if (!object.userData?.outline) return;
          count += 1;
          if (!result) {
            const material = (object as { material?: { outlineWidth?: number; outlineResolution?: { toArray(): number[] } } }).material;
            if (material?.outlineResolution) {
              result = {
                width: material.outlineWidth ?? 0,
                resolution: material.outlineResolution.toArray(),
                count,
              };
            }
          }
        });
        return result;
      });
      expect(outline).not.toBeNull();
      expect(outline?.width).toBe(1.5);
      expect(outline?.resolution).toEqual([width, height]);
      expect(outline?.count).toBeGreaterThan(0);
      await page.screenshot({ path: testInfo.outputPath(`race-${width}x${height}.png`) });
      await context.close();
    }
  } finally {
    await browser?.close();
    await vite?.close();
  }
});

test("ghost mode fades outline shells across character reload and unload", async ({}) => {
  test.setTimeout(120_000);
  let vite: ViteDevServer | undefined;
  let browser: Browser | undefined;
  try {
    vite = await createServer({
      logLevel: "silent",
      server: { host: "127.0.0.1", port: GHOST_PORT, strictPort: true, hmr: false },
    });
    await vite.listen();
    const address = vite.httpServer.address();
    if (!address || typeof address === "string") throw new Error("Vite bound without an IPv4 address");
    expect(address.address).toBe("127.0.0.1");
    expect(address.port).toBe(GHOST_PORT);

    browser = await chromium.launch({
      executablePath: chromeExecutable(),
      args: ["--ignore-gpu-blocklist"],
    });
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    await page.goto(`http://127.0.0.1:${GHOST_PORT}/`);
    await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));
    await page.evaluate(() => window.kartGame.startTrack("village", "cotton6", undefined, "bongyeom"));
    await page.waitForFunction(() => window.kartGame.snapshot().phase === "racing", null, { timeout: 30_000 });

    const first = await page.evaluate(() => {
      const { kartView } = window.__kartDebug;
      kartView.setGhostMode(true, { opacity: 0.3 });
      kartView.refreshGhostAppearance();
      const outlines: Array<{
        opacity: number;
        transparent: boolean;
        depthWrite: boolean;
        ghost: boolean;
      }> = [];
      kartView.root.traverse((object) => {
        if (!object.userData?.outline) return;
        const material = object.material;
        outlines.push({
          opacity: material.opacity,
          transparent: material.transparent,
          depthWrite: material.depthWrite,
          ghost: material.userData?.ghost === true,
        });
      });
      return { count: kartView.rigInfo?.outlineCount ?? 0, outlines };
    });
    expect(first.count).toBeGreaterThan(0);
    expect(first.outlines.length).toBeGreaterThan(0);
    for (const outline of first.outlines) {
      expect(outline.transparent).toBe(true);
      expect(outline.opacity).toBeLessThanOrEqual(0.3 + 1e-6);
      expect(outline.depthWrite).toBe(false);
      expect(outline.ghost).toBe(true);
    }

    const swapped = await page.evaluate(async () => {
      const { kartView } = window.__kartDebug;
      if (!kartView.kart) throw new Error("kart must be loaded before character swap");
      const character = window.kartGame.characterCatalog().find((entry) => entry.id === "bazzi");
      if (!character) throw new Error("bazzi catalog entry missing");
      await kartView.load(kartView.kart, undefined, character);
      const outlines: Array<{
        opacity: number;
        transparent: boolean;
        depthWrite: boolean;
        ghost: boolean;
      }> = [];
      kartView.root.traverse((object) => {
        if (!object.userData?.outline) return;
        const material = object.material;
        outlines.push({
          opacity: material.opacity,
          transparent: material.transparent,
          depthWrite: material.depthWrite,
          ghost: material.userData?.ghost === true,
        });
      });
      return {
        characterId: kartView.rigInfo?.characterId ?? null,
        count: kartView.rigInfo?.outlineCount ?? 0,
        outlines,
      };
    });
    expect(swapped.characterId).toBe("bazzi");
    expect(swapped.count).toBeGreaterThan(0);
    expect(swapped.outlines.length).toBeGreaterThan(0);
    for (const outline of swapped.outlines) {
      expect(outline.transparent).toBe(true);
      expect(outline.opacity).toBeLessThanOrEqual(0.3 + 1e-6);
      expect(outline.depthWrite).toBe(false);
      expect(outline.ghost).toBe(true);
    }

    const unloaded = await page.evaluate(() => {
      const { kartView } = window.__kartDebug;
      kartView.unloadKart();
      let outlineMeshes = 0;
      kartView.root.traverse((object) => {
        if (object.userData?.outline) outlineMeshes += 1;
      });
      return { outlineMeshes, loaded: kartView.rigInfo !== null };
    });
    expect(unloaded.outlineMeshes).toBe(0);
    expect(unloaded.loaded).toBe(false);
  } finally {
    await browser?.close();
    await vite?.close();
  }
});
