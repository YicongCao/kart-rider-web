#!/usr/bin/env node
// node scripts/gf3044/audit-karts.mjs [path/to/public/assets/karts]
// Static + real Three.js GLTFLoader audit for exported GF3044 karts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnimationMixer, LoopOnce, Matrix4, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const VALID_STATUSES = new Set(['exported', 'assets_only', 'missing_model', 'unsupported']);
const kartsRoot = realpathSync(
  process.argv[2] ?? fileURLToPath(new URL('../../public/assets/karts', import.meta.url)),
);
const publicRoot = dirname(dirname(kartsRoot));
const texturesRoot = join(kartsRoot, 'textures');

const positive = (n) => Number.isFinite(n) && n > 0;
const natural = (n) => Number.isSafeInteger(n) && n >= 0;
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

function checkPngHeader(filePath) {
  const fd = openSync(filePath, 'r');
  try {
    const size = fstatSync(fd).size;
    assert(size > 32 && size < MAX_FILE_BYTES, `Invalid PNG size (${size}): ${filePath}`);
    const header = Buffer.alloc(24);
    assert(
      readSync(fd, header) === 24 &&
        header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
        header.toString('ascii', 12, 16) === 'IHDR',
      `Invalid PNG header: ${filePath}`,
    );
    const dims = [header.readUInt32BE(16), header.readUInt32BE(20)];
    assert(dims.every(positive), `Invalid PNG dimensions: ${filePath}`);
    return { size, dims };
  } finally {
    closeSync(fd);
  }
}

