import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import { expect, test } from "playwright/test";
import { buildMultiplayerPack, packKartSimRoads } from "../scripts/multiplayer-pack";
import verified from "../scripts/multiplayer-verified.json" with { type: "json" };
import { loadTrackUncached } from "../scripts/support/track";
import { getSelectableKarts, parseKartCatalog } from "../src/game/kart-catalog";
import ranges from "../src/game/kartsim-road-ranges.json" with { type: "json" };
import { createKartSimSurface, createKartSimTrack, kartSimRoads } from "../src/game/kartsim-track";
import { onlineKartSimTrack } from "../src/online/simulation/kartsim-track";
import {
  decodeKartSimRoads, decodeTrackScene, digest, hashJson, loadKartConfigs, loadTrackScene, readManifest,
} from "../src/online/simulation/pack";
import type { PackManifest } from "../src/online/simulation/contracts";

const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .find(path => path && existsSync(path));
test.use({ launchOptions: { executablePath } });

let pack: Awaited<ReturnType<typeof buildMultiplayerPack>>;
let manifest: PackManifest;
const read = async (path: string) => pack.files.get(path.replace(/^\.\//, ""))!;
const down = { x: 0, y: -1, z: 0 };

test.beforeAll(async () => {
  const wasm = readFileSync("experiments/gf3044-race-core/gf3044-race-core.wasm");
  pack = await buildMultiplayerPack(wasm, "pack-test");
  manifest = await readManifest(read, pack.manifest.buildId);
});

test("each kart retains its contact record and original KartSim inputs", async () => {
  const configs = await loadKartConfigs(read, manifest);
  const karts = getSelectableKarts(parseKartCatalog(JSON.parse(readFileSync("public/assets/karts/index.json", "utf8"))));
  deepStrictEqual([...configs.keys()], karts.map(kart => kart.id));
  for (const { id, engineGrade, metaUrl } of karts) {
    const config = configs.get(id)!;
    const { parameters } = JSON.parse(readFileSync("public" + metaUrl, "utf8"));
    deepStrictEqual(config.kart, { id, engineGrade });
    deepStrictEqual(config.meta, { parameters });
    strictEqual(config.bytes.length, 112);
    strictEqual(createHash("sha256").update(config.bytes).digest("hex"), config.hash);
  }
  const table = new Uint8Array(await read(manifest.configUrl));
  console.log("KartSim configs", configs.size, table.length, manifest.karts);
  table[table.length - 1] ^= 1;
  await expect(loadKartConfigs(async () => table, manifest)).rejects.toThrow("digest mismatch");
  const changed = { ...manifest, karts: await digest(table) };
  await expect(readManifest(async () => Buffer.from(JSON.stringify(changed)))).rejects.toThrow("Invalid multiplayer manifest");
});

test("verified TRK2 records reproduce single-player rays, contacts and direction jumps", async () => {
  deepStrictEqual(manifest.tracks.map(track => track.id), Object.keys(verified));
  let poses = 0, jumps = 0;
  for (const { id, hash, url } of manifest.tracks) {
    strictEqual(hash, verified[id as keyof typeof verified].hash);
    const scene = await loadTrackScene(read, manifest, id);
    const bytes = await read(url);
    const unaligned = new Uint8Array(bytes.length + 1);
    unaligned.set(bytes, 1);
    const other = decodeTrackScene(unaligned.subarray(1), hash);
    const online = onlineKartSimTrack(scene);
    strictEqual(onlineKartSimTrack(scene), online);
    const decoded = onlineKartSimTrack(other);
    expect(decoded).not.toBe(online);
    const { collision } = await loadTrackUncached(id);
    const single = createKartSimTrack(collision, id);
    if (id === "village_I04") {
      const [startX, startY, startZ] = scene.starts[0];
      const origin = { x: startX, y: startY + 0.52, z: startZ };
      const side = { x: 0, y: 0, z: 25 };
      const wall = single.rayQuery(origin, side, true);
      expect(wall?.normal.z).toBeLessThan(-0.99);
      deepStrictEqual(online.rayQuery(origin, side, true), wall);
    }
    for (const [startX, startY, startZ] of [...scene.starts, ...scene.resets]) {
      const origin = { x: startX, y: startY + 0.5, z: startZ };
      const hit = single.rayQuery(origin, down, false);
      deepStrictEqual(online.rayQuery(origin, down, false), hit, id);
      deepStrictEqual(decoded.rayQuery(origin, down, false), hit, id);
      const probe = { center: { x: startX, y: startY, z: startZ }, halfExtents: [0.8, 0.4, 1],
        axes: [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }] };
      deepStrictEqual([...online.queryObb(probe)], single.queryObb(probe), id);
      poses++;
    }
    const { vertices, count } = collision.mechanicGeometry(id, true);
    for (let index = 0; index < count; index++) {
      const face = vertices.subarray(index * 9);
      const center = (axis: number) => (face[axis] + face[axis + 3] + face[axis + 6]) / 3;
      const origin = { x: center(0), y: center(1) + 0.1, z: center(2) };
      const hit = single.rayQuery(origin, down, false);
      deepStrictEqual(online.rayQuery(origin, down, false), hit, id);
      const descriptor = hit?.roadDescriptor as { road: { attributes: { value: string }[] } } | undefined;
      if (descriptor?.road.attributes.some(attr => attr.value.startsWith("DJ"))) jumps++;
    }
    strictEqual(await digest(bytes), hash);
    strictEqual(await digest(unaligned.subarray(1)), hash);
  }
  expect(jumps).toBeGreaterThan(0);
  console.log("KartSim tracks", manifest.tracks.length, "poses", poses, "DJ hits", jumps);
});

test("authored supplemental decks round-trip with original coordinates, normals and attributes", async () => {
  let faces = 0;
  for (const id of Object.keys(ranges)) {
    const { collision } = await loadTrackUncached(id);
    const roads = decodeKartSimRoads(packKartSimRoads(collision, id));
    deepStrictEqual(roads, JSON.parse(JSON.stringify(kartSimRoads(collision, id))));
    if (id === "ice_R02") {
      const { track } = createKartSimSurface(collision.coreGeometry(), collision.mechanicGeometry(id, true), roads);
      const origin = { x: 1016, y: 75, z: -1066 };
      const hit = track.rayQuery(origin, down, false);
      expect(hit?.roadDescriptor).toMatchObject({ road: { attributes: [{ name: "surface", value: "점프" }] } });
      deepStrictEqual(hit, createKartSimTrack(collision, id).rayQuery(origin, down, false));
    }
    faces += roads.length;
  }
  console.log("KartSim supplementary triangles", faces);
  expect(() => decodeKartSimRoads(Buffer.from("KSR1[{}]"))).toThrow();
});

test("browser and Node loaders agree on the complete body table and a starting ray", async ({ page }) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export * from "./src/online/simulation/pack";
      export * from "./src/online/simulation/kartsim-track";
    ` },
    bundle: true, write: false, format: "esm", platform: "browser",
  });
  await page.route("https://pack.test/**", async route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!path) return route.fulfill({ contentType: "text/html", body: "<html></html>" });
    if (path === "pack.js") return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text });
    const bytes = pack.files.get(path);
    return bytes ? route.fulfill({ body: Buffer.from(bytes) }) : route.abort();
  });
  await page.goto("https://pack.test/");
  const actual = await page.evaluate(async buildId => {
    const url = "/pack.js";
    const api = await import(url) as typeof import("../src/online/simulation/pack") &
      typeof import("../src/online/simulation/kartsim-track");
    const read = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());
    const catalog = await api.readManifest(read, buildId);
    const configs = await api.loadKartConfigs(read, catalog);
    const scene = await api.loadTrackScene(read, catalog, "village_I04");
    const [startX, startY, startZ] = scene.starts[0];
    return {
      bodies: await api.hashJson([...configs.values()].map(config => [config.kart, config.meta])),
      hit: api.onlineKartSimTrack(scene).rayQuery({ x: startX, y: startY + 0.5, z: startZ }, { x: 0, y: -1, z: 0 }, false),
    };
  }, manifest.buildId);
  const configs = await loadKartConfigs(read, manifest);
  const scene = await loadTrackScene(read, manifest, "village_I04");
  const [startX, startY, startZ] = scene.starts[0];
  const hit = onlineKartSimTrack(scene).rayQuery({ x: startX, y: startY + 0.5, z: startZ }, down, false);
  expect(hit).toBeDefined();
  expect(actual).toEqual({ bodies: await hashJson([...configs.values()].map(config => [config.kart, config.meta])), hit });
});
