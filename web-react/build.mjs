// 빌드: tokens.json → CSS 변수, Tailwind, esbuild(React+React Flow) → 단일 HTML 세 가지(독립 실행·공유 페이지·안드로이드 앱) + 설치형 웹앱 폴더(dist/pwa/)
//   dist/MedTerm-KR_react.html   독립 실행용(문서 전체, 글꼴 포함, 외부 요청 없음, 서버 프록시 입력 포함)
//   dist/artifact.html           공유 페이지용 조각(doctype/html/head/body 없음, 글꼴은 안에 담음, 외부 요청 없음, 프록시 입력 숨김)
//   dist/MedTerm-KR_app.html     설치형 앱용(문서 전체, 외부 요청 없음, 프록시 입력 숨김) → android-app 의 assets/index.html
//   dist/MedTerm-KR_showcase.html  웹앱 + 모바일 앱 나란히 보기 한 페이지(메디노트 형식, 독립 실행) · dist/showcase_artifact.html 은 공유 페이지용 조각
//   dist/pwa/                    설치형 웹앱(PWA) 폴더: index.html + assets/ + manifest + sw.js + icons/ → HTTPS 정적 호스팅에 폴더째 올린다
//   dist/site_index.html         공개 주소의 첫 문서: 옆의 app/ 폴더(= dist/pwa)를 여는 틀
// 사용: node build.mjs            (MEDTERM_JS=<core.js·medterm-data.js·bench.js가 있는 폴더>, 기본은 ../web/js)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const JS_DIR = path.resolve(process.env.MEDTERM_JS || path.join(ROOT, '..', 'web', 'js'));
// 공개판(lite): MEDTERM_EDITION=lite 이면 SNOMED CT ID·ATC 영문 분류명을 뺀 자료(build/make_lite.py)로 만들고, 검색 로봇이 색인하지 않도록 noindex 를 넣는다.
// MEDTERM_DIST 로 결과 폴더를 바꿀 수 있다(기본 dist/). 정하지 않으면 이전과 같다.
const EDITION = process.env.MEDTERM_EDITION === 'lite' ? 'lite' : 'full';
const ROBOTS = EDITION === 'lite' ? '\n<meta name="robots" content="noindex, nofollow">' : '';
const DIST = path.resolve(process.env.MEDTERM_DIST || path.join(ROOT, 'dist'));
mkdirSync(DIST, { recursive: true });

const read = (...p) => readFileSync(path.join(...p), 'utf8');
// 화면에 보이는 버전(상단 제목 옆 v1.0.0)은 package.json 의 version 한 곳에서만 정한다.
const VERSION = JSON.parse(read(ROOT, 'package.json')).version;
if (!/^\d+\.\d+\.\d+$/.test(VERSION)) throw new Error(`package.json 의 version 이 x.y.z 형식이 아닙니다: ${VERSION}`);
for (const f of ['medterm-data.js', 'bench.js', 'core.js']) {
  if (!existsSync(path.join(JS_DIR, f))) throw new Error(`${f}를 찾지 못했습니다: ${JS_DIR} (MEDTERM_JS 환경변수로 폴더를 지정하세요)`);
}
// 확장 수록 자료(medterm-ext-data.js)는 있으면 핵심 자료 바로 뒤에 함께 담는다. 없으면 핵심 사전만으로 이전과 같이 동작한다.
const EXT_JS = existsSync(path.join(JS_DIR, 'medterm-ext-data.js')) ? ['medterm-ext-data.js'] : [];
// 최신 승인·임상·화합물 연결(medterm-new-data.js)·국내 제품(medterm-products-data.js)·약사법 용어·기구(medterm-law-data.js)·약사 검수 참여(medterm-review-data.js: 검수 항목과 병합된 약사 확인 현황), 이를 읽는 layers.js 도 있으면 담는다(없으면 핵심·확장만으로 이전과 같이 동작).
const NEW_JS = ['medterm-new-data.js', 'medterm-products-data.js', 'medterm-law-data.js', 'medterm-review-data.js'].filter((f) => existsSync(path.join(JS_DIR, f)));
const LAYERS_JS = existsSync(path.join(JS_DIR, 'layers.js')) ? ['layers.js'] : [];

