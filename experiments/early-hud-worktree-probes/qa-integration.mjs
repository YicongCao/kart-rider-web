import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

const outDir = join(process.cwd(), "work/playtests/reference-early-hud/integration-2026-12-10");
mkdirSync(outDir, { recursive: true });

const reservedPort = await new Promise((resolve, reject) => {
  const probe = createNetServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const address = probe.address();
    const port = address && typeof address !== "string" ? address.port : 0;
    probe.close((error) => (error ? reject(error) : resolve(port)));
  });
});
const reservedPorts = new Set([4178, 5173, 5188, 60801]);
if (reservedPorts.has(reservedPort)) throw new Error("reserved the shared dev port");

const server = await createServer({
  logLevel: "silent",
  optimizeDeps: { noDiscovery: true, include: [] },
  cacheDir: join(tmpdir(), "kart-rider-vite-test-cache", "reference-early-hud-qa", "qa-integration"),
  server: { host: "127.0.0.1", port: reservedPort, strictPort: true, hmr: false, watch: null },
});
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: chrome, args: ["--ignore-gpu-blocklist"] });

async function chooseTrack(page, id) {
  await page.locator('[data-screen="room"] [data-menu-action="tracks"]').first().click();
  await page.locator("[data-search]").fill(id);
  await page.locator(`[data-track-id="${id}"]`).click();
  await page.locator('[data-menu-action="apply"]').click();
}

async function positionOnLap(page, progress, time) {
  await page.evaluate(({ progress, time }) => {
    const { game, world: { route, collision } } = window.__kartDebug;
    const index = route.points.findIndex((point) => point.s >= progress * route.length);
    const { p: [x, height, z], f: forward } = route.points[index];
    const y = collision.groundHeight(x, height, z);
    if (y === null) throw new Error(`Missing road at ${progress}`);
    game.routeHint = index;
    game.vehicle.resetPose(x, y, z, Math.atan2(forward[0], forward[2]));
    if (time !== undefined) game.vehicle.elapsedSeconds = time;
  }, { progress, time });
  await page.waitForFunction((progress) => {
    const { game, world: { route } } = window.__kartDebug;
    return Math.abs(game.previousProgress / route.length - progress) < .012;
  }, progress);
}

async function crossLine(page, seconds) {
  await positionOnLap(page, .48);
  await positionOnLap(page, .96);
  await positionOnLap(page, .02, seconds);
}

