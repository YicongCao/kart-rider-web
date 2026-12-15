import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { preview } from "vite";
import { FIELDS, INT_FIELDS } from "../experiments/gf3044-collision/layout.mjs";

const revision = "d12baa8a0dc5ea5af5ebbfca6134e50b44327fb4";
const driverHash = "a4021ac71caadfc9f26a411491cf4f199bb9c9ddb0f4aa29798bd07e6362e57f";
const flags = "?gf3044Wasm=1&gf3044WasmCollision=1&gf3044WasmCamera=1&gf3044WasmFrameClock=1";
const readJson = async file => JSON.parse(await readFile(file, "utf8"));
const sha256 = async file => createHash("sha256").update(await readFile(file)).digest("hex");

function installObserver({ fields, ints }) {
  const intsSet = new Set(ints);
  const excluded = new Set(["configuration", "routeValue", "gf3044Kernel", "gf3044GaugeKernel"]);
  const exactNumber = (_key, value) => typeof value === "number"
    ? Object.is(value, -0) ? "-0" : Number.isFinite(value) ? value : String(value)
    : value;
  const state = vehicle => JSON.stringify({
    ...Object.fromEntries(Object.entries(vehicle).filter(([key, value]) =>
      !excluded.has(key) && typeof value !== "function")),
    lateralKernelHistory: vehicle.gf3044Kernel?.history ?? null,
    gaugeKernelLoaded: Boolean(vehicle.gf3044GaugeKernel),
  }, exactNumber);
  const point = vehicle => ({
    time: vehicle.elapsedSeconds, s: vehicle.routeProgress,
    position: [vehicle.x, vehicle.y, vehicle.z], yaw: vehicle.yawValue,
    velocity: [vehicle.velocityX, vehicle.verticalSpeed, vehicle.velocityZ],
    planar: Math.hypot(vehicle.velocityX, vehicle.velocityZ),
    forward: vehicle.forwardSpeed, grounded: vehicle.suspension.grounded,
    boost: vehicle.boostKind, throttle: vehicle.previousThrottleDown,
  });
  const pack = input => [input.throttle ?? 0, input.brake ?? 0, input.steer ?? 0,
    Number(input.drift === true), Number(input.boost === true)];
  // Game.frame negates the neutral steering value before passing it to the kart.
  // JSON encodes both signs as 0, so restore the host's exact sign on replay.
  const unpack = ([throttle, brake, steer, drift, boost]) =>
    ({ throttle, brake, steer: steer === 0 ? -0 : steer, drift: drift === 1, boost: boost === 1 });
  let activeWall = null;
  const instantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = async (...args) => {
    const result = await instantiate(...args);
    const exports = result.instance?.exports;
    if (!exports?.gf3044A3C250Collision) return result;
    const layout = (memory, ptr) => {
      const view = new DataView(memory.buffer);
      return {
        values: Object.fromEntries(fields.map((field, index) => [
          field, intsSet.has(field) ? view.getInt32(ptr + index * 4, true)
            : view.getFloat32(ptr + index * 4, true),
        ])),
        bytesLE: Array.from(new Uint8Array(memory.buffer, ptr, fields.length * 4),
          byte => byte.toString(16).padStart(2, "0")).join(""),
      };
    };
    return { ...result, instance: { exports: { ...exports, gf3044A3C250Collision(ptr) {
      if (!activeWall) return exports.gf3044A3C250Collision(ptr);
      const before = layout(exports.memory, ptr);
      const status = exports.gf3044A3C250Collision(ptr);
      activeWall.abi.push({ ptr, before, status, after: layout(exports.memory, ptr) });
      return status;
    } } } };
  };

  function watchWall(vehicle, step) {
    let first = null;
    let queryArgs = null;
    const query = vehicle.wallContactAt;
    vehicle.wallContactAt = function (...args) {
      queryArgs = args;
      return query.apply(this, args);
    };
    for (const field of ["velocityX", "velocityZ"]) {
      let value = vehicle[field];
      Object.defineProperty(vehicle, field, {
        configurable: true, enumerable: true, get: () => value,
        set(next) {
          if (activeWall) {
            activeWall.beforeSetter ??= state(vehicle);
            activeWall.setters.push({ field, value: next });
          }
          value = next;
        },
      });
    }
    const original = vehicle.resolveWallContact;
    vehicle.resolveWallContact = function (contact, ...args) {
      if (first) return original.call(this, contact, ...args);
      const normalSpeed = -(this.velocityX * contact.normalX + this.velocityZ * contact.normalZ);
      if (!(normalSpeed > 0)) return original.call(this, contact, ...args);
      const observed = {
        step: step(), before: point(this), preResponseState: state(this),
        contact, queryArgs, normalSpeed, abi: [], setters: [],
      };
      activeWall = observed;
      try {
        return original.call(this, contact, ...args);
      } finally {
        activeWall = null;
        if (observed.setters.length) first = { ...observed, after: point(this) };
      }
    };
    return () => first;
  }

  if (!new URLSearchParams(location.search).has("bellCapture")) {
    window.bellReplayTools = { state, point, unpack, watchWall };
    return;
  }
  const tape = { rows: [], poseResets: [] };
  window.bellTape = tape;
  const start = () => {
    const debug = window.__kartDebug;
    if (!debug?.game.vehicle || debug.game.phase !== "countdown") {
      requestAnimationFrame(start);
      return;
    }
    const { game } = debug;
    const vehicle = game.vehicle;
    const original = vehicle.substep;
    const reset = vehicle.resetPose;
    const first = watchWall(vehicle, () => tape.rows.length + 1);
    vehicle.resetPose = function (...args) {
      if (!tape.wall) tape.poseResets.push({ afterStep: tape.rows.length, args });
      return reset.apply(this, args);
    };
    vehicle.substep = function (input, coast, dt) {
      if (coast || tape.wall) return original.call(this, input, coast, dt);
      if (!tape.initial) {
        const gameState = window.kartGame.snapshot();
        tape.initial = state(this);
        tape.initialPoint = point(this);
        tape.configuration = this.tuning;
        tape.selection = { track: gameState.track, kart: gameState.kart, channel: gameState.speedChannel };
        tape.frameClockActive = game.frameClockActive;
      }
      const result = original.call(this, input, coast, dt);
      tape.rows.push([dt, pack(input), state(this)]);
      tape.wall = first();
      return result;
    };
  };
  requestAnimationFrame(start);
}

