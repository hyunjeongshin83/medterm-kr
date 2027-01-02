// 데이터(medterm-data.js, medterm-ext-data.js, bench.js)와 계산 코드(core.js)는 클래식 스크립트로 먼저 읽혀 window 전역에 있다.
// 이 파일은 그 전역을 한 번만 꺼내 쓰는 자리다. 사전 내용·검증 규칙은 core.js가 단독으로 책임진다.
const Core = window.MedTermCore;

export const DATA = window.MEDTERM_DATA;
export const BENCH = window.MEDTERM_BENCH;
export const META = DATA.meta;
/** 확장 수록(공개 자료로 자동 수집한 초안). 없으면 null — 그러면 화면은 핵심 사전만으로 이전과 같이 동작한다. */
export const EXT = window.MEDTERM_EXT || null;
export const mt = new Core.MedTerm(DATA, window.MEDTERM_CLASSES, EXT);
export const XMETA = mt.extMeta; // EXT 의 meta(건수·등급 설명·출처). EXT 가 없으면 null
/**
 * 최신 승인·임상·화합물 연결(MEDTERM_NEW)·국내 제품(MEDTERM_PRODUCTS)·약사법 용어·기구(MEDTERM_LAW) 층(layers.js). 셋 다 없으면 null — 그러면 화면은 이전과 같이 동작한다.
 * 두 자료는 HTML 의 절반 이상이라 처음 쓰는 순간에야 읽는다(빌드가 "읽지 않는 JSON 덩어리"로 담고 window 전역은 게터다 → web-react/build.mjs).
 * 첫 화면에 필요한 것은 두 층이 있는지(탭 구성·출처 표기)뿐이라 게터를 호출하지 않고 속성 서술자로만 알아내고, 나머지는 쓰는 순간 한 번 만든다.
 * (자료를 읽는 곳이 하나뿐이라 호출하는 쪽 코드는 그대로다. 화면이 뜬 뒤 한가할 때 미리 읽어 두어 첫 검색·탭 열기가 읽느라 멈칫하지 않게 한다.)
 */
const LayersLib = window.MedTermLayers;
const hasData = (k) => { const d = Object.getOwnPropertyDescriptor(window, k); return !!d && (!!d.get || (d.value !== undefined && d.value !== null)); };
// 웹 주소로 여는 판(dist/pwa)은 큰 자료 둘을 화면과 함께 내려받지 않고, 쓰는 순간에 따로 받는다. 어디서 받을지는 빌드가 적어 둔다({ new: { url, kb, mp }, product: { url, kb } }).
// 한 파일짜리 판(독립 실행·안드로이드 앱·공유 페이지)에는 이 값이 없고, 자료가 이미 문서 안에 있으므로 늘 'ready' 다.
const REMOTE = window.MEDTERM_REMOTE || {};
const HAS_NEW = !!REMOTE.new || hasData('MEDTERM_NEW'), HAS_PROD = !!REMOTE.product || hasData('MEDTERM_PRODUCTS'), HAS_LAW = hasData('MEDTERM_LAW');
/** 약사 검수 자료가 담긴 판인가(자료를 읽지 않고 안다). 첫 화면의 참여 안내를 그릴지 정한다. */
export const HAS_REVIEW = hasData('MEDTERM_REVIEW');
/** 최신·임상 층에 MedlinePlus 링크가 있는가 — 자료를 읽지 않고(첫 화면에서도) 알 수 있도록 빌드가 덩어리 속성(data-has-mp)으로 적어 둔다. */
export const HAS_MPLUS = (() => { if (REMOTE.new) return !!REMOTE.new.mp; try { const e = document.getElementById('medterm-new-json'); return !!(e && e.hasAttribute('data-has-mp')); } catch (x) { return false; } })();
let realLayers = null;
const got = {}; // 따로 내려받은 큰 자료(new · product)
const real = () => { if (!realLayers) realLayers = new LayersLib.Layers(mt, got.new || window.MEDTERM_NEW || null, got.product || window.MEDTERM_PRODUCTS || null, window.MEDTERM_LAW || null); return realLayers; };
export const layers = LayersLib && (HAS_NEW || HAS_PROD || HAS_LAW)
  ? new Proxy({}, {
    get(_, k) {
      if (k === 'hasNew') return HAS_NEW;
      if (k === 'hasProducts') return HAS_PROD;
      if (k === 'hasLaw') return HAS_LAW;
      const L = real(); const v = L[k];
      return typeof v === 'function' ? v.bind(L) : v;
    },
  })
  : null;

