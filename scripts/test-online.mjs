import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";

const full = process.argv.includes("--full");
const touchRace = process.argv.includes("--touch");
const jitter = process.argv.includes("--jitter");
const output = resolve(process.env.DUEL_OUTPUT || `test-results/duel-${Date.now()}`);
const records = resolve(output, "races");
mkdirSync(output, { recursive: true });
const probe = createServer();
await new Promise(done => probe.listen(0, "127.0.0.1", done));
const port = Number(process.env.DUEL_UPSTREAM_PORT || probe.address().port);
const publicPort = Number(process.env.DUEL_PROXY_PORT || port);
for (const value of [port, publicPort]) assert.ok(Number.isInteger(value) && value > 0 && value <= 65535 && value !== 5173);
await new Promise(done => probe.close(done));
const base = `http://127.0.0.1:${publicPort}`;
const server = spawn(process.execPath, [process.env.DUEL_SERVER || "dist-online/server.cjs"], {
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", PUBLIC_ORIGIN: base, RACE_DATA: records },
  stdio: "inherit",
});
const errors = [];
const action = (page, name) => page.locator(`[data-duel-action="${name}"]`);
const shot = (page, name) => page.screenshot({ path: resolve(output, `${name}.png`), timeout: 10000 });
let browser;
let pages = [];
const network = { sent: 0, received: 0, dropped: 0, duplicates: 0 };

async function impair(page) {
  await page.routeWebSocket("**/race", route => {
    const peer = route.connectToServer();
    let uplink = 0;
    let downlink = 0;
    route.onMessage(packet => {
      const message = JSON.parse(packet);
      if (message.type === "leave") {
        peer.send(packet);
        return;
      }
      const now = performance.now();
      uplink = Math.max(uplink, now + 30 + (++network.sent * 13) % 31);
      setTimeout(() => {
        peer.send(packet);
        if (message.type === "input" && message.seq % 3 === 1) {
          peer.send(packet);
          network.duplicates++;
        }
      }, uplink - now);
    });
    peer.onMessage(packet => {
      network.received++;
      if (Buffer.isBuffer(packet) && network.received % 5 === 0 &&
          JSON.parse(packet.subarray(2, packet.readUInt16LE() + 2)).step > 0) {
        network.dropped++;
        return;
      }
      const now = performance.now();
      downlink = Math.max(downlink, now + 30 + (network.received * 17) % 31);
      setTimeout(() => route.send(packet), downlink - now);
    });
  });
}

function steer() {
  return new Promise(done => requestAnimationFrame(() => {
    const { info, latest, seat } = window.duelTest.read();
    if (info.phase === "results") return done({ results: info.results, invalid: info.invalid });
    const route = window.duelTest.route();
    const { state, race } = latest.frames[seat];
    const { step, drivers } = latest.snapshot;
    const point = route.query(state.x, state.z, race.routeIndex, state.y);
    const speed = state.planarSpeed;
    const distance = next => (next.s - point.s + route.length) % route.length;
    const cap = next => 114 / Math.max(0.02, Math.abs(next.curvature));
    let target = route.pointAt(point.index + 1);
    let bound = Math.min(42 ** 2, cap(route.pointAt(point.index)));
    for (let offset = 1; offset < route.points.length; offset++) {
      const next = route.pointAt(point.index + offset);
      if (distance(target) < Math.min(22, 7 + speed * 0.55)) target = next;
      if (distance(next) > Math.max(32, speed ** 2 / 34 + speed * 0.08)) break;
      bound = Math.min(bound, cap(next) + 34 * distance(next));
    }
    const angle = Math.atan2(target.p[0] - state.x, target.p[2] - state.z) - state.yaw;
    const error = Math.atan2(Math.sin(angle), Math.cos(angle));
    let turn = Math.abs(error) > 0.032 ? Math.sign(error) : 0;
    if (state.grounded && Math.abs(state.forwardSpeed) > 5 &&
        Math.abs(state.lateralSpeed / state.forwardSpeed) >= 0.21 && turn * state.lateralSpeed < 0) turn = 0;
    const keys = [];
    if (drivers[seat].laps.length < 3 && latest.elapsed >= seat * 1800) {
      if (speed < Math.sqrt(bound) - 2.5) keys.push("ArrowUp");
      if (speed > Math.sqrt(bound)) keys.push("ArrowDown");
      if (turn) keys.push(turn > 0 ? "ArrowLeft" : "ArrowRight");
    }
    const cue = document.querySelector("[data-race-callout]:not([hidden])");
    const split = cue?.querySelector("[data-race-notice]:not([hidden]) strong");
    const lapCue = cue && split && cue.querySelector("img")?.naturalWidth
      ? { kind: cue.dataset.kind, time: split.textContent } : null;
    done({ keys, step, seat, laps: drivers[seat].laps, progress: race.lapProgress, lapCue,
      speed, hits: state.collisionCount, watching: !!document.querySelector(".duel-watching") });
  }));
}