async function isolatedPreview(dist, run) {
  const host = "127.0.0.1";
  const probe = createServer().listen(0, host);
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((done, fail) => probe.close(error => error ? fail(error) : done()));
  assert.ok(![4178, 5173, 5188, 54382].includes(port), `reserved port ${port}`);
  const server = await preview({ configFile: false, build: { outDir: dist },
    preview: { host, port, strictPort: true } });
  try {
    assert.equal(server.httpServer.address().port, port);
    assert.equal(server.httpServer.address().address, host);
    const url = `http://${host}:${port}/`;
    console.log("Isolated preview", url);
    await run(url);
  } finally {
    await server.close();
    console.log("Released preview port", port);
  }
}

function insert(source, anchor, replacement) {
  assert.equal(source.split(anchor).length, 2, `one driver anchor expected: ${anchor}`);
  return source.replace(anchor, replacement);
}

async function capture(driver, out, url, release) {
  assert.equal(await sha256(driver), driverHash);
  const observerArgs = { fields: FIELDS, ints: [...INT_FIELDS] };
  let source = await readFile(driver, "utf8");
  source = insert(source, "const page = await context.newPage();",
    `const page = await context.newPage();\n  await page.addInitScript(${installObserver}, ${JSON.stringify(observerArgs)});`);
  source = insert(source, "function tick(now) {",
    `function tick(now) {\n        if (window.bellTape?.wall) { finish("first-wall-written"); return; }`);
  source = insert(source, "    await context.close();",
    `    const tape = await page.evaluate(() => window.bellTape);
    await writeFile(${JSON.stringify(join(out, "wall-tape.json"))}, JSON.stringify(tape));
    await context.close();`);
  const driverUrl = pathToFileURL(driver).href;
  const argv = process.argv;
  const exitCode = process.exitCode;
  process.argv = [process.execPath, driver, `--url=${url}${flags}&bellCapture=1`,
    "--ids=village_I01", "--attempts=1", "--jobs=1", "--seconds=225",
    `--out=${join(out, "f5")}`, `--revision=${revision}`];
  const hook = registerHooks({ load(candidate, context, next) {
    return candidate === driverUrl ? { format: "module", source, shortCircuit: true } : next(candidate, context);
  } });
  try {
    await import(driverUrl);
  } finally {
    hook.deregister();
    process.argv = argv;
    const raw = await readFile(join(out, "wall-tape.json"));
    await writeFile(join(out, "wall-tape.json.gz"), gzipSync(raw));
    await writeFile(join(out, "release.json"), JSON.stringify(release, null, 2));
  }
  const report = await readJson(join(out, "f5/village_I01.json"));
  assert.equal(report.attempts.length, 1);
  assert.equal(report.attempts[0].reason, "first-wall-written");
  assert.deepEqual(report.attempts[0].errors, []);
  process.exitCode = exitCode;
}

