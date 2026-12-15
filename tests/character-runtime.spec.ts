import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { CHARACTER_STORAGE_KEY, loadCharacterCatalog } from "../src/game/character-catalog";
import { startIsolatedViteServer } from "./support/isolated-vite";

const fixturePath = "/rider-test";
const sharedClips = `${fixturePath}/driving.gltf`;
const kiteUrl = `${fixturePath}/kite.gltf`;
const blockUrl = `${fixturePath}/block.gltf`;
const missingUrl = `${fixturePath}/missing.gltf`;
const missingTexture = `${fixturePath}/missing.png`;

function riderGltf(outline: number[][] = [], imageUri?: string) {
  const buffers: Array<{ byteLength: number; uri: string }> = [];
  const bufferViews: Array<{ buffer: number; byteLength: number }> = [];
  const accessors: Record<string, unknown>[] = [];
  const addAccessor = (array: Float32Array | Uint16Array, type: string, size: number, bounds = {}) => {
    const data = Buffer.from(array.buffer);
    const index = buffers.length;
    buffers.push({ byteLength: data.length, uri: `data:application/octet-stream;base64,${data.toString("base64")}` });
    bufferViews.push({ buffer: index, byteLength: data.length });
    accessors.push({
      bufferView: index, componentType: array instanceof Float32Array ? 5126 : 5123,
      count: array.length / size, type, ...bounds,
    });
    return index;
  };
  const base = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], buffers, bufferViews, accessors,
  };
  if (!imageUri) {
    const time = addAccessor(new Float32Array([0, 1]), "SCALAR", 1, { min: [0], max: [1] });
    return {
      ...base,
      nodes: [{ name: "pilot_joint" }],
      animations: Object.entries({ f40: 0, f41: -.16, f42: .16 }).map(([name, x]) => ({
        name,
        samplers: [{
          input: time, output: addAccessor(new Float32Array([x, 0, 0, x, 0, 0]), "VEC3", 3),
        }],
        channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
      })),
    };
  }

  const position = addAccessor(new Float32Array(outline.flat()), "VEC3", 3, {
    min: [0, 1, 2].map((axis) => Math.min(...outline.map((point) => point[axis]))),
    max: [0, 1, 2].map((axis) => Math.max(...outline.map((point) => point[axis]))),
  });
  const uv = addAccessor(new Float32Array(outline.length * 2).fill(.5), "VEC2", 2);
  const joints = addAccessor(new Uint16Array(outline.length * 4), "VEC4", 4);
  const weights = addAccessor(new Float32Array(outline.flatMap(() => [1, 0, 0, 0])), "VEC4", 4);
  const indices = addAccessor(new Uint16Array(
    outline.slice(2).flatMap((_, index) => [0, index + 1, index + 2]),
  ), "SCALAR", 1);
  return {
    ...base,
    nodes: [
      { name: "axis_wrapper", translation: [5, 6, 7], children: [1] },
      { name: "pilot_rig", children: [2, 3] },
      { name: "pilot_joint" },
      { name: "pilot_mesh", mesh: 0, skin: 0 },
    ],
    skins: [{ joints: [2], skeleton: 2 }],
    meshes: [{ primitives: [{
      attributes: { POSITION: position, TEXCOORD_0: uv, JOINTS_0: joints, WEIGHTS_0: weights },
      indices, material: 0,
    }] }],
    extensionsUsed: ["KHR_materials_unlit"],
    materials: [{
      doubleSided: true,
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      extensions: { KHR_materials_unlit: {} },
    }],
    textures: [{ source: 0 }],
    images: [{ uri: imageUri }],
  };
}

