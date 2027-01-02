// 약사 검수 참여(검수 2·3단계) — 화면 쪽 자료 읽기 · 이 기기에 판정 보관 · 확인서 내보내기·불러오기.
// 검수 항목과 현황은 빌드가 담은 window.MEDTERM_REVIEW(build/review_lib.py 가 계산)에서 읽는다. 이 파일은 현황을 계산하지 않는다:
// 약사가 이 화면에서 만든 확인서는 운영자가 약사 면허를 따로 확인해 병합 도구(tools/merge_pharmacist_reviews.py)로 합친 뒤 다음 빌드에서 현황에 나타난다.
// 곧, 앱 안에서 스스로 ‘검수 완료’를 만들 길이 없다. 네트워크 요청은 ‘바로 제출하기’를 약사가 누를 때 한 번뿐이고, 받을 곳(web-react/submit.json)을 정하지 않은 판에는 그 단추가 없다.
import { layers } from './mt.js';
import { APP_VERSION } from './version.js';

export const SCHEMA = 'medterm-kr-review/1'; //                         내보내는 파일 형식(build/review_lib.py 의 SCHEMA 와 같아야 함 — tests/review_ui.cjs 가 확인)
export const STORE_KEY = 'medterm-kr-review-v1';
export const MAX = { name: 40, org: 80, note: 300, other: 80, file: 1000000 }; // 파이썬 쪽 한도(40·80·300·80·1,000,000)보다 같거나 작게
export const VERDICTS = [['ok', '맞다'], ['diff', '다르다'], ['unsure', '모르겠다']];
export const REFS = [['health.kr', '약학정보원(health.kr)'], ['mfds', '식약처 의약품안전나라'], ['book', '약학정보 책'], ['law', '법제처 약사법 본문'], ['paper', '논문·지침'], ['other', '기타']];
const VSET = new Set(VERDICTS.map(([v]) => v));
const RSET = new Set(REFS.map(([k]) => k));
const ID_OK = /^[A-Z]-[A-Za-z0-9_-]{1,50}$/; //                       항목 id(N-161 · B-161-d2cc30 · L-2_1). 이 모양이 아닌 열쇠는 받지 않는다(__proto__ 같은 이름 방지).

