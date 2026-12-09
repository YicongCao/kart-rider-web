/**
 * Chase-camera telemetry probe for the drift-camera diagnosis.
 *
 * Drives scripted scenarios on village / cotton6 through the production race
 * loop and records, once per rendered frame, the kart state, the full
 * ChaseCamera pose, input, and route sample. Screenshots of the 3D canvas are
 * captured at key moments so screen-space kart metrics can be measured.
 *
 * Usage (from the repo root):
 *   node scripts/camera-probe.mjs <outDir> <scenario>
 *
 * Scenarios:
 *   straight-speeds  Kart on the start straight at stepped speeds.
 *   first-drift      Scripted right drift into corner 0 (s 233-333), matching
 *                    the reference video's right-turn + shift + countersteer.
 *   downhill-corner  Full-frame telemetry through corner 11 (s 3551-3573),
 *                    the right-angle right turn at the bottom of the big
 *                    downhill.
 *   downhill-slow    Same corner entered at ~46 m/s (165 km/h) to isolate
 *                    camera behaviour from the wall collision.
 *   downhill-early   S7-speed corner with the drift initiated before the
 *                    apex (s 3546) as a reference-line replay does.
 *   nitro            Straight with a timed N2O discharge.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [outArg, scenario = "downhill-corner"] = process.argv.slice(2);
const viewport = (process.env.PROBE_VIEWPORT ?? "960x720").split("x").map(Number);
const repo = process.cwd();
const outDir = path.resolve(repo, outArg ?? "work/camera-probe");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const { createServer } = await import(pathToFileURL(require.resolve("vite")));

fs.mkdirSync(path.join(outDir, "frames"), { recursive: true });

const server = await createServer({
  root: repo,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
await server.listen();

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: viewport[0], height: viewport[1] } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

async function gotoRace() {
  await page.goto(server.resolvedUrls.local[0]);
  console.error("probe: page loaded");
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
    { timeout: 60000 },
  );
  await page.waitForTimeout(300);
  console.error("probe: racing");
}

await gotoRace();
console.error("probe: evaluating scenario", scenario);

const scenarioModule = await page.evaluate(async ({ scenario, outDir }) => {
  const { game, world, camera } = window.__kartDebug;
  const route = world.route;
  const chase = game.chaseCamera;
  const original = chase.step.bind(chase);
  const originalStep = chase.step.bind(chase);
  let lastPose = null;
  let lastPitch = 0;
  chase.step = (delta, state, grade, probe, snap) => {
    const pose = originalStep(delta, state, grade, probe, snap);
    lastPose = pose;
    lastPitch = Math.atan2(
      pose.targetY - pose.positionY,
      Math.hypot(pose.targetX - pose.positionX, pose.targetZ - pose.positionZ),
    );
    return pose;
  };
  window.__labChase = chase;
  window.__labOriginal = original;

  const rows = [];
  const keyFrames = [];
  const canvas = document.querySelector("canvas");

  const posAt = (targetS) => {
    const i = route.points.findIndex((p) => p.s > targetS);
    const a = route.points[i - 1];
    const b = route.points[i];
    const fr = (targetS - a.s) / (b.s - a.s);
    const x = a.p[0] + (b.p[0] - a.p[0]) * fr;
    const y = a.p[1] + (b.p[1] - a.p[1]) * fr;
    const z = a.p[2] + (b.p[2] - a.p[2]) * fr;
    const yaw = Math.atan2(b.p[0] - a.p[0], b.p[2] - a.p[2]);
    return { x, y, z, yaw, i };
  };

  const place = ({ s, speed }) => {
    const p = posAt(s);
    game.vehicle.resetPose(p.x, p.y, p.z, p.yaw, speed ?? game.vehicle.state.speed);
    game.routeHint = p.i;
  };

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
    none: { throttle: false, brake: false, steer: 0, drift: false, nitro: false },
  };

  // Scenario: straight-speeds ------------------------------------------------
  const straightSpeeds = scenario === "straight-speeds";
  if (straightSpeeds) {
    place({ s: 120, speed: 0 });
    const speeds = [0, 15, 25, 30, 40, 45, 50, 55, 60, 66];
    let targetSpeed = 0;
    let speedIndex = -1;
    let holdUntil = 0;
    driver.next = (t) => {
      if (speedIndex === -1 || (t > holdUntil && speedIndex < speeds.length - 1)) {
        speedIndex++;
        targetSpeed = speeds[speedIndex];
        holdUntil = t + 1.1;
        if (speedIndex > 0) {
          const p = posAt(120);
          game.vehicle.resetPose(p.x, p.y, p.z, p.yaw, targetSpeed);
          game.routeHint = p.i;
          chase.reset(p.yaw, game.vehicle.state.y, 0);
        }
      }
      const v = game.vehicle.state.speed;
      driver.set("ArrowUp", v < targetSpeed);
      return targetSpeed;
    };
  }

  // Scenario: first-drift ----------------------------------------------------
  const firstDrift = scenario === "first-drift";
  if (firstDrift) {
    place({ s: 196, speed: 54.4 });
    let phase = "approach";
    let phaseAt = -1;
    driver.next = (t) => {
      const s = game.labS;
      const st = game.vehicle.state;
      if (phase === "approach" && s >= 212) { phase = "drift"; phaseAt = t; }
      if (phase === "drift") {
        const dt = t - phaseAt;
        driver.set("ShiftLeft", dt < 0.46);
        driver.set("ArrowRight", dt < 0.62);
        driver.set("ArrowLeft", dt >= 0.62 && dt < 1.02);
        driver.set("ArrowUp", dt < 0.46 || dt > 0.52);
        if (st.drifting === false && dt > 0.7) phase = "recover";
      } else if (phase === "recover") {
        driver.set("ShiftLeft", false);
        driver.set("ArrowLeft", false);
        driver.set("ArrowUp", true);
      }
      if (phase === "approach") driver.set("ArrowUp", true);
      return phase;
    };
  }

  // Scenario: downhill-corner -----------------------------------------------
  const downhill = scenario.startsWith("downhill");
  if (downhill) {
    const slow = scenario === "downhill-slow";
    const early = scenario === "downhill-early" || scenario === "downhill-vslow";
    place({ s: slow ? 3490 : 3430, speed: slow ? 46 : scenario === "downhill-vslow" ? 35 : 61.5 });
    let phase = "descent";
    let phaseAt = -1;
    driver.next = (t) => {
      const s = game.labS;
      const st = game.vehicle.state;
      if (phase === "descent" && s >= (slow ? 3552 : early ? 3546 : 3538)) { phase = "turnin"; phaseAt = t; }
      if (phase === "turnin") {
        const dt = t - phaseAt;
        driver.set("ArrowUp", slow ? true : early ? dt < 0.1 : dt < 0.34);
        driver.set("ArrowDown", slow ? false : early ? false : dt >= 0.34 && dt < 0.95);
        driver.set("ArrowRight", true);
        if (early) { phase = "drift"; phaseAt = t; }
        else if ((st.speed < (slow ? 44 : 56.8) && s >= (slow ? 3555 : 3543)) || dt >= (slow ? 0.9 : 1.2)) { phase = "drift"; phaseAt = t; }
      }
      if (phase === "drift") {
        const dt = t - phaseAt;
        driver.set("ShiftLeft", early ? dt < 1.1 : dt < 0.72);
        driver.set("ArrowRight", slow ? dt < 0.62 : early ? dt < 0.95 : dt < 0.78);
        driver.set("ArrowLeft", slow ? dt >= 0.62 && dt < 1.05 : early ? dt >= 0.95 && dt < 1.5 : dt >= 0.78 && dt < 1.22);
        driver.set("ArrowUp", slow ? dt < 0.72 || dt > 0.76 : early ? dt < 1.0 || dt > 1.05 : dt < 0.72 || dt > 0.785);
        if (st.drifting === false && dt > 0.85) phase = "recover";
      } else if (phase === "recover") {
        driver.set("ShiftLeft", false);
        driver.set("ArrowLeft", false);
        driver.set("ArrowUp", true);
      }
      if (phase === "descent") driver.set("ArrowUp", true);
      return phase;
    };
  }

  // Scenario: nitro ----------------------------------------------------------
  const nitroMode = scenario === "nitro";
  if (nitroMode) {
    place({ s: 120, speed: 40 });
    let nitroAt = 2.0;
    let launched = false;
    driver.next = (t) => {
      driver.set("ArrowUp", true);
      if (!launched && t >= nitroAt) {
        driver.set("ControlLeft", true);
        launched = true;
        nitroAt = t;
      }
      if (launched && t - nitroAt > 0.2) driver.set("ControlLeft", false);
      return launched;
    };
  }

  const projection = () => {
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    return camera;
  };

  const mulM4 = (e, x, y, z, w) => [
    e[0] * x + e[4] * y + e[8] * z + e[12] * w,
    e[1] * x + e[5] * y + e[9] * z + e[13] * w,
    e[2] * x + e[6] * y + e[10] * z + e[14] * w,
    e[3] * x + e[7] * y + e[11] * z + e[15] * w,
  ];
  const projectPoint = (x, y, z) => {
    const view = mulM4(camera.matrixWorldInverse.elements, x, y, z, 1);
    const clip = mulM4(camera.projectionMatrix.elements, view[0], view[1], view[2], view[3]);
    return { nx: clip[0] / clip[3], ny: clip[1] / clip[3], nz: clip[2] / clip[3] };
  };

  const started = performance.now();
  const duration = { "straight-speeds": 14, "first-drift": 4.5, "downhill-corner": 6.5, "downhill-slow": 7.5, "downhill-early": 6.5, "downhill-vslow": 8.5, "nitro": 5 }[scenario];
  let done = false;
  function tick() {
    const t = (performance.now() - started) / 1000;
    const state = game.vehicle.state;
    if (state && !done) {
      const sample = route.query(state.x, state.z, game.routeHint, state.y);
      game.routeHint = sample.index;
      game.labS = sample.s;
      const phase = driver.next ? driver.next(t) : "";
      const proj = projection();
      const p = lastPose;
      const kartScreen = projectPoint(state.x, state.y + 0.5, state.z);
      const aheadScreen = projectPoint(
        state.x + Math.sin(state.yaw) * 10,
        state.y + 0.5,
        state.z + Math.cos(state.yaw) * 10,
      );
      try {
        rows.push({
          t: Number(t.toFixed(4)),
          phase: String(phase),
          s: Number(sample.s.toFixed(3)),
          x: Number(state.x.toFixed(3)),
          y: Number(state.y.toFixed(3)),
          z: Number(state.z.toFixed(3)),
          yaw: Number(state.yaw.toFixed(4)),
          lateralOffset: Number(state.lateralOffset.toFixed(3)),
          lateralRoute: Number(sample.lateral.toFixed(3)),
          onRoad: sample.onRoad,
          routeYaw: Number(Math.atan2(sample.forward[0], sample.forward[2]).toFixed(4)),
          centerX: Number(sample.x.toFixed(2)),
          centerY: Number(sample.y.toFixed(2)),
          centerZ: Number(sample.z.toFixed(2)),
          speed: Number(state.speed.toFixed(3)),
          lateral: Number(state.lateralSpeed.toFixed(3)),
          kmh: Number(Math.hypot(state.speed, state.lateralSpeed).toFixed(3)),
          drifting: state.drifting,
          driftPhase: state.driftPhase,
          steer: Number((game.input.snapshot().steer ?? 0).toFixed(3)),
          throttle: game.input.snapshot().throttle,
          grounded: state.suspension?.grounded,
          pitch: Number((state.suspension?.pitch ?? 0).toFixed(4)),
          roll: Number((state.suspension?.roll ?? 0).toFixed(4)),
          boost: state.boostKind,
          boostRemaining: Number((state.boostRemaining ?? 0).toFixed(3)),
          n2o: state.n2oCharges,
          mini: state.miniBoostCount,
          nitro: state.nitroCount,
          hits: state.collisionCount,
          camX: p ? Number(p.positionX.toFixed(3)) : 0,
          camY: p ? Number(p.positionY.toFixed(3)) : 0,
          camZ: p ? Number(p.positionZ.toFixed(3)) : 0,
          tgtX: p ? Number(p.targetX.toFixed(3)) : 0,
          tgtY: p ? Number(p.targetY.toFixed(3)) : 0,
          tgtZ: p ? Number(p.targetZ.toFixed(3)) : 0,
          fov: p ? Number(p.fov.toFixed(2)) : 0,
          camYaw: p ? Number(p.yaw.toFixed(4)) : 0,
          camRoll: p ? Number(p.roll.toFixed(4)) : 0,
          camPitch: Number(lastPitch.toFixed(4)),
          camHorizonPx: Number((360 + (lastPitch / ((p?.fov ?? 60) * Math.PI / 360)) * 360).toFixed(1)),
          kartScreenX: Number(((kartScreen.nx * 0.5 + 0.5) * 960).toFixed(1)),
          kartScreenY: Number(((0.5 - kartScreen.ny * 0.5) * 720).toFixed(1)),
          kartScreenZ: Number(kartScreen.nz.toFixed(4)),
          aheadScreenX: Number(((aheadScreen.nx * 0.5 + 0.5) * 960).toFixed(1)),
          aheadScreenY: Number(((0.5 - aheadScreen.ny * 0.5) * 720).toFixed(1)),
          rideHeight: p ? Number(p.rideHeight.toFixed(3)) : 0,
          grade: p ? Number(p.grade.toFixed(4)) : 0,
          routeGrade: Number((game.routeGrade?.grade ?? 0).toFixed(4)),
        });
        const keyAt = { "straight-speeds": [1.0, 2.5, 4.5, 6.5, 8.5, 10.5, 12.5], "first-drift": [0.6, 1.0, 1.4, 1.9], "downhill-corner": [0.4, 1.0, 1.5, 2.1, 2.6], "downhill-slow": [0.4, 1.0, 1.5, 2.1, 2.6, 3.5, 4.5], "downhill-early": [0.4, 1.0, 1.5, 2.1, 2.6, 3.4], "downhill-vslow": [0.4, 1.0, 1.5, 2.1, 2.6, 3.4, 4.5], "nitro": [1.0, 2.15, 3.0, 3.5] }[scenario];
        if (keyAt.includes(Number(t.toFixed(1))) && !keyFrames.some((k) => Math.abs(k - t) < 0.08)) {
          keyFrames.push(Number(t.toFixed(2)));
          canvas.toBlob((blob) => {
            if (!blob) return;
            const reader = new FileReader();
            reader.onload = () => {
              window.labFrames.push({ t: Number(t.toFixed(2)), data: reader.result.split(",")[1] });
            };
            reader.readAsDataURL(blob);
          }, "image/jpeg", 0.85);
        }
      } catch (error) {
        errors.push(String(error));
      }
    }
    if (t < duration) requestAnimationFrame(tick);
    else { done = true; }
  }
  window.labFrames = [];
  requestAnimationFrame(tick);
  await new Promise((resolve) => {
    const wait = () => (done ? resolve() : setTimeout(wait, 200));
    wait();
  });
  window.__labDone = true;
  driver.clear();
  return { rows, frames: window.labFrames };
}, { scenario, outDir });

await page.waitForFunction(() => window.__labDone === true, null, { timeout: 40000 }).catch(() => {});
console.error("probe: scenario done, writing", scenarioModule.rows.length, "rows");

for (const [i, frame] of scenarioModule.frames.entries()) {
  fs.writeFileSync(path.join(outDir, "frames", `frame-${String(i).padStart(3, "0")}.jpg`), Buffer.from(frame.data, "base64"));
}
fs.writeFileSync(path.join(outDir, "telemetry.json"), JSON.stringify({ scenario, rows: scenarioModule.rows, errors }, null, 1));
console.log(JSON.stringify({ scenario, rows: scenarioModule.rows.length, frames: scenarioModule.frames.length, errors }));
await browser.close();
await server.close();
