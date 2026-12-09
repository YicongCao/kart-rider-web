#!/usr/bin/env node
// Run the production character loader against every model, skin, texture and driving clip.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = join(root, 'public/assets/characters');
const manifest = JSON.parse(await readFile(join(root, 'docs/character-export/manifest.json'), 'utf8'));
const index = JSON.parse(await readFile(join(directory, 'index.json'), 'utf8'));
const shared = {};
for (const [folder, extension] of [['textures', '.png'], ['animations', '.glb']]) {
  const names = await readdir(join(directory, folder));
  for (const name of names) {
    const data = await readFile(join(directory, folder, name));
    const digest = createHash('sha256').update(data).digest('hex');
    assert.equal(name, digest + extension, `Invalid content hash for ${folder}/${name}`);
  }
  shared[folder] = names.length;
}
const entries = new Map(manifest.characters.map((entry) => [entry.id, entry]));
assert.equal(entries.size, index.characters.length);
for (const entry of index.characters) {
  const source = entries.get(entry.id);
  assert.equal(source?.status, entry.status, entry.id);
  if (entry.status !== 'exported') {
    assert.ok(entry.reason && !entry.modelUrl && !entry.animationsUrl, entry.id);
    continue;
  }
  const dir = join(directory, entry.id);
  const model = JSON.parse(await readFile(join(dir, 'character.gltf'), 'utf8'));
  assert.equal(model.buffers.length, 1, entry.id);
  assert.equal(model.buffers[0].uri, 'character.bin', entry.id);
  assert.equal(model.buffers[0].byteLength, (await readFile(join(dir, 'character.bin'))).length, entry.id);
  const info = JSON.parse(await readFile(join(dir, 'character_meta.json'), 'utf8'));
  assert.equal(info.id, entry.id);
  assert.equal(info.source.modelMd5, source.source.modelMd5);
  assert.equal(info.animations.url, entry.animationsUrl);
}

const server = await createServer({
  root, logLevel: 'error', server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{
    name: 'character-audit-page',
    configureServer(s) {
      s.middlewares.use('/__character_audit__', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><meta charset="utf-8"><title>Character audit</title>');
      });
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : { channel: 'chrome' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + '__character_audit__');
  const stats = await page.evaluate(async () => {
    const { getSelectableCharacters, loadCharacterCatalog } = await import('/src/game/character-catalog.ts');
    const { loadCharacterModel, RIDER_CLIPS } = await import('/src/game/character-model.ts');
    const { disposeObjectTree } = await import('/src/game/model-resources.ts');
    const { AnimationMixer, Vector3 } = await import('/node_modules/three/build/three.module.js');
    const catalog = await loadCharacterCatalog();
    const stats = { characters: 0, poses: 0, skinnedVertices: 0 };
    const vertex = new Vector3();
    for (const entry of getSelectableCharacters(catalog)) {
      const { scene, clips } = await loadCharacterModel(entry);
      const mixer = new AnimationMixer(scene);
      const meshes = [];
      const require = (condition, message) => {
        if (!condition) throw new Error(entry.id + ': ' + message);
      };
      try {
        scene.traverse((node) => {
          if (node.isSkinnedMesh) meshes.push(node);
          if (node.isMesh) {
            const material = Array.isArray(node.material) ? node.material : [node.material];
            require(material.every((m) => m.map?.image?.width > 0), 'undecoded material texture');
          }
        });
        require(meshes.length > 0, 'missing skinned body');
        for (const mesh of meshes) {
          require(mesh.skeleton.bones.length === 24, 'unexpected driving skeleton');
          const { skinIndex, skinWeight } = mesh.geometry.attributes;
          for (let i = 0; i < skinIndex.count; i++) {
            let total = 0;
            for (let j = 0; j < 4; j++) {
              const joint = skinIndex.getComponent(i, j);
              const weight = skinWeight.getComponent(i, j);
              require(Number.isInteger(joint) && joint >= 0 && joint < mesh.skeleton.bones.length, 'invalid joint');
              require(weight >= 0 && weight <= 1, 'invalid skin weight');
              total += weight;
            }
            require(Math.abs(total - 1) < 1e-5, 'skin weight sum');
          }
          stats.skinnedVertices += skinIndex.count;
        }
        for (const name of Object.values(RIDER_CLIPS)) {
          const clip = clips.find((item) => item.name === name);
          require(clip?.tracks.length > 0, 'missing ' + name);
          const action = mixer.clipAction(clip).reset().play();
          mixer.setTime(clip.duration / 2);
          scene.updateMatrixWorld(true);
          for (const mesh of meshes) {
            require(mesh.skeleton.bones.every((bone) => bone.matrixWorld.elements.every(Number.isFinite)), 'non-finite bone');
            const count = mesh.geometry.attributes.position.count;
            for (const i of [0, Math.floor(count / 2), count - 1]) {
              mesh.getVertexPosition(i, vertex);
              require(vertex.toArray().every(Number.isFinite), 'non-finite posed vertex');
            }
          }
          action.stop();
          stats.poses++;
        }
        stats.characters++;
      } finally {
        mixer.stopAllAction();
        mixer.uncacheRoot(scene);
        disposeObjectTree(scene);
      }
    }
    return stats;
  });
  assert.equal(stats.characters, manifest.stats.exported);
  assert.equal(shared.textures, manifest.stats.uniqueSharedTextures);
  assert.equal(shared.animations, manifest.stats.uniqueAnimationBundles);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ...stats, ...shared, catalog: entries.size }));
} finally {
  await browser?.close();
  await server.close();
}