// 약사 검수 ‘바로 제출하기’가 보낼 곳(submit.json 의 url·key). 비어 있으면 단추를 만들지 않고 이전처럼 외부 요청이 없다.
// 브라우저에 그대로 담기는 값이라 공개용 키(sb_publishable_…)만 받는다. 비밀 키(sb_secret_…·service_role)는 빌드를 멈춘다.
const SUBMIT = JSON.parse(read(ROOT, 'submit.json'));
if (SUBMIT.url || SUBMIT.key) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUBMIT.url)) throw new Error('submit.json 의 url 은 https://<프로젝트>.supabase.co 꼴이어야 합니다');
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(SUBMIT.key)) throw new Error('submit.json 의 key 에는 공개용 키(sb_publishable_…)만 넣습니다');
}

/* 1) 토큰 → CSS 변수 (라이트 기본, 다크는 시스템 설정 또는 data-theme="dark") */
const t = JSON.parse(read(ROOT, 'tokens.json'));
const rgba = ([r, g, b, a]) => `rgba(${r},${g},${b},${a})`;
const vars = (mode) => [
  ...Object.entries(t.color).map(([k, v]) => `--${k}:${v[mode]}`),
  `--scrim:${rgba(t.alpha.scrim[mode])}`,
].join(';');
// --gl/--gr: 화면 좌우 여백(최소 16px, 노치·시스템 막대가 있으면 그만큼 더). 화면 가장자리에 닿는 띠와 본문이 같이 쓴다.
const layoutVars = [`--left:${t.layout.left}px`, `--left-md:${t.layout.leftMd}px`, `--right:${t.layout.right}px`, `--drawer-r:${t.layout.drawerRight}px`, `--drawer-l:${t.layout.drawerLeft}px`,
  '--gl:max(16px,env(safe-area-inset-left,0px))', '--gr:max(16px,env(safe-area-inset-right,0px))'].join(';');
const tokensCss = [
  `:root{color-scheme:light;${vars('light')};${layoutVars}}`,
  `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;${vars('dark')}}}`,
  `:root[data-theme="dark"]{color-scheme:dark;${vars('dark')}}`,
].join('\n');
writeFileSync(path.join(DIST, 'tokens.css'), tokensCss);