function resolveRelativeAsset(dir, uri) {
  assert(typeof uri === 'string' && uri.length > 0, 'Missing asset URI');
  const decoded = decodeURIComponent(uri);
  assert(!/^[a-z][a-z\d+.-]*:|^\/|[\\?#\0]/i.test(decoded), `Not a relative file URI: ${uri}`);
  const abs = realpathSync(resolve(dir, decoded));
  assert(abs.startsWith(kartsRoot + sep), `Asset escapes karts root: ${uri}`);
  const st = statSync(abs);
  assert(st.isFile() && st.size > 0 && st.size < MAX_FILE_BYTES, `Invalid file size for ${uri}`);
  return abs;
}

function resolvePublicTextureUrl(url) {
  assert(typeof url === 'string' && url.startsWith('/assets/karts/textures/'), `Invalid texture URL: ${url}`);
  const abs = realpathSync(join(publicRoot, url.slice(1)));
  assert(abs.startsWith(texturesRoot + sep), `Texture escapes textures dir: ${url}`);
  return abs;
}

function ref(arr, idx, label) {
  assert(natural(idx) && arr?.[idx] !== undefined, `Invalid ${label}: ${idx}`);
  return arr[idx];
}

// Install a minimal Node-compatible GLTFLoader texture/buffer reader for real Three.js GLTFLoader.parse().
function parseWithThreeGLTFLoader(gltfPath, gltfObj) {
  const dir = dirname(gltfPath);
  const loader = new GLTFLoader();
  // Patch image loading on this loader instance so Three.js runs full scene/mesh/animation parsing in Node without DOM Image.
  const origRegister = loader.parser;
  void origRegister;
  // Build an in-memory copy where external URIs are resolved via file buffers / dummy 1x1 data URI?
  // Even better: override TextureLoader / ImageBitmapLoader on loader.manager via custom handler!
  const binPath = resolveRelativeAsset(dir, gltfObj.buffers[0].uri);
  const binBuf = readFileSync(binPath);
  // Embed buffer as data URI? No, pass a copy with data URI ONLY for in-memory Three.js GLTFLoader.parse()!
  // Wait: GLTFLoader.parse(jsonString, path, onLoad, onError) fetches external buffers via FileLoader unless GLB or custom handler.
  // Using GLB assembly in memory exercises Three.js's EXACT GLTFLoader binary parser, node graph, TRS, and AnimationClip builder!
  const cloned = structuredClone(gltfObj);
  delete cloned.buffers[0].uri;
  // Strip images/textures ONLY after we already audited image URIs & PNG headers on disk (Node has no HTMLImageElement/createImageBitmap).
  delete cloned.images;
  delete cloned.textures;
  if (Array.isArray(cloned.materials)) {
    for (const mat of cloned.materials) {
      if (mat.pbrMetallicRoughness) delete mat.pbrMetallicRoughness.baseColorTexture;
    }
  }
  const jsonBytes = Buffer.from(JSON.stringify(cloned), 'utf8');
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binChunk = Buffer.concat([binBuf, Buffer.alloc(binPad, 0x00)]);
  const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const glb = Buffer.alloc(totalLen);
  glb.write('glTF', 0, 'ascii');
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(totalLen, 8);
  let off = 12;
  glb.writeUInt32LE(jsonChunk.length, off);
  glb.writeUInt32LE(0x4e4f534a, off + 4); // JSON
  jsonChunk.copy(glb, off + 8);
  off += 8 + jsonChunk.length;
  glb.writeUInt32LE(binChunk.length, off);
  glb.writeUInt32LE(0x004e4942, off + 4); // BIN
  binChunk.copy(glb, off + 8);

  const arrayBuffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  return new Promise((resolvePromise, rejectPromise) => {
    loader.parse(arrayBuffer, '', resolvePromise, rejectPromise);
  });
}

function validateGltfStatic(gltfPath, referencedTextures) {
  const g = readJson(gltfPath);
  const dir = dirname(gltfPath);
  assert.equal(g.asset?.version, '2.0', `Not glTF 2.0: ${gltfPath}`);
  assert(Array.isArray(g.buffers) && g.buffers.length === 1 && g.buffers[0].uri === 'kart.bin', `Expected kart.bin buffer: ${gltfPath}`);
  const binPath = resolveRelativeAsset(dir, g.buffers[0].uri);
  const binData = readFileSync(binPath);
  assert.equal(binData.length, g.buffers[0].byteLength, `kart.bin byteLength mismatch: ${gltfPath}`);

  for (const [i, v] of (g.bufferViews ?? []).entries()) {
    const b = ref(g.buffers, v.buffer, `buffer of view ${i}`);
    const off = v.byteOffset ?? 0;
    assert(natural(off) && natural(v.byteLength) && v.byteLength > 0 && off + v.byteLength <= b.byteLength, `View ${i} out of range`);
  }

  for (const [i, a] of (g.accessors ?? []).entries()) {
    const v = ref(g.bufferViews, a.bufferView, `view of accessor ${i}`);
    const bytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType];
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
    assert(bytes && comps, `Unsupported accessor ${i} type`);
    const width = bytes * comps;
    const off = a.byteOffset ?? 0;
    const stride = v.byteStride ?? width;
    assert(
      natural(off) && natural(a.count) && a.count > 0 && natural(stride) && stride >= width &&
        off + (a.count - 1) * stride + width <= v.byteLength,
      `Accessor ${i} exceeds bufferView`,
    );
  }

  assert(Array.isArray(g.meshes) && g.meshes.length > 0, `No meshes in ${gltfPath}`);
  for (const image of g.images ?? []) {
    const absImg = resolveRelativeAsset(dir, image.uri);
    checkPngHeader(absImg);
    referencedTextures.add(absImg);
  }
  for (const tex of g.textures ?? []) {
    ref(g.images, tex.source, 'texture source');
  }

  let hasExtent = false;
  for (const mesh of g.meshes) {
    assert(mesh.primitives?.length > 0, 'Empty mesh primitives');
    for (const p of mesh.primitives) {
      const pos = ref(g.accessors, p.attributes?.POSITION, 'POSITION');
      assert(pos.type === 'VEC3' && pos.componentType === 5126 && pos.count >= 3, 'Invalid POSITION accessor');
      for (const accId of Object.values(p.attributes)) {
        assert.equal(ref(g.accessors, accId, 'attribute').count, pos.count, 'Attribute vertex count mismatch');
      }
      const v = g.bufferViews[pos.bufferView];
      const base = (v.byteOffset ?? 0) + (pos.byteOffset ?? 0);
      const stride = v.byteStride ?? 12;
      for (let k = 0; k < 3; k++) {
        const first = binData.readFloatLE(base + k * 4);
        for (let i = 0; i < pos.count; i++) {
          const val = binData.readFloatLE(base + i * stride + k * 4);
          assert(Number.isFinite(val), `Non-finite POSITION in ${gltfPath}`);
          if (val !== first) hasExtent = true;
        }
      }
      if (p.indices !== undefined) {
        const idxAcc = ref(g.accessors, p.indices, 'indices');
        assert(idxAcc.count >= 3 && idxAcc.count % 3 === 0, 'Invalid triangle index count');
      }
    }
  }
  assert(hasExtent, `Degenerate zero-extent geometry in ${gltfPath}`);

  // Validate animations (strictly increasing input times, TRS target nodes, unit quaternions)
  let animChannelCount = 0;
  for (const anim of g.animations ?? []) {
    assert(typeof anim.name === 'string' && anim.name.length > 0, 'Unnamed animation');
    assert(Array.isArray(anim.channels) && anim.channels.length > 0, `Empty animation ${anim.name}`);
    for (const ch of anim.channels) {
      const sampler = ref(anim.samplers, ch.sampler, `sampler in ${anim.name}`);
      const node = ref(g.nodes, ch.target?.node, `target node in ${anim.name}`);
      assert(!('matrix' in node), `Animated node ${node.name} must use TRS, not matrix`);
      assert(['translation', 'rotation', 'scale'].includes(ch.target.path), `Invalid target path ${ch.target.path}`);
      const inAcc = ref(g.accessors, sampler.input, 'sampler input');
      const outAcc = ref(g.accessors, sampler.output, 'sampler output');
      assert.equal(inAcc.type, 'SCALAR');
      assert.equal(inAcc.componentType, 5126);
      assert(Array.isArray(inAcc.min) && Array.isArray(inAcc.max), `Missing min/max on time accessor in ${anim.name}`);
      assert.equal(outAcc.count, inAcc.count, `Sampler input/output count mismatch in ${anim.name}`);

      const inV = g.bufferViews[inAcc.bufferView];
      const inBase = (inV.byteOffset ?? 0) + (inAcc.byteOffset ?? 0);
      let prevT = -Infinity;
      for (let i = 0; i < inAcc.count; i++) {
        const t = binData.readFloatLE(inBase + i * 4);
        assert(Number.isFinite(t) && t >= 0 && t > prevT, `Non-monotonic time in ${anim.name}: ${t} <= ${prevT}`);
        prevT = t;
      }

      if (ch.target.path === 'rotation') {
        assert.equal(outAcc.type, 'VEC4');
        const outV = g.bufferViews[outAcc.bufferView];
        const outBase = (outV.byteOffset ?? 0) + (outAcc.byteOffset ?? 0);
        for (let i = 0; i < outAcc.count; i++) {
          const x = binData.readFloatLE(outBase + i * 16);
          const y = binData.readFloatLE(outBase + i * 16 + 4);
          const z = binData.readFloatLE(outBase + i * 16 + 8);
          const w = binData.readFloatLE(outBase + i * 16 + 12);
          const norm = Math.hypot(x, y, z, w);
          assert(Number.isFinite(norm) && Math.abs(norm - 1.0) < 1e-3, `Non-unit quaternion in ${anim.name}: |q|=${norm}`);
        }
      }
      animChannelCount++;
    }
  }

  return { g, animChannelCount, binBytes: binData.length };
}

function verifyCotton1Legacy(gltf) {
  const rekart = gltf.scene.getObjectByName('ReKart');
  assert(rekart, 'cotton1 missing ReKart');
  const riderMount = rekart.children.find((c) => c.name === 'Relement');
  assert(riderMount, 'cotton1 missing Relement rider mount');
  assert(rekart.children.find((c) => c.name === 'handle'), 'cotton1 missing handle');
  for (const w of ['wheel0', 'wheel1', 'wheel2', 'wheel3']) {
    assert(rekart.children.find((c) => c.name === w), `cotton1 missing ${w}`);
  }
  assert(gltf.scene.getObjectByName('port0'), 'cotton1 missing port0');
}

function verifyCotton19Transform(gltf, animJson) {
  const expectedNodes = ['mod1b1', 'mod1b2', 'mod1b3', 'mod1b4', 'mod1c1', 'mod3', 'mod3a', 'mod3b'];
  const f01 = gltf.animations.find((a) => a.name === 'f01');
  const f03 = gltf.animations.find((a) => a.name === 'f03');
  assert(f01 && f03, 'cotton19 must have f01 and f03 glTF animations');

  for (const clip of [f01, f03]) {
    const targeted = new Set(clip.tracks.map((tr) => tr.name.split('.')[0]));
    for (const nodeName of expectedNodes) {
      assert(targeted.has(nodeName), `cotton19 ${clip.name} missing bound track for ${nodeName}`);
    }
  }

  // Record rest matrices for the 8 nodes
  gltf.scene.updateMatrixWorld(true);
  const restMats = new Map();
  for (const name of expectedNodes) {
    const obj = gltf.scene.getObjectByName(name);
    assert(obj, `cotton19 missing node ${name}`);
    obj.updateMatrix();
    restMats.set(name, obj.matrix.clone());
  }

  // Step f01 from t=0 to t=end via real Three.js AnimationMixer
  const mixer = new AnimationMixer(gltf.scene);
  const a1 = mixer.clipAction(f01);
  a1.setLoop(LoopOnce, 1);
  a1.clampWhenFinished = true;
  a1.play();
  mixer.setTime(f01.duration);
  gltf.scene.updateMatrixWorld(true);

  // Record transformed pose at end of f01
  const boostMats = new Map();
  let changedCount = 0;
  for (const name of expectedNodes) {
    const obj = gltf.scene.getObjectByName(name);
    obj.updateMatrix();
    boostMats.set(name, obj.matrix.clone());
    const rest = restMats.get(name);
    let maxDiff = 0;
    for (let i = 0; i < 16; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(obj.matrix.elements[i] - rest.elements[i]));
    }
    if (maxDiff > 1e-3) changedCount++;
  }
  assert.equal(changedCount, expectedNodes.length, `cotton19 f01 expected all 8 nodes to transform, got ${changedCount}`);

  // Step f03 from t=0 (must match end of f01) to t=end (must retract back near rest pose)
  a1.stop();
  const a3 = mixer.clipAction(f03);
  a3.setLoop(LoopOnce, 1);
  a3.clampWhenFinished = true;
  a3.play();
  mixer.setTime(0);
  gltf.scene.updateMatrixWorld(true);
  for (const name of expectedNodes) {
    const obj = gltf.scene.getObjectByName(name);
    obj.updateMatrix();
    const boost = boostMats.get(name);
    let startDiff = 0;
    for (let i = 0; i < 16; i++) {
      startDiff = Math.max(startDiff, Math.abs(obj.matrix.elements[i] - boost.elements[i]));
    }
    assert(startDiff < 1e-3, `cotton19 f03 t=0 did not match f01 end pose on ${name} (diff=${startDiff})`);
  }

  mixer.setTime(f03.duration);
  gltf.scene.updateMatrixWorld(true);

  for (const name of expectedNodes) {
    const obj = gltf.scene.getObjectByName(name);
    obj.updateMatrix();
    const rest = restMats.get(name);
    const boost = boostMats.get(name);
    let restDiff = 0;
    let boostDiff = 0;
    for (let i = 0; i < 16; i++) {
      restDiff = Math.max(restDiff, Math.abs(obj.matrix.elements[i] - rest.elements[i]));
      boostDiff = Math.max(boostDiff, Math.abs(obj.matrix.elements[i] - boost.elements[i]));
    }
    // Original cotton19 f03.1s ends mod1b1/mod1b2 with a slight authored settle overshoot (scale=1.0302, rx=-0.061 rad -> diff~0.063).
    assert(
      restDiff < 0.08 && boostDiff > 0.1,
      `cotton19 f03 did not retract ${name} back toward rest (restDiff=${restDiff}, boostDiff=${boostDiff})`,
    );
  }

  // Verify visibility flips in kart_animations.json
  assert(animJson && animJson.sequences, 'cotton19 missing kart_animations.json');
  const getVis = (seq, node) => {
    const tr = animJson.sequences[seq]?.visibility?.find((v) => v.node === node);
    assert(tr && tr.keys.length > 0, `cotton19 ${seq} missing visibility track for ${node}`);
    return tr.keys[0].visible;
  };
  for (const port of ['mod1a1', 'mod1a2', 'mod1a3']) {
    assert.equal(getVis('f00', port), false, `cotton19 f00 ${port} should be hidden`);
    assert.equal(getVis('f01', port), true, `cotton19 f01 ${port} should be visible`);
    assert.equal(getVis('f02', port), true, `cotton19 f02 ${port} should be visible`);
    assert.equal(getVis('f03', port), false, `cotton19 f03 ${port} should be hidden`);
  }
  for (const port of ['mod1d1', 'mod1d2']) {
    assert.equal(getVis('f00', port), true, `cotton19 f00 ${port} should be visible`);
    assert.equal(getVis('f01', port), false, `cotton19 f01 ${port} should be hidden`);
    assert.equal(getVis('f02', port), false, `cotton19 f02 ${port} should be hidden`);
    assert.equal(getVis('f03', port), true, `cotton19 f03 ${port} should be visible`);
  }
  return { changedNodes: changedCount, f01Duration: f01.duration, f03Duration: f03.duration };
}