async function armCalloutTiming(page) {
  await page.evaluate(() => {
    const callout = document.querySelector("[data-race-callout]");
    window.__calloutTiming = { shown: 0, hidden: 0 };
    const observer = new MutationObserver(() => {
      const timing = window.__calloutTiming;
      if (!callout.hidden && !timing.shown) timing.shown = performance.now();
      if (callout.hidden && timing.shown) {
        timing.hidden = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(callout, { attributes: true, attributeFilter: ["hidden"] });
  });
}

const results = [];
for (const viewport of [
  { width: 960, height: 720, touch: false },
  { width: 1024, height: 768, touch: false },
  { width: 844, height: 390, touch: true },
]) {
  const page = await browser.newPage({ viewport, hasTouch: viewport.touch });
  page.setDefaultTimeout(20_000);
  const tag = `${viewport.width}x${viewport.height}`;
  await page.goto(url);
  await page.getByRole("heading", { name: "练习计时赛" }).waitFor();
  await chooseTrack(page, "village");
  await page.locator('[data-screen="room"] [data-menu-action="start"]').click();
  await page.waitForFunction(() => window.kartGame.snapshot().phase === "countdown");

  const two = page.locator('[data-countdown-layer] img[data-signal="2"]');
  await two.waitFor();
  const countdown2 = await page.evaluate(() => {
    const hud = document.querySelector(".race-hud");
    const grid = document.querySelector("[data-grid-preview]");
    return {
      era: hud?.dataset.hudEra ?? null,
      lap: document.querySelector("[data-lap]")?.textContent,
      totalLaps: document.querySelector("[data-total-laps]")?.textContent,
      speed: document.querySelector("[data-speed]")?.textContent,
      nitro: document.querySelector("[data-nitro-shell]")?.getAttribute("aria-valuenow"),
      trackCardHidden: !grid || getComputedStyle(grid).display === "none" || grid.hidden,
    };
  });
  countdown2.box = await boxRatios(page.locator("[data-countdown-layer]"), viewport);
  await page.screenshot({ path: join(outDir, `${tag}-countdown-2.png`) });

  await page.locator('[data-countdown-layer] img[data-signal="开始"]').waitFor();
  await page.waitForTimeout(300);
  const start = {
    box: await boxRatios(page.locator("[data-countdown-layer]"), viewport),
    dialBox: await boxRatios(page.locator(".race-tacho-plate"), viewport),
  };
  const startRight = start.box.x + start.box.width;
  const startBottom = start.box.y + start.box.height;
  const dialRight = start.dialBox.x + start.dialBox.width;
  const dialBottom = start.dialBox.y + start.dialBox.height;
  start.overlapPx = Math.max(0, Math.min(startRight, dialRight) - Math.max(start.box.x, start.dialBox.x))
    * Math.max(0, Math.min(startBottom, dialBottom) - Math.max(start.box.y, start.dialBox.y));
  await page.screenshot({ path: join(outDir, `${tag}-countdown-start.png`) });

  await page.waitForFunction(() => window.kartGame.snapshot().phase === "racing");
  const goLap = await page.locator("[data-lap]").textContent();
  await page.waitForFunction(() => window.kartGame.snapshot().time > 1.35);
  await page.screenshot({ path: join(outDir, `${tag}-go-racing.png`) });

  await armCalloutTiming(page);
  await crossLine(page);
  await page.waitForFunction(() =>
    document.querySelector("[data-race-callout]")?.dataset.kind === "last-lap");
  await page.waitForTimeout(150);
  const lastLap = await page.evaluate(() => {
    const callout = document.querySelector("[data-race-callout]");
    const art = callout.querySelector("img.race-callout-art");
    const notice = document.querySelector("[data-race-notice]");
    const calloutBox = art.getBoundingClientRect();
    const noticeBox = notice.getBoundingClientRect();
    const visible = (element) => {
      const style = getComputedStyle(element);
      return style.visibility !== "hidden" && style.display !== "none" && element.getBoundingClientRect().width > 0;
    };
    return {
      lap: document.querySelector("[data-lap]")?.textContent,
      kind: callout.dataset.kind,
      src: art.getAttribute("src"),
      natural: [art.naturalWidth, art.naturalHeight],
      calloutBox: { x: calloutBox.x, y: calloutBox.y, width: calloutBox.width, height: calloutBox.height },
      noticeVisible: notice ? visible(notice) : false,
      noticeBox: notice ? { x: noticeBox.x, y: noticeBox.y, width: noticeBox.width, height: noticeBox.height } : null,
    };
  });
  lastLap.box = await boxRatios(page.locator("[data-race-callout]"), viewport);
  await page.screenshot({ path: join(outDir, `${tag}-final-lap.png`) });
  await page.waitForFunction(() => document.querySelector("[data-race-callout]").hidden);
  const calloutMs = await page.evaluate(() =>
    window.__calloutTiming.hidden - window.__calloutTiming.shown);

  await crossLine(page, 106);
  const finishStage = page.locator("[data-finish-stage]");
  await finishStage.waitFor({ state: "visible" });
  await page.waitForFunction(() =>
    !document.querySelector('[data-race-callout][data-kind="finish"]')?.hidden);
  await page.waitForTimeout(150);
  const finish = await page.evaluate(() => {
    const callout = document.querySelector('[data-race-callout][data-kind="finish"]');
    const art = callout.querySelector("img.race-callout-art");
    return { kind: callout.dataset.kind, src: art.getAttribute("src"), natural: [art.naturalWidth, art.naturalHeight] };
  });
  finish.box = await boxRatios(page.locator('[data-race-callout][data-kind="finish"]'), viewport);
  await page.screenshot({ path: join(outDir, `${tag}-finish.png`) });

  results.push({ viewport, countdown2, start, goLap, lastLap, calloutMs, finish });
  await page.close();
}

writeFileSync(join(outDir, "metrics.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
await browser.close();
await server.close();

async function boxRatios(locator, viewport) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("missing callout box");
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    widthRatio: box.width / viewport.width,
    centerYRatio: (box.y + box.height / 2) / viewport.height,
  };
}
