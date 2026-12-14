import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { posix as path } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const online = process.argv.includes("--online");
const mode = online ? "online" : "time-trial";
const outDir = online ? "dist-online/site" : "dist-time-trial";
const root = "public/assets";
const readJson = file => JSON.parse(readFileSync(file, "utf8"));
const tracks = readJson(`${root}/tracks.json`);
const playable = new Set(tracks.map(track => track.id));
const fallbackModels = new Set(["karts/cotton1/kart", "characters/dao/dao"]);
const textures = new Set();
const music = new Map();
let models = 0;

await build({
  mode,
  base: "./",
  build: { outDir, assetsDir: "", copyPublicDir: false, emptyOutDir: true },
  plugins: [{
    name: "relative-game-assets",
    enforce: "pre",
    transform(source, id) {
      if (!id.includes("/src/") || !id.endsWith(".ts")) return;
      return source.replace(/(["'`])\/(assets|local-assets)\//g, "$1./$2/");
    },
  }],
});

function output(file) {
  const target = path.join(outDir, file);
  mkdirSync(path.dirname(target), { recursive: true });
  return target;
}

function writeJson(file, data) {
  writeFileSync(output(file), JSON.stringify(data));
}

function packedName(file) {
  return fallbackModels.has(file.slice(0, -5)) ? file : file.replace(/\.gltf$/, ".glb.gz");
}

function packModel(file) {
  const model = readJson(`${root}/${file}`);
  const folder = path.dirname(file);
  for (const { uri } of model.images ?? []) {
    if (uri) textures.add(path.join(folder, decodeURIComponent(uri)));
  }
  const target = packedName(file);
  assert.equal(model.buffers.length, 1, file);
  const [buffer] = model.buffers;
  const binary = file.replace(/\.gltf$/, ".bin");
  assert.equal(path.join(folder, buffer.uri), binary, file);
  if (target === file) {
    copyFileSync(`${root}/${file}`, output(`assets/${file}`));
    copyFileSync(`${root}/${binary}`, output(`assets/${binary}`));
    return;
  }
  const bytes = readFileSync(`${root}/${binary}`);
  assert.equal(bytes.length, buffer.byteLength, file);
  delete buffer.uri;
  const json = Buffer.from(JSON.stringify(model));
  const paddedJson = Math.ceil(json.length / 4) * 4;
  const paddedBin = Math.ceil(bytes.length / 4) * 4;
  const glb = Buffer.alloc(28 + paddedJson + paddedBin);
  glb.write("glTF", 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(paddedJson, 12);
  glb.write("JSON", 16);
  json.copy(glb, 20);
  glb.fill(0x20, 20 + json.length, 20 + paddedJson);
  glb.writeUInt32LE(paddedBin, 20 + paddedJson);
  glb.write("BIN\0", 24 + paddedJson);
  bytes.copy(glb, 28 + paddedJson);
  writeFileSync(output(`assets/${target}`), gzipSync(glb));
  models++;
}

for (const track of tracks) {
  const hash = createHash("sha256").update(readFileSync(`${root}/${track.music}`)).digest("hex");
  if (!music.has(hash)) music.set(hash, track.music);
  track.music = music.get(hash);
  track.scene = packedName(track.scene);
  track.sky = packedName(track.sky);
}
const musicFiles = new Set(music.values());
writeJson("assets/tracks.json", tracks);
for (const kind of ["characters", "karts"]) {
  const file = `${kind}/index.json`;
  const catalog = readJson(`${root}/${file}`);
  for (const entry of catalog[kind]) {
    if (kind === "karts" && entry.modelUrl) {
      const directory = path.dirname(entry.modelUrl);
      entry.hasAnimationFile = existsSync(`public${directory}/kart_animations.json`);
    }
    for (const key of ["modelUrl", "metaUrl", "animationsUrl", "previewUrl"]) {
      if (!entry[key]) continue;
      assert.ok(entry[key].startsWith("/assets/"), entry[key]);
      const relative = entry[key].slice("/assets/".length);
      entry[key] = `./assets/${key === "modelUrl" ? packedName(relative) : relative}`;
    }
  }
  writeJson(`assets/${file}`, catalog);
}

for (const name of readdirSync(root, { recursive: true })) {
  const file = name.replaceAll("\\", "/");
  const [group, id] = file.split("/");
  if (group === "tracks" && !playable.has(id)) continue;
  if (file.startsWith("tracks/") && file.endsWith(".ogg") && !musicFiles.has(file)) continue;
  if (file.endsWith(".bin") || file.includes("/textures/")) continue;
  if (["tracks.json", "characters/index.json", "karts/index.json"].includes(file)) continue;
  if (file.split("/").some(part => part.startsWith("."))) continue;
  if (file.endsWith(".gltf")) packModel(file);
  else if (statSync(`${root}/${file}`).isFile()) copyFileSync(`${root}/${file}`, output(`assets/${file}`));
}
for (const texture of textures) {
  assert.ok(!texture.startsWith("../") && !path.isAbsolute(texture), texture);
  if (!existsSync(`${outDir}/assets/${texture}`)) copyFileSync(`${root}/${texture}`, output(`assets/${texture}`));
}
copyFileSync("public/icon.svg", output("icon.svg"));
writeJson("local-assets/race-assets.json", []);
if (!online) writeFileSync(output(".nojekyll"), "");
const version = readJson("package.json").version;
writeJson("version.json", { version, mode, tracks: playable.size, models, music: music.size });
let size = 0;
for (const file of readdirSync(outDir, { recursive: true })) {
  const stats = statSync(path.join(outDir, file));
  if (stats.isFile()) size += stats.size;
}
console.log(`v${version} · ${playable.size} tracks · ${models} packed models · ${music.size} BGM · ${size} bytes`);
assert.ok(size < 1_000_000_000, "Static build exceeds the Pages size budget");