/* ── 글자 정리: 파이썬 쪽 검사(제어 문자·보이지 않는 글자 거부)와 같은 글자를 공백으로 바꾸고, 글자 수는 코드 포인트로 센다 ── */
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
export const clean = (s, max) => Array.from(String(s == null ? '' : s).normalize('NFC').replace(BAD, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
const cut = (s, max) => Array.from(String(s == null ? '' : s)).slice(0, max).join(''); // 입력하는 중에는 공백을 건드리지 않고 길이만 자른다

/* ── 빌드가 담은 검수 항목·현황. 자료를 읽는 곳은 여기 하나이며 처음 쓰는 순간 한 번 읽는다(빌드가 읽지 않는 덩어리로 담고 window 전역은 게터다). ── */
let cache;
/** 담긴 자료의 모양을 확인한다. 하나라도 어긋나면 ‘검수 자료 없음’으로 보고(참여 화면을 그리지 않고 검수 상태는 예전 모양) 앱이 멈추지 않게 한다. */
function wellFormed(r) {
  if (!r || r.schema !== 1 || !r.scopes || typeof r.scopes !== 'object' || !r.items || typeof r.items !== 'object' || !r.status || typeof r.status !== 'object') return false;
  const ids = Object.keys(r.scopes);
  if (!ids.length) return false;
  return ids.every((id) => {
    const s = r.scopes[id]; const list = r.items[id];
    return /^[a-z]{1,12}$/.test(id) && s && typeof s === 'object' && typeof s.label === 'string' && Number.isFinite(s.n) && typeof s.hash === 'string'
      && Array.isArray(list) && list.every((it) => it && typeof it === 'object' && typeof it.id === 'string' && typeof it.h === 'string')
      && (!r.status[id] || (typeof r.status[id] === 'object' && (r.status[id].reviewers === undefined || (Array.isArray(r.status[id].reviewers) && r.status[id].reviewers.every((p) => p && typeof p === 'object')))));
  });
}
export function getReview() {
  if (cache === undefined) {
    try { const r = window.MEDTERM_REVIEW; cache = wellFormed(r) ? r : null; } catch (e) { cache = null; }
  }
  return cache;
}

/** 이 화면에서 약사가 검수할 수 있는 범위. 성분 한글명·상품명은 항상, 약사법 쉬운 풀이는 약무·제도 층이 이 화면에 있을 때만(없는 층의 항목을 판정하게 하지 않는다). */
export function availableScopes() {
  const R = getReview();
  if (!R) return [];
  return Object.keys(R.scopes).filter((s) => (s === 'law' ? !!(layers && layers.hasLaw) : true));
}

/* ── 이 기기(브라우저)에 보관: 입력한 판정이 사라지지 않게 한다. 저장소를 못 쓰면(개인정보 보호 모드·WebView 설정) 열려 있는 동안만 쓰는 대체 보관으로 돌아선다. ── */
const blank = () => ({ v: 1, rev: { name: '', org: '', pub: false, lic: false }, refs: [], ways: [], other: '', att: false, scope: '', ans: {} });
export const TEXTS = ['s', 'w', 'm', 'd']; // 항목마다 적는 글: 참고 자료 · 검토 방법 · 검토 의견 · 토의 답
const noteKept = (a) => Object.fromEntries(TEXTS.filter((k) => typeof a[k] === 'string' && a[k]).map((k) => [k, cut(a[k], MAX.note)]));
const codesKept = (v, c) => { const l = v === 'diff' && Array.isArray(c) ? [...new Set(c.filter((x) => typeof x === 'string' && /^[A-Z]\d$/.test(x)))].sort() : []; return l.length ? { c: l } : {}; };

/** 이 항목의 판정 기준 [[번호, 문장]…] (build/review_lib.py 의 CHECKS). 자료에 없으면 빈 목록. */
export function checksFor(R, scope, it) {
  const l = R && R.checks && R.checks[it ? it.k || scope : scope];
  return Array.isArray(l) ? l : [];
}

function sane(o) {
  const b = blank();
  if (!o || typeof o !== 'object') return b;
  const r = o.rev && typeof o.rev === 'object' ? o.rev : {};
  b.rev = { name: cut(r.name, MAX.name), org: cut(r.org, MAX.org), pub: r.pub === true, lic: r.lic === true };
  b.refs = Array.isArray(o.refs) ? o.refs.filter((k) => RSET.has(k)) : [];
  b.ways = Array.isArray(o.ways) ? o.ways.filter((k) => /^W\d$/.test(k)) : [];
  b.other = cut(o.other, MAX.other);
  b.scope = typeof o.scope === 'string' && /^[a-z]{1,12}$/.test(o.scope) ? o.scope : '';
  if (o.ans && typeof o.ans === 'object') {
    for (const [sid, m] of Object.entries(o.ans)) {
      if (!/^[a-z]{1,12}$/.test(sid) || !m || typeof m !== 'object') continue;
      const out = {};
      for (const [id, a] of Object.entries(m)) {
        if (ID_OK.test(id) && a && typeof a === 'object' && VSET.has(a.v) && typeof a.h === 'string' && a.h.length >= 1 && a.h.length <= 20) out[id] = { v: a.v, h: a.h, ...codesKept(a.v, a.c), ...noteKept(a) };
      }
      b.ans[sid] = out;
    }
  }
  return b; // att(확인서 동의)는 보관하지 않는다: 내보낼 때마다 새로 표시한다.
}
let mem = null;
export function loadStore() {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw && raw.length < 2000000) { const o = JSON.parse(raw); if (o && o.v === 1) return sane(o); }
  } catch (e) { /* 저장소를 못 쓰거나 내용이 깨졌으면 아래 */ }
  return mem ? sane(mem) : blank();
}
/** 저장했으면 true. 저장소를 못 쓰면 false(이 창이 열려 있는 동안만 남는다). */
export function saveStore(s) {
  mem = s;
  try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ ...s, att: false })); return true; } catch (e) { return false; }
}
export function clearStore() {
  mem = null;
  try { window.localStorage.removeItem(STORE_KEY); } catch (e) { /* 무시 */ }
  return blank();
}

