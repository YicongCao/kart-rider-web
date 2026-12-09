/**
 * Dumps village route geometry (s, position, height, heading, grade) for
 * offline alignment of reference-video frames with Web track positions.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [outArg] = process.argv.slice(2);
const repo = process.cwd();
const outFile = path.resolve(repo, outArg ?? "work/route-dump.json");
const require = createRequire(path.join(repo, "package.json"));
const { chromium } = require("playwright");
const { createServer } = await import(pathToFileURL(require.resolve("vite")));

const server = await createServer({
  root: repo,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
await server.listen();

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage({ viewport: { width: 960, height: 720 } });

await page.goto(server.resolvedUrls.local[0]);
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

const data = await page.evaluate(() => {
  const route = window.__kartDebug.world.route;
  const points = route.points.map((p, i) => {
    const next = route.points[(i + 1) % route.points.length];
    const yaw = Math.atan2(next.p[0] - p.p[0], next.p[2] - p.p[2]);
    return { i, s: Number(p.s.toFixed(3)), x: Number(p.p[0].toFixed(3)), y: Number(p.p[1].toFixed(3)), z: Number(p.p[2].toFixed(3)), yaw: Number(yaw.toFixed(4)) };
  });
  return { length: route.length, halfWidth: route.halfWidth, count: points.length, points };
});
fs.writeFileSync(outFile, JSON.stringify(data, null, 1));
console.log("dumped", data.count, "points to", outFile);
await browser.close();
await server.close();
