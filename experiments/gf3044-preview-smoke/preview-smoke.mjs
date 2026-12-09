/**
 * P2-D production smoke: serve the built bundle with `vite preview` and
 * verify the GF3044 WASM kernel loads and executes there (not just through
 * the dev server), then run the downhill corner 11 A/B to attribute the
 * remaining run-wide drift with the lateral kernel on vs off.
 *
 * Usage:
 *   npm run build
 *   node experiments/gf3044-preview-smoke/preview-smoke.mjs
 *   # or, to build first:
 *   node experiments/gf3044-preview-smoke/preview-smoke.mjs --build
 *
 * Outputs (written next to this script):
 *   preview-smoke-summary.json   compact result summary
 *   preview-downhill-ab.csv      per-frame off/on telemetry rows
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const repo = path.resolve(process.cwd());
const outDir = path.resolve(repo, "experiments/gf3044-preview-smoke");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");

const PORT = 4318;
const BASE = `http://127.0.0.1:${PORT}`;
const RACE_TIMEOUT = 60000;

if (process.argv.includes("--build")) {
  execFileSync("npm", ["run", "build"], { cwd: repo, stdio: "inherit" });
}
if (!fs.existsSync(path.join(repo, "dist", "index.html"))) {
  console.error(
    "dist/index.html not found. Run `npm run build` first (or pass --build).",
  );
  process.exit(1);
}

const chromePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((candidate) => !!candidate && fs.existsSync(candidate));

const preview = spawn(
  path.join(repo, "node_modules", ".bin", "vite"),
  ["preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
  { cwd: repo, stdio: ["ignore", "pipe", "pipe"] },
);
let previewLog = "";
preview.stdout.on("data", (chunk) => (previewLog += String(chunk)));
preview.stderr.on("data", (chunk) => (previewLog += String(chunk)));

async function waitForPreview(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (preview.exitCode !== null) break;
    try {
      const response = await fetch(BASE + "/");
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `vite preview did not start on ${BASE}. log:\n${previewLog}`,
  );
}

const browser = await chromium.launch({
  executablePath: chromePath,
  args: ["--ignore-gpu-blocklist"],
});

/**
 * The production bundle inlines both wasm modules as `data:` URLs (they are
 * below Vite's assetsInlineLimit), so no network `.wasm` request ever hits
 * `vite preview`. Instrument fetch / WebAssembly.instantiate in the page
 * instead, and record every wasm load and instantiation outcome.
 */
const WASM_TELEMETRY = () => {
  window.__wasmTelemetry = {
    fetches: [],
    instantiates: 0,
    instantiateErrors: [],
  };
  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string"
      ? input
      : input instanceof Request
        ? input.url
        : String(input);
    if (url.includes("wasm")) {
      const entry = { url: url, ok: null, error: null };
      window.__wasmTelemetry.fetches.push(entry);
      const promise = originalFetch.call(this, input, init);
      promise.then(
        (response) => {
          entry.ok = response.ok;
          return response;
        },
        (error) => {
          entry.error = String(error);
          throw error;
        },
      );
      return promise;
    }
    return originalFetch.call(this, input, init);
  };
  const originalInstantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = function (...args) {
    window.__wasmTelemetry.instantiates++;
    const result = originalInstantiate(...args);
    if (result && typeof result.then === "function") {
      result.then(
        (value) => value,
        (error) => {
          window.__wasmTelemetry.instantiateErrors.push(String(error));
          throw error;
        },
      );
    }
    return result;
  };
};

/**
 * Runs one downhill pass with the given query string. Records wasm
 * responses and per-frame telemetry around corner 11.
 */