/* ── 판정 세기: 지금 화면 자료의 항목과 내용이 같은(내용 표시 h 가 같은) 판정만 센다. 사전 내용이 바뀐 항목의 지난 판정은 ‘다시 확인 필요’다. ── */
export function liveAnswers(R, scope, ans) {
  const live = {};
  let stale = 0;
  for (const it of R.items[scope] || []) {
    const a = ans && Object.prototype.hasOwnProperty.call(ans, it.id) ? ans[it.id] : null;
    if (!a) continue;
    if (a.h === it.h && VSET.has(a.v)) live[it.id] = a; else stale++;
  }
  return { live, stale };
}
export function tally(items, live) {
  const t = { n: items.length, done: 0, ok: 0, diff: 0, unsure: 0 };
  for (const it of items) { const a = live[it.id]; if (a) { t.done++; t[a.v]++; } }
  return t;
}
/** 목록에서 afterId 다음의 아직 판정하지 않은 항목(끝까지 없으면 처음부터). 모두 판정했으면 null. */
export function nextTodo(items, live, afterId) {
  const i0 = Math.max(0, items.findIndex((it) => it.id === afterId) + 1);
  for (let k = 0; k < items.length; k++) { const it = items[(i0 + k) % items.length]; if (!live[it.id]) return it; }
  return null;
}

/* ── 확인서 내보내기 ── */
export const todayStr = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/** 내보내기 전에 빠진 것(비어 있으면 내보낼 수 있다). */
export function exportProblems(R, scope, st) {
  const p = [];
  const { live } = liveAnswers(R, scope, st.ans[scope]);
  if (!clean(st.rev.name, MAX.name)) p.push('검수자 이름을 적어 주세요.');
  if (!st.rev.lic) p.push('‘약사 면허를 가지고 있습니다’에 표시해 주세요.');
  if (!Object.keys(live).length) p.push('판정한 항목이 아직 없습니다.');
  if (st.refs.includes('other') && !clean(st.other, MAX.other)) p.push('‘기타’를 고르셨다면 참고한 자료의 이름을 적어 주세요.');
  if (st.att && !st.refs.length) p.push('참고한 자료를 하나 이상 골라 주세요.');
  if (st.att && waysOf(R).length && !(st.ways || []).length) p.push('검토 방법을 하나 이상 골라 주세요.');
  if (st.att) { // 확인서는 까닭까지 있어야 고칠 수 있다. 진행 상황 파일은 비어 있어도 내보낸다.
    const no = (f) => R.items[scope].filter((it) => live[it.id] && f(live[it.id], it)).map((it) => it.no);
    const say = (l, t) => { if (l.length) p.push(`${l.slice(0, 5).join('·')}번${l.length > 5 ? ` 외 ${l.length - 5}개` : ''}: ${t}`); };
    say(no((a, it) => a.v === 'diff' && checksFor(R, scope, it).length && !(a.c && a.c.length)), '‘다르다’는 어긋난 기준을 하나 이상 골라 주세요.');
    say(no((a) => a.v === 'diff' && !clean(a.s, MAX.note)), '‘다르다’는 참고한 자료를 적어 주세요.');
    say(no((a) => a.v === 'diff' && !clean(a.m, MAX.note)), '‘다르다’는 고칠 말과 까닭을 적어 주세요.');
    say(no((a) => a.v === 'unsure' && !clean(a.m, MAX.note)), '‘모르겠다’는 무엇을 더 확인해야 하는지 적어 주세요.');
    say(no((a, it) => (peerOf(R, scope, it.id) || {}).st === 'discuss' && !clean(a.d, MAX.note)), '토의 중인 항목은 다른 의견에 대한 답을 적어 주세요.');
  }
  return p;
}

