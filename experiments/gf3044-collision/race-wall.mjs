import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { FIELDS, INT_FIELDS } from "./layout.mjs";

const { values } = parseArgs({ options: {
  url: { type: "string" },
  out: { type: "string" },
  revision: { type: "string" },
  cases: { type: "string", default: "head-on,glance,free" },
  modes: { type: "string", default: "off,on,missing,kill" },
} });
if (!values.url || !values.out) throw new Error("Supply --url and --out");
const output = resolve(values.out);
await mkdir(output, { recursive: true });

function instrumentModule({ fields, intFields }) {
  const trace = globalThis.__wallEvidence = { calls: [], contacts: [], sound: [] };
  const instantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = async (...args) => {
    const result = await instantiate(...args);
    const exports = result.instance?.exports;
    if (!exports?.gf3044A3C250Collision) return result;
    const read = pointer => {
      const view = new DataView(exports.memory.buffer);
      return Object.fromEntries(fields.map((field, index) => [field, intFields.includes(field)
        ? view.getInt32(pointer + index * 4, true) : view.getFloat32(pointer + index * 4, true)]));
    };
    return { ...result, instance: { exports: { ...exports, gf3044A3C250Collision(pointer) {
      const before = read(pointer);
      const result = exports.gf3044A3C250Collision(pointer);
      trace.calls.push({ before, result, after: read(pointer) });
      return result;
    } } } };
  };
}

function instrumentRace() {
  const { game, world } = window.__kartDebug;
  const trace = globalThis.__wallEvidence;
  const kart = game.vehicle;
  let velocityWrites = null;
  for (const axis of ["X", "Z"]) {
    const field = `velocity${axis}`;
    let value = kart[field];
    Object.defineProperty(kart, field, {
      configurable: true,
      get: () => value,
      set(next) {
        value = next;
        velocityWrites?.push({ axis: axis.toLowerCase(), value });
      },
    });
  }
  const getSnapshot = () => ({
    ...kart.physicsSnapshot,
    collisionCount: kart.state.collisionCount,
    time: kart.state.time,
  });
  const query = kart.wallContactAt;
  let lastQuery;
  kart.wallContactAt = (...args) => {
    const contact = query(...args);
    lastQuery = { args, contact };
    return contact;
  };
  const resolveContact = kart.resolveWallContact.bind(kart);
  kart.resolveWallContact = (contact, ...args) => {
    const before = getSnapshot();
    const firstCall = trace.calls.length;
    const writes = [];
    velocityWrites = writes;
    try {
      resolveContact(contact, ...args);
    } finally {
      velocityWrites = null;
    }
    trace.contacts.push({ contact, query: lastQuery, before, after: getSnapshot(), writes, dt: args[2],
      callIndices: Array.from({ length: trace.calls.length - firstCall }, (_, index) => firstCall + index) });
  };
  const sfx = game.audio.sfx.bind(game.audio);
  game.audio.sfx = name => {
    trace.sound.push(name);
    return sfx(name);
  };
  return {
    kart: window.kartGame.snapshot().kart,
    start: kart.state,
    flags: {
      collision: kart.tuning.gf3044WasmCollision === true,
      lateral: kart.tuning.gf3044WasmKernel === true,
      drivetrain: kart.tuning.gf3044WasmDrivetrain === true,
      gauge: kart.tuning.gf3044WasmGauge === true,
      camera: game.chaseCamera.wasmCameraPath,
    },
    bridge: [
      world.collision.groundHeight(854.5761, 46.85, -1270.8476, 47.5),
      world.collision.groundHeight(854.5761, 66.85, -1270.8476, 67.5),
    ],
  };
}