async function run(query) {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(WASM_TELEMETRY);
  await page.goto(BASE + "/" + query, { waitUntil: "domcontentloaded" });
  await page.locator('[data-menu-action="room"]').first().click();
  await page.locator('[data-menu-action="tracks"]').first().click();
  await page.locator('[data-track-id="village"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.locator('[data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill("cotton6");
  await page.locator('[data-kart-id="cotton6"]').click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.locator('[data-menu-action="start"]').click();
  await page.waitForFunction(
    () => window.kartGame?.snapshot().phase === "racing",
    null,
    { timeout: RACE_TIMEOUT },
  );
  await page.waitForTimeout(300);

  const rows = await page.evaluate(async () => {
    const { game, world } = window.__kartDebug;
    const route = world.route;
    const posAt = (targetS) => {
      const i = route.points.findIndex((p) => p.s > targetS);
      const a = route.points[i - 1];
      const b = route.points[i];
      const fr = (targetS - a.s) / (b.s - a.s);
      return {
        x: a.p[0] + (b.p[0] - a.p[0]) * fr,
        y: a.p[1] + (b.p[1] - a.p[1]) * fr,
        z: a.p[2] + (b.p[2] - a.p[2]) * fr,
        yaw: Math.atan2(b.p[0] - a.p[0], b.p[2] - a.p[2]),
        i,
      };
    };
    const p = posAt(3430);
    game.vehicle.resetPose(p.x, p.y, p.z, p.yaw, 61.5);
    game.routeHint = p.i;

    const driver = {
      held: new Set(),
      set(name, down) {
        if (down === this.held.has(name)) return;
        if (down) this.held.add(name);
        else this.held.delete(name);
        window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", {
          code: name, key: name, bubbles: true, cancelable: true,
        }));
      },
      clear() {
        for (const name of [...this.held]) this.set(name, false);
      },
    };
    let phase = "descent";
    let phaseAt = -1;
    driver.next = (t) => {
      const sample = route.query(
        game.vehicle.state.x, game.vehicle.state.z, game.routeHint, game.vehicle.state.y,
      );
      game.routeHint = sample.index;
      const s = sample.s;
      const st = game.vehicle.state;
      if (phase === "descent" && s >= 3546) {
        phase = "turnin";
        phaseAt = t;
      }
      if (phase === "turnin") {
        const dt = t - phaseAt;
        driver.set("ArrowUp", dt < 0.1);
        driver.set("ArrowDown", false);
        driver.set("ArrowRight", true);
        phase = "drift";
        phaseAt = t;
      } else if (phase === "drift") {
        const dt = t - phaseAt;
        driver.set("ShiftLeft", dt < 1.1);
        driver.set("ArrowRight", dt < 0.95);
        driver.set("ArrowLeft", dt >= 0.95 && dt < 1.5);
        driver.set("ArrowUp", dt < 1.0 || dt > 1.05);
        if (st.drifting === false && dt > 0.85) phase = "recover";
      } else if (phase === "recover") {
        driver.set("ShiftLeft", false);
        driver.set("ArrowLeft", false);
        driver.set("ArrowUp", true);
      }
      if (phase === "descent") driver.set("ArrowUp", true);
      return phase;
    };

    const rows = [];
    const duration = 6.5;
    const started = performance.now();
    let done = false;
    function tick() {
      const t = (performance.now() - started) / 1000;
      const state = game.vehicle.state;
      if (state && !done) {
        const sample = route.query(state.x, state.z, game.routeHint, state.y);
        game.routeHint = sample.index;
        const phase = driver.next(t);
        rows.push({
          t: Number(t.toFixed(4)),
          phase: String(phase),
          s: Number(sample.s.toFixed(3)),
          x: Number(state.x.toFixed(3)),
          z: Number(state.z.toFixed(3)),
          yaw: Number(state.yaw.toFixed(4)),
          kmh: Number(Math.hypot(state.speed, state.lateralSpeed).toFixed(3)),
          lateralOffset: Number(state.lateralOffset.toFixed(3)),
          drifting: state.drifting,
          driftPhase: state.driftPhase,
          hits: state.collisionCount,
        });
      }
      if (t < duration) requestAnimationFrame(tick);
      else done = true;
    }
    requestAnimationFrame(tick);
    await new Promise((resolve) => {
      const wait = () => (done ? resolve() : setTimeout(wait, 200));
      wait();
    });
    driver.clear();
    return rows;
  });
  const wasmTelemetry = await page.evaluate(() => window.__wasmTelemetry);
  await page.close();
  return {
    rows,
    errors,
    wasmFetches: wasmTelemetry.fetches,
    instantiates: wasmTelemetry.instantiates,
    instantiateErrors: wasmTelemetry.instantiateErrors,
  };
}

function firstHit(rows) {
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].hits > rows[i - 1].hits) return rows[i];
  }
  return null;
}

function exitLateral(rows) {
  return Math.max(
    ...rows
      .filter((r) => r.s >= 3564 && r.s <= 3575)
      .map((r) => Math.abs(r.lateralOffset)),
    0,
  );
}

