import { expectCentered, expectEntry, expectKartSearch, expectTargets, viewports } from "./support/entry-controls";
import { existsSync, readFileSync } from "node:fs";
import { parseKartCatalog } from "../src/game/kart-catalog";
import { kartBadge, kartFilterOptions, kartFilterValue, searchKarts } from "../src/ui/kart-labels";
import type { Page } from "playwright";
import { expect, test } from "playwright/test";
import type { ViteDevServer } from "vite";
import { startIsolatedViteServer } from "./support/isolated-vite";

const trackKey = "kart-rider-remake.menu-track.v1";
const kartKey = "kart-rider-remake.menu-kart.v1";
const characterKey = "kart-rider-remake.menu-character.v1";
const channelKey = "kart-rider-remake.menu-channel.v1";
const practiceRecordsKey = "kart-rider-remake.records.v2";

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

let vite: ViteDevServer;
let url: string;

test.use({ launchOptions: { executablePath, args: ["--ignore-gpu-blocklist"] } });

test.beforeAll(async () => {
  vite = await startIsolatedViteServer("menu-flow", {
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  url = vite.resolvedUrls!.local[0];
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  await vite?.close();
});

function action(page: Page, name: string) {
  return page.locator(`[data-menu-action="${name}"]`);
}

async function selectCombobox(page: Page, name: string, value: string, touch = false) {
  const trigger = page.getByRole("combobox", { name });
  if (touch) await trigger.tap();
  else await trigger.click();
  const listbox = page.getByRole("listbox", { name });
  const option = listbox.locator(`[data-option-value="${value}"]`);
  if (touch) await option.tap();
  else await option.click();
}

async function openRoom(page: Page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await expect(page.getByRole("heading", { name: "练习计时赛" })).toBeFocused();
}

async function expectCanalCard(page: Page) {
  const card = page.getByRole("region", { name: "当前赛道", exact: true });
  const image = card.locator("img");
  await expect(card.getByText("城镇 运河", { exact: true })).toBeVisible();
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute("src", "/assets/tracks/village_I04/card.png");
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
}

test("kart filters use item grades, preserve catalog names and recognize legacy search terms", () => {
  const { karts } = parseKartCatalog(JSON.parse(readFileSync("public/assets/karts/index.json", "utf8")));
  const exported = karts.filter(kart => kart.status === "exported");
  const ids = (query: string) => searchKarts(exported, query).map(kart => kart.id);
  const grades = ["C1", "E2", "G3", "R4", "PRO", "SR", "Z7", "HT", "HT+", "9代", "X", "V1", "迅"];
  expect(kartFilterOptions("grade", exported.map(kart => kart.grade)).map(option => option.label)).toEqual(grades);
  for (const [index, grade] of grades.entries()) {
    const group = exported.filter(kart => kart.grade === index + 1).map(kart => kart.id);
    expect(ids(grade)).toEqual(group);
    expect(ids("G" + (index + 1))).toEqual(group);
  }
  expect(ids("c1")).toContain("cotton1");
  expect(ids("R4　道具车")).toContain("pot1");
  expect(ids("竞速车   SR")).toContain("cotton6");
  expect(ids("E2")).toContain("cotton2");
  expect(ids("E2")).not.toContain("cotton6");
  expect(ids("引擎2")).toContain("cotton6");
  expect(ids("HT＋")).toEqual(ids("HT+"));
  expect(ids("xun")).toEqual(ids("迅"));
  expect(ids("九代")).toEqual(ids("9th"));
  expect(ids("等级4 类型1")).toEqual(ids("分级4 T1"));
  expect(ids("cotton1")[0]).toBe("cotton1");
  expect(searchKarts(exported, "HT+").find(kart => kart.id === "protoV1L")?.displayName).toBe("概念车 V1-L");
  const unknown = { id: "old", name: "旧车" };
  expect(searchKarts([unknown], "未分类 未分级")).toEqual([unknown]);
  expect(kartBadge(2.5, 3)).toBe("未分级 · 未分类");
  expect(kartFilterValue("grade", null)).toBe("none");
  expect(kartFilterOptions("type", [null, 2, -1, 1]).map(option => option.label))
    .toEqual(["道具车", "竞速车", "未分类"]);
});

for (const viewport of viewports) {
  test(`entry, practice controls and centered pickers at ${viewport.width}`, async ({ browser }, testInfo) => {
    const touch = viewport.width < 900;
    const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(name + ".png") });
    try {
      await page.goto(url + "?gf3044ModelOutline=0");
      await expectEntry(page);
      const placeholder = page.getByRole("button", { name: "多人道具赛" });
      const box = (await placeholder.boundingBox())!;
      if (touch) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expectEntry(page);
      await shot("entry");
      const trial = page.getByRole("button", { name: "单人计时赛" });
      if (touch) await trial.tap();
      else await trial.press("Enter");
      await expect(page.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
      expect(new URL(page.url()).searchParams.get("gf3044ModelOutline")).toBe("0");
      await expectTargets(page.locator(".trial-room-actions button, .trial-back"));
      await shot("practice");
      for (const name of ["tracks", "karts"]) {
        if (touch) await action(page, name).tap();
        else await action(page, name).click();
        const dialog = page.locator("dialog.trial-picker");
        await expectCentered(dialog);
        if (name === "karts") {
          await expectKartSearch(dialog, dialog.locator("[data-kart-id]"));
          await selectCombobox(page, "按分级筛选", "4", touch);
          await selectCombobox(page, "按类型筛选", "2", touch);
          await expect(dialog.locator("[data-kart-grade]")).toContainText("R4");
          await expect(dialog.locator("[data-kart-type]")).toContainText("竞速车");
          await expect(dialog.locator(".trial-kart-badge").first()).toHaveText("R4 · 竞速车");
          await dialog.locator("[data-kart-id]").first().scrollIntoViewIfNeeded();
          await expect(dialog.locator(".inventory-card-portrait:not([data-portrait-state=ready])")).toHaveCount(0);
          await dialog.locator("[data-kart-id]").first().click();
          await expect(dialog.locator(".trial-draft-badge")).toHaveText("R4 · 竞速车");
          await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
        }
        await shot(name);
        const next = dialog.getByRole("button", { name: "下一页" });
        const pageLabel = dialog.locator("[data-page-label]");
        const [current, total] = (await pageLabel.innerText()).split("/").map(Number);
        for (let index = current + 1; index <= total; index++) {
          await next.click();
          await expect(pageLabel).toHaveText(`${index} / ${total}`);
        }
        await expect(next).toBeDisabled();
        await expectCentered(dialog);
        if (name === "tracks") {
          await dialog.getByRole("searchbox").fill("missing_track_id");
          await expect(dialog.getByText("没有匹配项")).toBeVisible();
          await expectCentered(dialog);
        }
        await dialog.getByRole("button", { name: "取消" }).click();
        await expect(action(page, name)).toBeFocused();
      }
      await action(page, "entry").click();
      await expectEntry(page);
      expect(new URL(page.url()).searchParams.get("gf3044ModelOutline")).toBe("0");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  });
}

test("equipment drafts share a preview and commit together with keyboard focus restored", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await openRoom(page);
    const selection = () => page.evaluate(({ kartKey, characterKey }) => ({
      kart: localStorage.getItem(kartKey),
      rider: localStorage.getItem(characterKey),
      current: (window as any).kartGame.selectedCharacter(),
    }), { kartKey, characterKey });
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    const equipped = page.locator("[data-screen=room]");
    const openInventory = action(page, "karts");
    await openInventory.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("searchbox", { name: "搜索车辆" })).toBeFocused();
    await expect(dialog.locator("[data-kart-count]")).toHaveText("1424 / 1424");
    const rows = dialog.locator("[data-kart-id]");
    await expect(rows).toHaveCount(9);
    await expect(rows.locator("> .inventory-card-portrait[aria-hidden=true] + strong")).toHaveCount(9);
    const portrait = rows.first().locator(".inventory-card-portrait");
    await expect(portrait).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(portrait).toHaveCSS("pointer-events", "none");
    const portraitBox = (await portrait.boundingBox())!;
    expect(portraitBox.width / portraitBox.height).toBeCloseTo(1.36);
    const inventoryLayout = await dialog.evaluate((element) => {
      const preview = element.querySelector("[data-draft-preview]")!.getBoundingClientRect();
      const catalog = element.querySelector(".trial-inventory-catalog")!.getBoundingClientRect();
      const items = Array.from(element.querySelectorAll("[data-kart-id]"), (item) => item.getBoundingClientRect());
      return {
        previewLeft: preview.right < catalog.left,
        columns: new Set(items.map((item) => item.x)).size,
        rows: new Set(items.map((item) => item.y)).size,
      };
    });
    expect(inventoryLayout).toEqual({ previewLeft: true, columns: 3, rows: 3 });
    const first = await rows.first().getAttribute("data-kart-id");
    await dialog.getByRole("button", { name: "下一页" }).click();
    await expect(rows.first()).not.toHaveAttribute("data-kart-id", first!);
    await dialog.getByRole("button", { name: "上一页" }).click();
    await expect(rows.first()).toHaveAttribute("data-kart-id", first!);
    const search = dialog.getByRole("searchbox", { name: "搜索车辆" });
    await search.fill("unavailable-vehicle-id");
    await expect(dialog.getByRole("button", { name: "确定" })).toBeDisabled();
    await search.fill("cotton6");
    await search.press("ArrowDown");
    await expect(dialog.locator("[data-kart-id=cotton6]")).toBeFocused();
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "角色", exact: true }).click();
    await expect(dialog.locator("[data-character-count]")).toHaveText("395 / 395");
    const riderSearch = dialog.getByRole("searchbox", { name: "搜索车手" });
    await riderSearch.fill("invisible");
    await expect(dialog.locator("[data-character-id=invisible]")).toHaveCount(0);
    await expect(dialog.locator("[data-no-matches]")).toHaveText("没有可用车手");
    await expect(dialog.getByRole("button", { name: "确定" })).toBeDisabled();
    await riderSearch.fill("bongyeom");
    const rider = dialog.getByRole("button", { name: /凤炎.*bongyeom/ });
    await expect(rider).toHaveAttribute("data-character-id", "bongyeom");
    await expect(rider.locator("> .inventory-card-portrait[aria-hidden=true] + strong")).toBeVisible();
    await rider.click();
    await expect(dialog.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    await expect(dialog.locator("[data-current-kart-name]")).toContainText("棉花糖SR");
    await expect(dialog.locator("[data-current-character-name]")).toContainText("凤炎");
    expect(await selection()).toEqual({ kart: null, rider: null, current: "dao" });
    await page.keyboard.press("F5");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(openInventory).toBeFocused();
    await expect(equipped.locator("[data-current-kart-name]")).toContainText("C1");
    await expect(equipped.locator("[data-current-character-name]")).toHaveText("皮蛋");
    expect(await selection()).toEqual({ kart: null, rider: null, current: "dao" });

    await openInventory.click();
    await search.fill("棉花糖 SR");
    await dialog.locator("[data-kart-id=cotton6]").click();
    await dialog.getByRole("button", { name: "角色", exact: true }).click();
    await riderSearch.fill("bongyeom");
    await dialog.locator("[data-character-id=bongyeom]").click();
    await dialog.getByRole("button", { name: "确定" }).press("Enter");
    await expect(openInventory).toBeFocused();
    await expect(equipped.locator("[data-current-character-name]")).toContainText("凤炎");
    expect(await selection()).toEqual({ kart: "cotton6", rider: "bongyeom", current: "bongyeom" });
    await page.reload();
    await expect(equipped.locator("[data-current-kart-name]")).toContainText("棉花糖SR");
    await expect(equipped.locator("[data-current-character-name]")).toContainText("凤炎");
    await expect(equipped.locator('[data-equipment-preview][data-preview-state="ready"] canvas')).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("practice engine selection drives the same track across restarts, switches and reloads", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
  await page.addInitScript(key => localStorage.setItem(key, "village_I04"), trackKey);
  await openRoom(page);
  const engine = page.getByRole("combobox", { name: "物理内核" });
  const pause = page.locator("[data-pause-overlay]");
  const drive = async (choice: string, restart = false) => {
    if (restart) await pause.locator('[data-modal-action="restart"]').click();
    else {
      await expect(engine).toHaveAttribute("data-value", choice);
      await page.keyboard.press("F5");
    }
    await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
    await page.keyboard.down("ArrowUp");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 35);
    await page.keyboard.up("ArrowUp");
    const state = await page.evaluate(() => {
      const game = (window as any).kartGame;
      const snapshot = game.snapshot();
      return {
        track: snapshot.track, vehicle: snapshot.physicsEngine, camera: snapshot.cameraOwner,
        surface: Boolean((window as any).__kartDebug.world.kartSimTrack),
        substeps: game.gf3044RaceCoreStats()?.substeps ?? 0,
      };
    });
    expect(state).toMatchObject({
      track: "village_I04", vehicle: choice === "kartsim" ? "kartsim" : "gf3044",
      surface: choice === "kartsim", camera: choice === "wasm" ? "race-core-wasm" : "chase-ts",
    });
    if (choice === "wasm") expect(state.substeps).toBeGreaterThan(0);
    else expect(state.substeps).toBe(0);
    await page.keyboard.press("Escape");
    await expect(pause).toBeVisible();
  };
  const quit = async () => {
    await pause.locator('[data-modal-action="quit"]').click();
    await expect(engine).toBeVisible();
  };
  await drive("kartsim");
  await quit();
  await engine.press("ArrowUp");
  await engine.press("ArrowUp");
  await engine.press("Enter");
  await drive("wasm");
  await drive("wasm", true);
  await quit();
  await selectCombobox(page, "物理内核", "ts");
  await drive("ts");
  await quit();
  await page.reload();
  await expect(engine).toHaveText("TS");
  await selectCombobox(page, "物理内核", "kartsim");
  await drive("kartsim");
  await quit();
  expect(errors).toEqual([]);
});

