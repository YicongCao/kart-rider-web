import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

// Runs in the browser. Observe the exposed race state and steer through the
// normal keyboard handlers. Leave the vehicle, course, timer and lap logic alone.
async function drive({ cruise, deadline, stallSeconds }) {
  const { game, world } = window.__kartDebug;
  const route = world.route;
  const pressed = new Set();
  const trace = [];
  const laps = [];
  const resets = [];
  const started = performance.now();
  let sample;
  let lastProgress;
  let distance = 0;
  let furthest = 0;
  let lastAdvance = started;
  let lastTrace = -Infinity;
  let airborneSince;
  let maxAirborne = 0;
  let maxSpeed = 0;
  let frame;
  let timeout;

  function input(code, down) {
    if (down === pressed.has(code)) return;
    if (down) pressed.add(code);
    else pressed.delete(code);
    window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", {
      code, key: code, bubbles: true, cancelable: true,
    }));
  }

  const resetOverlay = document.querySelector("[data-reset-flash]");
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.oldValue === null) continue;
      const state = game.vehicle.state;
      resets.push({ time: state.time, s: sample?.s, x: state.x, y: state.y, z: state.z });
    }
  });
  if (resetOverlay) observer.observe(resetOverlay, {
    attributes: true, attributeFilter: ["hidden"], attributeOldValue: true,
  });

  function controls(state, speed) {
    const lookahead = Math.min(22, 7 + speed * 0.55, route.halfWidth * 1.4 + 5);
    const preview = Math.max(35, speed ** 2 / 38 + speed * 0.032);
    const cornerLimit = curvature => 120 / Math.max(0.02, Math.abs(curvature));
    let speedLimit = cornerLimit(route.pointAt(sample.segment).curvature);
    let target;
    for (let offset = 1; offset <= route.points.length; offset++) {
      const index = sample.segment + offset;
      const next = route.pointAt(index);
      const ahead = (next.s - sample.s + route.length) % route.length;
      if (ahead > preview && target) break;
      target ??= ahead >= lookahead ? next.p : undefined;
      speedLimit = Math.min(speedLimit, cornerLimit(next.curvature) + 38 * ahead);
      if (route.warpIndex >= 0 && index % route.points.length === route.warpIndex) {
        // Aim through the entrance gate, never across the discontinuity.
        target ??= [next.p[0] + next.f[0] * 3, next.p[1], next.p[2] + next.f[2] * 3];
        break;
      }
    }
    target ??= route.pointAt(sample.segment + 1).p;
    const yaw = Math.atan2(target[0] - state.x, target[2] - state.z) - state.yaw;
    const error = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    let steer = Math.abs(error) > 0.035 ? Math.sign(error) : 0;
    const slip = Math.abs(state.lateralSpeed) / Math.max(1, Math.abs(state.speed));
    if (state.suspension?.grounded && state.speed > 5 &&
        slip >= 0.21 && steer * state.lateralSpeed < 0) steer = 0;
    const grade = route.sampleGrade(sample).grade;
    const downhillLimit = cruise / (1 + Math.max(0, -grade - 0.06));
    const targetSpeed = Math.max(7, Math.min(downhillLimit, Math.sqrt(speedLimit)));
    return {
      ArrowUp: speed < targetSpeed - 2,
      ArrowDown: speed > targetSpeed && state.suspension?.grounded !== false,
      ArrowLeft: steer > 0,
      ArrowRight: steer < 0,
      targetSpeed,
      error,
    };
  }

  try {
    return await new Promise((done, reject) => {
      function finish(reason) {
        const snapshot = window.kartGame.snapshot();
        done({
          reason, phase: snapshot.phase, track: snapshot.track, kart: snapshot.kart,
          channel: snapshot.speedChannel, laps, expectedLaps: snapshot.totalLaps,
          time: snapshot.time, collisions: game.vehicle.state.collisionCount,
          resets, maxAirborne, maxSpeed, furthest, routeMetres: route.length, trace,
        });
      }
      timeout = setTimeout(() => finish("timeout"), deadline * 1000);
      function tick(now) {
        try {
          const state = game.vehicle.state;
          const { x, y, z, speed: forward, lateralSpeed, yaw, time } = state;
          if (![x, y, z, forward, lateralSpeed, yaw, time].every(Number.isFinite)) {
            finish("non-finite-state");
            return;
          }
          const speed = Math.hypot(forward, lateralSpeed);
          maxSpeed = Math.max(maxSpeed, speed);
          sample = route.query(x, z, game.routeHint, y);
          if (lastProgress !== undefined) {
            const delta = sample.s - lastProgress;
            const length = route.length;
            const signed = delta - Math.round(delta / length) * length;
            // Ignore large projection jumps at overlapping layers or transfers.
            if (Math.abs(signed) < 35) distance += signed;
          }
          lastProgress = sample.s;
          if (distance > furthest + 1.5) {
            furthest = distance;
            lastAdvance = now;
          }
          if (game.currentLap > laps.length) laps.push({ lap: game.currentLap, time });

          const grounded = state.suspension?.grounded !== false;
          if (grounded) airborneSince = undefined;
          else airborneSince ??= time;
          if (airborneSince !== undefined) maxAirborne = Math.max(maxAirborne, time - airborneSince);
          const driving = game.phase === "racing";
          const keys = driving ? controls(state, speed) : null;
          if (now - lastTrace >= 200 || !driving) {
            lastTrace = now;
            trace.push({
              time, s: sample.s, x, y, z, speed, grounded, yaw, routeY: sample.y,
              verticalSpeed: state.suspension?.verticalSpeed,
              lateral: sample.lateral, targetSpeed: keys?.targetSpeed,
              headingError: keys?.error, collisions: state.collisionCount,
              resetCount: resets.length,
            });
            if (trace.length > 90) trace.shift();
          }
          if (!driving) finish(game.phase === "finished" ? "finish" : "unexpected-phase");
          else if (now - lastAdvance > stallSeconds * 1000) finish("no-progress");
          else {
            for (const code of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) input(code, keys[code]);
            frame = requestAnimationFrame(tick);
          }
        } catch (error) {
          reject(error);
        }
      }
      frame = requestAnimationFrame(tick);
    });
  } finally {
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    observer.disconnect();
    for (const key of [...pressed]) input(key, false);
  }
}