try {
  await waitForPreview();

  // 1) Control: without the query the kernel must never be fetched.
  const control = await run("");
  const controlGf3044Errors = control.errors.filter((e) => e.includes("gf3044"));
  if (control.wasmFetches.length !== 0 || control.instantiates !== 0) {
    throw new Error(
      `control run loaded wasm: fetches=${control.wasmFetches.length} ` +
        `instantiates=${control.instantiates}`,
    );
  }

  // 2) Kernel-on run: wasm must be fetched, instantiated, page stays clean.
  const on = await run("?gf3044WasmKernel=1");
  const onGf3044Errors = on.errors.filter((e) => e.includes("gf3044"));
  const badWasm = on.wasmFetches.filter((f) => f.ok !== true || f.error);
  if (on.wasmFetches.length === 0) {
    throw new Error("kernel-on run fetched no wasm module");
  }
  if (badWasm.length > 0) {
    throw new Error(`failed wasm fetches: ${JSON.stringify(badWasm)}`);
  }
  if (on.instantiates === 0) {
    throw new Error("kernel-on run instantiated no wasm module");
  }
  if (on.instantiateErrors.length > 0) {
    throw new Error(
      `wasm instantiate errors: ${on.instantiateErrors.join(" | ")}`,
    );
  }

  // 3) Verify the served wasm bytes instantiate and export the force kernel.
  const dataUrl = on.wasmFetches[0].url;
  const bytes = Buffer.from(dataUrl.split(",")[1], "base64");
  const { instance } = await WebAssembly.instantiate(bytes);
  const exports = Object.keys(instance.exports).sort();
  if (!exports.includes("gf3044A39040Surface0")) {
    throw new Error(
      `served wasm lacks gf3044A39040Surface0: ${exports.join(",")}`,
    );
  }

  // 4) Downhill A/B: compare the off control against the kernel-on pass.
  const offHit = firstHit(control.rows);
  const onHit = firstHit(on.rows);
  const pairs = [];
  for (let i = 0; i < Math.min(control.rows.length, on.rows.length); i++) {
    pairs.push({
      t: control.rows[i].t,
      offS: control.rows[i].s,
      offKmh: control.rows[i].kmh,
      offHits: control.rows[i].hits,
      onS: on.rows[i].s,
      onKmh: on.rows[i].kmh,
      onHits: on.rows[i].hits,
      deltaS: on.rows[i].s - control.rows[i].s,
      deltaKmh: on.rows[i].kmh - control.rows[i].kmh,
    });
  }
  fs.writeFileSync(
    path.join(outDir, "preview-downhill-ab.csv"),
    "t,offS,offKmh,offHits,onS,onKmh,onHits,deltaS,deltaKmh\n" +
      pairs
        .map((p) =>
          `${p.t},${p.offS},${p.offKmh},${p.offHits},${p.onS},${p.onKmh},${p.onHits},${p.deltaS},${p.deltaKmh}`,
        )
        .join("\n") + "\n",
  );

  const summary = {
    base: BASE,
    controlWasmFetches: control.wasmFetches.length,
    controlInstantiates: control.instantiates,
    onWasmFetches: on.wasmFetches.length,
    onWasmFetchOk: on.wasmFetches.map((f) => f.ok),
    onInstantiates: on.instantiates,
    onInstantiateErrors: on.instantiateErrors,
    exportsIncludeKernel: exports.includes("gf3044A39040Surface0"),
    controlGf3044Errors,
    onGf3044Errors,
    offRows: control.rows.length,
    onRows: on.rows.length,
    offFirstHit: offHit && { t: offHit.t, s: offHit.s, kmh: offHit.kmh },
    onFirstHit: onHit && { t: onHit.t, s: onHit.s, kmh: onHit.kmh },
    offExitLateral: exitLateral(control.rows),
    onExitLateral: exitLateral(on.rows),
    maxSpeedDelta: Math.max(...pairs.map((p) => Math.abs(p.deltaKmh))),
    maxSDelta: Math.max(...pairs.map((p) => Math.abs(p.deltaS))),
  };
  fs.writeFileSync(
    path.join(outDir, "preview-smoke-summary.json"),
    JSON.stringify(summary, null, 1) + "\n",
  );
  console.log(JSON.stringify(summary, null, 1));
} finally {
  await browser.close();
  preview.kill("SIGTERM");
}
