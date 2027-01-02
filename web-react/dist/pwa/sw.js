/* MedTerm-KR 서비스 워커 — 오프라인에서도 화면과 사전이 열리도록 파일을 보관한다.
   아래 VERSION 의 자리표시자는 빌드(build.mjs)가 파일 내용의 해시로 바꿔 쓴다. 내용이 바뀌면 새 보관함이 만들어지고 옛 것은 지워진다.
   같은 주소(origin)의 GET 요청만 다룬다. 서버 프록시(LLM 호출)처럼 다른 주소로 가는 요청이나 POST 는 건드리지 않는다. */
const VERSION = '62a9dc93c6';
const CACHE = 'medterm-kr-' + VERSION;
const FILES = ['index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];
// 화면 코드·자료·글꼴. 이름에 내용의 해시가 들어 있어 내용이 바뀌면 이름도 바뀐다(빌드가 채운다). 첫 이름은 화면 코드(app)다.
const ASSETS = ['assets/app.a6b722c81e.js', 'assets/new.8e7b1d2f0d.json', 'assets/product.8ebb322ef8.json', 'assets/Pretendard-Regular.01dd73155f.woff2', 'assets/Pretendard-SemiBold.4247dc5e26.woff2', 'assets/Pretendard-Bold.78eb71c331.woff2', 'assets/Gaegu-Bold.9eff85ebcd.woff2'];

/** 새 판을 통째로 받는다. 이름이 같은 자료는 옛 보관함에 있으면 다시 내려받지 않고 옮긴다. */
async function fill() {
  const c = await caches.open(CACHE);
  // 화면 문서가 이 판의 것인지 확인한다(서버가 잠깐 옛 문서를 주면 코드와 짝이 맞지 않으므로 이번 설치를 멈추고 다음에 다시 한다).
  const index = await fetch('index.html', { cache: 'reload' });
  if (!index.ok || !(await index.clone().text()).includes(ASSETS[0])) throw new Error('index.html: 이 판의 문서가 아님');
  await c.put('index.html', index);
  await c.addAll(FILES.slice(1));
  await Promise.all(ASSETS.map(async (f) => { const old = await caches.match(f); if (old) await c.put(f, old); else await c.add(f); }));
}

self.addEventListener('install', (e) => {
  e.waitUntil(fill().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('medterm-kr-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // 화면(문서): 보관본을 바로 보여 준다. 문서와 코드는 한 판이어야 하므로 문서만 따로 바꾸지 않는다.
    // 새 판은 브라우저가 이 파일(sw.js)이 바뀐 것을 알고 위의 설치를 다시 할 때 한꺼번에 바뀐다(다음에 열 때 보임).
    e.respondWith(caches.open(CACHE).then((c) => c.match('index.html')).then((hit) => hit || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
