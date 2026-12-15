import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const output = "dist-online";
mkdirSync(output, { recursive: true });
const generator = `${output}/scene.mjs`;
await build({
  entryPoints: ["scripts/duel-scene.ts"], bundle: true, platform: "node", format: "esm",
  outfile: generator, loader: { ".wasm": "empty" },
});
const { buildScene, buildMultiplayerPack } = await import(pathToFileURL(generator));
const scene = await buildScene();
unlinkSync(generator);
const wasm = readFileSync("experiments/gf3044-race-core/gf3044-race-core.wasm");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const simulation = await build({
  entryPoints: ["src/online/simulation.ts", "src/online/protocol.ts"], bundle: true,
  format: "esm", write: false, outdir: output,
});
const simulationHash = digest(Buffer.concat(simulation.outputFiles.map(file => file.contents)));
const pack = await buildMultiplayerPack(wasm, simulationHash);
const catalog = pack.manifest;
const manifest = JSON.stringify({
  buildId: catalog.buildId, catalog: pack.catalogHash, tracks: catalog.scene,
  karts: catalog.karts, rules: catalog.rules,
  wasm: digest(wasm), scene: digest(scene),
  simulation: simulationHash,
});
if (!process.argv.includes("--pack-only")) {
  execFileSync(process.execPath, ["scripts/build-time-trial.mjs", "--online"], {
    stdio: "inherit", env: { ...process.env, VITE_DUEL_BUILD: manifest },
  });
}
mkdirSync(join(output, "site/mp-v2"), { recursive: true });
for (const [name, bytes] of pack.files) writeFileSync(join(output, "site", name), bytes);
writeFileSync(join(output, "excluded.json"), JSON.stringify(pack.excluded, null, 2));
writeFileSync(join(output, "reset-mapping.json"), JSON.stringify(pack.resets));
console.log("Multiplayer tracks", catalog.tracks.length, "vehicles", catalog.vehicles.length);
writeFileSync(`${output}/site/duel.wasm`, wasm);
writeFileSync(`${output}/site/duel.bin`, scene);
writeFileSync(`${output}/site/duel.json`, manifest);
if (!process.argv.includes("--pack-only")) await build({
  entryPoints: ["server/main.ts"], bundle: true, platform: "node", format: "cjs", target: "node22",
  outfile: `${output}/server.cjs`, define: { DUEL_BUILD: manifest },
  external: ["bufferutil", "utf-8-validate"],
});
console.log(`Online · ${scene.byteLength} scene bytes · ${manifest}`);
