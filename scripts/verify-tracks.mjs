// Start Vite with npm run dev -- --port 5179 --strictPort, then run
// node scripts/verify-tracks.mjs [--sample | --ids=village,ice] [--jobs=2] [--url=...] [--screenshots=/tmp/kart]
import assert from 'node:assert/strict';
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
const catalog = await response.json();
assert(catalog.length, 'Empty catalog');
let tracks = catalog;
if (values.ids) {
  tracks = values.ids.split(',').map(id => {
    const track = catalog.find(entry => entry.id === id);
    assert(track, `Unknown track ${id}`);
    return track;
  });
} else if (values.sample) {
  const themes = new Set();
  tracks = catalog.filter(track => {
    const first = !themes.has(track.theme);
    themes.add(track.theme);
    return first || /^(beach|factory|jurassic)[-_]?r01$/i.test(track.id);
  });
}
if (values.screenshots) await mkdir(values.screenshots, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', args: ['--ignore-gpu-blocklist'] });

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

let passed = 0;
try {
  for (const track of tracks) {
    try {
      console.log(`PASS ${track.id} (${track.theme}) ${await verify(track)}`);
      passed++;
    } catch (error) {
      console.error(`FAIL ${track.id} (${track.theme}) ${error.message}`);
    }
  }
} finally {
  await browser.close();
}
console.log(`${passed}/${tracks.length} passed, ${new Set(tracks.map(track => track.theme)).size} themes`);
if (passed !== tracks.length) process.exitCode = 1;
