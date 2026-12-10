/**
 * Browser A/B probe for the downhill-early corner (P2-A).
 *
 * Runs the production race entry with the real input path (key events), once
 * with the default tuning and once with the experiment query flag (default
 * `?gf3044WasmKernel=1`), and writes per-frame telemetry rows for both runs.
 *
 * Usage: node experiments/gf3044-ab/browser-ab.mjs
 *        node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044WasmDrivetrain
 *        node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044WasmKernel --tag=foo
 *        node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044WasmPhysics
 *        node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044Wasm --tag=all
 *        node experiments/gf3044-ab/browser-ab.mjs --flag=gf3044Wasm --tag=all \
 *          --port=5317 --cache-dir=/tmp/gf3044-ab-vite-cache
 *        GF3044_AB_FLAG=gf3044WasmDrivetrain node experiments/gf3044-ab/browser-ab.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const repo = process.cwd();
const outDir = path.resolve(repo, "experiments/gf3044-ab");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const { createServer } = await import(pathToFileURL(require.resolve("vite")));

const args = process.argv.slice(2);
const argFlag = args.find((a) => a.startsWith("--flag="))?.slice(7);
const argTag = args.find((a) => a.startsWith("--tag="))?.slice(6);
const argPort = args.find((a) => a.startsWith("--port="))?.slice(7);
const argCacheDir = args.find((a) => a.startsWith("--cache-dir="))?.slice(12);
const flag = process.env.GF3044_AB_FLAG ?? argFlag ?? "gf3044WasmKernel";
const port = Number(process.env.GF3044_AB_PORT ?? argPort ?? 5317);
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`invalid A/B port: ${port}`);
}
const cacheDir =
  process.env.GF3044_AB_CACHE_DIR ??
  argCacheDir ??
  path.join(os.tmpdir(), `gf3044-ab-vite-${process.pid}`);
const defaultKernel = flag === "gf3044WasmKernel";
const tag = argTag ??
  (defaultKernel
    ? "ab"
    : flag === "gf3044Wasm"
      ? "all"
      : flag === "gf3044WasmPhysics"
        ? "physics"
        : "drivetrain");
const stem = defaultKernel && !argTag
  ? "browser-downhill"
  : `browser-downhill-${tag}`;

fs.mkdirSync(outDir, { recursive: true });

const server = await createServer({
  root: repo,
  cacheDir,
  logLevel: "error",
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--ignore-gpu-blocklist"],
});

async function run(kernelOn) {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const orig = WebAssembly.instantiate.bind(WebAssembly);
    window.__wasmInstantiations = [];
    WebAssembly.instantiate = (bytes, imports) => {
      const record = (result) => {
        const inst = result?.instance ?? result;
        const exports = inst?.exports ?? {};
        window.__wasmInstantiations.push(
          Object.keys(exports).filter((k) => k.startsWith("gf3044")),
        );
        return result;
      };
      try {
        return Promise.resolve(orig(bytes, imports)).then(record);
      } catch (error) {
        return Promise.reject(error);
      }
    };
  });
  await page.goto(
    server.resolvedUrls.local[0] + (kernelOn ? `?${flag}=1` : ""),
  );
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
    { timeout: 60000 },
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
  const wasmInstalls = await page.evaluate(
    () => window.__wasmInstantiations ?? [],
  );
  const stats = await page.evaluate(
    () => window.kartGame?.gf3044WasmStats?.() ?? null,
  );
  await page.close();
  return { rows, errors, wasmInstalls, stats };
}

const off = await run(false);
const on = await run(true);

function firstHit(rows) {
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].hits > rows[i - 1].hits) return rows[i];
  }
  return null;
}

const offHit = firstHit(off.rows);
const onHit = firstHit(on.rows);
const offExit = Math.max(
  ...off.rows
    .filter((r) => r.s >= 3564 && r.s <= 3575)
    .map((r) => Math.abs(r.lateralOffset)),
  0,
);
const onExit = Math.max(
  ...on.rows
    .filter((r) => r.s >= 3564 && r.s <= 3575)
    .map((r) => Math.abs(r.lateralOffset)),
  0,
);
const pairs = [];
for (let i = 0; i < Math.min(off.rows.length, on.rows.length); i++) {
  pairs.push({
    t: off.rows[i].t,
    offS: off.rows[i].s,
    offKmh: off.rows[i].kmh,
    offHits: off.rows[i].hits,
    onS: on.rows[i].s,
    onKmh: on.rows[i].kmh,
    onHits: on.rows[i].hits,
    deltaS: on.rows[i].s - off.rows[i].s,
    deltaKmh: on.rows[i].kmh - off.rows[i].kmh,
  });
}
const firstHitIndex = pairs.findIndex(
  (row, i) =>
    i > 0 &&
    (row.offHits > pairs[i - 1].offHits ||
      row.onHits > pairs[i - 1].onHits),
);
const preHitPairs = firstHitIndex > 0 ? pairs.slice(0, firstHitIndex) : pairs;
fs.writeFileSync(
  path.join(outDir, `${stem}-off.json`),
  JSON.stringify({ rows: off.rows, errors: off.errors }, null, 1),
);
fs.writeFileSync(
  path.join(outDir, `${stem}-on.json`),
  JSON.stringify({ rows: on.rows, errors: on.errors }, null, 1),
);
fs.writeFileSync(
  path.join(outDir, `${stem}-ab.csv`),
  "t,offS,offKmh,offHits,onS,onKmh,onHits,deltaS,deltaKmh\n" +
    pairs
      .map((p) =>
        `${p.t},${p.offS},${p.offKmh},${p.offHits},${p.onS},${p.onKmh},${p.onHits},${p.deltaS},${p.deltaKmh}`,
      )
      .join("\n") + "\n",
);
const summary = {
  flag,
  vite: { port, cacheDir },
  offRows: off.rows.length,
  onRows: on.rows.length,
  offErrors: off.errors,
  onErrors: on.errors,
  offFirstHit: offHit && { t: offHit.t, s: offHit.s, kmh: offHit.kmh },
  onFirstHit: onHit && { t: onHit.t, s: onHit.s, kmh: onHit.kmh },
  offExitLateral: offExit,
  onExitLateral: onExit,
  exitLateralDelta: onExit - offExit,
  firstHitSDelta: offHit && onHit ? onHit.s - offHit.s : null,
  firstHitIndex,
  preHitRows: preHitPairs.length,
  preHitMaxSpeedDelta: Math.max(
    ...preHitPairs.map((p) => Math.abs(p.deltaKmh)),
  ),
  preHitMaxSDelta: Math.max(...preHitPairs.map((p) => Math.abs(p.deltaS))),
  maxSpeedDelta: Math.max(...pairs.map((p) => Math.abs(p.deltaKmh))),
  maxSDelta: Math.max(...pairs.map((p) => Math.abs(p.deltaS))),
  wasmInstalls: on.wasmInstalls,
  offStats: off.stats,
  onStats: on.stats,
};
fs.writeFileSync(
  path.join(outDir, `${stem}-summary.json`),
  JSON.stringify(summary, null, 1) + "\n",
);
console.log(JSON.stringify(summary));

await browser.close();
await server.close();
