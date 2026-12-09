// node scripts/audit-tracks.mjs [path/to/assets] — audit the catalog actually used by the game.
import assert from 'node:assert/strict';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(process.argv[2] ?? fileURLToPath(new URL('../public/assets', import.meta.url)));
const legacy = new Set(['village', 'forest', 'desert', 'ice']);
const positive = n => Number.isFinite(n) && n > 0;
const natural = n => Number.isSafeInteger(n) && n >= 0;
const vec3 = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
const distance = (a,b) => Math.hypot(...a.map((v,i) => v - b[i]));
const json = path => JSON.parse(readFileSync(path, 'utf8'));
function local(dir, uri) {
  assert(typeof uri === 'string' && uri.length, 'Missing asset URI');
  const relative = decodeURIComponent(uri);
  assert(!/^[a-z][a-z\d+.-]*:|^\/|[\\?#\0]/i.test(relative), `Not a relative file: ${uri}`);
  const path = realpathSync(resolve(dir, relative));
  assert(path.startsWith(root + sep), `Asset outside public/assets: ${uri}`);
  const stat = statSync(path);
  assert(stat.isFile() && stat.size > 0, `Empty or not a file: ${uri}`);
  return path;
}
function png(path) {
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(24);
    assert(fstatSync(fd).size > 32 && readSync(fd, header) === 24 && header.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) && header.toString('ascii',12,16) === 'IHDR', `Invalid PNG: ${path}`);
    const dims = [header.readUInt32BE(16), header.readUInt32BE(20)];
    assert(dims.every(positive), `Empty PNG: ${path}`);
    return dims;
  } finally { closeSync(fd); }
}
function ref(array, index, label) {
  assert(natural(index) && array?.[index] !== undefined, `Invalid ${label}: ${index}`);
  return array[index];
}
function gltf(path, bin, requireRoad = false) {
  const g = json(path);
  assert.equal(g.asset?.version, '2.0', `Not glTF 2: ${path}`);
  assert(g.buffers?.some(b => b.uri === bin), `Missing ${bin} reference`);
  const buffers = g.buffers.map(b => {
    const data = readFileSync(local(dirname(path), b.uri));
    assert.equal(data.length, b.byteLength, `${b.uri}: byteLength mismatch`);
    return data;
  });
  for (const [i,v] of g.bufferViews.entries()) {
    const b = ref(g.buffers, v.buffer, `buffer of view ${i}`);
    const off = v.byteOffset ?? 0;
    assert(natural(off) && natural(v.byteLength) && v.byteLength > 0 && off + v.byteLength <= b.byteLength, `View ${i} exceeds buffer`);
  }
  // Export format: dense scalar/vector accessors. A strided accessor may end before the final stride.
  for (const [i,a] of g.accessors.entries()) {
    const v = ref(g.bufferViews, a.bufferView, `view of accessor ${i}`);
    const bytes = {5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}[a.componentType];
    const width = bytes * ({SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type]);
    const off = a.byteOffset ?? 0, stride = v.byteStride ?? width;
    assert(natural(off) && natural(a.count) && a.count > 0 && natural(stride) && stride >= width && off + (a.count - 1) * stride + width <= v.byteLength, `Invalid accessor ${i} extent`);
  }
  assert(g.meshes?.length && g.textures?.length && g.images?.length, `No meshes or textures in ${path}`);
  for (const image of g.images) png(local(dirname(path), image.uri));
  for (const texture of g.textures) ref(g.images, texture.source, 'texture source');
  let textured = false, hasExtent = false, roadRanges = 0;
  for (const mesh of g.meshes) {
    assert(mesh.primitives?.length, 'Empty mesh');
    for (const p of mesh.primitives) {
      const pos = ref(g.accessors,p.attributes?.POSITION,'POSITION');
      assert(pos.type === 'VEC3' && pos.count >= 3, 'Empty geometry');
      for (const id of Object.values(p.attributes)) assert.equal(ref(g.accessors,id,'attribute').count, pos.count, 'Mismatched vertex count');
      assert.equal(pos.componentType,5126,'Expected float positions');
      const v = g.bufferViews[pos.bufferView], data = buffers[v.buffer];
      const offset = (v.byteOffset ?? 0) + (pos.byteOffset ?? 0);
      for (let k=0; k<3; k++) {
        const first = data.readFloatLE(offset + k*4);
        for (let i=0; i<pos.count; i++) {
          const val = data.readFloatLE(offset + i*(v.byteStride ?? 12) + k*4);
          assert(Number.isFinite(val), 'Non-finite vertex');
          if (val !== first) hasExtent = true;
        }
      }
      const count = p.indices === undefined ? pos.count : ref(g.accessors,p.indices,'indices').count;
      assert(count >= 3, 'Empty index list');
      if (mesh.extras?.roadRanges !== undefined) {
        assert((p.mode ?? 4) === 4 && p.indices !== undefined && g.accessors[p.indices].type === 'SCALAR', 'Road ranges require indexed triangles');
        assert(Array.isArray(mesh.extras.roadRanges), 'Invalid roadRanges');
        let end = 0;
        for (const range of mesh.extras.roadRanges) {
          assert(Array.isArray(range) && range.length === 2 && range.every(n => natural(n) && n % 3 === 0), 'Invalid road triangle range');
          const [start,length] = range;
          assert(start >= end && length > 0 && start+length <= count, 'Overlapping/out-of-bounds road triangle range');
          end = start+length;
          roadRanges++;
        }
      }
      if (p.material !== undefined) {
        const tex = ref(g.materials,p.material,'material').pbrMetallicRoughness?.baseColorTexture;
        if (tex) { ref(g.textures,tex.index,'base color texture'); textured = true; }
      }
    }
  }
  assert(!requireRoad || roadRanges > 0, 'Missing source Road* triangle ranges');
  assert(hasExtent && textured, `No nonzero textured geometry in ${path}`);
  return `${g.meshes.length} meshes/${g.textures.length} textures/${roadRanges} road ranges`;
}
function projection(t) {
  const { centerX,centerY,scale } = t.minimapProjection ?? {};
  assert(Number.isFinite(centerX) && Number.isFinite(centerY) && positive(scale), 'Invalid minimap projection');
  return {centerX,centerY,scale};
}
function route(t,r) {
  assert(vec3(t.start) && Number.isFinite(t.startYaw), 'Invalid starting grid');
  assert(positive(t.length) && positive(t.halfWidth) && positive(r.length) && positive(r.halfWidth), 'Invalid length/width');
  assert(Math.abs(t.length - r.length) <= 0.05, 'Catalog/route length mismatch');
  const { centerX,centerY,scale } = projection(t);
  assert(r.points?.length >= 3 && r.points[0].s === 0, 'Incomplete route');
  let grid = Infinity, measured = 0, warps = 0;
  for (const [i,p] of r.points.entries()) {
    assert(vec3(p.p) && vec3(p.f) && vec3(p.u) && Math.hypot(...p.f) > 0 && Math.hypot(...p.u) > 0 && Number.isFinite(p.curvature), `Invalid route sample ${i}`);
    const next = r.points[(i+1) % r.points.length];
    const warp = r.warp && distance(p.p,r.warp.from) < .01 && distance(next.p,r.warp.to) < .01;
    const end = i === r.points.length-1 ? r.length : next.s;
    assert(Number.isFinite(p.s) && (end > p.s || (warp && end === p.s)), `Invalid route distance at ${i}`);
    if (warp) warps++; else measured += distance(p.p,next.p);
    grid = Math.min(grid, distance(p.p,t.start));
    const x = 128 + (p.p[0]-centerX)*scale, y = 128 + (p.p[2]+centerY)*scale;
    // Native minimaps are drawn on a 256x256 HUD regardless of the PNG resolution.
    assert(x >= -1 && x <= 257 && y >= -1 && y <= 257, `Minimap projects sample ${i} outside HUD: ${x.toFixed(1)},${y.toFixed(1)}`);
  }
  assert(!r.warp || warps === 1, 'Warp endpoints absent from route');
  assert(grid <= t.halfWidth, `Starting grid ${grid.toFixed(1)} units from route`);
  // Smoothed/resampled GF centerlines approximate the source arc length (old desert differs by 0.45%).
  assert(Math.abs(measured-r.length) <= Math.max(1,.01*r.length), `Closed route measures ${measured.toFixed(1)}, declared ${r.length}`);
  return `${r.points.length} points, grid offset ${grid.toFixed(2)}`;
}
function audit(t, playable) {
  const dir = `tracks/${t.id}/`;
  assert(t.name && t.theme, 'Missing name/theme');
  const names = {scene:'track.gltf',sky:'sky.gltf',card:'card.png',thumb:'thumb.png',minimap:'minimap.png',music:'music.ogg'};
  for (const [key,name] of Object.entries(names)) {
    assert.equal(t[key],dir+name, `${key}: wrong asset directory`);
    const file = local(root,t[key]);
    if (name.endsWith('.png')) png(file);
    if (key === 'music') {
      const fd = openSync(file,'r');
      try {
        const sig = Buffer.alloc(4);
        assert(readSync(fd,sig) === 4 && sig.toString() === 'OggS', 'Invalid Ogg stream');
      } finally { closeSync(fd); }
    }
  }
  const track = gltf(local(root,t.scene),'track.bin',!legacy.has(t.id)), sky = gltf(local(root,t.sky),'sky.bin');
  const geometry = `track ${track}, sky ${sky}`;
  projection(t);
  if (!playable) {
    assert(!t.route && !existsSync(join(root,dir,'route.json')), 'Unexpected route for visual-only track');
    return geometry;
  }
  assert.equal(t.route,dir+'route.json');
  const line = route(t,json(local(root,t.route)));
  const meta = json(local(root,dir+'meta.json'));
  if (legacy.has(t.id)) {
    assert.equal(meta.id,t.id);
    assert.deepEqual(meta.minimapProjection,t.minimapProjection,'Legacy meta/catalog projection mismatch');
  } else assert.deepEqual(meta,t,'Track meta/catalog mismatch');
  return `${geometry}, ${line}`;
}
const tracks = json(join(root,'tracks.json'));
assert(Array.isArray(tracks) && tracks.length, 'Empty catalog');
const ids = new Set();
let passed = 0;
for (const t of tracks) {
  try {
    assert(t.id && !ids.has(t.id), `Missing or duplicate id ${t.id}`);
    ids.add(t.id);
    console.log(`PASS race ${t.id}: ${audit(t,true)}`);
    passed++;
  } catch (e) { console.error(`FAIL ${t.id}: ${e.message}`); }
}
const standaloneManifest = join(root,'manifest.json');
const manifestPath = basename(dirname(root)) !== 'public' && existsSync(standaloneManifest)
  ? standaloneManifest : resolve(root,'../../docs/track-export/manifest.json');
let visual = 0, visualPassed = 0, missing = 0;
if (existsSync(manifestPath)) {
  for (const [id,entry] of Object.entries(json(manifestPath).tracks)) {
    if (entry.assets !== 'exported') {
      console.error(`FAIL manifest ${id}: assets not reported as exported`);
      missing++;
      continue;
    }
    if (ids.has(id)) continue;
    visual++;
    try {
      const t = json(local(root,`tracks/${id}/meta.json`));
      assert.equal(t.id,id,'Wrong visual-only meta id');
      console.log(`PASS visual ${id}: ${audit(t,false)}`);
      visualPassed++;
    } catch (e) { console.error(`FAIL visual ${id}: ${e.message}`); }
  }
}
console.log(`Race ${passed}/${tracks.length}, visual-only ${visualPassed}/${visual}, missing manifest assets ${missing}`);
if (passed !== tracks.length || visualPassed !== visual || missing) process.exitCode = 1;