async function releaseIdentity(dist) {
  const js = (await readFile(join(dist, "index.html"), "utf8")).match(/src="\/(assets\/index-[^"]+\.js)"/)?.[1];
  assert.ok(js, "expected frozen production index bundle");
  const wasm = (await readdir(join(dist, "assets"))).filter(file => file.endsWith(".wasm"));
  const assets = ["index.html", js, "assets/tracks/village_I01/track.gltf",
    "assets/tracks/village_I01/track.bin", "assets/tracks/village_I01/route.json",
    ...wasm.map(file => `assets/${file}`)];
  return { revision, assets: Object.fromEntries(await Promise.all(
    assets.map(async file => [file, await sha256(join(dist, file))]),
  )) };
}

async function openReplay(browser, url, tape, mode) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.addInitScript(installObserver, { fields: FIELDS, ints: [...INT_FIELDS] });
  await page.goto(`${url}${flags.replace("Collision=1", `Collision=${mode}`)}`);
  await page.getByRole("button", { name: "单人计时赛" }).click();
  await page.waitForFunction(() => window.__kartDebug?.game && window.kartGame);
  const actual = await page.evaluate(async ({ track, kart, channel }) => {
    const { game } = window.__kartDebug;
    const updateGrid = game.updateGrid;
    game.updateGrid = function (...args) {
      updateGrid.apply(this, args);
      if (this.phase === "racing") cancelAnimationFrame(this.animationFrame);
    };
    await window.kartGame.startTrack(track, kart, channel);
    return window.kartGame.snapshot().track;
  }, tape.selection);
  assert.equal(actual, tape.selection.track);
  await page.waitForFunction(() => window.__kartDebug.game.phase === "racing");
  const initial = await page.evaluate(() => {
    const { game } = window.__kartDebug;
    window.bellStartReplay = () => {
      window.bellStep = 0;
      window.bellFindWall = window.bellReplayTools.watchWall(game.vehicle, () => window.bellStep);
      return window.bellReplayTools.state(game.vehicle);
    };
    window.bellRestartReplay = () => {
      game.resetRaceState(game.currentTrack, game.currentTuning.channelId);
      game.updateGrid(100);
      return window.bellStartReplay();
    };
    return {
      state: window.bellStartReplay(), tuning: JSON.parse(JSON.stringify(game.vehicle.tuning)),
      frameClockActive: game.frameClockActive,
    };
  });
  const expectedTuning = structuredClone(tape.configuration);
  if (mode === 0) delete expectedTuning.gf3044WasmCollision;
  assert.deepEqual(initial.tuning, expectedTuning);
  assert.equal(initial.frameClockActive, tape.frameClockActive);
  assert.deepEqual(JSON.parse(initial.state), JSON.parse(tape.initial), "GO vehicle state");
  return { page, errors };
}

async function compareTape(page, tape) {
  for (let offset = 0; offset < tape.rows.length; offset += 256) {
    const rows = tape.rows.slice(offset, offset + 256);
    const result = await page.evaluate(rows => {
      const { vehicle } = window.__kartDebug.game;
      const { state, unpack } = window.bellReplayTools;
      for (const [dt, input, expected] of rows) {
        window.bellStep++;
        vehicle.stepSubstep(dt, unpack(input));
        const actual = state(vehicle);
        if (actual !== expected) {
          return { step: window.bellStep, expected: JSON.parse(expected), actual: JSON.parse(actual) };
        }
      }
      return null;
    }, rows);
    if (result) {
      const changedFields = Object.keys(result.expected).filter(key =>
        JSON.stringify(result.expected[key]) !== JSON.stringify(result.actual[key]));
      return { mismatch: { ...result, changedFields }, wall: await page.evaluate(() => window.bellFindWall()) };
    }
  }
  return { mismatch: null, wall: await page.evaluate(() => window.bellFindWall()) };
}