async function waitForCountdown(page, track) {
  for (let iteration = 0; iteration < 300; iteration++) {
    const snapshot = await page.evaluate(() => window.kartGame.snapshot());
    if (snapshot.phase === "countdown" && snapshot.track === track) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Did not load ${track} countdown`);
}

async function startDriving(page, track) {
  await waitForCountdown(page, track);
  await page.clock.runFor(6400);
  for (let offset = 0; offset < 16; offset++) {
    if (await page.evaluate(() => performance.now() === window.__kartDebug.game.lastFrame)) {
      for (let iteration = 0; iteration < 24; iteration++) {
        if (await page.evaluate(() => window.kartGame.snapshot().phase) === "racing") return;
        await page.clock.runFor(16);
      }
      throw new Error("Did not reach racing");
    }
    await page.clock.runFor(1);
  }
  throw new Error("Could not align keyboard input to a race frame");
}

async function attempt(browser, scenario, mode) {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  const errors = [];
  const assetResponses = [];
  const collisionAsset = /\/gf3044-collision(?:-[\w-]+)?\.wasm(?:\?.*)?$/;
  const url = new URL(values.url);
  url.searchParams.set("gf3044WasmCollision", mode === "off" ? "0" : "1");
  url.searchParams.set("gf3044WasmCamera", "1");
  if (mode === "kill") url.searchParams.set("gf3044WasmPhysics", "0");
  page.on("pageerror", error => errors.push(String(error)));
  page.on("response", response => {
    const isCollisionAsset = response.request().resourceType() === "fetch" && collisionAsset.test(response.url());
    if (isCollisionAsset) assetResponses.push({ url: response.url(), status: response.status() });
    if (response.status() >= 400 && !(isCollisionAsset && mode === "missing")) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  try {
    if (mode === "missing") {
      await page.route(collisionAsset, route => route.request().resourceType() === "fetch"
        ? route.fulfill({ status: 404 }) : route.continue());
    }
    await page.addInitScript(instrumentModule, { fields: FIELDS, intFields: [...INT_FIELDS] });
    await page.clock.install();
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page.locator('[data-screen="room"] [data-menu-action="tracks"]').click();
    const picker = page.getByRole("dialog", { name: "选择赛道" });
    const track = "village";
    await picker.locator("[data-search]").fill(track);
    await picker.locator(`[data-track-id="${track}"]`).click();
    await picker.locator('[data-menu-action="apply"]').click();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 300));
    await page.keyboard.press("F5");
    await startDriving(page, track);
    await page.clock.runFor(512);
    const setup = await page.evaluate(instrumentRace);
    const steerTicks = { "head-on": 76, glance: 26, free: 0, drift: 0 }[scenario];
    const ticks = { free: 45, drift: 96 }[scenario] ?? 420;
    const keyEvents = [];
    const pressed = new Set();
    async function keys(code, down, time) {
      if (down === pressed.has(code)) return;
      if (down) pressed.add(code);
      else pressed.delete(code);
      keyEvents.push({ code, down, time });
      await (down ? page.keyboard.down(code) : page.keyboard.up(code));
    }
    let state = setup.start;
    let contactState = null;
    await keys("ArrowUp", true, state.time);
    for (let tick = 0; tick < ticks; tick++) {
      const drifting = scenario === "drift" && tick >= 68 && tick < 86;
      await keys("ArrowRight", tick < steerTicks || drifting, state.time);
      await keys("ShiftLeft", drifting, state.time);
      await page.clock.runFor(16);
      state = await page.evaluate(() => window.__kartDebug.game.vehicle.state);
      if (state.collisionCount) {
        contactState = state;
        break;
      }
    }
    for (const key of [...pressed]) await keys(key, false, state.time);
    await page.screenshot({ path: join(output, `${scenario}-${mode}.png`), timeout: 6000 });
    await page.clock.runFor(512);
    state = await page.evaluate(() => window.__kartDebug.game.vehicle.state);
    const evidence = await page.evaluate(() => window.__wallEvidence);
    const runtime = await page.evaluate(() => ({
      stats: window.kartGame.gf3044WasmStats(),
      frameClock: window.kartGame.frameClock(),
    }));
    const hudImpactCount = await page.locator("[data-hit-count]").textContent();
    let afterRestart = null;
    if (scenario === "head-on" && mode === "on") {
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "重新开始" }).click({ force: true });
      await startDriving(page, track);
      afterRestart = await page.evaluate(() => window.__kartDebug.game.vehicle.state);
      await page.screenshot({ path: join(output, "head-on-restarted.png"), timeout: 6000 });
    }
    return { revision: values.revision, url: url.href, scenario, mode, setup, keyEvents,
      contactState, state, evidence, runtime, assetResponses, hudImpactCount, afterRestart, errors };
  } finally {
    await page.close();
  }
}

function report(result) {
  const { mode, scenario, evidence, state, setup, runtime, errors, assetResponses, hudImpactCount, afterRestart } = result;
  const flags = new URL(result.url).searchParams;
  const full = flags.get("gf3044Wasm") === "1";
  const enabled = mode === "on" || mode === "missing";
  const impact = scenario === "head-on" || scenario === "glance";
  const hits = evidence.contacts.filter(event => event.after.collisionCount > event.before.collisionCount);
  assert.deepEqual(errors, []);
  assert.equal(setup.flags.collision, enabled);
  assert.equal(setup.flags.lateral, full);
  assert.equal(setup.flags.drivetrain, full);
  assert.equal(setup.flags.gauge, full);
  if (full) {
    assert.ok(runtime.stats.drivetrain.executed > 0);
    assert.ok(runtime.stats.lateral.executedByMode.some(count => count > 0));
    if (scenario === "drift") assert.ok(runtime.stats.gauge.executed > 0);
  }
  if (flags.get("gf3044WasmFrameClock") === "1") {
    assert.equal(runtime.frameClock.active, true);
    assert.ok(runtime.frameClock.stats.steps > 0);
  }
  assert.equal(assetResponses.length > 0, enabled);
  assert.equal(assetResponses.every(asset => asset.status === (mode === "missing" ? 404 : 200)), true);
  assert.equal(setup.flags.camera, "wasm");
  assert.equal(hits.length, Number(impact));
  assert.equal(state.collisionCount, Number(impact));
  assert.equal(hudImpactCount, `${Number(impact)} 次`);
  assert.equal(evidence.sound.filter(name => name === "crash").length, Number(impact));
  assert.equal([state.x, state.y, state.z, state.planarSpeed].every(Number.isFinite), true);
  if (!impact || mode !== "on") assert.equal(evidence.calls.length, 0);
  assert.equal(setup.bridge.every((height, index) => Math.abs(height - [46.85, 66.85][index]) < 0.01), true);
  if (afterRestart) {
    assert.equal(afterRestart.collisionCount, 0);
    assert.equal(afterRestart.planarSpeed, 0);
    for (const axis of ["x", "y", "z"]) assert.equal(afterRestart[axis], setup.start[axis]);
  }
  if (!impact) return { state };

  const hit = hits[0];
  const { before, after, contact, callIndices } = hit;
  const { normalX, normalZ, depth } = contact;
  const closing = -before.velocity.x * normalX - before.velocity.z * normalZ;
  const cosine = closing / Math.hypot(before.velocity.x, before.velocity.z);
  assert.equal(scenario === "head-on" ? cosine > 0.95 : cosine > 0.15 && cosine < 0.5, true);
  assert.deepEqual(hit.query.contact, contact);
  assert.equal(callIndices.length, Number(mode === "on"));
  assert.ok(after.velocity.x * normalX + after.velocity.z * normalZ > 0);
  assert.ok(Math.abs(after.position.x - before.position.x - normalX * depth) < 1e-9);
  assert.ok(Math.abs(after.position.z - before.position.z - normalZ * depth) < 1e-9);
  assert.equal(after.velocity.y, before.velocity.y);
  const call = evidence.calls[callIndices[0]];
  const responded = new Set();
  let totalCalls = 0;
  for (const event of evidence.contacts) {
    const { normalX, normalZ } = event.contact;
    const inward = -normalX * event.before.velocity.x - normalZ * event.before.velocity.z;
    assert.equal(event.callIndices.length, Number(mode === "on" && inward > 0));
    if (!event.callIndices.length) continue;
    totalCalls++;
    const key = [event.before.time, normalX, normalZ].join("/");
    assert.equal(responded.has(key), false);
    responded.add(key);
    const response = evidence.calls[event.callIndices[0]];
    assert.equal(response.result, 1);
    assert.ok(event.dt > 0 && event.dt <= 0.002);
    assert.equal(response.before.dt, Math.fround(event.dt));
    assert.equal(response.before.normal_x, Math.fround(normalX));
    assert.equal(response.before.normal_y, 0);
    assert.equal(response.before.normal_z, Math.fround(normalZ));
    for (const axis of ["x", "y", "z"]) {
      assert.equal(response.before[`pos_${axis}`], Math.fround(event.before.velocity[axis]));
    }
    for (const axis of ["x", "z"]) {
      assert.equal(response.after[`pos_${axis}`], event.after.velocity[axis]);
    }
    assert.deepEqual(event.writes, [
      { axis: "x", value: response.after.pos_x },
      { axis: "z", value: response.after.pos_z },
    ]);
    assert.ok(event.after.velocity.x * normalX + event.after.velocity.z * normalZ >= -1e-5);
  }
  assert.equal(totalCalls, evidence.calls.length);
  return { cosine, contact, position: before.position, velocityIn: before.velocity,
    velocityOut: after.velocity, call, totalCalls };
}

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
try {
  const matrix = {};
  for (const scenario of values.cases.split(",")) {
    let baseline;
    matrix[scenario] = {};
    for (const mode of values.modes.split(",")) {
      const result = await attempt(browser, scenario, mode);
      await writeFile(join(output, `${scenario}-${mode}.json`), JSON.stringify(result, null, 2) + "\n");
      const summary = report(result);
      if (mode === "off") baseline = { result, summary };
      else if (baseline) {
        assert.deepEqual(result.keyEvents, baseline.result.keyEvents);
        if (scenario === "free" || scenario === "drift") assert.deepEqual(summary.state, baseline.summary.state);
        else {
          for (const field of ["contact", "position", "velocityIn"]) {
            assert.deepEqual(summary[field], baseline.summary[field]);
          }
          if (mode !== "on") assert.deepEqual(summary.velocityOut, baseline.summary.velocityOut);
        }
      }
      matrix[scenario][mode] = summary;
      console.log(scenario, mode, "collisions", result.state.collisionCount, "WASM calls", result.evidence.calls.length,
        "t", result.state.time, "errors", result.errors.length);
    }
  }
  await writeFile(join(output, "matrix.json"), JSON.stringify(matrix, null, 2) + "\n");
} finally {
  await browser.close();
}
