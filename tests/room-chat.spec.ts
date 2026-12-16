import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import type { Duplex } from "node:stream";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "playwright/test";
import { createDuelServer } from "../server/http";
import { Rooms } from "../server/rooms";
import { loadRuntime } from "../server/runtime";
import { openBattleStore } from "../server/settlement";
import { createWorld } from "../src/online/simulation";
import { CP3_BYTES, CP4_BYTES, unpackSeatSnapshot } from "../src/online/protocol";
import { HUD_ERA_STORAGE_KEY } from "../src/ui/hud-era";

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path));
test.use({ launchOptions: { executablePath, args: ["--enable-unsafe-swiftshader"] } });

const action = (page: Page, name: string) => page.locator('[data-duel-action="' + name + '"]');
const rows = (page: Page) => page.locator(".duel-chat-row");
const site = resolve("dist-online/site");

async function startServer(realTime = false) {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string" || address.port === 5173) throw Error("test port");
  await new Promise<void>(done => probe.close(() => done()));
  const origin = "http://127.0.0.1:" + address.port;
  const build = JSON.parse(readFileSync(join(site, "duel.json"), "utf8"));
  const runtime = await loadRuntime(site, build, { createWorld });
  const dir = mkdtempSync(join(tmpdir(), "room-chat-"));
  const store = openBattleStore(site, dir, join(dir, "accounts.sqlite"));
  const rooms = new Rooms({ ...runtime, accounts: store.accounts, limit: 2, save() {} });
  let now = 0;
  const server = createDuelServer(site, origin, rooms, realTime ? undefined : () => now);
  let latest: Duplex;
  server.on("upgrade", (_, socket) => { latest = socket; });
  server.listen(address.port, "127.0.0.1");
  await once(server, "listening");
  expect(server.address()).toMatchObject({ port: address.port });
  return {
    origin,
    next(ms = 1000) { now += ms; },
    disconnectGuest() { latest.destroy(); },
    async close() {
      await new Promise<void>(done => server.close(() => done()));
      store.close();
      rmSync(dir, { recursive: true });
    },
  };
}

interface GridLog {
  acknowledgements: number[];
  signals: { at: number; signal: string }[];
  sounds: { at: number; signal: string }[];
  inputs: number[];
}

async function observeGrid(page: Page) {
  await page.evaluate(() => {
    const log: GridLog = { acknowledgements: [], signals: [], sounds: [], inputs: [] };
    Object.assign(window, { gridLog: log });
    const now = () => performance.timeOrigin + performance.now();
    const layer = document.querySelector("[data-countdown-layer]")!;
    const signal = () => layer.querySelector<HTMLElement>("[data-signal]:not([hidden])")?.dataset.signal ?? "";
    new MutationObserver(() => {
      if (!layer.classList.contains("is-hidden") && signal() !== log.signals.at(-1)?.signal) {
        log.signals.push({ at: now(), signal: signal() });
      }
    }).observe(layer, { attributes: true, subtree: true });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      if (!this.loop && (this.src.startsWith("blob:") || /count(down|-go)\.flac/.test(this.src))) {
        log.sounds.push({ at: now(), signal: signal() });
      }
      return play.call(this);
    };
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function(data) {
      if (typeof data === "string") {
        const message = JSON.parse(data);
        if (message.type === "gridReady") log.acknowledgements.push(now());
        if (message.type === "input") log.inputs.push(message.mask);
      }
      send.call(this, data);
    };
  });
  return () => page.evaluate(() => (window as typeof window & { gridLog: GridLog }).gridLog);
}

