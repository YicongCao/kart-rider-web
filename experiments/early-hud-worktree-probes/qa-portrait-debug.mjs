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
const info = await page.evaluate(() => {
  const p = window.__kartDebug.game.hud.riderPortrait;
  if (!p.model) return { missing: true };
  p.model.updateMatrixWorld(true);
  const V3 = window.__kartDebug.camera.position.constructor;
  let min = new V3(Infinity, Infinity, Infinity), max = new V3(-Infinity, -Infinity, -Infinity);
  p.model.traverse((o) => {
    if (!o.geometry) return;
    const geom = o.geometry;
    if (!geom.boundingBox) geom.computeBoundingBox();
    const b = geom.boundingBox.clone().applyMatrix4(o.matrixWorld);
    min.min(b.min); max.max(b.max);
  });
  const span = max.y - min.y;
  return {
    bounds: { min: min.toArray(), max: max.toArray() },
    span,
    center: new V3((min.x + max.x) / 2, max.y - span * 0.21, (min.z + max.z) / 2).toArray(),
    scale: p.model.scale.toArray(),
  };
});
console.log("info:", JSON.stringify(info));
const center = info.center;
const dirs = {
  px: [1, 0.1, 0], nx: [-1, 0.1, 0], pz: [0, 0.1, 1], nz: [0, 0.1, -1],
  fz: [0.4, 0.12, 1], fnz: [0.4, 0.12, -1], top: [0.05, 1, 0.05],
};
for (const [name, d] of Object.entries(dirs)) {
  await page.evaluate(({ d, center }) => {
    const p = window.__kartDebug.game.hud.riderPortrait;
    const V3 = window.__kartDebug.camera.position.constructor;
    const len = Math.hypot(...d);
    const dir = new V3(d[0] / len, d[1] / len, d[2] / len);
    const c = new V3(center[0], center[1], center[2]);
    const dist = Math.max(p.camera.right - p.camera.left, 0.6);
    p.camera.position.copy(c).addScaledVector(dir, dist * 1.6);
    p.camera.up.set(0, 1, 0);
    p.camera.lookAt(c);
    p.camera.updateProjectionMatrix();
  }, { d, center });
  await page.waitForTimeout(150);
  const canvas = page.locator("[data-rider-portrait] canvas");
  if (await canvas.count()) await canvas.screenshot({ path: `/tmp/portrait-dir-${name}.png` });
}
await browser.close(); await server.close();
console.log("done");
