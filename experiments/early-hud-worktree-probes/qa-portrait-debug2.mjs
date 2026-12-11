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
const dirs = {
  pz: [0, 0.1, 1], fz: [0.35, 0.15, 1], fz2: [0.7, 0.25, 1], nz: [0, 0.1, -1], px: [1, 0.1, 0],
};
for (const [name, d] of Object.entries(dirs)) {
  await page.evaluate(({ d }) => {
    const p = window.__kartDebug.game.hud.riderPortrait;
    const V3 = window.__kartDebug.camera.position.constructor;
    const len = Math.hypot(...d);
    const dir = new V3(d[0] / len, d[1] / len, d[2] / len);
    p.model.updateMatrixWorld(true);
    const geomB = [];
    p.model.traverse((o) => {
      if (!o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
      geomB.push(b);
    });
    const min = new V3(Infinity, Infinity, Infinity), max = new V3(-Infinity, -Infinity, -Infinity);
    for (const b of geomB) { min.min(b.min); max.max(b.max); }
    const center = new V3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
    const half = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) * 0.62;
    p.camera.left = -half * 0.95; p.camera.right = half * 0.95;
    p.camera.top = half; p.camera.bottom = -half;
    p.camera.position.copy(center).addScaledVector(dir, half * 2.2);
    p.camera.up.set(0, 1, 0);
    p.camera.lookAt(center);
    p.camera.updateProjectionMatrix();
  }, { d });
  await page.waitForTimeout(180);
  const canvas = page.locator("[data-rider-portrait] canvas");
  if (await canvas.count()) await canvas.screenshot({ path: `/tmp/portrait2-${name}.png` });
}
await browser.close(); await server.close();
console.log("done");
