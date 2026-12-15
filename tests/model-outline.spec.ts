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
import { expect, test } from "playwright/test";
import { startIsolatedViteServer } from "./support/isolated-vite";
import {
  addModelOutlines,
  modelOutlinesEnabled,
} from "../src/game/model-outline";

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
  const masked = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ alphaTest: .5 }));
  const plate = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  plate.name = "licensePlate";
  root.add(transparent, effect, overlay, masked, plate);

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

test.use({ launchOptions: { executablePath: chromeExecutable(), args: ["--enable-unsafe-swiftshader"] } });

test("F5 races outline the animated rider and kart across equipment, reload and opt-out", async ({ browser }, testInfo) => {
  test.setTimeout(150_000);
  const vite = await startIsolatedViteServer("race-model-outline");
  const url = vite.resolvedUrls!.local[0];
  const errors: string[] = [];
  try {
    for (const [width, height, kart, rider, enabled] of [
      [1280, 800, "cotton6", "bongyeom", true],
      [1280, 800, "cotton6", "bongyeom", false],
      [960, 720, "cotton1", "dao", true],
      [844, 390, "saber6", "rachi", true],
      [667, 375, "cotton1", "dao", true],
    ] as const) {
      const mobile = height < 500;
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile,
        deviceScaleFactor: mobile ? 2 : 1 });
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
      await page.goto(url + (enabled ? "" : "?gf3044ModelOutline=0"));
      await page.getByRole("button", { name: "单人计时赛" }).click();
      await page.waitForFunction(() => window.kartGame?.karts().includes("cotton6"));
      await page.locator('[data-menu-action="karts"]').first().click();
      const inventory = page.getByRole("dialog", { name: "我的物品" });
      await inventory.getByRole("searchbox", { name: "搜索车辆" }).fill(kart);
      await inventory.locator(`[data-kart-id="${kart}"]`).click();
      await inventory.getByRole("button", { name: "角色", exact: true }).click();
      await inventory.getByRole("searchbox", { name: "搜索车手" }).fill(rider);
      await inventory.locator(`[data-character-id="${rider}"]`).click();
      await inventory.getByRole("button", { name: "确定" }).click();
      const start = async () => {
        await expect(page.locator('[data-menu-action="start"]')).toBeEnabled();
        if (mobile) await page.locator('[data-menu-action="start"]').tap();
        else await page.keyboard.press("F5");
        await page.waitForFunction(() => window.kartGame.snapshot().phase === "racing");
      };
      await start();
      const measure = () => page.evaluate(() => {
        const { kartView, world } = window.__kartDebug;
        const shells: Mesh[] = [];
        kartView.root.traverse(node => { if (node.userData.outline) shells.push(node as Mesh); });
        let riderShells = 0;
        kartView.rider?.traverse(node => { if (node.userData.outline) riderShells++; });
        const shared = shells.some(mesh => (mesh as SkinnedMesh).isSkinnedMesh &&
          (mesh as SkinnedMesh).skeleton === (mesh.parent as SkinnedMesh).skeleton);
        world.render();
        const calls = world.renderer.info.render.calls;
        for (const mesh of shells) mesh.visible = false;
        world.render();
        const base = world.renderer.info.render.calls;
        for (const mesh of shells) mesh.visible = true;
        world.render();
        return { count: shells.length, reported: kartView.rigInfo?.outlineCount, riderShells, shared, calls, base };
      });
      const stats = await measure();
      console.log({ width, kart, rider, enabled, ...stats });
      expect(stats.reported).toBe(stats.count);
      expect(stats.shared).toBe(enabled);
      if (enabled) {
        expect(stats.riderShells).toBeGreaterThan(0);
        expect(stats.count).toBeGreaterThan(stats.riderShells);
        expect(stats.calls - stats.base).toBeGreaterThan(0);
        expect(stats.calls - stats.base).toBeLessThanOrEqual(stats.count);
      } else expect(stats.count).toBe(0);
      await expect(page.locator(".duel-standings")).toHaveCount(0);
      await page.locator(".countdown-layer").waitFor({ state: "hidden" });
      await page.screenshot({ path: testInfo.outputPath(`race-${width}-${enabled}.png`) });
      if (width === 844) {
        await page.setViewportSize({ width: height, height: width });
        await expect(page.locator(".orientation-gate")).toBeVisible();
        await page.setViewportSize({ width, height });
        await expect(page.locator(".orientation-gate")).toBeHidden();
        expect((await measure()).count).toBe(stats.count);
        await page.screenshot({ path: testInfo.outputPath("race-after-rotate.png") });
      }
      if (width === 1280 && enabled) {
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.screenshot({ path: testInfo.outputPath("race-1024-true.png") });
        await page.keyboard.down("ArrowUp");
        await page.waitForFunction(() => window.kartGame.snapshot().speedKmh > 15);
        await page.keyboard.up("ArrowUp");
        await page.evaluate(() => window.kartGame.quit());
        await start();
        expect((await measure()).count).toBe(stats.count);
      }
      await page.close();
    }
    expect(errors).toEqual([]);
  } finally {
    await vite.close();
  }
});
