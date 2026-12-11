import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const outDir = join(process.cwd(), "work/playtests/reference-early-hud/era-early-ref");
mkdirSync(outDir, { recursive: true });

const server = await createServer({
  logLevel: "silent",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
});
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: existsSync(chromePath) ? chromePath : undefined, args: ["--ignore-gpu-blocklist"] });

for (const [w, h] of [[960, 720], [1024, 768], [844, 390]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on("console", (msg) => { if (msg.type() === "error") console.log("[console.error]", msg.text()); });
  page.on("pageerror", (err) => console.log("[pageerror]", err.message));
  await page.goto(url);
  await page.waitForSelector('[data-room-hud-era="early"]', { timeout: 60000 });
  await page.locator('[data-room-hud-era="early"]').click();
  await page.keyboard.press("F5");
  await page.waitForFunction(() => window.kartGame?.snapshot().phase === "countdown", null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(outDir, `${w}x${h}-countdown.png`) });
  const eraCountdown = await page.locator(".race-hud").getAttribute("data-hud-era");
  await page.waitForFunction(() => window.kartGame?.snapshot().phase === "racing", null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: join(outDir, `${w}x${h}-racing.png`) });
  const eraRacing = await page.locator(".race-hud").getAttribute("data-hud-era");
  const portrait = await page.locator("[data-rider-portrait]").getAttribute("data-portrait");
  const boxes = await page.evaluate(() => {
    const selectors = [".race-standing", ".race-place", ".race-portrait", ".race-score", ".race-lap", ".race-clock", "[data-tacho]", ".race-tacho-plate", ".race-speed", ".race-odometer", ".race-v1-exceed", ".race-tacho-detail", ".race-instruments", ".race-nitro-plate"];
    return Object.fromEntries(selectors.map((selector) => {
      const el = document.querySelector(selector);
      if (!el) return [selector, null];
      const rect = el.getBoundingClientRect();
      return [selector, { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }];
    }));
  });
  writeFileSync(join(outDir, `${w}x${h}-boxes.json`), JSON.stringify({ eraCountdown, eraRacing, portrait, boxes }, null, 2));
  console.log(w + "x" + h, JSON.stringify({ eraCountdown, eraRacing, portrait }));
  await page.close();
}
await browser.close();
await server.close();
console.log("done");
