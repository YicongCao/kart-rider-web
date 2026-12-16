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

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path));
test.use({ launchOptions: { executablePath, args: ["--enable-unsafe-swiftshader"] } });

const action = (page: Page, name: string) => page.locator('[data-duel-action="' + name + '"]');
const rows = (page: Page) => page.locator(".duel-chat-row");
const site = resolve("dist-online/site");

async function startServer() {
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
  const server = createDuelServer(site, origin, rooms, () => now);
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