/** 확인서(제출 파일) 객체. 항목마다 { v: 판정, h: 내용 표시, m?: 메모(다르다·모르겠다일 때) }. 면허번호·연락처는 담지 않는다. */
export function buildExport(R, scope, st) {
  const { live } = liveAnswers(R, scope, st.ans[scope]);
  const answers = {};
  for (const it of R.items[scope]) {
    const a = live[it.id];
    if (!a) continue;
    const o = { v: a.v, h: it.h };
    const known = checksFor(R, scope, it).map(([k]) => k);
    const c = a.v === 'diff' && a.c ? a.c.filter((k) => known.includes(k)) : [];
    if (c.length) o.c = c;
    TEXTS.forEach((k) => { const t = clean(a[k], MAX.note); if (t) o[k] = t; });
    answers[it.id] = o;
  }
  const refs = REFS.map(([k]) => k).filter((k) => st.refs.includes(k));
  return {
    schema: SCHEMA,
    scope,
    scope_hash: R.scopes[scope].hash,
    app: APP_VERSION,
    created: todayStr(),
    reviewer: { name: clean(st.rev.name, MAX.name), affiliation: clean(st.rev.org, MAX.org), public: !!st.rev.pub, license_claimed: !!st.rev.lic },
    refs,
    ways: waysOf(R).map(([k]) => k).filter((k) => (st.ways || []).includes(k)),
    refs_other: refs.includes('other') ? clean(st.other, MAX.other) : '',
    attested: !!st.att,
    answers,
  };
}
export const exportText = (obj) => JSON.stringify(obj, null, 1) + '\n';
export const exportFileName = (scope) => `medterm-kr-review-${scope}-${todayStr()}.json`;

/** 파일로 저장(브라우저가 내려받기를 막으면 조용히 안 될 수 있어, 화면은 ‘복사하기’와 글 상자도 함께 둔다). 시도했으면 true. */
export function saveAsFile(name, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* 무시 */ } }, 4000);
    return true;
  } catch (e) { return false; }
}
/** 클립보드에 복사. 권한이 없으면(file:// 주소·WebView 등) 글 상자가 그려진 뒤 그것을 선택해 복사 명령을 시도한다(getBox: 글 상자를 돌려주는 함수). 복사했으면 true. */
export async function copyText(text, getBox) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* 아래 방법으로 */ }
  try {
    await new Promise((r) => setTimeout(r, 60));
    const box = getBox && getBox();
    if (box) { box.focus(); box.select(); if (document.execCommand && document.execCommand('copy')) return true; }
  } catch (e) { /* 무시 */ }
  return false;
}

/* ── 공유로 보내기: 휴대폰의 공유 창(카카오톡·메일 등)으로 확인서 파일을 넘긴다. 어디로 보낼지는 약사가 고른다. ── */
const shareFile = (name, text) => new File([text], name.replace(/\.json$/, '.txt'), { type: 'text/plain' }); // 공유 창은 .json 을 받지 않는 곳이 많아 .txt 로 넘긴다(내용은 같고, 불러오기·병합 도구는 내용만 본다)
export function canShare() {
  try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [shareFile('a.json', '{}')] })); } catch (e) { return false; }
}
/** 'sent' 공유 창으로 넘김 · 'cancel' 약사가 닫음 · 'fail' 못 함 */
export async function shareOut(name, text) {
  try { await navigator.share({ files: [shareFile(name, text)], title: 'MedTerm-KR 약사 검수 확인서' }); return 'sent'; } catch (e) { return e && e.name === 'AbortError' ? 'cancel' : 'fail'; }
}

/* ── 바로 제출하기: 받을 곳이 정해진 판에서만. 참여 코드(면허를 확인한 약사에게 운영자가 드림)와 확인서를 한 번 보낸다. ── */
// eslint-disable-next-line no-undef
const SUBMIT = typeof __SUBMIT__ !== 'undefined' ? __SUBMIT__ : null;
export const submitOn = () => !!(SUBMIT && SUBMIT.url && SUBMIT.key);
const SUBMIT_ERR = { code: '참여 코드가 맞지 않습니다. MedIT에서 받은 코드를 다시 확인해 주세요.', limit: '오늘 보낼 수 있는 횟수를 넘었습니다. 내일 다시 보내 주세요.', format: '확인서 형식이 맞지 않아 받지 못했습니다. ‘파일로 저장’해서 보내 주세요.' };
export async function submitReview(code, obj) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(`${SUBMIT.url}/rest/v1/rpc/medterm_submit_review`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', apikey: SUBMIT.key }, body: JSON.stringify({ code: clean(code, 40), payload: obj }) });
    const j = await r.json().catch(() => null);
    if (r.ok && j && j.ok === true) return { ok: true, id: String(j.id || '') };
    return { ok: false, msg: SUBMIT_ERR[j && j.error] || '받는 곳에서 오류가 났습니다. 잠시 뒤 다시 누르거나 ‘파일로 저장’해서 보내 주세요.' };
  } catch (e) {
    return { ok: false, msg: '보내지 못했습니다. 인터넷 연결을 확인하거나 ‘파일로 저장’해서 보내 주세요.' };
  } finally { clearTimeout(t); }
}