async function attempt(browser, options, track, cruise, screenshot) {
  const context = await browser.newContext({
    viewport: { width: 800, height: 600 }, reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [];
  const required = new Set([track.scene, track.sky, track.route]
    .filter(Boolean).map(file => new URL("/assets/" + file, options.url).pathname));
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    if (response.status() >= 400 && required.has(new URL(response.url()).pathname)) {
      errors.push(response.status() + " " + response.url());
    }
  });
  let report;
  try {
    await page.goto(options.url, { waitUntil: "domcontentloaded" });
    await page.locator('[data-screen="room"] [data-menu-action="tracks"]').click();
    const picker = page.getByRole("dialog", { name: "选择赛道" });
    await picker.locator("[data-search]").fill(track.id);
    await picker.locator('[data-track-id=' + JSON.stringify(track.id) + ']').click();
    await picker.locator('[data-menu-action="apply"]').click();
    await page.keyboard.press("F5");
    await page.waitForFunction(id => {
      const state = window.kartGame?.snapshot();
      return state?.track === id && state.phase === "racing";
    }, track.id, { timeout: 90_000 });
    const routeLength = await page.evaluate(() => window.__kartDebug.world.route.length);
    const totalLaps = await page.evaluate(() => window.kartGame.snapshot().totalLaps);
    // Scale the wall-clock deadline by full race distance. A no-progress timer
    // ends stuck attempts early instead of holding a worker until that deadline.
    const deadline = options.seconds ?? Math.max(90, 60 + routeLength * totalLaps / 7);
    report = await page.evaluate(drive, { cruise, deadline, stallSeconds: options.stall });
    if (report.reason === "finish" && report.laps.length === report.expectedLaps &&
        report.laps.every(({ lap }, index) => lap === index + 1) &&
        report.track === track.id && Number.isFinite(report.time) && report.time > 0) {
      await page.locator("[data-finish-times]").waitFor({ state: "visible", timeout: 25_000 });
      report.finishDisplayed = true;
      await page.screenshot({ path: screenshot, timeout: 6000 });
      await page.locator('[data-screen="room"] [data-menu-action="start"]').waitFor({ state: "visible", timeout: 25_000 });
      report.returnedToRoom = true;
    }
  } catch (error) {
    report ??= { reason: "entry-or-runtime-error" };
    errors.push(String(error.message).split("\n").slice(0, 3).join("\n"));
  } finally {
    if (!report?.finishDisplayed) await page.screenshot({ path: screenshot, timeout: 5000 }).catch(() => {});
    await context.close();
  }
  return {
    ...report, cruise, errors,
    status: !errors.length && report.finishDisplayed && report.returnedToRoom
      ? report.resets.length ? "finished-with-reset" : "pass"
      : "needs-review",
  };
}