async function main() {
  const indexPath = join(kartsRoot, 'index.json');
  assert(existsSync(indexPath), `Missing index.json at ${indexPath}`);
  const index = readJson(indexPath);
  assert.equal(index.version, 1, 'index.json version must be 1');
  assert(typeof index.source === 'string' && index.source.length > 0, 'index.json missing source');
  assert(Array.isArray(index.karts) && index.karts.length > 0, 'index.json empty karts array');

  const counts = { catalog: 0, exported: 0, missingModel: 0, assetsOnly: 0, unsupported: 0 };
  const ids = new Set();
  const expectedAssetDirs = new Set();

  for (const entry of index.karts) {
    assert(typeof entry.id === 'string' && entry.id.length > 0, 'Missing kart id');
    assert(!ids.has(entry.id), `Duplicate kart id: ${entry.id}`);
    ids.add(entry.id);
    assert(VALID_STATUSES.has(entry.status), `Invalid status for ${entry.id}: ${entry.status}`);
    if (entry.status !== 'assets_only') counts.catalog++;

    if (entry.status === 'exported') {
      counts.exported++;
      assert.equal(entry.modelUrl, `/assets/karts/${entry.id}/kart.gltf`, `Wrong modelUrl for ${entry.id}`);
      assert.equal(entry.metaUrl, `/assets/karts/${entry.id}/kart_meta.json`, `Wrong metaUrl for ${entry.id}`);
      assert.equal(entry.reason, null, `Exported kart ${entry.id} must have reason=null`);
      expectedAssetDirs.add(entry.id);
    } else if (entry.status === 'assets_only') {
      counts.assetsOnly++;
      assert.equal(entry.modelUrl, null, `assets_only ${entry.id} must have modelUrl=null`);
      assert.equal(entry.metaUrl, null, `assets_only ${entry.id} must have metaUrl=null`);
      assert(typeof entry.reason === 'string' && entry.reason.length > 0, `assets_only ${entry.id} missing reason`);
      expectedAssetDirs.add(entry.id);
    } else if (entry.status === 'missing_model') {
      counts.missingModel++;
      assert.equal(entry.modelUrl, null, `missing_model ${entry.id} must have modelUrl=null`);
      assert.equal(entry.metaUrl, null, `missing_model ${entry.id} must have metaUrl=null`);
      assert(typeof entry.reason === 'string' && entry.reason.length > 0, `missing_model ${entry.id} missing reason`);
    } else if (entry.status === 'unsupported') {
      counts.unsupported++;
      assert.equal(entry.modelUrl, null, `unsupported ${entry.id} must have modelUrl=null`);
      assert.equal(entry.metaUrl, null, `unsupported ${entry.id} must have metaUrl=null`);
      assert(typeof entry.reason === 'string' && entry.reason.length > 0, `unsupported ${entry.id} missing reason`);
    }
  }

  assert.equal(index.stats.catalog, counts.catalog, 'stats.catalog mismatch');
  assert.equal(index.stats.exported, counts.exported, 'stats.exported mismatch');
  assert.equal(index.stats.missingModel, counts.missingModel, 'stats.missingModel mismatch');
  assert.equal(index.stats.assetsOnly, counts.assetsOnly, 'stats.assetsOnly mismatch');
  if (index.stats.unsupported !== undefined) {
    assert.equal(index.stats.unsupported, counts.unsupported, 'stats.unsupported mismatch');
  }

  // Verify asset directories on disk match expectedAssetDirs 1:1
  const diskDirs = new Set(
    readdirSync(kartsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== 'textures')
      .map((d) => d.name),
  );
  const missingDirs = [...expectedAssetDirs].filter((d) => !diskDirs.has(d));
  const orphanDirs = [...diskDirs].filter((d) => !expectedAssetDirs.has(d));
  assert.equal(missingDirs.length, 0, `Missing asset dirs: ${missingDirs.slice(0, 10).join(', ')}`);
  assert.equal(orphanDirs.length, 0, `Orphan asset dirs: ${orphanDirs.slice(0, 10).join(', ')}`);

  const referencedTextures = new Set();
  let totalAssetBytes = statSync(indexPath).size;
  let maxFile = { path: 'index.json', bytes: totalAssetBytes };
  let totalGltfAnimClips = 0;
  let totalGltfAnimChannels = 0;
  let totalVisTracks = 0;
  let threeLoadedCount = 0;
  let cotton19Report = null;
  let cotton1Verified = false;
  const failures = [];

  const trackSize = (absPath) => {
    const sz = statSync(absPath).size;
    assert(sz < MAX_FILE_BYTES, `File exceeds 100MB: ${absPath} (${sz})`);
    totalAssetBytes += sz;
    if (sz > maxFile.bytes) {
      maxFile = { path: relative(kartsRoot, absPath), bytes: sz };
    }
  };

  for (const id of [...expectedAssetDirs].sort()) {
    const dir = join(kartsRoot, id);
    try {
      const files = readdirSync(dir);
      for (const fn of files) {
        assert(
          ['kart.gltf', 'kart.bin', 'kart_meta.json', 'kart_animations.json'].includes(fn),
          `Unexpected file in ${id}: ${fn}`,
        );
        trackSize(join(dir, fn));
      }
      const gltfPath = join(dir, 'kart.gltf');
      const metaPath = join(dir, 'kart_meta.json');
      const animPath = join(dir, 'kart_animations.json');

      const { g, animChannelCount } = validateGltfStatic(gltfPath, referencedTextures);
      totalGltfAnimClips += (g.animations ?? []).length;
      totalGltfAnimChannels += animChannelCount;

      const meta = readJson(metaPath);
      assert.equal(meta.version, 1, `${id}: meta version != 1`);
      assert.equal(meta.id, id, `${id}: meta id mismatch`);
      assert(meta.rig && typeof meta.rig === 'object', `${id}: missing rig`);
      assert(meta.transform && typeof meta.transform === 'object', `${id}: missing transform`);
      assert(Array.isArray(meta.animations), `${id}: animations not array`);

      // Check texture URLs in meta
      if (meta.textures?.body) {
        const abs = resolvePublicTextureUrl(meta.textures.body);
        checkPngHeader(abs);
        referencedTextures.add(abs);
      }
      if (meta.textures?.shadow) {
        const abs = resolvePublicTextureUrl(meta.textures.shadow);
        checkPngHeader(abs);
        referencedTextures.add(abs);
      }
      for (const [, url] of Object.entries(meta.textures?.extras ?? {})) {
        const abs = resolvePublicTextureUrl(url);
        checkPngHeader(abs);
        referencedTextures.add(abs);
      }

      const nodeNames = new Set((g.nodes ?? []).map((n) => n.name));
      let animJson = null;
      if (existsSync(animPath)) {
        animJson = readJson(animPath);
        assert.equal(animJson.version, 1, `${id}: kart_animations.json version != 1`);
        assert(animJson.sequences && typeof animJson.sequences === 'object', `${id}: missing sequences`);
        for (const [seqName, seqObj] of Object.entries(animJson.sequences)) {
          assert(natural(seqObj.durationMs), `${id} ${seqName}: invalid durationMs`);
          assert(Array.isArray(seqObj.visibility), `${id} ${seqName}: visibility not array`);
          for (const vt of seqObj.visibility) {
            assert(nodeNames.has(vt.node), `${id} ${seqName}: visibility node ${vt.node} absent from glTF`);
            assert(Array.isArray(vt.keys) && vt.keys.length > 0, `${id} ${seqName}: empty visibility keys`);
            for (const k of vt.keys) {
              assert(Number.isFinite(k.t) && k.t >= 0 && typeof k.visible === 'boolean', `${id} ${seqName}: invalid vis key`);
            }
            totalVisTracks++;
          }
        }
      }

      // Real Three.js GLTFLoader parse check
      const loaded = await parseWithThreeGLTFLoader(gltfPath, g);
      assert(loaded.scene && loaded.scene.children.length > 0, `${id}: GLTFLoader produced empty scene`);
      threeLoadedCount++;

      if (id === 'cotton1') {
        verifyCotton1Legacy(loaded);
        cotton1Verified = true;
      }
      if (id === 'cotton19') {
        cotton19Report = verifyCotton19Transform(loaded, animJson);
      }
    } catch (err) {
      failures.push({ id, error: err?.message ?? String(err) });
    }
  }

  // Audit textures directory: SHA-256 filename match, zero duplicates, zero orphans
  let textureCount = 0;
  let textureBytes = 0;
  const seenHashes = new Set();
  const orphanTextures = [];
  if (existsSync(texturesRoot)) {
    for (const fn of readdirSync(texturesRoot).sort()) {
      const abs = realpathSync(join(texturesRoot, fn));
      assert(/^[0-9a-f]{64}\.png$/.test(fn), `Unexpected filename in textures/: ${fn}`);
      checkPngHeader(abs);
      const data = readFileSync(abs);
      const actualHash = createHash('sha256').update(data).digest('hex');
      assert.equal(`${actualHash}.png`, fn, `Texture SHA-256 mismatch: ${fn} != ${actualHash}.png`);
      assert(!seenHashes.has(actualHash), `Duplicate texture hash: ${actualHash}`);
      seenHashes.add(actualHash);
      trackSize(abs);
      textureCount++;
      textureBytes += data.length;
      if (!referencedTextures.has(abs)) {
        orphanTextures.push(fn);
      }
    }
  }
  assert.equal(orphanTextures.length, 0, `Unreferenced orphan textures: ${orphanTextures.slice(0, 10).join(', ')}`);

  const report = {
    stats: counts,
    assetDirs: diskDirs.size,
    threeGltfLoaderPassed: threeLoadedCount,
    textures: {
      dedupCount: textureCount,
      dedupBytes: textureBytes,
      referencedCount: referencedTextures.size,
    },
    animations: {
      gltfClips: totalGltfAnimClips,
      gltfChannels: totalGltfAnimChannels,
      visibilityTracks: totalVisTracks,
    },
    totals: {
      totalBytes: totalAssetBytes,
      totalMB: Number((totalAssetBytes / 1048576).toFixed(2)),
      maxFile,
    },
    samples: {
      cotton1LegacyVerified: cotton1Verified,
      cotton19TransformVerified: cotton19Report,
    },
    failures: failures.length,
  };

  console.log(JSON.stringify(report, null, 2));
  if (failures.length > 0) {
    console.error('FAILURES:', failures.slice(0, 20));
    process.exitCode = 1;
  }
}

await main();