test("practice engine preference respects diagnostic links and survives invalid storage", async ({ page }) => {
  const key = "kart-rider-remake.menu-physics-engine.v1";
  await page.goto(url);
  await page.evaluate(key => localStorage.setItem(key, "invalid"), key);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  const engine = page.getByRole("combobox", { name: "物理内核" });
  await expect(engine).toHaveText("KartSim");
  await selectCombobox(page, "物理内核", "wasm");
  await page.getByRole("button", { name: "WASM 调试" }).click();
  await expect(page.locator('[data-debug-effective="gf3044WasmRaceCore"]')).toHaveText("开启");
  await page.keyboard.press("Escape");
  await page.goto(url + "?trial=1&gf3044WasmRaceCore=1&gf3044WasmPhysics=0");
  await page.getByRole("button", { name: "调试配置" }).click();
  await expect(page.getByRole("dialog", { name: "WASM 调试" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "调试配置" })).toBeFocused();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
  expect(await page.evaluate(() => (window as any).kartGame.gf3044RaceCoreStats())).toBeNull();
  await page.goto(url + "?trial=1&gf3044ModelOutline=0");
  await expect(engine).toHaveText("WASM");
  await engine.press("Home");
  await engine.press("Escape");
  await expect(engine).toHaveText("WASM");
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe("wasm");
});