const sameInput = (left, right) => left.every((value, index) => value === right[index]);
const zeroInput = [0, 0, 0, 0, 0];
const throttleInput = [1, 0, 0, 0, 0];

function ringWindow(ring, start, end) {
  const index = Object.fromEntries(ring.columns.map((key, column) => [key, column]));
  const rows = start === 0 ? ring.checkpoints.slice(0, end) : ring.windows[0].rows
    .filter(row => row[index.s] >= start && row[index.step] < ring.firstVelocityWrite.step);
  assert.ok(rows.length > 0);
  if (start === 0) assert.equal(rows[0][index.step], 1);
  return rows.map((row, offset) => {
    const previous = rows[offset - 1];
    if (previous) {
      assert.equal(row[index.step], previous[index.step] + 1, "dense ring window");
      assert.equal(row[index.timeBefore], previous[index.timeAfter]);
    }
    return {
      step: row[index.step], s: row[index.s], dt: row[index.dt],
      time: row[index.timeBefore] - rows[0][index.timeBefore],
      input: ["throttle", "brake", "steer", "drift", "boost"].map(key => Number(row[index[key]])),
    };
  });
}

function timedSteps(durations, horizon, boundaries = []) {
  const result = [];
  let time = 0;
  let edge = 0;
  for (const duration of durations) {
    const origin = time;
    const next = time + duration;
    const end = Math.min(next, horizon);
    while (boundaries[edge] < end - 1e-12) {
      if (boundaries[edge] > time + 1e-12) {
        result.push({ time, dt: boundaries[edge] - time });
        time = boundaries[edge];
      }
      edge++;
    }
    if (end > time + 1e-12) result.push({ time, dt: time === origin && end === next ? duration : end - time });
    time = end;
    if (time >= horizon - 1e-12) break;
  }
  assert.ok(Math.abs(time - horizon) < 1e-11, `recorded dt exhausted at ${time} of ${horizon}`);
  return result;
}

function latchSteps(steps, source) {
  let current = 0;
  return steps.map(({ time, dt }) => {
    while (source[current + 1]?.time <= time + 1e-12) current++;
    return [dt, source[current].input];
  });
}

function changedInputs(source) {
  return source.filter(({ input }, index) => !index || !sameInput(input, source[index - 1].input));
}

async function runWindow(page, initial, prefix, rows) {
  const result = await page.evaluate(({ prefix, rows }) => {
    const { point, state, unpack } = window.bellReplayTools;
    const restarted = window.bellRestartReplay();
    const { vehicle } = window.__kartDebug.game;
    for (const [dt, input] of prefix) {
      window.bellStep++;
      vehicle.stepSubstep(dt, unpack(input));
    }
    const anchor = state(vehicle);
    const origin = point(vehicle);
    const stations = [1425, 1450, 1472, 1480, 1490, 1500, 1520, 1540];
    const samples = [];
    const edges = [];
    const takeoffs = [];
    let previous = origin;
    let lastInput = "";
    for (const [dt, input] of rows) {
      window.bellStep++;
      vehicle.stepSubstep(dt, unpack(input));
      const current = point(vehicle);
      const step = window.bellStep - prefix.length;
      const key = input.join(",");
      if (key !== lastInput) edges.push({ step, input, before: previous, after: current });
      if (previous.grounded && !current.grounded) takeoffs.push({ step, before: previous, after: current });
      while (current.s >= stations[0]) samples.push({ station: stations.shift(), input, ...current });
      lastInput = key;
      previous = current;
      if (window.bellFindWall()) break;
    }
    const wall = window.bellFindWall();
    return {
      restarted, anchor, origin, samples, edges, takeoffs, end: previous,
      executedSteps: window.bellStep - prefix.length,
      wall: wall && { step: wall.step, before: wall.before, contact: wall.contact },
    };
  }, { prefix, rows });
  assert.equal(result.restarted, initial, "restart must reproduce GO state");
  delete result.restarted;
  return result;
}