/* ── 큰 자료(최신·임상 = new, 국내 제품 = product)를 쓰는 순간에 받기 ── */
const big = {}; // 키 → 'loading' | 'ready' | 'error' (없으면 아직 부르지 않음)
const subs = new Set();
const tell = () => subs.forEach((f) => f());
export const onBig = (f) => { subs.add(f); return () => subs.delete(f); };
/** 이 자료들의 상태: 모두 쓸 수 있으면 'ready', 하나라도 못 받았으면 'error', 그 밖에는 'loading'. */
export const bigStatus = (keys) => { const s = keys.map((k) => (REMOTE[k] ? big[k] || 'loading' : 'ready')); return s.includes('error') ? 'error' : s.includes('loading') ? 'loading' : 'ready'; };
/** 받을 크기(KB, 압축한 크기). 이미 있으면 0. */
export const bigKb = (keys) => keys.reduce((n, k) => n + (REMOTE[k] && big[k] !== 'ready' ? REMOTE[k].kb : 0), 0);
export function loadBig(keys) {
  for (const k of keys) {
    if (!REMOTE[k] || big[k] === 'loading' || big[k] === 'ready') continue;
    big[k] = 'loading'; tell();
    fetch(REMOTE[k].url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then((d) => {
      got[k] = d;
      if (realLayers) { if (k === 'new') realLayers._initNew(d); else realLayers._initProducts(d); }
      big[k] = 'ready';
    }).catch(() => { big[k] = 'error'; }).then(tell);
  }
}

if (layers && !REMOTE.new && !REMOTE.product) {
  const warm = () => { try { if (HAS_PROD) layers.searchProducts({ q: '', limit: 1 }); else if (HAS_NEW) layers.novelYears(); else layers.searchLaw({}); } catch (e) { /* 미리 읽기가 실패해도 쓸 때 다시 시도되므로 무시 */ } };
  // 첫 그림이 그려진 뒤(0.4초 쉬고) 한가할 때 실행한다.
  const later = (f) => setTimeout(() => (typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(f, { timeout: 3000 }) : f()), 400);
  window.addEventListener('load', () => later(warm));
}

/** 화면에 쓰는 이름: 한글 이름이 있으면 그것, 없으면 영문 이름(확장 수록의 일부는 한글 이름이 아직 없다). */
export const nameOf = (v) => (v ? v.label_ko || v.label_en || v.id : '');

/* 주소(#…)에는 영문·숫자·하이픈만 쓴다(공유 페이지의 주소 규칙): 성분 MT:VTM:7646 ↔ #v-7646.
   확장 수록 중 RxNorm 에 없는(심평원 전용) 성분 MT:KRI:ginkgo_biloba_leaf_ext ↔ #k-ginkgo-biloba-leaf-ext (밑줄은 하이픈으로).
   예전 형식(#MT:VTM:7646)으로 받은 링크도 그대로 읽는다. */
const VTM_PREFIX = 'MT:VTM:';
const KRI_PREFIX = 'MT:KRI:';
export const hashOf = (id) => (id.startsWith(VTM_PREFIX) ? 'v-' + id.slice(VTM_PREFIX.length) : id.startsWith(KRI_PREFIX) ? 'k-' + id.slice(KRI_PREFIX.length).replace(/_/g, '-') : id);

/** 주소 끝(#…)에서 성분 id를 읽는다(핵심 사전 또는 확장 수록). 사전에 없는 값이면 null. */
export function idFromHash() {
  try {
    const raw = decodeURIComponent(window.location.hash.slice(1));
    const short = /^v-(\d+)$/.exec(raw);
    const kri = /^k-([a-z0-9-]+)$/.exec(raw);
    const h = short ? VTM_PREFIX + short[1] : kri ? KRI_PREFIX + kri[1].replace(/-/g, '_') : raw;
    if (!h) return null;
    const v = mt.byId.get(h);
    if (v) return v.type === 'VTM' ? h : null;
    return mt.extById.has(h) ? h : null;
  } catch (e) {
    return null;
  }
}

/** file:// 이나 샌드박스에서 history.replaceState가 보안 오류를 내므로 location.replace를 쓴다(기록을 쌓지 않음).
    about:srcdoc 문서(웹앱+모바일 앱 나란히 보기 안의 화면)에서는 '#…' 가 바깥 문서의 주소로 풀려 그 화면 전체가 다시 열리므로 주소를 바꾸지 않는다. */
export function writeHash(id) {
  try {
    if (window.location.protocol === 'about:') return;
    window.location.replace('#' + hashOf(id));
  } catch (e) { /* 주소 갱신 실패는 무시 */ }
}

export const mq = (query) => !!(window.matchMedia && window.matchMedia(query).matches);
export const isNarrow = () => mq('(max-width: 1099px)');
export const isPhone = () => mq('(max-width: 699px)');
