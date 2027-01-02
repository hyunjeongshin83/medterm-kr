// 첫 화면 사진: 지금 공개된 화면과 새 초안을 휴대폰(390×844)·PC(1366×900) 크기로 찍고, 초안은 색 견본 두 가지(지금 청록 · 홈페이지 톤)로 찍는다.
// 사용: node tools/home_shots.cjs <지금 주소> <새 주소> <저장 폴더>
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const [OLD, NEW, OUT] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
// 견본 '지금 청록': 새로 만든 남색·파랑 토큰을 지금 쓰는 청록 토큰으로 되돌린다.
const TEAL = ':root{--hero:var(--pri-soft)!important;--hero-ink:var(--ink)!important;--hero-mut:var(--mut)!important;--hero-acc:var(--pri)!important;--hero-line:var(--line)!important;--hero-chip:var(--surface)!important;--rev-bg:var(--surface-2)!important;--rev-ink:var(--pri)!important;--rev-line:var(--line)!important;--rev-fill:var(--pri-fill)!important}';
const SIZES = [['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['pc', { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 }]];
(async () => {
  const b = await chromium.launch();
  for (const [size, o] of SIZES) {
    for (const [name, url, css, hash] of [['old', OLD], ['new', NEW], ['old-app', OLD + 'app/'], ['new-navy', NEW + 'app/'], ['new-teal', NEW + 'app/', TEAL], ['old-review', OLD + 'app/', '', '#review'], ['new-review', NEW + 'app/', '', '#review']]) {
      const ctx = await b.newContext({ ...o, colorScheme: 'light', serviceWorkers: 'block', locale: 'ko-KR' });
      const p = await ctx.newPage();
      await p.goto(url + (hash || '')); await p.waitForTimeout(3500);
      if (css) { await p.addStyleTag({ content: css }); await p.waitForTimeout(200); }
      await p.screenshot({ path: path.join(OUT, `${size}_${name}.jpg`), type: 'jpeg', quality: 82 });
      if (size === 'phone' && name === 'new-navy') {
        await p.evaluate(() => { document.getElementById('center').scrollTop = 420; }); await p.waitForTimeout(200);
        await p.screenshot({ path: path.join(OUT, 'phone_new-navy_2.jpg'), type: 'jpeg', quality: 82 });
      }
      await ctx.close();
    }
  }
  await b.close();
})();