test("practice engine selection stays usable when browser storage is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
  });
  await openRoom(page);
  await selectCombobox(page, "物理内核", "ts");
  await expect(page.locator('[data-room-hud-era="late"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-room-hud-era="early"]').click();
  await expect(page.getByRole("combobox", { name: "物理内核" })).toHaveText("TS");
  await page.keyboard.press("F5");
  await page.waitForFunction(() => (window as any).kartGame?.snapshot().phase === "racing");
  await expect(page.locator(".race-hud")).toHaveAttribute("data-hud-era", "early");
  expect(await page.evaluate(() => (window as any).kartGame.snapshot().physicsEngine)).toBe("gf3044");
  expect(await page.evaluate(() => (window as any).kartGame.gf3044RaceCoreStats())).toBeNull();
});

test("track paging and F5 mount the selected canal equipment across restart, return and kart change", async ({ browser }, testInfo) => {
  test.setTimeout(90_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    // Pass requests through to Vite and disable browser caching so race loads
    // are observable even after the room preview has used the same models.
    await page.route("**/*.gltf", (route) => route.continue());
    await openRoom(page);
    await page.locator('[data-room-hud-era="late"]').click();
    await expect(page.getByRole("button", { name: "开始 F5", exact: true })).toHaveAttribute("aria-keyshortcuts", "F5");
    const trackPicker = page.getByRole("dialog", { name: "选择赛道" });
    await page.getByRole("button", { name: /选择赛道，当前 城镇高速公路/ }).click();
    const search = trackPicker.getByRole("searchbox");
    const themes = trackPicker.getByRole("navigation", { name: "赛道主题" });
    await themes.getByRole("button", { name: "全部赛道", exact: true }).click();
    const trackCount = await page.evaluate(() => (window as any).kartGame.tracks().length);
    const pageCount = Math.ceil(trackCount / 10);
    await expect(trackPicker.locator("[data-track-count]")).toHaveText(`${trackCount} / ${trackCount}`);
    const grid = trackPicker.locator("[data-picker-results]");
    const firstGroup = grid.locator(".trial-track-page").first().locator("[data-track-id]");
    await expect(firstGroup).toHaveCount(10);
    await expect(firstGroup.last()).toBeInViewport({ ratio: 1 });
    const trackLayout = await firstGroup.evaluateAll((items) => {
      const rects = items.map((item) => item.getBoundingClientRect());
      return {
        columns: new Set(rects.map((rect) => rect.x)).size,
        rows: new Set(rects.map((rect) => rect.y)).size,
      };
    });
    expect(trackLayout).toEqual({ columns: 5, rows: 2 });
    await trackPicker.getByRole("button", { name: "下一页" }).click();
    await expect(trackPicker.locator("[data-page-label]")).toHaveText(`2 / ${pageCount}`);
    await expect(firstGroup.first()).not.toBeInViewport();
    const secondGroup = grid.locator(".trial-track-page").nth(1).locator("[data-track-id]");
    await expect(secondGroup.last()).toBeInViewport({ ratio: 1 });
    await search.press("ArrowDown");
    await expect(secondGroup.first()).toBeFocused();
    await grid.hover();
    await page.mouse.wheel(0, -500);
    await expect(trackPicker.locator("[data-page-label]")).toHaveText(`1 / ${pageCount}`);
    await expect(firstGroup.first()).toBeInViewport({ ratio: 1 });
    await themes.getByRole("button", { name: "森林", exact: true }).click();
    await search.fill("VILLAGE_I04");
    const canal = trackPicker.locator("[data-track-id=village_I04]");
    await expect(canal).toBeVisible();
    await expect(trackPicker.getByRole("button", { name: "确认" })).toBeDisabled();
    await canal.click();
    await trackPicker.getByRole("button", { name: "取消" }).click();
    await expect(action(page, "tracks")).toBeFocused();
    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇高速公路/);
    await action(page, "tracks").click();
    await search.fill("城镇 运河");
    await canal.click();
    await trackPicker.getByRole("button", { name: "确认" }).click();
    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇 运河/);
    await expectCanalCard(page);

    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇 运河/);
    await action(page, "karts").click();
    const inventory = page.getByRole("dialog", { name: "我的物品" });
    const kartSearch = inventory.getByRole("searchbox", { name: "搜索车辆" });
    const acceptEquipment = inventory.getByRole("button", { name: "确定" });
    await kartSearch.fill("shefferV1");
    await inventory.locator("[data-kart-id=shefferV1]").click();
    await inventory.getByRole("button", { name: "角色", exact: true }).click();
    await inventory.getByRole("searchbox", { name: "搜索车手" }).fill("bongyeom");
    await inventory.locator("[data-character-id=bongyeom]").click();
    await acceptEquipment.click();
    const speed = page.getByRole("combobox", { name: "速度频道" });
    await speed.click();
    const speedList = page.getByRole("listbox", { name: "速度频道" });
    await expect(speedList.getByRole("separator", { name: "复古设置" })).toBeVisible();
    await expect(speedList.locator('[data-option-value="kr-retro-l3"]')).toBeVisible();
    await speedList.locator('[data-option-value="cn-s4"]').click();
    await expect(speed).toHaveAttribute("data-value", "cn-s4");
    await expect(speed).toBeFocused();
    const hud = page.locator(".hud");
    const riderUrl = "/assets/characters/bongyeom/character.gltf";

    async function startCanal(kart: string, instrument: "v1" | "classic") {
      await expect(page.locator('[data-equipment-preview][data-preview-state="ready"] canvas')).toBeVisible();
      const kartUrl = `/assets/karts/${kart}/kart.gltf`;
      const [kartModel, riderModel] = await Promise.all([
        page.waitForResponse(`**${kartUrl}`),
        page.waitForResponse(`**${riderUrl}`),
        page.keyboard.press("F5"),
      ]);
      expect(kartModel.ok()).toBe(true);
      expect(riderModel.ok()).toBe(true);
      await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
      expect(await page.evaluate(() => (window as any).kartGame.snapshot())).toMatchObject({
        track: "village_I04", kart, kartModelUrl: kartUrl, speedChannel: "cn-s4", totalLaps: 3,
        characterId: "bongyeom", characterModelUrl: riderUrl,
      });
      const rig = await page.evaluate(() => {
        const { kartView } = (window as any).__kartDebug;
        let skinnedMeshes = 0;
        kartView.rider.traverse((node: any) => { if (node.isSkinnedMesh && node.skeleton.bones.length) skinnedMeshes++; });
        return {
          skinnedMeshes,
          wheelCount: kartView.rigInfo.wheelCount,
          riderMount: kartView.rider.parent?.name,
          forward: kartView.activeRiderAction?.getClip().name,
        };
      });
      expect(rig).toMatchObject({ wheelCount: 4, riderMount: "Relement", forward: "f40" });
      expect(rig.skinnedMeshes).toBeGreaterThan(0);
      await expect(hud).toHaveAttribute("data-instrument", instrument);
      await testInfo.attach(`${kart}-bongyeom-canal`, { body: await page.screenshot(), contentType: "image/png" });
    }

    await startCanal("shefferV1", "v1");
    await page.keyboard.down("ArrowUp");
    await page.waitForFunction(() => (window as any).kartGame.snapshot().speedKmh > 5);
    await page.keyboard.up("ArrowUp");
    await page.keyboard.press("Escape");
    const pause = page.locator("[data-pause-overlay]");
    await pause.locator('[data-modal-action="restart"]').click();
    await page.waitForFunction(() => ["countdown", "racing"].includes((window as any).kartGame.snapshot().phase));
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    await expect(hud).toHaveAttribute("data-instrument", "v1");
    expect(await page.evaluate(() => (window as any).kartGame.snapshot())).toMatchObject({
      track: "village_I04", kart: "shefferV1", characterId: "bongyeom", totalLaps: 3,
    });
    await page.keyboard.press("Escape");
    await pause.locator('[data-modal-action="quit"]').click();
    await expect(page.locator("[data-screen=room] :focus")).toHaveCount(1);
    await expect(action(page, "start")).toBeFocused();
    await expect(action(page, "tracks")).toHaveAccessibleName(/城镇 运河/);
    await expect(speed).toHaveAttribute("data-value", "cn-s4");
    await expect(page.locator("[data-current-kart-name]")).toHaveText("刀锋 V1");
    await action(page, "karts").click();
    await kartSearch.fill("cotton6");
    await inventory.locator("[data-kart-id=cotton6]").click();
    await acceptEquipment.click();
    await expect(page.locator("[data-current-kart-name]")).toContainText("棉花糖SR");
    await expect(page.locator("[data-current-character-name]")).toContainText("凤炎");
    await startCanal("cotton6", "classic");
    await page.keyboard.press("Escape");
    await pause.locator('[data-modal-action="quit"]').click();
    await expect(action(page, "start")).toBeFocused();
    expect(await page.evaluate(({ trackKey, channelKey }) => [localStorage.getItem(trackKey), localStorage.getItem(channelKey)],
      { trackKey, channelKey })).toEqual(["village_I04", "cn-s4"]);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});

