import { expectCentered, expectEntry, expectKartSearch, expectTargets, viewports } from "./support/entry-controls";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import sirv from "sirv";
import { test, expect, type Page, type WebSocketRoute } from "playwright/test";
import { packSeatSnapshot, unpackSeatSnapshot, WIRE_VERSION } from "../src/online/simulation/wire";
import { lockGrid, loadCatalog } from "../server/catalog";
import { createWorld, loadKartConfigs, loadTrackScene, readManifest, type PackManifest } from "../src/online/simulation";

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path));
test.use({ launchOptions: { executablePath, args: ["--enable-unsafe-swiftshader"] } });

async function site(dir: string) {
  const server = createServer(sirv(dir));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string" || address.port === 5173) throw Error("测试端口错误");
  return { url: "http://127.0.0.1:" + address.port, close: () => server.close() };
}

const action = (page: Page, name: string) => page.locator('[data-duel-action="' + name + '"]');
const code = "GVFA9G";
const account = { nickname: "弯道最后一秒才开始漂移呀", experience: 128, level: 2, races: 21, wins: 3, finishes: 7 };
const raceId = "12345678-aaaa-4bbc-aabb-0123456789ab";
const dir = resolve("dist-online/site");
const read = async (path: string) => readFileSync(resolve(dir, path));

test("static time trial ignores invitations and never opens an online connection", async ({ page }) => {
  test.skip(!existsSync("dist-time-trial/index.html"), "npm run build:time-trial");
  const host = await site("dist-time-trial");
  const requests: string[] = [];
  page.on("request", req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith("/api/") || (url.protocol.startsWith("http") && url.origin !== host.url)) {
      requests.push(req.url());
    }
  });
  page.on("websocket", socket => requests.push(socket.url()));
  try {
    await page.goto(host.url + "/?duel=" + code);
    await expectEntry(page);
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await expect(page.locator(".trial-header")).toBeVisible();
    await expect(page.locator("[data-duel-entry], #nickname")).toHaveCount(0);
    await page.getByRole("button", { name: "返回入口" }).click();
    await expectEntry(page);
    expect(requests).toEqual([]);
    await page.route("https://kart.yicong.me/**", route => route.fulfill({ body: "online" }));
    await page.getByRole("button", { name: "多人竞速赛" }).click();
    await expect(page).toHaveURL("https://kart.yicong.me/?duel");
    await page.goto(host.url + "/?duel=" + code.toLowerCase());
    await expectEntry(page);
    await page.getByRole("button", { name: "多人竞速赛" }).click();
    await expect(page).toHaveURL("https://kart.yicong.me/?duel=" + code);
  } finally { host.close(); }
});

