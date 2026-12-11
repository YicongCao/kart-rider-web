import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { createServer } from "vite";
const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const server = await createServer({ logLevel: "silent", optimizeDeps: { noDiscovery: true, include: [] }, server: { host: "127.0.0.1", port: 0, hmr: false, watch: null } });
await server.listen();
const browser = await chromium.launch({ executablePath: existsSync(chromePath) ? chromePath : undefined, args: ["--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(server.resolvedUrls.local[0]);
await page.waitForSelector('[data-room-hud-era="early"]');
await page.locator('[data-room-hud-era="early"]').click();
await page.keyboard.press("F5");
await page.waitForFunction(() => window.kartGame?.snapshot().phase === "countdown", null, { timeout: 90000 });
await page.waitForTimeout(2500);
const canvas = page.locator("[data-rider-portrait] canvas");
console.log("canvas count:", await canvas.count());
if (await canvas.count()) {
  await canvas.screenshot({ path: "/tmp/portrait-canvas.png" });
  const box = await canvas.boundingBox();
  console.log("canvas box:", box);
}
await browser.close(); await server.close();