test("landscape touch menu renders saved best-run counters and isolates records by speed", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  try {
    await page.addInitScript(({ trackKey, practiceRecordsKey }) => {
      localStorage.setItem(trackKey, "village_I04");
      const records = {
        village_I04: {
          bestTime: 106_410,
          bestLap: 31_020,
          runs: 3,
          bestRun: { laps: 3, kartId: "shefferV1", collisionCount: 0, nitroCount: 0 },
        },
        "cn-s4/village_I04": { bestTime: 128_340, bestLap: 40_000, runs: 1 },
        "kr-retro-l3/village_I04": { bestTime: 134_560, bestLap: 43_000, runs: 1 },
      };
      localStorage.setItem(practiceRecordsKey, JSON.stringify(
        Object.fromEntries(Object.entries(records).map(([key, record]) => [`3/${key}`, record])),
      ));
    }, { trackKey, practiceRecordsKey });
    await openRoom(page);
    const record = page.locator(".trial-records");
    await expect(record.getByText("01′46″41")).toBeVisible();
    await expect(record.getByText("刀锋 V1")).toBeVisible();
    await expect(record.getByText("0", { exact: true })).toHaveCount(2);
    await expect(record.getByText("00′31″02")).toHaveCount(0);
    await selectCombobox(page, "速度频道", "cn-s4", true);
    await expect(record.getByText("02′08″34")).toBeVisible();
    await expect(record.getByText("—", { exact: true })).toHaveCount(3);
    await selectCombobox(page, "速度频道", "kr-retro-l3", true);
    await expect(record.getByText("02′14″56")).toBeVisible();
    await expect(record.getByText("韩服复古 L3 · 个人赛")).toBeVisible();
    await selectCombobox(page, "速度频道", "cn-s7", true);
    await expect(record.getByText("01′46″41")).toBeVisible();

    for (const name of ["start", "tracks", "karts"]) {
      await expect(action(page, name)).toBeInViewport({ ratio: 1 });
    }
    await action(page, "tracks").tap();
    const trackPicker = page.getByRole("dialog", { name: "选择赛道" });
    await expect(trackPicker.getByRole("button", { name: "确认" })).toBeInViewport();
    await trackPicker.getByRole("searchbox").fill("城镇 运河");
    await trackPicker.locator("[data-track-id=village_I04]").tap();
    await trackPicker.getByRole("button", { name: "确认" }).tap();
    await expect(action(page, "tracks")).toBeFocused();

    await action(page, "karts").tap();
    const dialog = page.getByRole("dialog", { name: "我的物品" });
    await expect(dialog.getByRole("button", { name: "确定" })).toBeInViewport();
    await dialog.getByRole("searchbox", { name: "搜索车辆" }).fill("cotton6");
    const kart = dialog.locator("[data-kart-id=cotton6]");
    const card = (await kart.boundingBox())!;
    const portrait = (await kart.locator(".inventory-card-portrait").boundingBox())!;
    expect(portrait.width / portrait.height).toBeCloseTo(1.36);
    await kart.tap({ position: {
      x: portrait.x - card.x + portrait.width / 2,
      y: portrait.y - card.y + portrait.height / 2,
    } });
    await expect(kart).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "取消" }).tap();
    await expect(action(page, "karts")).toBeFocused();
    const frame = await page.locator(".trial-menu").evaluate((element) => ({ scroll: element.scrollWidth, width: element.clientWidth }));
    expect(frame.scroll).toBe(frame.width);
  } finally {
    await page.close();
  }
});

