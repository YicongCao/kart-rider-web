// Start Vite with npm run dev -- --port 5179 --strictPort, then run
// node scripts/verify-tracks.mjs [--sample | --ids=village,ice] [--jobs=2] [--url=...] [--screenshots=/tmp/kart]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://127.0.0.1:5179' },
  sample: { type: 'boolean' }, ids: { type: 'string' }, screenshots: { type: 'string' },
  jobs: { type: 'string', default: '1' },
} });
const jobs = Number(values.jobs);
assert(Number.isInteger(jobs) && jobs >= 1 && jobs <= 4, '--jobs must be 1 to 4');
assert(!(values.sample && values.ids), 'Choose either --ids or --sample');
const response = await fetch(new URL('/assets/tracks.json', values.url));
assert(response.ok, `Catalog HTTP ${response.status}`);
const raw = await response.text();
const courses = JSON.parse(raw);
assert(courses.length, 'Empty catalog');
const manifestResponse = await fetch(new URL('/docs/track-export/manifest.json', values.url));
const visual = new Set();
if (manifestResponse.ok && manifestResponse.headers.get('content-type')?.includes('json')) {
  const manifest = await manifestResponse.json();
  for (const [id, entry] of Object.entries(manifest.tracks)) {
    if (entry.assets === 'exported' && !courses.some(t => t.id === id)) visual.add(id);
  }
}
const catalog = [...courses, ...await Promise.all([...visual].map(async id => {
  const res = await fetch(new URL(`/assets/tracks/${id}/meta.json`,values.url));
  assert(res.ok, `Visual metadata HTTP ${res.status}: ${id}`);
  const t = await res.json();
  assert.equal(t.id,id);
  return t;
}))];
console.log(`Catalog SHA256 ${createHash('sha256').update(raw).digest('hex')}, ${courses.length} race + ${visual.size} visual-only`);
let tracks = catalog;
if (values.ids) {
  tracks = values.ids.split(',').map(id => {
    const track = catalog.find(entry => entry.id === id);
    assert(track, `Unknown track ${id}`);
    return track;
  });
} else if (values.sample) {
  const required = ['beach_R01', 'factory_R01', 'jurassic_R01'];
  const themes = new Set();
  tracks = catalog.filter(track => {
    const first = !themes.has(track.theme);
    themes.add(track.theme);
    return first || required.includes(track.id);
  });
  for (const id of required) {
    if (!tracks.some(track => track.id === id)) {
      console.error(`MISSING required sample ${id}`);
      process.exitCode = 1;
    }
  }
}
if (values.screenshots) await mkdir(values.screenshots, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', args: ['--ignore-gpu-blocklist'] });

// This probe is only for a named scene without a supported race route. Do not call
// startTrack or invent a grid: decode it with the same GLTFLoader as the real game.
async function loadVisual(t) {
  const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const path = key => '/assets/'+t[key];
  const decodeScene = async key => {
    const { scene } = await loader.loadAsync(path(key));
    let meshes = 0, textures = 0;
    scene.traverse(o => {
      if (!o.isMesh) return;
      if (o.geometry.attributes.position.count > 0) meshes++;
      for (const material of [o.material].flat()) {
        if (material.map?.image?.width > 0) textures++;
      }
    });
    if (!meshes || !textures) throw Error(`Empty decoded ${key}`);
    return `${key} ${meshes} meshes/${textures} textured materials`;
  };
  const audio = new Audio();
  const music = new Promise((resolve,reject) => {
    audio.onloadedmetadata = () => Number.isFinite(audio.duration) && audio.duration > 0 ? resolve(audio.duration) : reject(Error('Invalid music duration'));
    audio.onerror = () => reject(Error('Music decode failed'));
    audio.preload = 'metadata';
    audio.src = path('music');
  });
  const [scene,sky,seconds] = await Promise.all([decodeScene('scene'), decodeScene('sky'), music,
    ...['thumb','card','minimap'].map(async key => { const img = new Image(); img.src = path(key); await img.decode(); })]);
  return `${scene}, ${sky}, music ${Math.round(seconds)}s`;
}

async function verify(track) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const issues = new Set();
  const loaded = new Set();
  page.on('pageerror', error => issues.add(error.message));
  page.on('console', message => {
    if (message.type() === 'error') issues.add(message.text());
  });
  page.on('requestfailed', request => {
    // Chrome cancels image requests when the picker closes and seeks in streamed audio.
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') issues.add(`${request.failure()?.errorText} ${request.url()}`);
  });
  page.on('response', res => {
    const path = new URL(res.url()).pathname;
    if (res.status() >= 400) issues.add(`HTTP ${res.status()} ${path}`);
    if (path.startsWith('/assets/')) {
      if (res.headers()['content-type']?.includes('text/html')) issues.add(`HTML fallback for ${path}`);
      if (res.ok()) loaded.add(path);
    }
  });
  const action = name => page.locator(`[data-menu-action="${name}"]`).first();
  try {
    await page.goto(values.url);
    await page.getByRole("button", { name: "单人计时赛" }).click();
    if (visual.has(track.id)) {
      await page.locator('.p-lobby').waitFor();
      let timer;
      const result = await Promise.race([page.evaluate(loadVisual,track), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Visual asset decode timed out')), 60000);
      })]).finally(() => clearTimeout(timer));
      assert(!issues.size,[...issues].join('\n'));
      return `visual-only (not a race): ${result}, ${loaded.size} assets`;
    }
    await action('tracks').click();
    await page.getByRole('navigation', { name: '赛道主题' }).getByRole('button', { name: track.theme, exact: true }).click();
    const search = page.getByRole('searchbox');
    const tile = page.locator(`[data-track-id=${JSON.stringify(track.id)}]`);
    await search.fill(track.name);
    await tile.waitFor();
    await search.fill(track.id.toUpperCase());
    await tile.click();
    await tile.locator('img').evaluate(img => img.decode());
    await action('apply').click();
    const card = page.locator('.p-course img');
    assert.equal(await card.getAttribute('src'), `/assets/${track.card}`);
    await card.evaluate(img => img.decode());
    await action('start').click();
    await page.waitForFunction(id => {
      const state = window.kartGame?.snapshot();
      return state?.track === id && state.phase === 'racing';
    }, track.id, { timeout: 90000 });
    await page.keyboard.down('ArrowUp');
    await page.waitForFunction(() => window.kartGame.snapshot().speedKmh > 3, null, { timeout: 12000 });
    await page.keyboard.up('ArrowUp');
    const state = await page.evaluate(() => window.kartGame.snapshot());
    assert([state.x, state.y, state.z, state.speedKmh].every(Number.isFinite), 'Non-finite race state');
    for (const file of [track.scene, track.sky, track.scene.replace(/\.gltf$/, '.bin'), track.sky.replace(/\.gltf$/, '.bin'), track.route, track.thumb, track.card, track.music, track.minimap]) {
      assert(loaded.has(`/assets/${file}`), `Missing browser response for ${file}`);
    }
    if (values.screenshots) await page.screenshot({ path: join(values.screenshots, `${encodeURIComponent(track.id)}.png`) });
    assert(!issues.size, [...issues].join('\n'));
    return `${Math.round(state.speedKmh)} km/h, ${loaded.size} assets`;
  } catch (error) {
    throw Error([error.message, ...issues, await page.locator('[data-loading]').innerText({ timeout: 200 }).catch(() => '')].filter(Boolean).join('\n'));
  } finally {
    await page.close();
  }
}

let racePassed = 0, visualPassed = 0;
const remaining = tracks.values();
async function worker() {
  for (const track of remaining) {
    try {
      console.log(`PASS ${track.id} (${track.theme}) ${await verify(track)}`);
      if (visual.has(track.id)) visualPassed++; else racePassed++;
    } catch (error) {
      console.error(`FAIL ${track.id} (${track.theme}) ${error.message}`);
    }
  }
}
try {
  await Promise.all(Array.from({ length: jobs }, worker));
} finally {
  await browser.close();
}
const visualCount = tracks.filter(t => visual.has(t.id)).length;
console.log(`Race ${racePassed}/${tracks.length - visualCount}, visual-only ${visualPassed}/${visualCount}, ${new Set(tracks.map(t => t.theme)).size} themes`);
if (racePassed + visualPassed !== tracks.length) process.exitCode = 1;
const endCatalog = await fetch(new URL('/assets/tracks.json',values.url));
assert(endCatalog.ok && (await endCatalog.text()) === raw, 'Catalog changed during verification; rerun on a stable checkout');