/* ── AI 1차 검토: 약사가 판정한 뒤에만 보여 줄 참고 의견(빌드가 지금 내용과 맞는 것만 담는다). 현황에는 세지 않는다. ── */
export function aiOpinion(R, scope, id) {
  const m = R && R.ai && R.ai.items && R.ai.items[scope];
  const a = m && Object.prototype.hasOwnProperty.call(m, id) ? m[id] : null;
  return a && VSET.has(a.v) && typeof a.why === 'string' ? a : null;
}

/* ── 심사 기록(빌드가 계산해 담음): 항목의 상태 · 지난 의견 · 고친 답 · 토의 결론. 검토 약사는 ‘가·나·다’로만 나온다. ── */
export const waysOf = (R) => (R && Array.isArray(R.ways) ? R.ways : []);
export function peerOf(R, scope, id) {
  const m = R && R.peer && R.peer[scope];
  return m && Object.prototype.hasOwnProperty.call(m, id) ? m[id] : null;
}
export const STATE = { wait: '심사 대기', ing: '심사 중', revise: '수정 권장', discuss: '토의', fixed: '확정' };
/** 약사가 지금 봐 줘야 하는 항목인가(토의 중이거나 고친 뒤 다시 심사 중). */
export const needsAgain = (p) => !!p && (p.st === 'discuss' || (!!p.re && (p.st === 'wait' || p.st === 'ing')));

/* ── 대화형 토의: 받을 곳이 있고 토의를 켠 판에서만. 글은 서버에 두고, AI 사회자는 서버가 부른다(이 화면에는 AI 키가 없다). ── */
export const talkOn = () => submitOn() && SUBMIT.talk === true;
const TALK_ERR = {
  code: '참여 코드가 맞지 않습니다.', none: '이 항목의 토의방이 아직 열리지 않았습니다. 아래 ‘토의 답’에 적어 확인서로 내셔도 됩니다.', closed: '마친 토의입니다. 새 글은 쓸 수 없습니다.',
  limit: '오늘 쓸 수 있는 횟수를 넘었습니다. ‘토의 답’에 적어 확인서로 내 주세요.', length: '글은 1자에서 1,000자까지 쓸 수 있습니다.',
};
const AI_ERR = { off: 'AI 사회자가 아직 켜지지 않았습니다.', busy: 'AI 사회자가 이미 답을 쓰고 있습니다. 잠시 뒤 새로 고침을 눌러 주세요.', limit: 'AI 사회자를 오늘 부를 수 있는 횟수를 다 썼습니다.', wait: '새 글이 올라오면 AI 사회자가 이어 갑니다.' };
/** AI 사회자가 답하지 못할 때 대신 보여 주는 정해 둔 질문. 토의는 사람끼리 이어 간다. */
export const TALK_BACKUP = ['어긋난다고 보신 기준은 몇 번이고, 근거가 되는 문장은 어디에 있습니까?', '다른 의견 가운데 동의하시는 부분은 무엇입니까?', '어떻게 고치면 기준이 모두 맞다고 보시겠습니까?'];
async function post(path, body, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(`${SUBMIT.url}${path}`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', apikey: SUBMIT.key }, body: JSON.stringify(body) });
    return (await r.json().catch(() => null)) || {};
  } catch (e) { return {}; } finally { clearTimeout(t); }
}
const talkRef = (code, it) => ({ p_code: clean(code, 40), p_item: it.id, p_h: it.h });
export async function talkRead(code, it) {
  const j = await post('/rest/v1/rpc/medterm_talk', talkRef(code, it), 20000);
  return j.ok === true && Array.isArray(j.msgs) ? j : { err: TALK_ERR[j.error] || '토의를 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.' };
}
export async function talkSay(code, it, text) {
  const j = await post('/rest/v1/rpc/medterm_talk_say', { ...talkRef(code, it), p_body: clean(text, 1000) }, 20000);
  return j.ok === true ? { ok: true } : { err: TALK_ERR[j.error] || '글을 올리지 못했습니다. 쓰신 글은 그대로 있으니 잠시 뒤 다시 눌러 주세요.' };
}
export async function talkAi(code, it) {
  const r = talkRef(code, it);
  const j = await post('/functions/v1/medterm-talk', { code: r.p_code, item: r.p_item, h: r.p_h }, 90000);
  return j.ok === true ? { ok: true } : { quiet: j.error === 'wait', err: AI_ERR[j.error] || 'AI 사회자가 답하지 못했습니다.' };
}