test("a failed rider launch keeps the chosen room card, retries that equipment and skips static kart animation sidecars", async ({ browser }) => {
  test.setTimeout(45_000);
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const riderUrl = "**/assets/characters/bongyeom/character.gltf";
  const staticSidecarRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/assets/karts/cotton1/kart_animations.json") {
      staticSidecarRequests.push(request.url());
    }
  });
  try {
    await openRoom(page);
    await action(page, "tracks").click();
    const tracks = page.getByRole("dialog", { name: "选择赛道" });
    await tracks.getByRole("searchbox").fill("village_I04");
    await tracks.locator("[data-track-id=village_I04]").click();
    await tracks.getByRole("button", { name: "确认" }).click();
    await action(page, "karts").click();
    const equipment = page.getByRole("dialog", { name: "我的物品" });
    await equipment.getByRole("button", { name: "角色", exact: true }).click();
    await equipment.getByRole("searchbox", { name: "搜索车手" }).fill("bongyeom");
    await equipment.locator("[data-character-id=bongyeom]").click();
    await equipment.getByRole("button", { name: "确定" }).click();
    await expect(page.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();

    await page.route(riderUrl, (route) => route.fulfill({ status: 503 }));
    await page.keyboard.press("F5");
    await expect(page.getByRole("alert")).toContainText("bongyeom");
    const card = action(page, "tracks");
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleName(/城镇 运河/);
    await expectCanalCard(page);
    await expect(page.locator("[data-current-character-name]")).toContainText("凤炎");
    await page.unroute(riderUrl);
    await page.getByRole("button", { name: "重试" }).click();
    await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "racing");
    expect(await page.evaluate(() => (window as any).kartGame.snapshot())).toMatchObject({
      track: "village_I04", kart: "cotton1", characterId: "bongyeom", totalLaps: 3,
    });
    await page.keyboard.press("Escape");
    await page.locator('[data-pause-overlay] [data-modal-action="quit"]').click();
    await expect(card).toBeVisible();
    await expectCanalCard(page);
    await expect(page.locator('[data-equipment-preview][data-preview-state="ready"]')).toBeVisible();
    expect(staticSidecarRequests).toEqual([]);
  } finally {
    await page.close();
  }
});