async function controls(page, tape, ringDir) {
  const original = await Promise.all(["on", "off"].map(mode =>
    readJson(join(ringDir, `ring-${mode}/village_I01-44-wall-ring.json`))));
  for (const ring of original) {
    assert.equal(ring.revision, revision);
    assert.equal(ring.driverSha256, driverHash);
  }
  const early = original.map(ring => ringWindow(ring, 0, 200));
  const press = early.map(rows => rows.find(row => row.input[0] === 1));
  const earlyHorizon = 0.3;
  const throttleSources = press.map(({ time }) => [{ time: 0, input: zeroInput }, { time, input: throttleInput }]);
  const pressBoundaries = press.map(row => row.time).sort((left, right) => left - right);
  const earlySteps = early.map(rows => timedSteps(rows.map(row => row.dt), earlyHorizon, pressBoundaries));
  const earlyResults = {};
  for (const [label, steps, input] of [
    ["latePress", earlySteps[0], throttleSources[0]],
    ["earlyPress", earlySteps[0], throttleSources[1]],
    ["differentDt", earlySteps[1], throttleSources[0]],
  ]) {
    earlyResults[label] = await runWindow(page, tape.initial, [], latchSteps(steps, input));
    assert.equal(earlyResults[label].anchor, tape.initial);
  }

  let frozenTime = 0;
  const frozenKeys = changedInputs(tape.rows.map(([dt, input]) => {
    const row = { time: frozenTime, input };
    frozenTime += dt;
    return row;
  }));
  assert.deepEqual(frozenKeys[0].input, zeroInput);
  assert.deepEqual(frozenKeys[1].input, throttleInput);
  assert.ok(frozenKeys[1].time > pressBoundaries[1], "both controls move the recorded first throttle earlier");
  const frozenSteps = timedSteps(tape.rows.map(([dt]) => dt), frozenTime, pressBoundaries);
  const propagation = {};
  for (const [label, { time }] of [["latePress", press[0]], ["earlyPress", press[1]]]) {
    const keys = [frozenKeys[0], { time, input: throttleInput }, ...frozenKeys.slice(2)];
    propagation[label] = await runWindow(page, tape.initial, [], latchSteps(frozenSteps, keys));
    assert.equal(propagation[label].anchor, tape.initial);
    delete propagation[label].anchor;
  }

  const anchorNumber = tape.rows.findIndex(([_dt, _input, state]) => JSON.parse(state).routeProgress >= 1420) + 1;
  assert.ok(anchorNumber > 0 && anchorNumber < tape.rows.length, "tape must reach the approach anchor");
  const prefix = tape.rows.slice(0, anchorNumber).map(([dt, input]) => [dt, input]);
  const late = original.map(ring => ringWindow(ring, 1420));
  const total = rows => rows.at(-1).time + rows.at(-1).dt;
  const lateHorizon = Math.min(...late.map(total));
  const [onKeys, offKeys] = late.map(changedInputs);
  const commonSteps = timedSteps(late[0].map(row => row.dt), lateHorizon);
  const boundaries = onKeys.map(row => row.time);
  const lateResults = {};
  for (const [label, steps, keys] of [
    ["onKeys", commonSteps, onKeys],
    ["offKeys", commonSteps, offKeys],
    ...late.map((rows, index) => [
      index === 0 ? "onDt" : "offDt",
      timedSteps(rows.map(row => row.dt), lateHorizon, boundaries), onKeys,
    ]),
  ]) {
    lateResults[label] = await runWindow(page, tape.initial, prefix, latchSteps(steps, keys));
    assert.equal(lateResults[label].anchor, tape.rows[anchorNumber - 1][2], `approach state: ${label}`);
    delete lateResults[label].anchor;
  }
  return {
    early: {
      horizon: earlyHorizon, originalFirstThrottle: press, results: earlyResults,
      propagation: { frozenFirstThrottle: frozenKeys[1], horizon: frozenTime, results: propagation },
    },
    late: {
      anchorNumber, horizon: lateHorizon, sourceAnchors: late.map(rows => rows[0]),
      results: lateResults,
    },
  };
}