const { values } = parseArgs({ options: {
  url: { type: "string" }, ids: { type: "string" }, out: { type: "string" },
  jobs: { type: "string", default: "2" }, seconds: { type: "string" },
  stall: { type: "string", default: "16" }, revision: { type: "string" },
  attempts: { type: "string", default: "2" }, resume: { type: "boolean" },
  help: { type: "boolean" },
} });
if (values.help) {
  console.log("node scripts/audit-course-finish.mjs --url=http://127.0.0.1:5198 [--ids=village,ice] [--jobs=2] [--out=DIR] [--revision=SHA] [--resume]");
  process.exit(0);
}
if (!values.url) throw new Error("--url must identify the isolated game server");
const options = {
  url: new URL(values.url).href, jobs: Number(values.jobs),
  seconds: values.seconds === undefined ? undefined : Number(values.seconds),
  stall: Number(values.stall), attempts: Number(values.attempts),
};
if (!Number.isInteger(options.jobs) || options.jobs < 1 || options.jobs > 6 ||
    ![1, 2].includes(options.attempts) || !Number.isFinite(options.stall) || options.stall < 3 ||
    (options.seconds !== undefined && (!Number.isFinite(options.seconds) || options.seconds < 5))) {
  throw new Error("Use 1–6 jobs, 1–2 attempts and a positive race/stall limit.");
}
const out = values.out ? resolve(values.out) : await mkdtemp(join(tmpdir(), "course-finish-"));
await mkdir(out, { recursive: true });
const catalogUrl = new URL("/assets/tracks.json", options.url);
const response = await fetch(catalogUrl);
if (!response.ok) throw new Error("Track catalog HTTP " + response.status);
const raw = await response.text();
const catalog = JSON.parse(raw);
const ids = values.ids ? [...new Set(values.ids.split(",").map(id => id.trim()).filter(Boolean))] : null;
const tracks = ids ? ids.map(id => {
  const track = catalog.find(item => item.id === id);
  if (!track) throw new Error("Track is not in the race catalog: " + id);
  return track;
}) : catalog;
if (!tracks.length) throw new Error("No tracks selected");
const signature = {
  catalogSha256: createHash("sha256").update(raw).digest("hex"),
  driverSha256: createHash("sha256").update(await readFile(new URL(import.meta.url))).digest("hex"),
  revision: values.revision ?? null, url: options.url,
  ids: tracks.map(track => track.id),
  seconds: options.seconds ?? null, stall: options.stall, attempts: options.attempts,
};
const runPath = join(out, "run.json");
if (values.resume) {
  const previous = JSON.parse(await readFile(runPath, "utf8"));
  if (JSON.stringify(previous) !== JSON.stringify(signature)) throw new Error("Resume options or catalog changed");
} else {
  await writeFile(runPath, JSON.stringify(signature, null, 2) + "\n", { flag: "wx" });
}
console.log("COURSE FINISH AUDIT", out, tracks.length, "tracks");
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"],
});
const iterator = tracks.values();
const results = new Map();
async function worker() {
  for (const track of iterator) {
    const file = join(out, encodeURIComponent(track.id));
    if (values.resume) {
      const cached = await readFile(file + ".json", "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (cached) {
        results.set(track.id, JSON.parse(cached));
        continue;
      }
    }
    const attempts = [];
    for (const cruise of [44, 23].slice(0, options.attempts)) {
      const result = await attempt(browser, options, track, cruise, file + "-" + cruise + ".png");
      attempts.push(result);
      if (result.status === "pass") break;
    }
    const result = {
      id: track.id, name: track.name, theme: track.theme,
      status: attempts.find(item => item.status === "pass")?.status ??
        attempts.find(item => item.status === "finished-with-reset")?.status ?? "needs-review",
      attempts,
    };
    results.set(track.id, result);
    const temporary = file + ".json.part";
    await writeFile(temporary, JSON.stringify(result, null, 2) + "\n");
    await rename(temporary, file + ".json");
    console.log(result.status.toUpperCase(), track.id,
      attempts.map(item => item.reason + " " + (item.laps?.length ?? 0) + "/" + (item.expectedLaps ?? "?")).join(" | "));
  }
}
try {
  const workers = await Promise.allSettled(Array.from({ length: Math.min(options.jobs, tracks.length) }, worker));
  const failures = workers.filter(item => item.status === "rejected");
  if (failures.length) throw new AggregateError(failures.map(item => item.reason), "Audit worker failed");
} finally {
  await browser.close();
}
const entries = tracks.map(track => {
  const result = results.get(track.id);
  return { id: track.id, status: result?.status ?? "unrun" };
});
const counts = Object.fromEntries(["pass", "finished-with-reset", "needs-review", "unrun"]
  .map(status => [status, entries.filter(entry => entry.status === status).length]));
await writeFile(join(out, "summary.json"), JSON.stringify({ ...signature, counts, entries }, null, 2) + "\n");
console.log("TOTAL", JSON.stringify(counts));
const endCatalog = await fetch(catalogUrl);
if (!endCatalog.ok || await endCatalog.text() !== raw) throw new Error("Track catalog changed during the audit");
if (counts.pass !== tracks.length) process.exitCode = 1;
