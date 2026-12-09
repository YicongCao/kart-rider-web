/**
 * Replay the captured Windows GF3044 cotton6 / village_R01 / standard-speed
 * keyboard timeline in the production Web browser entry (independent Vite port)
 * and print a timestamp-aligned speedometer & state comparison table.
 *
 * Usage:
 *   node scripts/compare-gf3044-native.mjs [port] [fixture.json]
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const port = Number(process.argv[2] ?? 5198);
const fixturePath = path.resolve(
  process.cwd(),
  process.argv[3] ?? "tests/fixtures/gf3044-village-cotton6-s7.json",
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
const trackId = fixture.track === "village_R01" ? "village" : fixture.track;
const kartId = fixture.car ?? fixture.kart;

function chromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Could not find Chrome executable (set CHROME_PATH)");
}

const KEY_CODE_MAP = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  shift: "ShiftLeft",
  ctrl: "ControlLeft",
};

const vite = await createServer({
  root: process.cwd(),
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
  logLevel: "error",
});
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({
    executablePath: chromeExecutable(),
    args: ["--ignore-gpu-blocklist"],
  });
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(vite.resolvedUrls.local[0], { waitUntil: "domcontentloaded" });
  await page.locator('[data-menu-action="room"]').first().click();
  await page.locator('[data-menu-action="tracks"]').first().click();
  await page.locator(`[data-track-id="${trackId}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.locator('[data-menu-action="karts"]').first().click();
  await page.locator("[data-kart-search]").fill(kartId);
  await page.locator(`[data-kart-id="${kartId}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
  await page.getByLabel("速度频道").selectOption(fixture.channel);
  await page.locator('[data-menu-action="start"]').click();
  await page.waitForFunction(
    () => window.kartGame.snapshot().phase === "racing" && window.kartGame.snapshot().time > 0.35,
    null,
    { timeout: 30000 },
  );

  const init = await page.evaluate(() => window.kartGame.snapshot());
  if (fixture.perfectStartBoost || init.track !== trackId || init.kart !== kartId ||
      init.speedChannel !== fixture.channel || init.speedKmh > 0.01) {
    throw new Error(`Expected the selected room race stationary after GO, got ${JSON.stringify(init)}`);
  }
  console.log(
    "Production entry:",
    JSON.stringify({
      track: init.track,
      kart: init.kart,
      channel: init.speedChannel,
      tuningSource: init.tuningSource,
      forwardAccel: init.tuning?.forwardAccel,
      dragFactor: init.tuning?.dragFactor,
      driftEscapeForce: init.tuning?.driftEscapeForce,
      nitroBoostAccelFactor: init.tuning?.nitroBoostAccelFactor,
      supportDimensions: init.tuning?.supportDimensions,
    }),
  );

  const samples = fixture.samples.filter((s) => s.request >= 0);
  const actions = [
    ...fixture.keys.map(([t, key, down]) => ({ t, kind: "key", key, down })),
    ...samples.map((sample) => ({ t: (sample.before + sample.after) / 2, kind: "sample", sample })),
  ].sort((a, b) => a.t - b.t || Number(a.kind === "sample") - Number(b.kind === "sample"));

  const t0 = performance.now();
  const rows = [];
  for (const act of actions) {
    const waitMs = act.t * 1000 - (performance.now() - t0);
    if (waitMs > 1) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (act.kind === "key") {
      const code = KEY_CODE_MAP[act.key];
      if (act.down === 1) await page.keyboard.down(code);
      else await page.keyboard.up(code);
    } else {
      const actualT = (performance.now() - t0) / 1000;
      const st = await page.evaluate(() => {
        const snap = window.kartGame.snapshot();
        const vs = window.__kartDebug?.game?.vehicle?.state;
        return {
          speedKmh: snap.speedKmh,
          progress: vs?.progress ?? 0,
          lateralOffset: vs?.lateralOffset ?? 0,
          driftPhase: snap.driftPhase,
          boostKind: snap.boostKind,
          n2oCharges: snap.n2oCharges,
          gauge: snap.gauge,
          collisionCount: vs?.collisionCount ?? 0,
        };
      });
      rows.push({
        req: act.sample.request,
        actualT,
        capture: [act.sample.before, act.sample.after],
        nativeKmh: act.sample.nativeKmh,
        phase: act.sample.phase ?? "",
        ...st,
      });
    }
  }

  for (const code of Object.values(KEY_CODE_MAP)) {
    await page.keyboard.up(code).catch(() => {});
  }

  console.log(
    "\nreq(s) | act(s) | Native | WebKmh | Err    | <=5? | s(m)   | lat(m) | drift   | boost | n2o | coll | native capture (s) | phase",
  );
  let firstFail = null;
  for (const r of rows) {
    const err = r.speedKmh - r.nativeKmh;
    const ok = Math.abs(err) <= 5;
    if (!ok && !firstFail) firstFail = { ...r, err };
    console.log(
      `${r.req.toFixed(2).padStart(6)} | ${r.actualT.toFixed(3).padStart(6)} | ${String(r.nativeKmh).padStart(6)} | ${r.speedKmh.toFixed(1).padStart(6)} | ${(err >= 0 ? "+" : "") + err.toFixed(1).padStart(5)} | ${ok ? "PASS" : "FAIL"} | ${r.progress.toFixed(1).padStart(6)} | ${r.lateralOffset.toFixed(2).padStart(6)} | ${r.driftPhase.padEnd(7)} | ${r.boostKind.padEnd(5)} | ${String(r.n2oCharges).padStart(3)} | ${String(r.collisionCount).padStart(4)} | ${r.capture.map((t) => t.toFixed(3)).join(" – ")} | ${r.phase}`,
    );
  }
  console.log("\nFirst >5 km/h divergence:", firstFail);
  if (errors.length) throw new Error(`Browser errors: ${errors.join(", ")}`);
} finally {
  await browser?.close();
  await vite.close();
}