async function replay(tapeFile, ringDir, out, url, release) {
  const recordedRelease = await readJson(join(dirname(tapeFile), "release.json"));
  assert.equal(recordedRelease.revision, release.revision);
  for (const [asset, hash] of Object.entries(recordedRelease.assets)) {
    assert.equal(release.assets[asset], hash, `frozen release asset: ${asset}`);
  }
  const raw = await readFile(tapeFile);
  const tape = JSON.parse(tapeFile.endsWith(".gz") ? gunzipSync(raw) : raw);
  assert.ok(tape.frameClockActive && tape.rows.length && tape.wall?.abi.length);
  assert.deepEqual(tape.poseResets, [], "external pose resets require explicit replay");
  assert.equal(tape.initialPoint.time, 0);
  assert.equal(tape.wall.step, tape.rows.length);
  assert.ok(tape.rows.every(([dt, keys]) => dt > 0 && dt <= 0.002 && keys.length === 5));
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
  try {
    const on = await openReplay(browser, url, tape, 1);
    const off = await openReplay(browser, url, tape, 0);
    const onResult = await compareTape(on.page, tape);
    const offResult = await compareTape(off.page, tape);
    const evidence = {
      release, tapeSha256: await sha256(tapeFile), url, browser: browser.version(),
      selection: tape.selection, stepCount: tape.rows.length,
      timeConsumed: tape.rows.reduce((sum, [dt]) => sum + dt, 0),
      shortSteps: tape.rows.filter(([dt]) => dt < 0.002).length,
      on: onResult, off: offResult,
    };
    const output = join(out, "replay.json");
    await writeFile(output, JSON.stringify(evidence, null, 2));
    assert.equal(onResult.mismatch, null, "WASM must reproduce all captured vehicle states");
    assert.deepEqual(onResult.wall, tape.wall, "WASM first contact must reproduce capture");
    assert.equal(offResult.mismatch?.step, tape.wall.step);
    for (const key of ["step", "before", "preResponseState", "contact", "queryArgs", "normalSpeed", "beforeSetter"]) {
      assert.deepEqual(offResult.wall[key], onResult.wall[key], `first wall before writes: ${key}`);
    }
    assert.deepEqual(offResult.wall.abi, []);
    const [{ after: { values: outputAbi } }] = onResult.wall.abi;
    assert.equal(onResult.wall.abi.length, 1);
    assert.equal(outputAbi.collision, 1);
    assert.deepEqual(onResult.wall.setters, [
      { field: "velocityX", value: outputAbi.pos_x },
      { field: "velocityZ", value: outputAbi.pos_z },
    ]);
    assert.deepEqual([...on.errors, ...off.errors], []);
    if (ringDir) await writeFile(join(out, "controls.json"),
      JSON.stringify(await controls(on.page, tape, ringDir), null, 2));
    assert.deepEqual(on.errors, []);
    console.log("Replayed", tape.rows.length, "steps; first differing step", offResult.mismatch.step);
  } finally {
    await Promise.allSettled(browser.contexts().map(context => context.close()));
    await browser.close();
  }
}

async function main() {
  const { positionals: [command], values } = parseArgs({ allowPositionals: true, options: {
    dist: { type: "string" }, out: { type: "string" }, driver: { type: "string" },
    ring: { type: "string" }, tape: { type: "string" },
  } });
  if (command === "capture") {
    const { dist, out, driver } = values;
    assert.ok(dist && out && driver, "capture requires --dist --out --driver");
    await mkdir(out, { recursive: true });
    assert.ok(!existsSync(join(out, "wall-tape.json")), "choose a new capture directory");
    const release = await releaseIdentity(resolve(dist));
    await isolatedPreview(resolve(dist), url => capture(resolve(driver), resolve(out), url, release));
    return;
  }
  if (command === "replay") {
    const { dist, out, ring, tape } = values;
    assert.ok(dist && out && tape, "replay requires --dist --out --tape");
    await mkdir(out, { recursive: true });
    const release = await releaseIdentity(resolve(dist));
    await isolatedPreview(resolve(dist), url => replay(resolve(tape), ring && resolve(ring), resolve(out), url, release));
    return;
  }
  throw new Error("Expected capture or replay");
}

await main();
