// Start Vite first. Replays the audit poses with real keyboard input and the production menu.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://127.0.0.1:5173';
// [issue, x, wheel height, z, yaw, expected contact]. Forest has a canopy pass and a trunk hit.
const legacy = new Map([['village', '城镇'], ['forest', '森林'], ['desert', '沙漠'], ['ice', '冰山']]);
const courses = [
  ['brodi_I01', '布罗迪', []],
  ['castle_I02', '城堡', [
    ['004', 576.5111, 69.2221, -890.9500, 3.1413, true],
    ['008', 725.1422, 69.4701, -846.8470, 1.57072, true]]],
  ['factory_R02', '工厂', [['001', 161.8995, 102.8290, -347.8273, 1.57092, true]]],
  ['factory_R03', '工厂', [['002', 692.1178, 102.6298, -904.9691, Math.PI, true]]],
  ['factory_I01', '工厂', [['003', 433.6159, 50, -841.6035, -.00441, true]]],
  ['forest_I01', '森林', [
    ['005-canopy', 344.308, 52.163, -172.0396, 1.58716, false],
    ['005-trunk', 344.308, 52.163, -177.0396, 1.58716, true]]],
  ['moonhill_I02', '月光之城', [['006', 509.0236, 50.3058, -844.2520, .00037, true]]],
  ['wkc_R01', 'WKC', [['007', 276.1224, 25.281, -232.0004, -.00146, true]]],
  ['gold_I04', '黄金文明', [['009', 427.6725, 411.7734, -873.1837, 1.57079, true]]],
  ...Array.from(legacy, ([id, theme]) => [id, theme, []]),
];

const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [track, theme, probes] of courses) {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('[data-menu-action=room]').first().click();
    await page.locator('[data-menu-action=tracks]').first().click();
    await page.locator(`[data-theme="${theme}"]`).click();
    await page.locator(`[data-track-id="${track}"]`).click();
    await page.locator('[data-menu-action=apply]').click();
    await page.locator('[data-menu-action=start]').click();
    await page.waitForFunction(() => window.kartGame.snapshot().phase === 'racing', null, { timeout: 60000 });
    if (track === 'castle_I02') {
      const grid = await page.evaluate(async () => {
        const vehicle = window.__kartDebug.game.vehicle;
        const started = performance.now();
        const t = vehicle.state.time;
        let supported = true;
        while (vehicle.state.time - t < 1.2) {
          if (performance.now() - started > 15000) throw new Error('grid did not advance');
          const s = vehicle.state;
          supported &&= s.suspension.grounded && Math.abs(s.z + 791.2505) < .05 && Math.abs(s.y - 30.557) < .05;
          await new Promise(requestAnimationFrame);
        }
        return supported;
      });
      assert.ok(grid, 'COL-010 idle grid lost support or recovered away from spawn');
    }
    if (legacy.has(track)) {
      const start = await page.evaluate(() => {
        const { x, z, time, suspension } = window.__kartDebug.game.vehicle.state;
        return { x, z, time, grounded: suspension.grounded };
      });
      assert.ok(start.grounded, `${track} start unsupported`);
      await page.keyboard.down('w');
      await page.waitForFunction(t => window.__kartDebug.game.vehicle.state.time >= t + 1, start.time);
      await page.keyboard.up('w');
      const end = await page.evaluate(() => {
        const { x, z, suspension } = window.__kartDebug.game.vehicle.state;
        return { x, z, grounded: suspension.grounded };
      });
      assert.ok(end.grounded && Math.hypot(end.x - start.x, end.z - start.z) > 1, `${track} failed launch`);
      console.log(track, 'menu start', start, end);
    } else if (track === 'brodi_I01') {
      const hits = await page.evaluate(() => {
        const { collision } = window.__kartDebug.world;
        const [x, y, z] = [363.7443, 64.9610, -551.7982];
        return [collision.groundHeight(x, y, z), collision.sweepGround(x, y + .2, z, x, y - .2, z)];
      });
      assert.deepEqual(hits, [null, null], 'brodi reset #2390 still supports the kart');
    } else {
      const samples = await page.evaluate(async id => {
        const { browserProbes } = await import('/tests/support/gf3044-wall-probes.ts');
        return browserProbes(id, window.__kartDebug.world.collision);
      }, track);
      assert.ok(samples.length, `${track} missing audit samples`);
      for (const sample of samples) {
        console.log(track, sample);
        if (sample.solid) assert.ok(sample.live > 0, sample.name);
        else assert.equal(sample.live, null, sample.name);
        assert.equal(sample.removed, null, `${sample.name} still hits without #${sample.node}`);
      }
    }
    if (track === 'moonhill_I02' && process.env.GF3044_AUDIT_SCREENSHOT) {
      await page.screenshot({ path: process.env.GF3044_AUDIT_SCREENSHOT });
    }
    for (const [issue, x, y, z, yaw, expectHit] of probes) {
      await page.evaluate(p => window.__kartDebug.game.vehicle.resetPose(...p, 0), [x, y, z, yaw]);
      const start = await page.evaluate(() => {
        const s = window.__kartDebug.game.vehicle.state;
        return { time: s.time, hits: s.collisionCount };
      });
      await page.keyboard.down('w');
      await page.waitForFunction(t => window.__kartDebug.game.vehicle.state.time >= t + 3.4, start.time);
      await page.keyboard.up('w');
      const result = await page.evaluate(() => {
        const s = window.__kartDebug.game.vehicle.state;
        return { hits: s.collisionCount, x: s.x, y: s.y, z: s.z, grounded: s.suspension.grounded };
      });
      console.log(track, issue, result);
      assert.equal(result.hits > start.hits, expectHit, `${track} COL-${issue}`);
      assert.ok(Math.hypot(result.x - x, result.z - z) > 1, `${issue} did not drive`);
      if (issue === '008' || issue === '009') {
        assert.ok(result.grounded && Math.abs(result.y-y) < .1 && Math.abs(result.z-z) < .5,
          `${issue} left the deck or respawned`);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