async function installRiderFixtures(page: Page) {
  const [orange, teal] = await page.evaluate(() => ["#f5a240", "#20c7d8"].map((color) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return canvas.toDataURL();
  }));
  const kite = [[-.20, 0, .20], [.20, 0, .20], [0, 0, .72]];
  const block = [[-.33, 0, .20], [.33, 0, .20], [.33, 0, .60], [-.33, 0, .60]];
  const exported = (id: string, modelUrl: string) => ({
    id, status: "exported", modelUrl, animationsUrl: sharedClips, metaUrl: `${fixturePath}/rig.json`,
  });
  const assets = new Map<string, unknown>([
    [kiteUrl, riderGltf(kite, orange)],
    [blockUrl, riderGltf(block, teal)],
    [`${fixturePath}/broken.gltf`, riderGltf(block, missingTexture)],
    [sharedClips, riderGltf()],
    [`${fixturePath}/rig.json`, { rig: { root: "pilot_rig" } }],
    [`${fixturePath}/catalog.json`, {
      defaultCharacterId: "kite",
      characters: [
        exported("kite", kiteUrl),
        exported("block", blockUrl),
        exported("unreadable", missingUrl),
        exported("broken-texture", `${fixturePath}/broken.gltf`),
        { id: "unavailable", status: "missing_model" },
      ],
    }],
  ]);
  const requests: string[] = [];
  await page.route(`**${fixturePath}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (assets.has(path)) await route.fulfill({ json: assets.get(path) });
    else await route.fulfill({ status: 404, body: "Missing fixture" });
  });
  await page.route("**/assets/karts/index.json", async (route) => {
    const catalog = await (await route.fetch()).json();
    const kart = catalog.karts.find((entry: { id: string }) => entry.id === "cotton1");
    catalog.karts.push({
      ...kart, id: "test-hidden-rider", metaUrl: `${fixturePath}/kart-rig.json`,
    });
    assets.set(`${fixturePath}/kart-rig.json`, { rig: { hideCharacter: true } });
    await route.fulfill({ json: catalog });
  });
  return requests;
}

async function mountedRider(page: Page) {
  return page.evaluate(() => {
    const { kartView, world } = (window as any).__kartDebug;
    const snap = (window as any).kartGame.snapshot();
    const { rider } = kartView;
    const mesh = rider.getObjectByName("pilot_mesh");
    const rig = rider.getObjectByName("pilot_rig");
    const image = mesh.material.map.image;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const rgba = Array.from(context.getImageData(0, 0, 1, 1).data);
    const frame = world.renderer.domElement;
    canvas.width = frame.width;
    canvas.height = frame.height;
    world.render();
    context.drawImage(frame, 0, 0);
    const pixels = context.getImageData(0, 0, frame.width, frame.height).data;
    let coloredPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - rgba[0]) <= 2 &&
        Math.abs(pixels[i + 1] - rgba[1]) <= 2 &&
        Math.abs(pixels[i + 2] - rgba[2]) <= 2) coloredPixels++;
    }
    const position = rig.getWorldPosition(rig.position.clone());
    const mountPosition = rider.parent.getWorldPosition(rig.position.clone());
    return {
      id: snap.characterId,
      selected: snap.selectedCharacterId,
      modelUrl: snap.characterModelUrl,
      vertices: mesh.geometry.attributes.position.count,
      rgba,
      coloredPixels,
      bone: mesh.skeleton.bones[0].name,
      mountDistance: position.distanceTo(mountPosition),
      exhaustPorts: kartView.rigInfo.portCount,
    };
  });
}

test("configured riders mount, animate, persist and release through the race runtime", async () => {
  test.setTimeout(150_000);
  const vite = await startIsolatedViteServer("character-runtime", {
    logLevel: "silent",
    plugins: [{
      name: "rider-catalog-fixture",
      enforce: "pre",
      transform(source, id) {
        if (!id.endsWith("/src/main.ts")) return;
        const entry = source.replace(".init()", `.init(loadCharacterCatalog("${fixturePath}/catalog.json"))`);
        return `import { loadCharacterCatalog } from "./game/character-catalog";\n${entry}`;
      },
    }],
  });
  let browser: Browser | undefined;
  try {
    const executablePath = [
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/usr/bin/chromium",
    ].find((path): path is string => !!path && existsSync(path));
    browser = await chromium.launch({ executablePath, args: ["--ignore-gpu-blocklist"] });
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    page.setDefaultTimeout(20_000);
    const requests = await installRiderFixtures(page);
    const start = page.locator('[data-menu-action="start"]');
    const preview = page.locator('[data-screen="room"] [data-equipment-preview]');
    const startToGrid = async () => {
      await expect(start).toBeEnabled();
      await start.click();
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
    };
    const choose = (id: string) => page.evaluate((id) => (window as any).kartGame.selectCharacter(id), id);
    const quit = () => page.evaluate(() => (window as any).kartGame.quit());

    await page.goto(vite.resolvedUrls!.local[0]);
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.waitForFunction(() => Boolean((window as any).kartGame));
    await expect(choose("unavailable")).rejects.toThrow("unavailable");
    await expect(preview).toHaveAttribute("data-preview-state", "ready");
    await startToGrid();
    const first = await mountedRider(page);
    expect(first).toMatchObject({
      id: "kite", selected: "kite", modelUrl: kiteUrl,
      vertices: 3, rgba: [245, 162, 64, 255], bone: "pilot_joint", exhaustPorts: 1,
    });
    expect(first.mountDistance).toBeLessThan(1e-6);
    expect(first.coloredPixels).toBeGreaterThan(10);
    await page.evaluate(() => {
      const { kartView } = (window as any).__kartDebug;
      const mesh = kartView.rider.getObjectByName("pilot_mesh");
      const releases = { geometry: 0, material: 0, texture: 0, skeleton: 0 };
      mesh.geometry.addEventListener("dispose", () => { releases.geometry += 1; });
      mesh.material.addEventListener("dispose", () => { releases.material += 1; });
      mesh.material.map.addEventListener("dispose", () => { releases.texture += 1; });
      const dispose = mesh.skeleton.dispose.bind(mesh.skeleton);
      mesh.skeleton.dispose = () => { releases.skeleton += 1; dispose(); };
      (window as any).riderReleases = releases;
    });

    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await page.keyboard.down("ArrowUp");
    await page.keyboard.down("ArrowRight");
    await page.waitForFunction(() => {
      const { kartView } = (window as any).__kartDebug;
      return kartView.activeRiderAction?.getClip().name === "f42" &&
        kartView.rider.getObjectByName("pilot_joint").position.x > .10 && kartView.wheelSpin > .05;
    });
    await page.keyboard.press("Escape");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("ArrowUp");
    const loadsBeforeReturn = requests.filter((path) => path === kiteUrl).length;
    await page.locator('[data-pause-overlay] [data-modal-action="quit"]').click();
    await expect(preview).toHaveAttribute("data-preview-state", "ready");
    await startToGrid();
    expect(requests.filter((path) => path === kiteUrl)).toHaveLength(loadsBeforeReturn + 1);

    await quit();
    await choose("block");
    await startToGrid();
    const second = await mountedRider(page);
    expect(second).toMatchObject({
      id: "block", selected: "block", modelUrl: blockUrl, vertices: 4, rgba: [32, 199, 216, 255],
    });
    expect(second.mountDistance).toBeLessThan(1e-6);
    expect(second.coloredPixels).toBeGreaterThan(10);
    expect(await page.evaluate(() => (window as any).riderReleases)).toEqual({
      geometry: 1, material: 1, texture: 1, skeleton: 1,
    });
    expect(await page.evaluate((key) => localStorage.getItem(key), CHARACTER_STORAGE_KEY)).toBe("block");

    await page.reload();
    await startToGrid();
    expect(await mountedRider(page)).toMatchObject({ id: "block", selected: "block" });

    await quit();
    await page.evaluate(() => (window as any).kartGame.selectKart("test-hidden-rider"));
    await choose("unreadable");
    await expect(preview).toHaveAttribute("data-preview-state", "ready");
    await startToGrid();
    const hidden = await page.evaluate(() => (window as any).__kartDebug.kartView.rigInfo);
    expect(hidden).toMatchObject({ hideCharacter: true, hasRider: false, characterId: null });
    expect(requests).not.toContain(missingUrl);

    await quit();
    await page.evaluate(() => (window as any).kartGame.selectKart("cotton1"));
    const hint = page.locator("[data-loading-hint].is-error");
    await start.click();
    await expect(hint).toContainText("unreadable");
    await expect(hint).toContainText(missingUrl);
    await page.keyboard.press("Escape");
    await choose("broken-texture");
    await start.click();
    await expect(hint).toContainText("broken-texture");
    await expect(hint).toContainText(missingTexture);
    expect(await page.evaluate(() => (window as any).kartGame.snapshot().characterId)).toBeNull();
    await page.keyboard.press("Escape");
    await choose("block");
    await startToGrid();
    expect((await mountedRider(page)).id).toBe("block");
  } finally {
    await browser?.close();
    await vite.close();
  }
});

test("a configured catalog reports missing data instead of supplying another rider", async () => {
  await expect(loadCharacterCatalog("/fixture.json", async () => new Response("", { status: 404 })))
    .rejects.toThrow("HTTP 404");
  await expect(loadCharacterCatalog("/fixture.json", async () => Response.json({
    characters: [
      { id: "duplicate", status: "exported" },
      { id: "duplicate", status: "missing_model" },
    ],
  }))).rejects.toThrow("duplicate");
});