test.describe("packed multiplayer client", () => {
  test.skip(!existsSync(resolve(dir, "duel.json")), "npm run build:online");
  let host: Awaited<ReturnType<typeof site>>;
  let manifest: PackManifest;
  let catalog: ReturnType<typeof loadCatalog>;
  test.beforeAll(async () => {
    manifest = await readManifest(read);
    catalog = loadCatalog(dir, manifest);
    host = await site(dir);
  });
  test.afterAll(() => host?.close());
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/catalog", route => route.fulfill({ json: catalog }));
    await page.route("**/api/account", route => route.fulfill({ json: { registered: true, account } }));
    await page.route("**/api/ticket", route => route.fulfill({ json: { ticket: "fixture" } }));
  });

  test("online entry defers identity until multiplayer and returns from nickname or lobby", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", req => { if (new URL(req.url()).pathname.startsWith("/api/")) requests.push(req.url()); });
    page.on("websocket", ws => requests.push(ws.url()));
    await page.goto(host.url + "/?gf3044ModelOutline=0");
    await expectEntry(page);
    await page.getByRole("button", { name: "单人计时赛" }).click();
    await page.getByRole("button", { name: "返回入口" }).click();
    await expectEntry(page);
    expect(requests).toEqual([]);
    await page.route("**/api/account", route => route.fulfill({ json: { registered: false } }), { times: 1 });
    await page.getByRole("button", { name: "多人竞速赛" }).click();
    await expect(page.locator("#nickname")).toBeFocused();
    expect(new URL(page.url()).searchParams.get("gf3044ModelOutline")).toBe("0");
    await action(page, "entry").click();
    await expectEntry(page);
    await page.getByRole("button", { name: "多人竞速赛" }).press("Enter");
    await expect(action(page, "create")).toBeVisible();
    await action(page, "practice").click();
    await expectEntry(page);
  });

  test("identity failure, normalized conflict, invitation and room limits preserve input", async ({ page }) => {
    let unavailable = true;
    let registered = false;
    const names: string[] = [];
    await page.route("**/api/account", route => {
      if (unavailable) return route.fulfill({ status: 503, json: {} });
      if (route.request().method() === "POST") {
        const { nickname } = route.request().postDataJSON();
        names.push(nickname);
        if (names.length === 1) return route.fulfill({ status: 409, json: { message: "昵称已被使用，请换一个" } });
        registered = true;
      }
      return route.fulfill({ json: { registered, account: registered ? account : undefined } });
    });
    let error = "房间已满，最多 8 人";
    await page.routeWebSocket("**/race", ws => ws.onMessage(() => ws.send(JSON.stringify({ type: "error", message: error }))));
    await page.goto(host.url + "/?duel=" + code.toLowerCase());
    const alert = page.getByRole("alert");
    await expect(alert).toHaveText("暂时无法验证身份，请重试");
    unavailable = false;
    const submit = action(page, "create-name");
    await submit.click();
    const input = page.locator("#nickname");
    for (const value of ["", "__", "一", "十".repeat(13), "小 路", "小🐎"]) {
      await input.fill(value);
      await submit.click();
      await expect(input).toHaveAttribute("aria-invalid", "true");
    }
    await input.fill("　小ＫＡＲＴ９　");
    await submit.click();
    await expect(alert).toHaveText("昵称已被使用，请换一个");
    await expect(input).toHaveValue("　小ＫＡＲＴ９　");
    await input.fill(account.nickname);
    await submit.click();
    await expect(alert).toHaveText(error);
    expect(names).toEqual(["小KART9", account.nickname]);
    await expect(page.getByLabel("房号")).toHaveValue(code);
    error = "在线人数达到上限";
    await action(page, "create").click();
    await expect(alert).toHaveText(error);
    await page.getByLabel("房号").fill("abc001");
    await action(page, "join").click();
    await expect(alert).toHaveText("房号无效");
  });

  test("records paginate, retry, show DNF, invalid status and personal lap splits", async ({ page }) => {
    const row = { raceId, status: "finished", startedAt: 100, trackId: "village_I04", kartId: "cotton6",
      playerCount: 2, seat: 0, rank: null, finishMs: null, bestLapMs: 50452, dnfReason: "left",
      xpAwarded: 0, participationXp: 0, finishXp: 0, placeXp: 0, laps: 3 };
    let attempt = 0;
    await page.route("**/api/account/history?*", route => {
      if (!attempt++) return route.fulfill({ status: 500, json: {} });
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      return route.fulfill({ json: cursor ? { items: [{ ...row, status: "invalid" }] }
        : { items: [row], nextCursor: "100:" + raceId } });
    });
    await page.route("**/api/account/battle/*", route => route.fulfill({ json: { battle: {
      ...row, lapTimes: [50452], results: [{ ...row, nickname: account.nickname }],
    } } }));
    await page.goto(host.url + "/?duel");
    await action(page, "records").click();
    await action(page, "retry").click();
    await action(page, "next").click();
    await expect(action(page, "detail")).toContainText("本局无效");
    await action(page, "prev").click();
    await action(page, "detail").click();
    await expect(page.locator(".duel-scores")).toContainText("DNF 退赛");
    await action(page, "laps").click();
    await expect(page.locator(".duel-detail")).toContainText("00:50.452");
    await page.keyboard.press("Escape");
    await action(page, "lobby").click();
    await expect(action(page, "create")).toBeVisible();
  });

  test("eight seats, stale resource response, retry, wire4, results and rematch", async ({ page }, testInfo) => {
    test.setTimeout(75_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    const track = catalog.tracks.find(t => t.id === "village_I04")!;
    const players = Array.from({ length: 8 }, (_, seat) => ({
      seat, nickname: seat === 4 ? account.nickname : "一起去城镇高速公路漂移" + seat,
      kartId: seat === 7 ? "saber6" : "cotton6", connected: true, loaded: seat !== 4, ready: seat !== 4,
    }));
    const grid = lockGrid(manifest, track, players);
    const info = { type: "room", code, phase: "waiting", host: 4, players, trackId: track.id, laps: track.laps,
      speed: "cn-s7", specId: grid.specId, entries: grid.entries, revision: 1, now: 0, startsAt: 0,
      raceId: "", build: catalog.build, invalid: false, results: [] };
    let peer: WebSocketRoute;
    const sent: Record<string, unknown>[] = [];
    await page.routeWebSocket("**/race", ws => {
      peer = ws;
      ws.onMessage(text => {
        const message = JSON.parse(String(text));
        sent.push(message);
        if (message.type === "hello") {
          ws.send(JSON.stringify({ type: "welcome", code, token: "test", seat: 4 }));
          ws.send(JSON.stringify(info));
        }
        if (message.type === "ping") ws.send(JSON.stringify({ type: "pong", sent: message.sent, now: 0 }));
      });
    });
    let failure = true;
    await page.route("**/saber6/kart.glb.gz", route => failure ? route.fulfill({ body: "invalid" }) : route.continue());
    await page.goto(host.url + "/?trial=1");
    await page.getByRole("combobox", { name: "物理内核" }).click();
    await page.getByRole("option", { name: "TS", exact: true }).click();
    await page.goto(host.url + "/?duel=" + code);
    await expect(page.getByRole("combobox", { name: "物理内核" })).toHaveCount(0);
    await expect(action(page, "retry")).toBeVisible({ timeout: 20000 });
    expect(sent).toContainEqual(expect.objectContaining({ type: "loadFailed", revision: 1 }));
    failure = false;
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let waiting = false;
    await page.route("**/saber6/kart.glb.gz", async route => {
      waiting = true;
      await hold;
      await route.continue();
    }, { times: 1 });
    await action(page, "retry").click();
    await expect.poll(() => waiting).toBe(true);
    const send = (extra: object = {}) => peer.send(JSON.stringify({ ...info, ...extra }));
    info.revision = 2;
    send();
    await expect(action(page, "retry")).toBeHidden();
    release();
    await expect.poll(() => sent.filter(m => m.type === "loaded").map(m => m.revision), { timeout: 16000 }).toEqual([2]);
    players[4].loaded = true;
    send();
    const start = action(page, "start");
    await expect(start).toBeEnabled();
    await expect(start).toHaveAccessibleName("开始比赛");
    expect(await start.evaluate(el => getComputedStyle(el, "::before").backgroundImage)).toContain("repeating-conic-gradient");
    const enabledColor = await start.evaluate(el => getComputedStyle(el).backgroundImage);
    for (const key of ["loaded", "connected", "ready"] as const) {
      players[0][key] = false;
      send();
      await expect(start).toBeDisabled();
      expect(await start.evaluate(el => getComputedStyle(el).backgroundImage)).not.toBe(enabledColor);
      if (key === "ready") await page.screenshot({ path: testInfo.outputPath("not-ready.png") });
      players[0][key] = true;
      send();
      await expect(start).toBeEnabled();
    }
    for (const { width, height } of viewports) {
      await page.setViewportSize({ width, height });
      const seats = page.locator(".duel-place");
      await expect(seats).toHaveCount(8);
      expect(await seats.evaluateAll(rows => rows.every(row => {
        const name = row.querySelector(".duel-identity")!.getBoundingClientRect();
        const status = row.querySelector(".duel-status")!.getBoundingClientRect();
        return name.right + 7 <= status.left && status.right <= innerWidth && row.getBoundingClientRect().height >= 44;
      }))).toBe(true);
      expect(await page.locator(".duel-page").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expectTargets(page.locator(".duel-button:visible"));
      await page.screenshot({ path: testInfo.outputPath("room-" + width + ".png") });
      for (const name of ["track", "kart"]) {
        await action(page, name).click();
        const dialog = page.locator("dialog.duel-picker");
        await expectCentered(dialog);
        if (name === "kart") {
          await expectKartSearch(dialog, dialog.locator(".duel-options button"));
          await dialog.getByLabel("分级", { exact: true }).selectOption({ label: "R4" });
          await dialog.getByLabel("类型", { exact: true }).selectOption({ label: "竞速车" });
          await expect(dialog.locator(".duel-options small").first()).toHaveText("R4 · 竞速车");
          await dialog.locator(".duel-options button").first().click();
          await expect(dialog.locator(".duel-draft")).toContainText("R4 · 竞速车");
          await expect(dialog.locator(".inventory-card-portrait:not([data-portrait-state=ready])")).toHaveCount(0, { timeout: 15000 });
        }
        await page.screenshot({ path: testInfo.outputPath(name + "-" + width + ".png") });
        if (name === "track") {
          await dialog.getByRole("searchbox").fill("missing_track_id");
          await expect(dialog.getByText("没有匹配项")).toBeVisible();
          await expectCentered(dialog);
        }
        await action(page, "cancel").click();
        await expect(action(page, name)).toBeFocused();
      }
    }
    await page.locator('.duel-place[data-self]').click();
    await expect(page.locator(".duel-detail")).toContainText(account.nickname);
    await page.keyboard.press("Escape");
    await action(page, "track").click();
    await expect(page.locator(".duel-options img").first()).toBeVisible();
    expect(await page.locator(".duel-options button").evaluateAll(options =>
      options.every(option => option.scrollHeight <= option.clientHeight))).toBe(true);
    await page.getByLabel("搜索赛道").fill("village");
    await page.locator('[data-id="village"]').click();
    await action(page, "cancel").click();
    expect(sent.some(m => m.type === "selectTrack")).toBe(false);
    await action(page, "track").click();
    await page.locator('[data-id="village"]').click();
    await action(page, "confirm").click();
    await expect(start).toBeDisabled();
    send();
    await expect(start).toHaveAttribute("aria-busy", "true");
    peer!.send(JSON.stringify({ type: "error", message: "该赛道暂不可用" }));
    await expect(start).toBeEnabled();
    await action(page, "kart").click();
    const first = await page.locator(".duel-options button").first().getAttribute("data-id");
    await action(page, "next").click();
    await expect(page.locator(".duel-options button").first()).not.toHaveAttribute("data-id", first!);
    await page.getByLabel("搜索车辆").fill("saber6");
    await page.locator('[data-id="saber6"]').click();
    await action(page, "confirm").click();
    await expect(start).toBeDisabled();
    peer!.send(JSON.stringify({ type: "error", message: "该车辆暂不可用" }));
    await expect(start).toBeEnabled();
    await start.press("Enter");
    await expect(start).toBeDisabled();
    send();
    await start.press("Enter");
    expect(sent.filter(message => message.type === "start")).toHaveLength(1);
    await expect.poll(() => sent.map(m => m.type)).toContain("start");
    expect(sent).toContainEqual(expect.objectContaining({ type: "selectTrack", revision: 2, trackId: "village" }));
    expect(sent).toContainEqual(expect.objectContaining({ type: "selectKart", revision: 2, kartId: "saber6" }));
    const world = createWorld({ spec: { ...grid, raceId }, module: new WebAssembly.Module(await read("duel.wasm")),
      configs: await loadKartConfigs(read, manifest), scene: await loadTrackScene(read, manifest, track.id) });
    send({ phase: "grid", raceId });
    const snapshot = world.snapshotFor(4, { ack: 0, now: 0, lastInputStep: 0 });
    expect(snapshot[1]).toBe(WIRE_VERSION);
    peer!.send(Buffer.from(snapshot));
    await expect.poll(() => sent.filter(message => message.type === "gridReady")).toEqual([
      { type: "gridReady", revision: 2, raceId, specId: grid.specId, build: catalog.build },
    ]);
    await expect(page.locator("[data-countdown-layer]")).toBeHidden();
    send({ phase: "countdown", startsAt: 3200, raceId });
    send({ phase: "grid", raceId });
    peer!.send(Buffer.from(snapshot));
    await expect(page.locator(".duel-rival")).toBeHidden();
    await expect(page.locator(".duel-race .race-hud")).toHaveAttribute("data-hud-era", "late");
    await expect(page.locator(".duel-race .race-driver")).toBeHidden();
    const place = page.locator(".duel-race .race-place");
    await expect(place).toHaveAttribute("aria-label", "第 5 名，共 8 位车手");
    await expect(place).toHaveCSS("--rank", "5");
    await expect(place).toHaveCSS("--racers", "8");
    await expect(page.locator("[data-minimap-road] circle:visible")).toHaveCount(7);
    const rows = page.locator(".duel-standing");
    await expect(page.locator(".duel-standing[data-self] .duel-self")).toBeVisible();
    await expect(rows.locator(".duel-nickname")).toHaveText(players.map(player => player.nickname));
    await expect(rows.locator(".duel-standing-rank")).toHaveText(["1", "2", "3", "4", "5", "6", "7", "8"]);
    const self = page.locator(".duel-standing[data-self]");
    await expect(self).toHaveAttribute("title", account.nickname);
    const labels = page.locator(".duel-name:visible");
    await expect(labels).toHaveCount(0);
    await expect(labels.first()).toBeVisible({ timeout: 10000 });
    expect(sent.filter(message => message.type === "gridReady")).toHaveLength(1);
    await expect(page.locator('.duel-name[data-seat="4"]')).toBeHidden();
    const session = await page.context().newCDPSession(page);
    for (const [width, height] of [[1280, 800], [844, 390], [667, 375]]) {
      await session.send("Emulation.setTouchEmulationEnabled", { enabled: width < 1000 });
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect.poll(() => page.evaluate(() => {
        const rect = (node: Element) => node.getBoundingClientRect();
        const list = rect(document.querySelector(".duel-standings")!);
        const overlaps = (a: DOMRect, b: DOMRect) =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const hud = document.querySelectorAll(".race-place, .race-portrait, .race-slots, .race-map, .race-actions, .touch-controls");
        const tags = [...document.querySelectorAll(".duel-name")].filter(node => getComputedStyle(node).visibility === "visible").map(rect);
        const rank = rect(document.querySelector(".race-place")!);
        return !overlaps(rank, rect(document.querySelector(".race-slots")!)) &&
          ![...hud].some(node => overlaps(list, rect(node))) && tags.length > 0 &&
          tags.every((tag, i) => tag.left >= 0 && tag.right <= innerWidth && tag.top >= 0 &&
            !overlaps(tag, list) && !tags.slice(i + 1).some(other => overlaps(tag, other)));
      })).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("standings-" + width + ".png") });
    }
    const next = (step: number, disconnected = 0, dnfBefore = 0) => {
      world.step({ step, masks: new Uint8Array(8), disconnected, dnfBefore });
      return unpackSeatSnapshot(world.snapshotFor(4, { ack: 0, now: step * 2, lastInputStep: 0 }));
    };
    const changed = next(1, 1 << 3);
    // Two remote finishers share first place. A third retains their seat offline.
    for (const driver of changed.remotes) {
      if (driver.seat === 2 || driver.seat === 6) {
        Object.assign(driver, { rank: 1, finished: true, terminalStep: 1 });
      } else driver.rank = [3, 4, 1, 6, 5, 7, 1, 8][driver.seat];
    }
    changed.local.rank = 5;
    peer!.send(Buffer.from(packSeatSnapshot(changed)));
    await expect(rows.nth(0)).toHaveAttribute("data-seat", "2");
    await expect(rows.nth(1)).toHaveAttribute("data-seat", "6");
    await expect(rows.nth(1)).toContainText("完赛");
    await expect(page.locator('.duel-standing[data-seat="3"]')).toContainText("离线");
    await expect(page.locator('.duel-name[data-seat="2"]')).toBeHidden();
    const watching = next(2, 0, 1 << 4);
    peer!.send(Buffer.from(packSeatSnapshot(watching)));
    await expect(self).toContainText("DNF");
    await expect(rows.last()).toHaveAttribute("data-self", "");
    await expect(page.locator('.duel-standing[data-seat="3"]')).not.toContainText("离线");
    await expect(page.locator(".duel-standing[data-follow]")).toHaveAttribute("data-seat", String(watching.follow!.seat));
    const followed = watching.remotes.find(driver => driver.seat === watching.follow!.seat)!;
    await expect(place).toHaveCSS("--rank", String(followed.rank));
    await expect(page.locator(`.duel-name[data-seat="${watching.follow!.seat}"]`)).toBeHidden();
    const results = players.map(player => ({ ...player, rank: player.seat < 2 ? 1 : null,
      timeMs: player.seat < 2 ? 150000 : null, gapMs: 0, bestLapMs: 50000, dnfReason: "timeout", xpAwarded: 2 }));
    send({ phase: "results", raceId, results });
    await expect(page.locator(".duel-scores tbody tr")).toHaveCount(8);
    await expect(page.locator(".duel-tie")).toHaveCount(2);
    await expect(rows).toHaveCount(0);
    await expect(labels).toHaveCount(0);
    await action(page, "rematch").click();
    await expect.poll(() => sent.some(m => m.type === "rematch" && m.raceId === raceId)).toBe(true);
    send({ revision: 3 });
    send({ phase: "results", raceId, results });
    peer!.send(Buffer.from(snapshot));
    await expect(start).toBeVisible();
    expect(errors).toEqual([]);
  });
});