/* 2) Tailwind */
execFileSync(process.execPath, [
  path.join(ROOT, 'node_modules', 'tailwindcss', 'lib', 'cli.js'),
  '-c', path.join(ROOT, 'tailwind.config.js'), '-i', path.join(ROOT, 'src', 'index.css'), '-o', path.join(DIST, 'tw.css'), '--minify',
], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
const xyflowCss = read(ROOT, 'node_modules', '@xyflow', 'react', 'dist', 'base.css');

/* 2-1) 글꼴: 메디노트와 같은 Pretendard(본문 400·600·700) + 로고 글씨 Gaegu(영문 94자). woff2 를 base64 로 CSS 안에 담아 외부 서버에 접속하지 않는다. (fonts/README.md) */
const FONTS = [
  ['Pretendard', 400, 'Pretendard-Regular.subset.woff2'],
  ['Pretendard', 600, 'Pretendard-SemiBold.subset.woff2'],
  ['Pretendard', 700, 'Pretendard-Bold.subset.woff2'],
  ['Gaegu', 700, 'Gaegu-Bold.accent.woff2'],
];
const fontCss = FONTS.map(([family, weight, file]) => {
  const b64 = readFileSync(path.join(ROOT, 'fonts', file)).toString('base64');
  return `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
}).join('\n');
const css = [fontCss, tokensCss, xyflowCss, read(DIST, 'tw.css')].join('\n');

/* 3) JS 번들 (대상별로 한 번씩) */
async function bundle(enableProxy, surface) {
  const r = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'main.jsx')],
    bundle: true, minify: true, format: 'iife', platform: 'browser', target: ['chrome100', 'safari15', 'firefox100'],
    jsx: 'automatic', write: false, legalComments: 'eof', logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"production"', __ENABLE_PROXY__: String(enableProxy), __SURFACE__: JSON.stringify(surface), __APP_VERSION__: JSON.stringify(VERSION), __EDITION__: JSON.stringify(EDITION),
      __SUBMIT__: JSON.stringify(SUBMIT.url && ['web', 'pwa'].includes(surface) ? { url: SUBMIT.url, key: SUBMIT.key, talk: SUBMIT.talk === true } : null) }, // 공유 페이지·안드로이드 앱(인터넷 권한 없음)에는 넣지 않는다
  });
  return r.outputFiles[0].text;
}

/* 4) HTML 조립 */
const esc = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
// 큰 자료 층(MEDTERM_NEW · MEDTERM_PRODUCTS, HTML 의 절반 이상; 작은 MEDTERM_LAW · 약사 검수 참여 MEDTERM_REVIEW 도 같은 방식)은 실행하는 스크립트가 아니라 "읽지 않는 JSON 덩어리"로 담는다.
// 브라우저는 덩어리를 훑기만 하고 해석하지 않으므로 첫 화면이 더 빨리 뜨고, window.MEDTERM_NEW · window.MEDTERM_PRODUCTS 는 처음 꺼내 쓰는 순간 한 번만 읽어 돌려주는 게터가 된다(src/lib/mt.js 가 쓸 때 읽음).
// 해석 가능한 JSON 인지는 여기서 빌드할 때 확인한다. '<' 는 \u003c 로 바꿔 덩어리 안에 </script·<!-- 가 있어도 HTML 이 끊기지 않게 한다(JSON 문자열 안의 \u003c 는 같은 글자).
const LAZY = { 'medterm-new-data.js': ['MEDTERM_NEW', 'medterm-new-json'], 'medterm-products-data.js': ['MEDTERM_PRODUCTS', 'medterm-products-json'], 'medterm-law-data.js': ['MEDTERM_LAW', 'medterm-law-json'], 'medterm-review-data.js': ['MEDTERM_REVIEW', 'medterm-review-json'] };
const lazyTag = (f) => {
  const [v, id] = LAZY[f]; const src = read(JS_DIR, f); const head = `window.${v}=`; const i = src.indexOf(head);
  if (i < 0) throw new Error(`${f}: ${head} 로 시작하는 자료를 찾지 못했습니다`);
  const json = src.slice(i + head.length).trim().replace(/;$/, '');
  const parsed = JSON.parse(json);
  // 첫 화면(출처 표기)이 자료를 읽지 않고도 알 수 있어야 하는 사실은 덩어리의 속성으로 미리 적어 둔다: 최신·임상 층에 MedlinePlus 링크(mp)가 있는지.
  const flags = v === 'MEDTERM_NEW' && parsed.mp && Object.keys(parsed.mp).length ? ' data-has-mp="1"' : '';
  return `<script type="application/json" id="${id}"${flags}>${json.replace(/</g, '\\u003c')}</script>`;
};
const lazyLoader = NEW_JS.length
  ? `<script>(function(){function d(n,i){try{var v;Object.defineProperty(window,n,{configurable:true,enumerable:true,get:function(){if(v===undefined){var e=document.getElementById(i);if(e)v=JSON.parse(e.textContent)}return v}})}catch(x){}}${NEW_JS.map((f) => `d('${LAZY[f][0]}','${LAZY[f][1]}');`).join('')}})()</script>`
  : '';
const script = (f) => `<script>\n${esc(read(JS_DIR, f))}\n</script>`;
const classic = [
  ...['medterm-data.js', ...EXT_JS].map(script),
  ...NEW_JS.map(lazyTag), lazyLoader,
  ...['bench.js', 'core.js', ...LAYERS_JS].map(script),
].filter(Boolean).join('\n');
const NOTICE = '<!-- MedTerm-KR 화면(React). 포함된 오픈소스: React(MIT), React Flow·@xyflow/react(MIT), Tailwind CSS(MIT). 글꼴(SIL OFL 1.1): Pretendard © Kil Hyung-jin · Gaegu © The Gaegu Project Authors. 고지문: THIRD_PARTY_NOTICES.txt -->';

const standalone = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${ROBOTS}
<title>MedTerm-KR · 약무용어 사전 · 답변 검증</title>
${NOTICE}
<style>html{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
${css}</style>
</head>
<body>
<div id="root"></div>
${classic}
<script>\n${esc(await bundle(true, 'web'))}\n</script>
</body>
</html>
`;
writeFileSync(path.join(DIST, 'MedTerm-KR_react.html'), standalone);

// 공유 페이지: 제목은 고정(처음 올린 이름 "MedTerm-KR" 유지). 바깥틀이 html 위아래에 안전 여백을 주므로 위 style은 넣지 않는다.
const artifact = `<title>MedTerm-KR</title>
<meta name="claude:viewport-fit-sides" content="cover">
${NOTICE}
<style>${css}</style>
<div id="root"></div>
${classic}
<script>\n${esc(await bundle(false, 'share'))}\n</script>
`;
writeFileSync(path.join(DIST, 'artifact.html'), artifact);

// 설치형 앱(안드로이드 WebView)용: 문서 전체, 외부 요청 없음(글꼴은 안에 담음), 서버 프록시 입력 숨김. android-app/app/src/main/assets/index.html 로 복사해 쓴다.
const appDoc = async (surface) => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${ROBOTS}
<title>MedTerm-KR</title>
${NOTICE}
<style>html{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
${css}</style>
</head>
<body>
<div id="root"></div>
${classic}
<script>\n${esc(await bundle(false, surface))}\n</script>
</body>
</html>
`;
const appHtml = await appDoc('app');
writeFileSync(path.join(DIST, 'MedTerm-KR_app.html'), appHtml);

/* 4-2) 웹앱 + 모바일 앱 나란히 보기(메디노트 index.html 형식) → dist/MedTerm-KR_showcase.html(독립 실행) · dist/showcase_artifact.html(공유 페이지 조각)
      화면 코드는 한 번만 담는다: 앱 문서 전체(표면 'showcase')를 읽지 않는 텍스트 덩어리로 넣고, 실행할 때 두 iframe(웹앱 칸 · 휴대폰 틀 칸)의 srcdoc 으로 붙인다.
      옆 파일을 부르지 않아(fetch 없음) 메일 첨부·공유 페이지 모두 이 파일 하나로 동작한다. 틀(showcase/showcase.html)에는 글꼴·버전·앱 문서 자리표시자만 있다. */
// 핵심 코드(core.js)는 줄바꿈이 CRLF 다. 브라우저는 HTML 을 읽을 때 CRLF 를 LF 로 바꾸므로(입력 전처리) 여기서 먼저 같게 바꿔 두면 동작은 같고, 덩어리를 되돌린 글과 해시가 정확히 맞는다.
const showcaseApp = (await appDoc('showcase')).replace(/\r\n?/g, '\n');
if (showcaseApp.includes('<@@')) throw new Error('showcase: 앱 문서에 덩어리 안 표시(<@@)가 이미 있어 원문 그대로 되살릴 수 없습니다');
// 텍스트 덩어리 안에서 HTML 이 끊기지 않게 </script 와 <!-- 를 <@@ 로 가려 두고, 실행할 때 <@@ → < 로 되돌린다(되돌린 글이 원문과 같음은 sha256 으로 시험한다).
const showcaseEsc = showcaseApp.replace(/<(\/script)/gi, '<@@$1').replace(/<!--/g, '<@@!--');
const showcaseSha = createHash('sha256').update(showcaseApp).digest('hex');
// 틀 쪽 글꼴: 본문 400 · 굵게 700 · 로고 글씨 Gaegu 만(중간 600 은 틀에서 쓰지 않는다)
const showcaseFontCss = FONTS.filter(([family, weight]) => family === 'Gaegu' || weight !== 600).map(([family, weight, file]) => {
  const b64 = readFileSync(path.join(ROOT, 'fonts', file)).toString('base64');
  return `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
}).join('\n');
const showcaseBody = read(ROOT, 'showcase', 'showcase.html')
  .replace('{{FONT_CSS}}', () => showcaseFontCss)
  .replace(/\{\{VERSION\}\}/g, VERSION)
  .replace('{{APP_ATTR}}', ` data-sha256="${showcaseSha}"`)
  .replace('{{APP_SRC}}', () => showcaseEsc);
if (/\{\{[A-Z_]+\}\}/.test(showcaseBody.replace(showcaseEsc, ''))) throw new Error('showcase: 틀의 자리표시자가 남아 있습니다');
const showcaseStandalone = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${ROBOTS}
<title>MedTerm-KR · 웹앱과 모바일 앱</title>
${NOTICE}
<style>html{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}</style>
</head>
<body>
${showcaseBody}
</body>
</html>
`;
writeFileSync(path.join(DIST, 'MedTerm-KR_showcase.html'), showcaseStandalone);
// 공유 페이지(Artifact) 조각: 제목은 고정("MedTerm-KR"), 바깥틀이 html 위아래에 안전 여백을 주므로 위 style 은 넣지 않는다. 한 페이지는 16 MB 이하여야 한다.
const showcaseArtifact = `<title>MedTerm-KR</title>
<meta name="claude:viewport-fit-sides" content="cover">
${NOTICE}
${showcaseBody}
`;
if (Buffer.byteLength(showcaseArtifact) > 15.5 * 1024 * 1024) throw new Error('showcase_artifact.html 이 15.5 MB 를 넘습니다(공유 페이지 한도 16 MB)');
writeFileSync(path.join(DIST, 'showcase_artifact.html'), showcaseArtifact);

/* 5) 설치형 웹앱(PWA) → dist/pwa/
      이 폴더 전체를 HTTPS 정적 호스팅(GitHub Pages·Netlify 등)에 올리면 휴대폰·PC 에 앱처럼 설치된다. 주소는 모두 상대 경로라 하위 폴더에 올려도 된다.
      내용: 화면(서버 프록시 입력 포함) + 설치 정보(manifest) + 오프라인 보관(service worker) + 아이콘.
      화면 코드와 자료는 독립 실행 빌드와 같은 것을 나누어 담는다(tests/pwa.cjs 가 이를 확인한다). 한 파일(12 MB)로 보내면 느린 휴대폰에서 처음 여는 데 오래 걸려서다:
        index.html              모양(CSS) + 먼저 보이는 첫 화면(pwa/shell.html) + 작은 자료(약사법·검수)
        assets/app.<해시>.js     검색에 필요한 자료(핵심·확장)와 화면 코드
        assets/new·product.<해시>.json   최신·임상, 국내 제품: 그 화면을 열거나 검색할 때 받는다(src/lib/mt.js loadBig)
        assets/*.woff2          글꼴: 글이 먼저 보이고 글꼴은 뒤에 바뀐다
      오프라인: 서비스 워커가 화면이 뜬 뒤 위 파일을 모두 보관하므로 한 번 연 뒤에는 인터넷 없이도 모든 메뉴가 열린다. */
const PWA = path.join(DIST, 'pwa');
const ICON_SRC = path.join(ROOT, 'pwa', 'icons');
const iconFiles = readdirSync(ICON_SRC).sort();
mkdirSync(path.join(PWA, 'icons'), { recursive: true });
for (const f of iconFiles) copyFileSync(path.join(ICON_SRC, f), path.join(PWA, 'icons', f));

const manifest = {
  id: 'medterm-kr', // 같은 주소(origin)에 다른 웹앱이 함께 있어도 서로 다른 앱으로 구분되게 한다.
  name: 'MedTerm-KR · 약무용어 사전',
  short_name: 'MedTerm-KR',
  description: '약무용어 사전(성분→제형·함량→제품)과 LLM 답변 검증. 정보 제공용이며 진단·처방 판단용이 아닙니다. LLM 질의 기능은 리서치용입니다.',
  lang: 'ko',
  dir: 'ltr',
  start_url: './',
  scope: './',
  display: 'standalone',
  orientation: 'any',
  background_color: t.color.bg.light,
  theme_color: t.color.surface.light,
  categories: ['medical', 'education', 'reference'],
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
const pwaHead = [
  '<link rel="manifest" href="manifest.webmanifest">',
  `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${t.color.surface.light}">`,
  `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${t.color.surface.dark}">`,
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="MedTerm-KR">',
  '<link rel="icon" type="image/png" sizes="192x192" href="icons/icon-192.png">',
  '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">',
].join('\n');
// 내용이 바뀌면 이름이 바뀌는 파일들. 지난 빌드의 것이 남지 않게 폴더를 비우고 다시 쓴다.
const ASSET_DIR = path.join(PWA, 'assets');
rmSync(ASSET_DIR, { recursive: true, force: true });
mkdirSync(ASSET_DIR, { recursive: true });
const assets = [];
const asset = (name, ext, body) => {
  const f = `assets/${name}.${createHash('sha256').update(body).digest('hex').slice(0, 10)}.${ext}`;
  writeFileSync(path.join(PWA, f), body); assets.push(f); return f;
};
// 자료 파일(window.X=…; 한두 개)을 읽어 { 이름: 값 } 으로 돌려준다.
const valuesOf = (f) => { const window = {}; runInNewContext(read(JS_DIR, f), { window }); return window; };
// 큰 자료 둘은 따로 받는다. 나머지(약사법·검수)는 작아서 문서 안에 그대로 둔다.
const REMOTE_KEY = { 'medterm-new-data.js': 'new', 'medterm-products-data.js': 'product' };
const remote = {}; const remoteFiles = [];
for (const f of NEW_JS.filter((x) => REMOTE_KEY[x])) {
  const parsed = Object.values(valuesOf(f))[0]; const json = JSON.stringify(parsed); const k = REMOTE_KEY[f]; const url = asset(k, 'json', json);
  remote[k] = { url, kb: Math.round(gzipSync(json).length / 1024), ...(k === 'new' ? { mp: !!(parsed.mp && Object.keys(parsed.mp).length) } : {}) };
  remoteFiles.push(url);
}
// 큰 객체 글은 JSON.parse 로 읽는 편이 브라우저가 코드로 해석하는 것보다 빠르다.
const dataVals = Object.assign({}, ...['medterm-data.js', ...EXT_JS].map(valuesOf));
const dataJs = Object.entries(dataVals).map(([v, x]) => `window.${v}=JSON.parse(${JSON.stringify(JSON.stringify(x))});`);
const smallLazy = NEW_JS.filter((x) => !REMOTE_KEY[x]);
const smallLoader = smallLazy.length ? lazyLoader.replace(/^<script>|<\/script>$/g, '').replace(/d\('MEDTERM_(NEW|PRODUCTS)','[^']*'\);/g, '') : '';
const appJs = [
  `window.MEDTERM_REMOTE=${JSON.stringify(remote)};`,
  ...dataJs, smallLoader,
  ...['bench.js', 'core.js', ...LAYERS_JS].map((f) => read(JS_DIR, f)),
  await bundle(true, 'web'),
  "if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });",
  // 글꼴(약 800 KB)은 화면이 뜬 뒤에 켠다. 먼저 받으면 느린 연결에서 화면 코드와 자리를 다퉈 검색이 늦게 열린다.
  "window.addEventListener('load', function () { var f = document.getElementById('fonts'); if (f) setTimeout(function () { f.media = 'all'; }, 0); });",
].filter(Boolean).join('\n;\n');
const appFile = asset('app', 'js', appJs);
const fontFiles = FONTS.map(([family, weight, file]) => [family, weight, asset(file.replace(/\.(subset|accent)?\.?woff2$/, ''), 'woff2', readFileSync(path.join(ROOT, 'fonts', file)))]);
const fontUrlCss = (base, list) => list.map(([family, weight, f]) => `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:swap;src:url(${base}${f}) format("woff2")}`).join('\n');
// 화면 코드가 도착하기 전에 먼저 보이는 첫 화면. 코드가 뜨면 같은 자리에 진짜 화면이 들어선다.
const core = dataVals.MEDTERM_DATA; const ext = dataVals.MEDTERM_EXT;
const nExtra = ext ? ext.entities.filter((e) => !e.core).length : 0;
const shell = read(ROOT, 'pwa', 'shell.html').replace(/<!--[\s\S]*?-->\n?/g, '')
  .replace('{{VERSION}}', VERSION + (EDITION === 'lite' ? ' · 공개 미리보기(초안)' : ''))
  .replace('{{COUNTS}}', `핵심 성분 ${core.meta.counts.VTM}개${nExtra ? `와 확장 수록 ${nExtra.toLocaleString('ko-KR')}개 성분(자동 수집 초안)을` : '를'} 담았습니다. <span class="whitespace-nowrap">자료 기준 ${core.meta.built_at}</span>`).trim();
if (/\{\{/.test(shell)) throw new Error('shell.html: 자리표시자가 남아 있습니다');
// 이 문서가 실행할 수 있는 코드는 같은 주소의 파일뿐이다(문서 안의 스크립트·남의 주소의 스크립트는 막힌다). 서버 프록시(질의)와 검수 제출은 https 와 내 컴퓨터 주소만.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'self'; form-action 'none'";
const pwaIndex = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${ROBOTS}
<title>MedTerm-KR · 약무용어 사전 · 답변 검증</title>
${pwaHead}
${NOTICE}
<style>html{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
${[tokensCss, xyflowCss, read(DIST, 'tw.css')].join('\n')}</style>
<style id="fonts" media="print">${fontUrlCss('', fontFiles)}</style>
<script defer src="${appFile}"></script>
</head>
<body>
<div id="root">${shell}</div>
${smallLazy.map(lazyTag).join('\n')}
</body>
</html>
`;
writeFileSync(path.join(PWA, 'index.html'), pwaIndex);
writeFileSync(path.join(PWA, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');
// 서비스 워커의 보관함 이름에 들어갈 버전: 화면·설치 정보·아이콘·자료 내용이 바뀌면 달라진다.
const hash = createHash('sha256').update(pwaIndex).update(JSON.stringify(manifest)).update(assets.join());
for (const f of iconFiles) hash.update(readFileSync(path.join(ICON_SRC, f)));
const swVersion = hash.digest('hex').slice(0, 10);
const swAssets = [appFile, ...assets.filter((f) => f !== appFile)].map((f) => `'${f}'`).join(', ');
writeFileSync(path.join(PWA, 'sw.js'), read(ROOT, 'pwa', 'sw.template.js').replace("'__VERSION__'", () => `'${swVersion}'`).replace("'__ASSETS__'", () => swAssets));

/* 6) 공개 주소의 첫 문서(dist/site_index.html): 나란히 보기와 같은 틀이 앱을 안에 담지 않고 옆의 app/ 폴더(= dist/pwa)를 연다. 글꼴도 그 폴더의 것을 쓴다. */
const siteBody = read(ROOT, 'showcase', 'showcase.html')
  .replace('{{FONT_CSS}}', '')
  .replace(/\{\{VERSION\}\}/g, VERSION).replace('{{APP_ATTR}}', ' data-url="app/"').replace('{{APP_SRC}}', '');
if (/\{\{[A-Z_]+\}\}/.test(siteBody)) throw new Error('site_index: 틀의 자리표시자가 남아 있습니다');
writeFileSync(path.join(DIST, 'site_index.html'), showcaseStandalone.replace(showcaseBody, () => siteBody).replace('<title>', '<meta name="referrer" content="strict-origin-when-cross-origin">\n<title>')
  // 틀의 글꼴은 안의 앱이 다 열린 뒤에 켠다(앱과 같은 파일이라 다시 받지 않는다).
  .replace('</head>', () => `<style id="fonts" media="print">${fontUrlCss('app/', fontFiles.filter(([family, weight]) => family === 'Gaegu' || weight !== 600))}</style>\n<script>window.addEventListener('load', function () { document.getElementById('fonts').media = 'all'; });</script>\n</head>`));
writeFileSync(path.join(PWA, '.nojekyll'), '');

const assetsKb = assets.map((f) => `${f} ${(readFileSync(path.join(PWA, f)).length / 1024).toFixed(0)} KB`).join(' · ');
console.log('pwa/assets:', assetsKb);
const kb = (f) => (readFileSync(path.join(DIST, f)).length / 1024).toFixed(0) + ' KB';
console.log('MedTerm-KR_react.html', kb('MedTerm-KR_react.html'), '· artifact.html', kb('artifact.html'), '· MedTerm-KR_app.html', kb('MedTerm-KR_app.html'), '· pwa/index.html', kb('pwa/index.html'), '· showcase.html', kb('MedTerm-KR_showcase.html'), '· 서비스 워커 버전', swVersion, '· css', (css.length / 1024).toFixed(0) + ' KB');
