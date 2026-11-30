import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';

const [url = 'http://127.0.0.1:5173', prefix = '/tmp/kart-load', orientation] = process.argv.slice(2);
const viewport = orientation === 'portrait' ? { width:390, height:844 } : { width:1280, height:720 };
const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor:orientation === 'portrait' ? 2 : 1 });
  const session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled', { cacheDisabled:true });
  let phase = 'home';
  const rows = new Map();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  session.on('Network.requestWillBeSent', ({requestId,request,type,initiator}) => {
    if (!/^https?:/.test(request.url)) return;
    rows.set(requestId, { phase, url:new URL(request.url).pathname, type, initiator:initiator.type,
      range:request.headers.Range, partialBodyBytes:0 });
  });
  session.on('Network.responseReceived', ({requestId,response}) => Object.assign(rows.get(requestId) ?? {}, {
    status:response.status, mime:response.mimeType, contentRange:response.headers['Content-Range'] ?? response.headers['content-range'],
  }));
  session.on('Network.dataReceived', ({requestId,encodedDataLength}) => {
    const r = rows.get(requestId);
    if (r) r.partialBodyBytes += encodedDataLength;
  });
  session.on('Network.loadingFailed', ({requestId,errorText}) => Object.assign(rows.get(requestId) ?? {}, {error:errorText}));
  session.on('Network.loadingFinished', ({requestId,encodedDataLength}) => Object.assign(rows.get(requestId) ?? {}, {bytes:encodedDataLength}));
  await page.addInitScript(() => {
    const plays = window.audioPlays = {};
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      const label = this.src.startsWith('blob:') ? 'buffered cue' : this.src.split('/').pop();
      plays[label] = (plays[label] ?? 0) + 1;
      return play.call(this);
    };
    const samples = window.frameSamples = {};
    let previous;
    function frame(t) {
      const p = window.__kartDebug?.game.phase ?? 'boot';
      if (previous !== undefined) (samples[p] ??= []).push(t-previous);
      previous = t;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await page.goto(url);
  await page.locator('.p-lobby').waitFor();
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const {game,world} = window.__kartDebug;
    const samples = window.cpuSamples = {};
    for (const [obj,method] of [[game,'updateRace'],[game.audio,'update'],[world,'render']]) {
      const original = obj[method];
      obj[method] = function(...args) {
        const t = performance.now(), value = original.apply(this,args);
        (samples[game.phase+':'+method] ??= []).push(performance.now()-t);
        return value;
      };
    }
  });
  phase = 'room';
  await page.locator('[data-menu-action="room"]').first().click();
  await page.locator('[data-menu-action="start"]').waitFor();
  await page.waitForTimeout(350);
  phase = 'grid';
  await page.locator('[data-menu-action="start"]').click();
  await page.waitForFunction(() => window.kartGame.snapshot().phase === 'countdown' && window.__kartDebug.game.gridElapsed > 2.9);
  await page.screenshot({path:prefix+'-front.png'});
  await page.waitForFunction(() => window.kartGame.snapshot().phase === 'racing');
  phase = 'drive';
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2600);
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('Shift');
  await page.waitForTimeout(420);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(420);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(4400);
  await page.keyboard.up('ArrowUp');
  const report = await page.evaluate(() => {
    function stats(samples) {
      return Object.fromEntries(Object.entries(samples).map(([k,a]) => {
        a.sort((x,y) => x-y);
        return [k, {n:a.length, p50:a[a.length>>1], p95:a[Math.floor(a.length*.95)], max:a.at(-1)}];
      }));
    }
    const gl = window.__kartDebug.world.renderer.getContext(), extension = gl.getExtension('WEBGL_debug_renderer_info');
    return { gpu:extension && gl.getParameter(extension.UNMASKED_RENDERER_WEBGL), dpr:devicePixelRatio,
      frameMs:stats(window.frameSamples), cpuMs:stats(window.cpuSamples), plays:window.audioPlays, state:window.kartGame.snapshot() };
  });
  const summary = {};
  for (const r of rows.values()) {
    const group = summary[r.phase] ??= { requests:0, completedBytes:0, incompleteBodyBytes:0 };
    group.requests++;
    if (r.bytes !== undefined) group.completedBytes += r.bytes;
    else group.incompleteBodyBytes += r.partialBodyBytes;
  }
  await writeFile(prefix+'.json', JSON.stringify({viewport,summary,report,errors,rows:[...rows.values()]},null,2));
  console.log(prefix+'.json', summary, report.plays, errors);
} finally {
  await browser.close();
}