/* ── 불러오기: 이 앱이 내보낸 확인서(진행 상황) 글을 읽어 판정을 합친다. 확인서 동의(attested)는 가져오지 않는다(내보낼 때마다 다시 표시). ── */
export function parseImport(text, R, avail) {
  if (typeof text !== 'string' || !text.trim()) return { err: '붙여 넣은 글이 없습니다.' };
  if (text.length > MAX.file) return { err: '글이 너무 깁니다.' };
  let o;
  try { o = JSON.parse(text.replace(/^\ufeff/, '')); } catch (e) { return { err: '글을 읽지 못했습니다. 파일의 내용을 처음부터 끝까지 그대로 붙여 넣었는지 확인해 주세요.' }; }
  if (!o || typeof o !== 'object' || o.schema !== SCHEMA) return { err: '이 앱에서 내보낸 확인서(진행 상황) 파일이 아닙니다.' };
  if (!avail.includes(o.scope)) return { err: '이 화면에 없는 검수 범위입니다(다른 판의 앱에서 만든 파일일 수 있습니다).' };
  if (!o.answers || typeof o.answers !== 'object') return { err: '판정이 들어 있지 않은 파일입니다.' };
  const cur = new Map(R.items[o.scope].map((it) => [it.id, it]));
  const answers = {};
  let stale = 0; let unknown = 0;
  for (const [id, a] of Object.entries(o.answers)) {
    if (!ID_OK.test(id) || !cur.has(id)) { unknown++; continue; }
    if (!a || typeof a !== 'object' || !VSET.has(a.v)) { unknown++; continue; }
    if (a.h !== cur.get(id).h) { stale++; continue; }
    const known = checksFor(R, o.scope, cur.get(id)).map(([k]) => k);
    answers[id] = { v: a.v, h: a.h, ...codesKept(a.v, (Array.isArray(a.c) ? a.c : []).filter((k) => known.includes(k))), ...noteKept(a) };
  }
  const rv = o.reviewer && typeof o.reviewer === 'object' ? o.reviewer : {};
  return {
    scope: o.scope, answers, stale, unknown, count: Object.keys(answers).length,
    rev: { name: cut(rv.name, MAX.name), org: cut(rv.affiliation, MAX.org), pub: rv.public === true, lic: rv.license_claimed === true },
    refs: Array.isArray(o.refs) ? o.refs.filter((k) => RSET.has(k)) : [], ways: Array.isArray(o.ways) ? o.ways.filter((k) => waysOf(R).some(([w]) => w === k)) : [], other: cut(o.refs_other, MAX.other),
  };
}

/* ── ‘검수 상태’ 표시용 요약(빌드가 계산해 담은 현황을 이 화면에 있는 범위만 모아 보여 준다) ── */
export function reviewSummary() {
  const R = getReview();
  if (!R) return null;
  const rows = availableScopes().map((id) => ({
    id, label: R.scopes[id].label,
    n: R.scopes[id].n, answered: 0, confirmed: 0, issue: 0, unsure: 0, need_recheck: 0, attested_confirmed: 0, stage2: false, stage3: false, reviewers: [],
    ...(R.status[id] || {}),
  }));
  if (!rows.length) return null;
  const pub = new Map(); const hid = new Set();
  rows.forEach((r) => (r.reviewers || []).forEach((p) => { if (p.name) pub.set(p.pid, p); else hid.add(p.pid); }));
  return {
    rows, need: R.need || 1, asof: R.asof || null, people: [...pub.values()], hidden: hid.size,
    any2: rows.some((r) => r.answered > 0), all2: rows.every((r) => r.stage2),
    any3: rows.some((r) => r.attested_confirmed > 0), all3: rows.every((r) => r.stage3),
  };
}
