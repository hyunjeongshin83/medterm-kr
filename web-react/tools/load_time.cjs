// 처음 여는 시간: 느린 휴대폰(느린 4G·CPU 4배 느리게, 점수 도구와 같은 가정)에서 첫 글이 보이기까지와 검색이 되기까지를 잰다.
// 사용: node tools/load_time.cjs <주소> [주소 …]   (주소마다 세 번 재어 가운데 값)
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const url of process.argv.slice(2)) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const p = await ctx.newPage(); const c = await ctx.newCDPSession(p);
      await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 });
      await c.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await p.addInitScript(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true });
        const t = setInterval(() => { if (document.getElementById('hero-title') && document.getElementById('q')) { clearInterval(t); requestAnimationFrame(() => setTimeout(() => { window.__ready = performance.now(); }, 0)); } }, 20); });
      await p.goto(url, { waitUntil: 'commit', timeout: 120000 }); await p.waitForFunction(() => window.__ready, null, { timeout: 120000 }); await p.waitForTimeout(6000);
      runs.push(await p.evaluate(() => ({ fcp: Math.round((performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime || 0), ready: Math.round(window.__ready), long: window.__long })));
      await ctx.close();
    }
    const mid = (k) => runs.map((r) => r[k]).sort((x, y) => x - y)[1];
    console.log('시간', url, JSON.stringify({ 첫글_ms: mid('fcp'), 검색가능_ms: mid('ready'), 긴작업: runs[1].long }));
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