test("single-player entry opens the practice room and shows the project intro panel", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await page.goto(url);
    await page.getByRole("button", { name: "单人计时赛" }).click();
    const room = page.locator(".trial-room");
    await expect(room).toBeVisible();
    expect(await room.locator(".trial-stage").boundingBox()).toEqual({ x: 42, y: 126, width: 940, height: 349 });
    expect(await action(page, "start").boundingBox()).toEqual({ x: 787, y: 480, width: 196, height: 64 });
    await expect(room.locator(".project-intro h2")).toHaveText("项目简介");
    await expect(room.getByText("用 Web 技术忠实还原 GF3044 单机版画面、车辆、赛道和驾驶手感")).toBeVisible();
    await expect(room.getByText(/原版资源解包与溯源、RHO5 赛道导出、Three\.js \/ WebGL 渲染、原版二进制对齐的车辆物理、原生按键回放与差分测试、位图 UI 字体与原始控件资源/)).toBeVisible();
    await action(page, "tracks").click();
    const dialog = page.getByRole("dialog", { name: "选择赛道" });
    await expect(dialog).toHaveCSS("background-image", /tracks\/panel\.png/);
    await dialog.getByRole("searchbox").fill("village_I04");
    await dialog.locator("[data-track-id=village_I04]").click();
    await dialog.getByRole("button", { name: "确认" }).click();
    await expect(room.locator(".project-intro h2")).toHaveText("项目简介");
    await room.getByRole("button", { name: "无限", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "速度频道" })).toHaveAttribute("data-value", "cn-s4");
  } finally {
    await page.close();
  }
});