test("two real clients wait for the visible grid, play all cues and carry held throttle into step one", async ({ browser }) => {
  test.skip(!existsSync(join(site, "duel.json")), "npm run build:online");
  test.setTimeout(60000);
  const server = await startServer(true);
  const host = await browser.newPage();
  const guest = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const errors: string[] = [];
  const countdowns: { now: number; startsAt: number; raceId: string }[] = [];
  const firstInputs = new Map<number, number>();
  try {
    await guest.addInitScript(key => {
      localStorage.setItem(key, "early");
      Reflect.deleteProperty(Element.prototype, "checkVisibility");
    }, HUD_ERA_STORAGE_KEY);
    for (const [page, name] of [[host, "房主"], [guest, "客人"]] as const) {
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", response => {
        if (response.status() >= 400) errors.push(response.status() + " " + new URL(response.url()).pathname);
      });
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
        if (typeof payload !== "string") {
          const { step, local } = unpackSeatSnapshot(new Uint8Array(payload));
          if (step > 0 && !firstInputs.has(local.seat)) firstInputs.set(local.seat, local.mask);
          return;
        }
        const message = JSON.parse(payload);
        if (message.phase === "countdown") {
          const { raceId, now, startsAt } = message;
          countdowns.push({ raceId, now, startsAt });
        }
      }));
      await page.goto(server.origin + "/?duel");
      await page.locator("#nickname").fill(name);
      await action(page, "create-name").click();
      await expect(action(page, "create")).toBeVisible();
    }
    const oldBuild = process.env.MP_PREVIOUS_BUILD ?? "previous";
    const rejected = await host.request.post(server.origin + "/api/ticket", {
      headers: { Origin: server.origin }, data: { build: oldBuild },
    });
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({ code: "version" });
    await action(host, "create").click();
    await guest.getByLabel("房号").fill(await host.locator("[data-room-code]").innerText());
    await action(guest, "join").tap();
    await expect(action(guest, "ready")).toBeEnabled({ timeout: 20000 });
    await guest.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function() {
        if (this.dataset.signal !== "3") return decode.call(this);
        HTMLImageElement.prototype.decode = decode;
        return Promise.reject(Error("grid image unavailable"));
      };
    });
    await action(guest, "ready").tap();
    await action(host, "start").click();
    await expect(host.locator(".duel-reason")).toContainText("比赛加载失败");
    await expect(action(guest, "ready")).toHaveText("准备");
    await expect(action(guest, "ready")).toBeEnabled({ timeout: 20000 });
    const readHost = await observeGrid(host);
    const readGuest = await observeGrid(guest);
    await action(guest, "ready").tap();
    await guest.locator("#game-canvas").evaluate(canvas => { canvas.style.visibility = "hidden"; });
    await action(host, "start").click();
    await expect.poll(async () => (await readHost()).acknowledgements.length).toBe(1);
    await expect(guest.locator(".race-hud")).toHaveAttribute("data-hud-era", "early");
    await host.keyboard.down("ArrowUp");
    await guest.waitForTimeout(1800);
    expect(await readGuest()).toEqual({ acknowledgements: [], signals: [], sounds: [], inputs: [] });
    expect(await readHost()).toMatchObject({ signals: [], sounds: [], inputs: [] });
    expect(countdowns).toEqual([]);
    await guest.locator("#game-canvas").evaluate(canvas => { canvas.style.visibility = ""; });
    await expect.poll(async () => (await readGuest()).acknowledgements.length).toBe(1);
    await expect.poll(() => countdowns.length).toBe(2);
    expect(countdowns[0]).toEqual(countdowns[1]);
    expect(countdowns[0].startsAt).toBe(countdowns[0].now + 3200);
    await guest.keyboard.down("ArrowUp");
    await expect.poll(async () => (await readGuest()).sounds.length).toBe(4);
    await expect.poll(async () => (await readHost()).sounds.length).toBe(4);
    await expect.poll(() => firstInputs.size).toBe(2);
    expect([...firstInputs.values()]).toEqual([1, 1]);
    const last = (await readGuest()).acknowledgements[0];
    for (const read of [readHost, readGuest]) {
      const log = await read();
      expect(log.acknowledgements).toHaveLength(1);
      expect(log.inputs[0]).toBe(1);
      for (const events of [log.signals, log.sounds]) {
        expect(events.map(event => event.signal)).toEqual(["3", "2", "1", "开始"]);
        expect(events[0].at - last).toBeGreaterThanOrEqual(1000);
      }
      console.log("grid", { oldBuild, rejected: rejected.status(), countdown: countdowns[0],
        signals: log.signals.map(event => event.at - last), sounds: log.sounds.map(event => event.at - last) });
    }
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([host.close(), guest.close()]);
    await server.close();
  }
});

