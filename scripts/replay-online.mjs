import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "playwright";

const file = process.argv[2];
assert.ok(file, "用法 node scripts/replay-online.mjs <赛果.json>");
const archive = JSON.parse(readFileSync(file));
const manifest = JSON.parse(readFileSync("dist-online/site/duel.json"));
const wasm = readFileSync("dist-online/site/duel.wasm");
const scene = readFileSync("dist-online/site/duel.bin");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(digest(wasm), manifest.wasm);
assert.equal(digest(scene), manifest.scene);
assert.equal(archive.invalid, false);
const compiled = await build({
  entryPoints: ["src/online/simulation.ts", "src/online/protocol.ts"],
  format: "esm", bundle: true, outdir: "dist-online", write: false,
});
const sources = compiled.outputFiles.map(file => file.contents);
assert.equal(digest(Buffer.concat(sources)), manifest.simulation);
const urls = sources.map(source => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const { buildId } = await import(urls[1]);
assert.equal(archive.build, buildId(manifest));

async function replay({ source, car, wasm, scene }) {
  const { DuelSimulation, decodeScene } = await import(source);
  const bytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
  const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)))
    .map(value => value.toString(16).padStart(2, "0")).join("");
  const engine = new DuelSimulation(await WebAssembly.compile(bytes(wasm)), decodeScene(bytes(scene)), car.seat);
  const size = engine.checkpoint().length;
  const checkpoints = new Uint8Array(size * car.steps);
  let mask = 0;
  let cursor = 0;
  let armed = false;
  let start = 0;
  const laps = [];
  const gates = [];
  for (let step = 1; step <= car.steps; step++) {
    if (car.inputs[cursor]?.[0] === step) mask = car.inputs[cursor++][1];
    engine.step(mask);
    const { race } = engine.frame();
    if (race.lapArmed !== armed) {
      armed = race.lapArmed;
      gates.push([step, armed]);
    }
    if (race.lap > laps.length) {
      laps.push((step - start) * 2);
      start = step;
    }
    checkpoints.set(engine.checkpoint(), (step - 1) * size);
  }
  const { state, race } = engine.frame();
  return {
    seat: car.seat, steps: state.step, edges: cursor, gates, laps, hits: state.collisionCount,
    timeMs: race.finished ? state.step * 2 : null, hash: await hash(checkpoints),
    final: await hash(engine.checkpoint()),
  };
}

const executablePath = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find(existsSync);
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage();
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("https://replay.invalid/");
  for (const car of archive.cars) {
    assert.ok(Number.isInteger(car.steps) && car.steps >= 0 && car.steps <= 300000);
    const data = { source: urls[0], car, wasm: wasm.toString("base64"), scene: scene.toString("base64") };
    const node = await replay(data);
    const web = await page.evaluate(replay, data);
    assert.deepEqual(web, node);
    assert.equal(node.edges, car.inputs.length);
    assert.equal(node.steps, car.steps);
    assert.deepEqual(node.laps, car.laps);
    assert.equal(node.timeMs, archive.results.find(entry => entry.seat === car.seat).timeMs);
    if (car.final) assert.equal(node.final, car.final);
    console.log(JSON.stringify({ node: process.version, chromium: browser.version(), ...node }));
  }
} finally {
  await browser.close();
}
