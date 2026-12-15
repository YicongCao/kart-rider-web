import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix as path } from "node:path";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";

const root = "dist-time-trial";
const readJson = file => JSON.parse(readFileSync(file, "utf8"));
const version = readJson(`${root}/version.json`);
assert.equal(version.version, readJson("package.json").version);
const assets = new Set(readdirSync(root, { recursive: true }).map(file => file.replaceAll("\\", "/")));
function check(file) {
  assert.ok(assets.has(path.normalize(file)), `Missing ${file}`);
}

let checked = 0;
for (const file of assets) {
  if (!file.endsWith(".glb.gz")) continue;
  const original = `public/${file.slice(0, -7)}`;
  const model = readJson(`${original}.gltf`);
  const glb = gunzipSync(readFileSync(`${root}/${file}`));
  assert.equal(glb.toString("ascii", 0, 4), "glTF");
  assert.equal(glb.readUInt32LE(4), 2);
  assert.equal(glb.readUInt32LE(8), glb.length);
  const end = 20 + glb.readUInt32LE(12);
  delete model.buffers[0].uri;
  assert.deepEqual(JSON.parse(glb.toString("utf8", 20, end)), model, file);
  const binary = readFileSync(`${original}.bin`);
  assert.ok(glb.subarray(end + 8, end + 8 + binary.length).equals(binary), file);
  for (const { uri } of model.images ?? []) {
    if (uri) check(path.join(path.dirname(file), decodeURIComponent(uri)));
  }
  checked++;
}
assert.equal(checked, version.models);
const tracks = readJson(`${root}/assets/tracks.json`);
const originals = readJson("public/assets/tracks.json");
assert.deepEqual(tracks.map(track => track.id), originals.map(track => track.id));
for (const [index, track] of tracks.entries()) {
  for (const key of ["scene", "sky", "route", "card", "thumb", "minimap", "music"]) check(`assets/${track[key]}`);
  for (const key of ["music", "route"]) {
    const original = readFileSync(`public/assets/${originals[index][key]}`);
    assert.ok(readFileSync(`${root}/assets/${track[key]}`).equals(original), track.id);
  }
}
for (const kind of ["karts", "characters"]) {
  const entries = readJson(`${root}/assets/${kind}/index.json`)[kind];
  for (const entry of entries.filter(entry => entry.status === "exported")) {
    check(entry.modelUrl);
    if (kind === "karts") {
      const animation = path.join(path.dirname(entry.modelUrl), "kart_animations.json");
      assert.equal(entry.hasAnimationFile, assets.has(animation), entry.id);
    }
    for (const key of ["metaUrl", "animationsUrl", "previewUrl"]) if (entry[key]) check(entry[key]);
  }
}
console.log(`Verified ${checked} GLBs, ${tracks.length} tracks and both equipment catalogs`);

const address = process.argv[2];
if (address) {
  const base = new URL(address);
  assert.ok(base.pathname.endsWith("/"));
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ?? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
  const browser = await chromium.launch({ executablePath, args: ["--ignore-gpu-blocklist"] });
  try {
    for (const query of ["", "?gf3044Wasm=1", "?gf3044Wasm=0"]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", response => {
        if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
      });
      page.on("websocket", socket => errors.push(socket.url()));
      page.on("request", request => {
        if (new URL(request.url()).pathname.startsWith("/api/")) errors.push(request.url());
        if (request.url().startsWith("http") && !request.url().startsWith(base.href)) errors.push(request.url());
      });
      try {
        await page.goto(base.href + query, { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "单人计时赛" }).click();
        await page.locator('[data-menu-action="start"]:enabled').waitFor();
        assert.deepEqual(await page.evaluate(() => fetch("./version.json").then(response => response.json())), version);
        if (!query) {
          await page.locator('[data-menu-action="karts"]').first().click();
          for (const tab of ["karts", "characters"]) {
            await page.locator(`[data-equipment-tab="${tab}"]`).click();
            await page.waitForFunction(() => {
              const portraits = [...document.querySelectorAll("dialog[open] .inventory-card-portrait")];
              return portraits.length > 0 && portraits.every(portrait => portrait.dataset.portraitState === "ready");
            });
          }
          await page.locator('dialog[open] [data-menu-action="cancel"]').first().click();
        }
        await page.keyboard.press("F5");
        await page.waitForFunction(() => window.kartGame.snapshot().phase === "countdown", null, { timeout: 90000 });
        await page.keyboard.down("ArrowUp");
        await page.waitForFunction(() => window.kartGame.snapshot().speedKmh >= 110);
        await page.keyboard.down("ShiftLeft");
        await page.keyboard.down("ArrowRight");
        await page.waitForFunction(() => window.kartGame.snapshot().drifting && window.kartGame.snapshot().gauge > 0);
        const result = await page.evaluate(() => {
          const game = window.kartGame;
          const { lateral, drivetrain, gauge } = game.gf3044WasmStats();
          return {
            track: game.snapshot().track,
            physicsEngine: game.snapshot().physicsEngine,
            camera: game.snapshot().cameraOwner,
            raceCore: game.gf3044RaceCoreStats(),
            calls: [lateral.executedByMode.reduce((sum, count) => sum + count, 0), drivetrain.executed, gauge.executed],
          };
        });
        console.log(base.href + query, result);
        assert.equal(result.camera, "chase-ts");
        assert.equal(result.raceCore, null);
        assert.equal(result.physicsEngine, query ? "gf3044" : "kartsim");
        assert.ok(result.calls.every(count => query === "?gf3044Wasm=1" ? count > 0 : count === 0));
        assert.deepEqual(errors, []);
      } finally {
        if (errors.length) console.error(errors);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}
