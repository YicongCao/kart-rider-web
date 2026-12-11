/**
 * Capture the four support probes through the normal room menu and F5 path.
 *
 * Uses the same `village_I02` entry helper shape as the town bridge QA line,
 * but does not modify or depend on that worktree. Vite uses an isolated
 * loopback port and cache so the normal dev server stays untouched.
 */
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const vitePort = 4372;
const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((value) => value && existsSync(value));

const vite = await createServer({
  logLevel: "silent",
  optimizeDeps: { noDiscovery: true, include: [] },
  cacheDir: join(tmpdir(), "kart-rider-web-b05-browser-cache"),
  server: { host: "127.0.0.1", port: vitePort, strictPort: true, hmr: false, watch: null },
});
await vite.listen();
const address = vite.httpServer.address();
if (
  !address ||
  typeof address === "string" ||
  address.address !== "127.0.0.1" ||
  address.port !== vitePort
) {
  throw new Error(`Vite listened on unexpected address: ${JSON.stringify(address)}`);
}
const url = vite.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath,
  args: ["--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

const action = (name) => page.locator(`[data-menu-action="${name}"]`);

async function selectTrack(trackId) {
  await action("tracks").click();
  const picker = page.getByRole("dialog", { name: "选择赛道" });
  await picker.getByRole("searchbox").fill(trackId.toUpperCase());
  await picker.locator(`[data-track-id=${trackId}]`).click();
  await picker.getByRole("button", { name: "确认" }).click();
}

async function selectKart(kartId) {
  await action("karts").click();
  const dialog = page.getByRole("dialog", { name: "我的物品" });
  await dialog.getByRole("searchbox", { name: "搜索车辆" }).fill(kartId);
  await dialog.locator(`[data-kart-id=${kartId}]`).click();
  await dialog.getByRole("button", { name: "确定" }).click();
}

async function waitForPhase(phase) {
  await page.waitForFunction(
    (expected) => window.kartGame?.snapshot().phase === expected,
    phase,
    { timeout: 20_000 },
  );
}

async function capture(kartId) {
  await page.keyboard.press("F5");
  await waitForPhase("racing");
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(500);
  await page.keyboard.up("ArrowUp");
  await page.waitForTimeout(100);
  return page.evaluate((expectedKart) => {
    const game = window.__kartDebug.game;
    const snapshot = window.kartGame.snapshot();
    return {
      kart: snapshot.kart,
      expectedKart,
      track: snapshot.track,
      phase: snapshot.phase,
      speedKmh: snapshot.speedKmh,
      grounded: snapshot.suspension?.grounded ?? null,
      tuning: snapshot.tuning?.supportDimensions ?? null,
      probes: game.vehicle.supportProbes(),
    };
  }, kartId);
}

try {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "练习计时赛" }).waitFor();
  await selectTrack("village_I02");
  await selectKart("cotton1");
  const cotton1 = await capture("cotton1");

  await page.keyboard.press("Escape");
  await waitForPhase("paused");
  await page.getByRole("button", { name: "菜单，返回练习房" }).click();
  await waitForPhase("menu");
  await selectKart("shefferV1");
  const shefferV1 = await capture("shefferV1");

  const payload = {
    source: "normal room selection + F5",
    track: "village_I02",
    errors,
    cotton1,
    shefferV1,
  };
  writeFileSync(join(here, "browser-samples.json"), `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify({
    errors,
    cotton1: {
      tuning: cotton1.tuning,
      probes: cotton1.probes.map((probe) => ({
        side: probe.side,
        end: probe.end,
        right: probe.right,
        forward: probe.forward,
        active: probe.active,
        compression: probe.compression,
      })),
    },
    shefferV1: {
      tuning: shefferV1.tuning,
      probes: shefferV1.probes.map((probe) => ({
        side: probe.side,
        end: probe.end,
        right: probe.right,
        forward: probe.forward,
        active: probe.active,
        compression: probe.compression,
      })),
    },
  }, null, 2));
} finally {
  await page.close();
  await browser.close();
  await vite.close();
}