async function touchDriver(page) {
  const connection = await page.context().newCDPSession(page);
  const targets = {};
  for (const [key, control] of Object.entries({
    ArrowUp: "throttle", ArrowDown: "brake", ArrowLeft: "left", ArrowRight: "right",
  })) {
    const box = await page.locator(`[data-control="${control}"]`).boundingBox();
    assert.ok(box);
    targets[key] = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  return async (held, keys) => {
    if (held.join() === keys.join()) return;
    if (held.length) await connection.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    if (keys.length) await connection.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: keys.map((key, id) => ({ ...targets[key], id })),
    });
  };
}

async function drive(page, touch = false) {
  const control = touch ? await touchDriver(page) : undefined;
  let held = [];
  let report = 0;
  let watching = false;
  const cues = [];
  let lastCue = null;
  const end = Date.now() + 255_000;
  while (Date.now() < end) {
    const result = await page.evaluate(steer);
    if (result.results) {
      if (control) await control(held, []);
      else for (const code of held) await page.keyboard.up(code);
      assert.equal(result.invalid, false);
      assert.equal(result.results.length, 2);
      assert.ok(result.results.every(entry => entry.timeMs > 0 && entry.timeMs % 2 === 0));
      assert.deepEqual(cues.map(cue => cue.kind), ["second-lap", "last-lap"]);
      assert.equal(lastCue, null);
      return { results: result.results, watching };
    }
    if (result.lapCue && !lastCue) {
      const split = result.laps[cues.length];
      const time = [Math.floor(split / 60000), Math.floor(split / 1000) % 60, Math.floor(split / 10) % 100]
        .map((part, index) => String(part).padStart(index === 0 ? 1 : 2, "0")).join(":");
      assert.equal(result.lapCue.time, time);
      cues.push(result.lapCue);
      console.log(JSON.stringify({ seat: result.seat, lap: cues.length + 1, cue: result.lapCue, split }));
    }
    lastCue = result.lapCue;
    if (result.step >= report || (!watching && result.watching)) {
      console.log(JSON.stringify(result));
      report = result.step + 5000;
    }
    if (result.watching && !watching) await shot(page, "spectator");
    watching ||= result.watching;
    if (control) await control(held, result.keys);
    else {
      for (const code of held) if (!result.keys.includes(code)) await page.keyboard.up(code);
      for (const code of result.keys) if (!held.includes(code)) await page.keyboard.down(code);
    }
    held = result.keys;
  }
  throw Error("运河驾驶超时");
}

async function prepare() {
  for (const page of pages) {
    await action(page, "ready").click();
  }
  await Promise.all(pages.map(page => page.waitForFunction(() => window.duelTest?.read().latest)));
  const ids = await Promise.all(pages.map(page => page.evaluate(() => window.duelTest.read().info.raceId)));
  assert.ok(ids[0] && ids[0] === ids[1]);
  return ids[0];
}