async function shot(page: Page, name: string) {
  if (process.env.CHAT_OUTPUT) await page.screenshot({ path: join(process.env.CHAT_OUTPUT, name + ".png") });
}

async function checkControls(page: Page, names: string[]) {
  for (const name of names) {
    const control = action(page, name);
    await expect(control).toBeInViewport({ ratio: 1 });
    expect(await control.evaluate(button => {
      const box = button.getBoundingClientRect();
      return box.height >= 44 && box.width >= 44 &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
  }
}

test("two seated clients chat, scroll, reconnect and start on desktop and landscape touch", async ({ browser }) => {
  test.skip(!existsSync(join(site, "duel.json")), "npm run build:online");
  test.setTimeout(90000);
  const host = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const guest = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const outside = await browser.newPage();
  const errors: string[] = [];
  const sizes = new Set<number>();
  host.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
    if (typeof payload === "string") return;
    const snapshot = unpackSeatSnapshot(new Uint8Array(payload));
    sizes.add(snapshot.checkpoint.length);
    sizes.add(payload.length);
  }));
  const server = await startServer();
  try {
    for (const [page, name] of [[host, "小飞侠"], [guest, "弯道高手"], [outside, "另一房主"]] as const) {
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", response => {
        if (response.status() >= 400) errors.push(response.status() + " " + new URL(response.url()).pathname);
      });
      await page.goto(server.origin + "/?duel");
      await page.locator("#nickname").fill(name);
      await action(page, "create-name").click();
      await expect(action(page, "create")).toBeVisible();
    }
    await action(outside, "create").click();
    await expect(outside.locator("[data-room-code]")).toBeVisible();
    await action(host, "create").click();
    const code = await host.locator("[data-room-code]").innerText();
    const input = host.getByLabel("聊天消息");
    await input.fill("等你");
    await guest.getByLabel("房号").fill(code);
    await action(guest, "join").tap();
    await expect(action(guest, "ready")).toBeEnabled({ timeout: 20000 });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("等你");
    await input.dispatchEvent("compositionstart");
    await input.press("Enter");
    await input.dispatchEvent("compositionend");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Enter", repeat: true });
    await input.press("Escape");
    await expect(action(host, "chat")).toBeFocused();
    await action(host, "chat").click();
    await input.fill("🏁".repeat(81));
    await input.press("Enter");
    await expect(host.locator(".duel-chat-notice")).toContainText("80");
    await expect(input).toHaveValue("🏁".repeat(81));
    await expect(rows(host)).toHaveCount(0);
    const html = "<b>你好</b><img src=x onerror=alert(1)>";
    await input.fill(html);
    await input.press("Enter");
    await expect(rows(host)).toHaveText(["01小飞侠：" + html]);
    await expect(action(guest, "chat")).toHaveAttribute("data-unread", "");
    await action(guest, "chat").tap();
    await expect(rows(guest)).toHaveText(["01小飞侠：" + html]);
    await expect(rows(guest).locator("img, b")).toHaveCount(0);
    await input.fill("再来一局！");
    await action(host, "chat-send").click();
    await expect(host.locator(".duel-chat-notice")).toHaveText("发送太快，请稍后再试");
    await expect(input).toHaveValue("再来一局！");
    server.next();
    await action(host, "chat-send").click();
    await expect(rows(guest)).toHaveCount(2);
    await expect(input).toHaveValue("");
    await checkControls(host, ["chat", "chat-send", "chat-quick", "start", "kart", "leave"]);
    await shot(host, "desktop");
    await action(host, "chat-quick").click();
    await expect(action(host, "chat-preset").last()).toBeInViewport({ ratio: 1 });
    await checkControls(host, ["chat", "chat-send", "chat-quick", "start", "kart", "leave"]);
    await shot(host, "presets-1280");
    await action(host, "chat-preset").first().press("Escape");
    await expect(action(host, "chat-preset").first()).toBeHidden();
    await expect(action(host, "chat-quick")).toBeFocused();
    for (const [width, height] of [[844, 390], [640, 320], [667, 375]]) {
      await guest.setViewportSize({ width, height });
      const controls = ["chat", "chat-send", "chat-quick", "ready", "kart", "leave"];
      await checkControls(guest, controls);
      await shot(guest, "chat-" + width);
      await action(guest, "chat-quick").tap();
      const choices = action(guest, "chat-preset");
      await expect(choices).toHaveCount(8);
      await expect(choices).toHaveText([
        "大家好，请多关照！", "请稍等，我换辆车。", "房主，换张图好吗？", "我准备好啦！",
        "人齐啦，开跑吧！", "高手啊，佩服佩服！", "再来一局吧！", "谢谢大家，下次见！",
      ]);
      expect(await choices.evaluateAll(list => list.every(item => item.getBoundingClientRect().height >= 44))).toBe(true);
      await choices.last().scrollIntoViewIfNeeded();
      await expect(choices.last()).toBeInViewport({ ratio: 1 });
      await checkControls(guest, ["chat", "ready", "leave"]);
      await shot(guest, "presets-" + width);
      await action(guest, "chat-quick").tap();
      await action(guest, "chat").tap();
      await expect(guest.locator(".duel-chat")).toBeHidden();
      await expect(guest.locator(".duel-place")).toHaveCount(8);
      await checkControls(guest, ["chat", "ready", "leave"]);
      await shot(guest, "closed-" + width);
      await action(guest, "chat").tap();
    }
    const log = host.getByRole("log");
    await guest.getByLabel("聊天消息").fill("手输草稿");
    for (let i = 0; i < 8; i++) {
      if (i === 6) {
        expect(await log.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        await log.evaluate(el => { el.scrollTop = 0; });
      }
      server.next(2000);
      await action(guest, "chat-quick").tap();
      const preset = action(guest, "chat-preset").nth(i);
      const text = await preset.innerText();
      await preset.tap();
      await expect(rows(host)).toHaveCount(i + 3);
      await expect(rows(host).last()).toHaveText("02弯道高手：" + text);
      await expect(rows(guest)).toHaveCount(i + 3);
      await expect(guest.getByLabel("聊天消息")).toHaveValue("手输草稿");
      await expect(action(guest, "ready")).toHaveText("准备");
    }
    await expect(rows(outside)).toHaveCount(0);
    expect(await log.evaluate(el => el.scrollTop)).toBe(0);
    server.disconnectGuest();
    await expect(guest.locator(".duel-busy")).toHaveText("正在重连");
    server.next();
    await input.fill("等你回来");
    await input.press("Enter");
    await expect(action(guest, "ready")).toBeEnabled({ timeout: 20000 });
    await expect(rows(guest)).toHaveCount(11);
    await expect(rows(guest).last()).toHaveText("01小飞侠：等你回来");
    await guest.reload();
    await expect(action(guest, "ready")).toBeEnabled({ timeout: 20000 });
    await action(guest, "chat").tap();
    await expect(rows(guest)).toHaveText(await rows(host).allTextContents());
    server.next();
    await guest.getByLabel("聊天消息").fill("我回来啦！");
    await action(guest, "chat-send").tap();
    await expect(rows(host).last()).toHaveText("02弯道高手：我回来啦！");
    await shot(guest, "resumed");
    await action(guest, "ready").tap();
    await expect(action(guest, "ready")).toHaveText("取消准备");
    server.next(2000);
    await guest.getByLabel("聊天消息").fill("🏁".repeat(80));
    await guest.getByLabel("聊天消息").press("Enter");
    await expect(rows(host).last()).toHaveText("02弯道高手：" + "🏁".repeat(80));
    await expect(action(host, "start")).toBeEnabled();
    await action(host, "start").click();
    await expect.poll(() => sizes.has(CP4_BYTES)).toBe(true);
    expect([...sizes].some(length => length > 82 + CP3_BYTES + 48 && length < CP4_BYTES)).toBe(true);
    await expect(host.locator(".race-hud")).toBeVisible();
    await expect(guest.locator(".duel-chat")).toBeHidden();
    expect(await guest.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
    await shot(guest, "grid");
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([host.close(), guest.close(), outside.close()]);
    await server.close();
  }
});