try {
  let health;
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
    const backend = await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null);
    if (backend?.ok) health = publicPort === port ? backend : await fetch(`${base}/api/health`);
    if (health?.ok) break;
    await wait(100);
  }
  assert.ok(health?.ok, "请先执行 npm run build:online");
  const { build } = await health.json();
  const ticket = (origin, version) => fetch(`${base}/api/ticket`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ build: version }),
  });
  assert.equal((await ticket("https://invalid.example", build)).status, 403);
  assert.equal((await ticket(base, "old")).status, 409);
  assert.equal((await fetch(`${base}/server.cjs`)).status, 404);
  const executablePath = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
  browser = await chromium.launch({ executablePath, args: ["--ignore-gpu-blocklist", "--disable-background-timer-throttling"] });
  const host = await browser.newPage({ viewport: { width: 1120, height: 700 } });
  const guest = await browser.newPage({
    viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1,
  });
  pages = [host, guest];
  for (const page of pages) {
    if (jitter) await impair(page);
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    await page.addInitScript(() => {
      window.audit = { keys: 0, touches: 0, writes: 0 };
      let requireGesture = performance.getEntriesByType("navigation")[0]?.type === "reload";
      for (const name of ["keydown", "pointerdown", "pointerup"]) {
        addEventListener(name, event => { if (event.isTrusted) requireGesture = false; }, true);
      }
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this.loop && this.dataset.source) {
          window.raceMusic = this;
          if (requireGesture) return Promise.reject(new DOMException("Gesture required", "NotAllowedError"));
        }
        return play.call(this);
      };
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (...args) {
        if (this === localStorage && args[0] === "kart-rider-remake.records.v2") window.audit.writes++;
        return Reflect.apply(save, this, args);
      };
      addEventListener("keydown", event => { if (event.isTrusted) window.audit.keys++; }, true);
      addEventListener("touchstart", event => { if (event.isTrusted) window.audit.touches++; }, true);
    });
  }
  await host.goto(base);
  await host.locator("[data-duel-entry]").click();
  await action(host, "create").waitFor();
  await host.goto(`${base}/?duel&observe`);
  await action(host, "create").click();
  const code = await host.locator("[data-room-code]").textContent();
  assert.match(code, /^[A-Z2-9]{6}$/);
  await guest.goto(`${base}/?duel=${code}&observe`);
  await guest.locator("[data-duel-action=ready]:enabled").waitFor();
  await host.locator('[data-seat="1"][data-state="idle"]').waitFor();
  await shot(host, "room");
  await shot(guest, "mobile");
  const first = await prepare();
  await shot(host, "grid");
  await shot(guest, "grid-mobile");
  console.log("双方进入同一局", first);
  if (full) {
    const [left, right] = await Promise.all([drive(host), drive(guest, touchRace)]);
    assert.deepEqual(left.results, right.results);
    assert.ok(left.watching || right.watching);
    await shot(host, "results");
    await shot(guest, "results-mobile");
    const saved = JSON.parse(readFileSync(resolve(records, `${first}.json`)));
    assert.deepEqual(saved.results, left.results);
    assert.equal(saved.build, build);
    console.log(JSON.stringify({ results: saved.results, backlog: saved.maxBacklog, inputs: saved.cars.map(car => car.inputs.length) }));
    await action(host, "rematch").click();
    const second = await prepare();
    assert.notEqual(first, second);
    console.log("同房再赛", second);
  }
  await host.keyboard.down("ArrowUp");
  const touch = await guest.context().newCDPSession(guest);
  const pedal = await guest.locator('[data-control="throttle"]').boundingBox();
  assert.ok(pedal);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart",
    touchPoints: [{ x: pedal.x + pedal.width / 2, y: pedal.y + pedal.height / 2 }] });
  await host.waitForFunction(() => window.duelTest.read().latest?.frames.every(frame => frame.state.worldSpeed > 10));
  if (jitter) {
    await host.waitForFunction(() => window.duelTest.read().latest.snapshot.step > 1700);
    const rtt = await host.evaluate(() => window.duelTest.read().rtt);
    assert.ok(rtt >= 50 && network.dropped > 0 && network.duplicates > 0);
    console.log(JSON.stringify({ rtt, network }));
  }
  await shot(host, "race");
  await shot(guest, "race-mobile");
  await host.keyboard.press("Escape");
  const before = await host.evaluate(() => window.duelTest.read().latest.snapshot.step);
  await host.waitForFunction(step => {
    const snapshot = window.duelTest.read().latest.snapshot;
    return snapshot.step > step + 50 && !snapshot.drivers[0].mask;
  }, before);
  await host.locator("[data-resume]").click();
  await host.keyboard.up("ArrowUp");
  await guest.setViewportSize({ width: 375, height: 667 });
  await guest.locator("dialog.orientation-gate[open]").waitFor();
  await host.waitForFunction(() => !window.duelTest.read().latest.snapshot.drivers[1].mask);
  await guest.setViewportSize({ width: 844, height: 390 });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await shot(guest, "landscape");
  const audit = await Promise.all(pages.map(page => page.evaluate(() => window.audit)));
  assert.ok(audit[0].keys && audit[1].touches && audit.every(entry => !entry.writes));
  if (full && touchRace) assert.ok(audit[1].touches > 100 && audit[1].keys === 0);
  const raceId = await guest.evaluate(() => window.duelTest.read().info.raceId);
  await guest.evaluate(() => history.replaceState(null, "", `${location.search}&observe`));
  await guest.reload();
  await guest.waitForFunction(() => window.duelTest?.read().latest?.snapshot.step > 0);
  const resumed = await guest.evaluate(() => {
    const { info, seat, latest } = window.duelTest.read();
    return { race: info.raceId, seat, step: latest.snapshot.step };
  });
  assert.equal(resumed.seat, 1);
  assert.equal(resumed.race, raceId);
  assert.ok(resumed.step > before);
  assert.equal(await guest.evaluate(() => window.raceMusic?.paused), true);
  const accelerator = await guest.locator('[data-control="throttle"]').boundingBox();
  assert.ok(accelerator);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart",
    touchPoints: [{ x: accelerator.x + accelerator.width / 2, y: accelerator.y + accelerator.height / 2 }] });
  await host.waitForFunction(() => window.duelTest.read().latest.snapshot.drivers[1].mask === 1);
  await host.waitForFunction(() => window.duelTest.read().latest.frames[1].state.planarSpeed > 5);
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await host.waitForFunction(() => window.duelTest.read().latest.snapshot.drivers[1].mask === 0);
  await guest.locator('[data-hud-action="reset"]').tap();
  await host.waitForFunction(() => window.duelTest.read().latest.frames[1].state.planarSpeed < 1, null, { timeout: 3000 });
  await guest.waitForFunction(() => {
    const music = window.raceMusic;
    return music && !music.paused && !music.error && music.volume > 0 && music.currentTime > 0.1;
  }, null, { timeout: 5000 });
  const musicTime = await guest.evaluate(() => window.raceMusic.currentTime);
  await guest.waitForFunction(time => window.raceMusic.currentTime > time + 0.2, musicTime, { timeout: 3000 });
  console.log("刷新后触控恢复音乐", await guest.evaluate(() => window.raceMusic.currentTime));
  await host.keyboard.press("Escape");
  await host.locator("[data-exit]").click();
  await guest.locator("[data-hud-action=pause]").tap();
  await guest.locator("[data-exit]").tap();
  await wait(300);
  assert.equal((await (await fetch(`${base}/api/health`)).json()).rooms, 0);
  assert.equal(readdirSync(records).length, full ? 2 : 1);
  console.log(JSON.stringify({ audit, resumed, errors }));
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(errors);
  for (const [index, page] of pages.entries()) {
    console.error(await page.locator("body").innerText({ timeout: 2000 }).catch(() => ""));
    await shot(page, `failure-${index}`).catch(() => {});
  }
  throw error;
} finally {
  server.kill();
  await browser?.close();
}
