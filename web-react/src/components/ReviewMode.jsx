import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { layers } from '../lib/mt.js';
import { scrollToCard } from '../lib/scroll.js';
import {
  MAX, REFS, STATE, TALK_BACKUP, VERDICTS, aiOpinion, availableScopes, buildExport, canShare, checksFor, clearStore, copyText, exportFileName, exportProblems, exportText, getReview, liveAnswers, loadStore, needsAgain, nextTodo, parseImport, peerOf, saveAsFile, saveStore, shareOut, submitOn, submitReview, talkAi, talkOn, talkRead, talkSay, tally, waysOf,
} from '../lib/review.js';
import { Badge, Btn, Card, INPUT_CLS, cx } from './ui.jsx';
import { nf } from './ExtParts.jsx';

/* 약사 검수 참여: 약사 면허가 있는 분이 성분 한글명·상품명(60)과 약사법 쉬운 풀이(53)를 항목마다 ‘맞다·다르다·모르겠다’로 표시하고,
   ‘확인서’ 파일을 내보내 운영자에게 보낸다. 운영자가 약사 면허를 따로 확인해 합친 뒤 다음 판의 ‘검수 상태’에 반영된다.
   약사가 ‘바로 제출하기’를 누를 때 말고는 서버로 아무것도 보내지 않으며(받을 곳을 정하지 않은 판에는 그 단추도 없다), 스스로 ‘검수 완료’를 표시하지 않는다(현황 계산은 빌드가 한다 → build/review_lib.py). 입력은 이 기기의 브라우저에만 저장한다. */

function Pill({ on, children, ...rest }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cx('inline-flex min-h-11 items-center gap-1.5 rounded-pill border px-3.5 py-1 text-small font-semibold', on ? 'border-pri-fill bg-pri-fill text-on-pri' : 'border-line bg-surface text-ink hover:border-pri')}
      {...rest}
    >
      {children}
    </button>
  );
}

function Check({ id, checked, onChange, children, hint }) {
  return (
    <div className="mt-1">
      <label htmlFor={id} className="flex min-h-11 items-start gap-2.5 py-1.5 text-base text-ink">
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none" />
        <span className="min-w-0">{children}</span>
      </label>
      {hint && <p className="-mt-1 pl-[1.875rem] text-small text-mut">{hint}</p>}
    </div>
  );
}

const Step = ({ n, children }) => <h4 className="mb-1.5 mt-5 text-body-bold">{n}. {children}</h4>;

const NAME_Q = { ing: '이 한글 성분명이 맞습니까?', brand: '이 상품명이 이 성분의 국내 상품명으로 맞습니까?' };
const QUESTION = (scope, it) => (scope === 'law' ? '원문과 비교해 이 쉬운 풀이가 맞습니까?' : NAME_Q[it.k]);

function ItemBody({ it, scope }) {
  if (scope === 'law') {
    const stt = layers && layers.hasLaw ? layers.lawStatus({ st: it.st, eff: it.eff }) : null;
    return (
      <>
        <p className="text-body"><b>{it.t}</b> <span className="text-small text-mut">· 약사법 {it.a} · {it.g}</span></p>
        {stt && it.st !== 'cur' && <p className="mt-0.5"><Badge tone={stt.tone}>{stt.label}</Badge></p>}
        <p className="mt-1 text-body"><span className="text-small-bold text-mut">쉬운 풀이(초안)</span><br />{it.pl}</p>
        <details className="mt-0.5">
          <summary className="min-h-11 cursor-pointer py-2 text-small font-semibold text-pri">법령 원문 발췌</summary>
          <div className="pb-1">
            {it.ex
              ? <blockquote lang="ko" className="rounded-lg border-l-4 border-pri bg-bg px-3 py-2 text-small leading-relaxed text-ink">{it.ex}</blockquote>
              : <p className="text-small text-mut">이 항목은 원문 발췌를 따로 싣지 않았습니다. 조문을 직접 확인해 주세요.</p>}
            {it.exn && (
              <>
                <p className="mt-2 text-small-bold text-mut">시행 예정·개정 예정판</p>
                <blockquote lang="ko" className="mt-1 rounded-lg border-l-4 border-pri bg-bg px-3 py-2 text-small leading-relaxed text-ink">{it.exn}</blockquote>
              </>
            )}
            <p className="mt-1.5 text-caption text-mut">법제처 약사법 현행본에서 옮긴 짧은 발췌입니다. ‘…’는 중간 생략이니 조문 전체를 열어 비교해 주세요.</p>
          </div>
        </details>
      </>
    );
  }
  return it.k === 'ing' ? (
    <>
      <p className="text-body"><span className="text-mut">성분</span> <b lang="en">{it.en}</b> <span aria-hidden="true">→</span><span className="sr-only"> 의 한글 이름 </span> <b>{it.ko}</b></p>
      {it.alt && it.alt.length > 0 && <p className="text-small text-mut">다른 표기: {it.alt.join(', ')}</p>}
    </>
  ) : (
    <p className="text-body"><span className="text-mut">국내 상품명</span> <b>{it.b}</b> <span className="text-mut">— 성분 {it.ko}(<span lang="en">{it.en}</span>)</span></p>
  );
}

const V_LABEL = Object.fromEntries(VERDICTS);
const ST_TONE = { revise: 'draft', discuss: 'draft', fixed: 'ok' };
const OPEN_BOX = 'rounded-lg border border-line bg-bg px-3 py-2 text-small text-ink';

/** 의견 한 칸: AI 1차 의견이나 다른 검토 약사의 의견. */
function Opinion({ who, v, mine, children, ...rest }) {
  return (
    <div className={OPEN_BOX} {...rest}>
      <p><b>{who}: {V_LABEL[v]}</b>{mine && v !== mine && <span className="font-semibold text-warn"> · 약사님 판정과 다릅니다</span>}</p>
      {children}
    </div>
  );
}

function PeerOpinion({ o, mine }) {
  const rows = [['어긋난 기준', (o.c || []).join(', ')], ['참고 자료', o.s], ['검토 방법', o.w], ['의견', o.m], ['토의 답', o.d]].filter(([, t]) => t);
  return (
    <Opinion who={`검토 약사 ${o.by}${o.old ? ' (앞선 판정)' : ''}`} v={o.v} mine={o.old ? '' : mine} data-review-peer={o.by}>
      {rows.map(([k, t]) => <p key={k} className="mt-0.5 break-words"><span className="text-mut">{k}</span> {t}</p>)}
    </Opinion>
  );
}

/** 대화형 토의. AI 사회자는 묻고 정리만 하며, 답하지 못하면 정해 둔 질문으로 이어 간다. */
function Talk({ it, code, setCode, canUse, onUse }) {
  const [room, setRoom] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [backup, setBackup] = useState('');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = useCallback(async () => {
    const r = await talkRead(code, it);
    if (!live.current) return false;
    if (r.err) { setMsg(r.err); return false; }
    setRoom(r); return true;
  }, [code, it]);
  const inRoom = !!room;
  useEffect(() => {
    if (!inRoom) return undefined;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 20000);
    return () => clearInterval(t);
  }, [inRoom, load]);

  const askAi = async () => {
    setBusy('ai');
    const a = await talkAi(code, it);
    if (!live.current) return;
    if (a.ok) setBackup('');
    else { setMsg(a.quiet ? a.err : `${a.err} 토의는 계속하실 수 있습니다.`); if (!a.quiet) setBackup((b) => TALK_BACKUP[(TALK_BACKUP.indexOf(b) + 1) % TALK_BACKUP.length]); }
    await load();
    if (live.current) setBusy('');
  };
  const enter = async () => {
    if (!code.trim()) { setMsg('MedIT에서 받은 참여 코드를 적어 주세요.'); return; }
    setBusy('load'); setMsg('');
    await load();
    if (live.current) setBusy('');
  };
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy('say'); setMsg('');
    const r = await talkSay(code, it, text);
    if (!live.current) return;
    if (r.err) { setMsg(r.err); setBusy(''); return; }
    setText('');
    await load();
    if (live.current) await askAi();
  };
  const last = room && [...room.msgs].reverse().find((m) => m.ai);
  return (
    <div data-review-talk="" className="mt-2 rounded-xl border border-line bg-surface p-3">
      <p className="text-base font-semibold text-ink">함께 토의하기</p>
      <p className="mt-0.5 text-small text-mut">글은 이름 없이 이 항목의 검토 약사에게 보입니다. AI 사회자가 묻고 정리하도록 글이 Anthropic의 AI에도 보내집니다. 이름이나 환자 정보는 적지 말아 주세요. 판정은 약사님이 하십니다.</p>
      {!room ? (
        <div className="mt-2">
          <label htmlFor={`rv-${it.id}-tc`} className="block text-small-bold text-ink">참여 코드</label>
          <input id={`rv-${it.id}-tc`} type="text" autoComplete="off" spellCheck={false} maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} className={cx(INPUT_CLS, 'mt-1')} />
          <div className="mt-2"><Btn variant="secondary" onClick={enter} disabled={!!busy}>{busy ? '들어가는 중…' : '토의 들어가기'}</Btn></div>
        </div>
      ) : (
        <>
          <ol role="log" aria-label="토의 글" className="mt-2 grid gap-2">
            {room.msgs.length === 0 && <li className="text-small text-mut">아직 글이 없습니다. 첫 글을 쓰시거나 AI 사회자에게 시작을 맡겨 주세요.</li>}
            {room.msgs.map((m) => (
              <li key={m.id} data-talk-msg={m.ai ? 'ai' : 'say'} className={cx('rounded-lg border px-3 py-2 text-small text-ink', m.ai ? 'border-pri bg-pri-soft' : 'border-line bg-bg')}>
                <b>{m.ai ? 'AI 사회자 (참고)' : m.me ? '나' : `약사 ${m.by}`}</b>
                <p className="whitespace-pre-wrap break-words">{m.ai ? m.ai.say : m.text}</p>
              </li>
            ))}
            {busy === 'ai' && <li className="text-small text-mut">AI 사회자가 답을 쓰고 있습니다…</li>}
            {backup && busy !== 'ai' && <li data-talk-backup="" className={OPEN_BOX}><b>정해 둔 질문</b><p>{backup}</p></li>}
          </ol>
          {last && last.ai.issues.length > 0 && (
            <div data-talk-issues="" className={cx(OPEN_BOX, 'mt-2')}>
              <p><b>지금까지의 쟁점</b> <span className="text-mut">(AI 정리, 참고)</span></p>
              <ul className="list-disc pl-5">{last.ai.issues.map((q) => <li key={q.point} className="my-0.5"><b>{q.point}</b>{q.views.length > 0 && `: ${q.views.join(' / ')}`}</li>)}</ul>
            </div>
          )}
          {last && last.ai.draft && (
            <div data-talk-draft="" className={cx(OPEN_BOX, 'mt-2')}>
              <p><b>합의 문구 초안</b> <span className="text-mut">(AI가 쓴 초안, 참고)</span></p>
              <p className="whitespace-pre-wrap break-words">{last.ai.draft}</p>
              <div className="mt-1.5"><Btn variant="secondary" onClick={() => { if (!canUse) { setMsg('아래에서 판정을 먼저 고르신 뒤 다시 눌러 주세요.'); return; } onUse(last.ai.draft); setMsg('아래 ‘토의 답’에 넣었습니다. 읽고 고쳐 주세요. 판정을 바꾸실 때는 아래에서 다시 고르시면 됩니다.'); }}>토의 답에 넣기</Btn></div>
            </div>
          )}
          {room.closed
            ? <p className="mt-2 text-small text-mut">마친 토의입니다.</p>
            : (
              <div className="mt-2">
                <label htmlFor={`rv-${it.id}-tt`} className="block text-small-bold text-ink">내 글 <span className="font-normal text-mut">(1,000자까지)</span></label>
                <textarea id={`rv-${it.id}-tt`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} className={cx(INPUT_CLS, 'mt-1')} />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Btn onClick={send} disabled={!!busy}>{busy === 'say' ? '올리는 중…' : '글 올리기'}</Btn>
                  <Btn variant="secondary" onClick={() => { setMsg(''); askAi(); }} disabled={!!busy}>AI 사회자에게 맡기기</Btn>
                  <Btn variant="quiet" onClick={() => { setMsg(''); load(); }} disabled={!!busy}>새로 고침</Btn>
                </div>
              </div>
            )}
        </>
      )}
      <p role="status" aria-live="polite" data-talk-note="" className={cx('text-small text-ink', msg && 'mt-2')}>{msg}</p>
    </div>
  );
}

function Field({ id, label, value, onChange, rows = 2 }) {
  return (
    <div className="mt-2">
      <label htmlFor={id} className="block text-small text-mut">{label}</label>
      <textarea id={id} rows={rows} maxLength={MAX.note} value={value || ''} onChange={(e) => onChange(e.target.value)} className={cx(INPUT_CLS, 'mt-1')} />
    </div>
  );
}

const ItemCard = memo(function ItemCard({ it, scope, a, ai, peer, checks, code, setCode, onVerdict, onNote, onCode }) {
  const v = a ? a.v : '';
  const again = needsAgain(peer); // 토의·재심은 앞선 의견을 보고 판정하는 단계라 판정 전에도 의견을 보여 준다. 초심은 먼저 판정한 뒤에만 보인다.
  const ops = (peer && peer.op) || [];
  const showOps = (v || again) && (ai || ops.length > 0);
  const set = (k) => (t) => onNote(it, k, t);
  const fields = (
    <>
      <Field id={`rv-${it.id}-s`} label={`참고한 자료: 조문·허가사항·논문 제목이나 DOI (${v === 'diff' ? '확인서에 필수' : '선택'})`} value={a && a.s} onChange={set('s')} rows={1} />
      <Field id={`rv-${it.id}-w`} label="검토 방법: 이 항목을 어떻게 확인했는지 (선택)" value={a && a.w} onChange={set('w')} rows={1} />
      <Field id={`rv-${it.id}-m`} label={`${v === 'diff' ? '검토 의견: 고칠 말과 까닭 (확인서에 필수' : v === 'unsure' ? '검토 의견: 무엇을 더 확인해야 하나요? (확인서에 필수' : '검토 의견 (선택'} · ${MAX.note}자까지 · 요지만)`} value={a && a.m} onChange={set('m')} />
    </>
  );
  return (
    <li id={`rv-${it.id}`} data-review-item={it.id} data-verdict={v} data-state={peer ? peer.st : 'wait'} className="rounded-xl border border-line bg-surface p-3 shadow-card">
      <fieldset className="min-w-0">
        <legend className="mb-1 text-small-bold text-mut">{it.no}번 · {QUESTION(scope, it)}</legend>
        {peer && (
          <p className="mb-1 flex flex-wrap items-center gap-1.5 text-small text-mut" data-review-state="">
            <Badge tone={ST_TONE[peer.st]}>{peer.re && !peer.re.same && peer.st !== 'fixed' && peer.st !== 'discuss' ? `재심 (${peer.round}차)` : STATE[peer.st]}</Badge>
            {again || v || peer.st === 'fixed' ? `맞다 ${peer.ok} · 다르다 ${peer.diff} · 모르겠다 ${peer.unsure}` : ''}
          </p>
        )}
        <ItemBody it={it} scope={scope} />
        {peer && peer.re && (
          <div data-review-reply="" className={cx(OPEN_BOX, 'mt-2')}>
            <p><b>{peer.re.same ? '고치지 않은 까닭' : '의견을 받아 고친 내용'}</b> <span className="text-mut">({peer.re.date})</span></p>
            <p className="break-words">{peer.re.text}</p>
            {peer.re.before && <p className="mt-1 break-words text-mut">고치기 전: {peer.re.before}</p>}
          </div>
        )}
        {peer && peer.dec && <p data-review-decision="" className={cx(OPEN_BOX, 'mt-2')}><b>토의 후 {peer.dec.v === 'ok' ? '확정' : '수정 권장'}</b> <span className="text-mut">({peer.dec.date})</span><br />{peer.dec.why}</p>}
        {again && showOps && <Ops ai={ai} ops={ops} mine={v} />}
        {peer && peer.st === 'discuss' && talkOn() && <Talk it={it} code={code} setCode={setCode} canUse={!!v} onUse={(t) => onNote(it, 'd', t)} />}
        <div className="mt-2 flex flex-wrap gap-2">
          {VERDICTS.map(([k, label]) => (
            <label key={k} htmlFor={`rv-${it.id}-${k}`} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-line bg-bg px-3 text-base has-[:checked]:border-pri has-[:checked]:bg-pri-soft has-[:checked]:font-bold">
              <input id={`rv-${it.id}-${k}`} type="radio" name={`rv-${it.id}`} value={k} checked={v === k} onChange={() => onVerdict(it, k)} className="h-5 w-5 flex-none" />
              {label}
            </label>
          ))}
        </div>
        {v === 'diff' && checks.length > 0 && (
          <div role="group" aria-label="어긋난 기준" className="mt-2">
            <p className="text-small text-mut">어느 기준에 어긋나나요? (확인서에 필수 · 해당하는 것 모두)</p>
            {checks.map(([k, t]) => (
              <label key={k} htmlFor={`rv-${it.id}-c-${k}`} className="flex min-h-11 items-start gap-2.5 py-1.5 text-base text-ink">
                <input id={`rv-${it.id}-c-${k}`} type="checkbox" checked={!!(a.c && a.c.includes(k))} onChange={(e) => onCode(it, k, e.target.checked)} className="mt-0.5 h-5 w-5 flex-none" />
                <span className="min-w-0"><b>{k}</b> {t}</span>
              </label>
            ))}
          </div>
        )}
        {(v === 'diff' || v === 'unsure') && fields}
        {v === 'ok' && (
          <details className="mt-1">
            <summary className="min-h-11 cursor-pointer py-2 text-small font-semibold text-pri">참고 자료 · 검토 방법 · 의견 적기 (선택)</summary>
            {fields}
          </details>
        )}
        {peer && peer.st === 'discuss' && (v || (a && a.d)) && <Field id={`rv-${it.id}-d`} label="토의 답: 다른 의견의 근거를 보고 받아들이는 점과 아닌 점 (확인서에 필수)" value={a && a.d} onChange={set('d')} />}
        {!again && showOps && <Ops ai={ai} ops={ops} mine={v} />}
      </fieldset>
    </li>
  );
});

/** AI 1차 의견과 다른 검토 약사의 의견을 나란히. */
function Ops({ ai, ops, mine }) {
  return (
    <div data-review-ops="" className="mt-2 grid gap-2 sm:grid-cols-2">
      {ai && <Opinion who="AI 의견" v={ai.v} mine={mine} data-review-ai={ai.v}><p className="break-words">{ai.why}</p></Opinion>}
      {ops.map((o, i) => <PeerOpinion key={`${o.by}-${i}`} o={o} mine={mine} />)}
    </div>
  );
}

function Work({ R, scopes, onClose }) {
  const [st, setSt] = useState(loadStore);
  const stRef = useRef(st);
  const [saved, setSaved] = useState(true);
  const [filter, setFilter] = useState('all');
  const [probs, setProbs] = useState([]);
  const [exp, setExp] = useState(null);
  const [msg, setMsg] = useState('');
  const [askClear, setAskClear] = useState(false);
  const [paste, setPaste] = useState('');
  const [impMsg, setImpMsg] = useState('');
  const [code, setCode] = useState('');
  const [agree, setAgree] = useState(false);
  const [sending, setSending] = useState(false);
  const [shareOk] = useState(canShare);
  const boxRef = useRef(null);
  const lastRef = useRef('');

  const update = useCallback((fn) => { const next = fn(stRef.current); stRef.current = next; setSt(next); setSaved(saveStore(next)); }, []);
  const sc = scopes.includes(st.scope) ? st.scope : scopes[0];
  const items = R.items[sc];
  const { live, stale } = liveAnswers(R, sc, st.ans[sc]);
  const T = tally(items, live);
  const pct = T.n ? Math.round((T.done / T.n) * 100) : 0;
  const aiDiff = items.filter((it) => { const o = live[it.id] && aiOpinion(R, sc, it.id); return o && o.v !== live[it.id].v; });
  const hasAi = items.some((it) => aiOpinion(R, sc, it.id));
  const again = items.filter((it) => needsAgain(peerOf(R, sc, it.id)));
  const shown = filter === 'again' ? again : filter === 'ai' ? aiDiff : filter === 'issue' ? items.filter((it) => live[it.id] && live[it.id].v !== 'ok') : items;

  const onVerdict = useCallback((it, v) => {
    lastRef.current = it.id;
    update((s) => {
      const m = { ...(s.ans[sc] || {}) };
      const prev = m[it.id];
      m[it.id] = { v, h: it.h, ...(v === 'diff' && prev && prev.c ? { c: prev.c } : {}), ...(prev ? Object.fromEntries(['s', 'w', 'd', ...(v !== 'ok' ? ['m'] : [])].filter((k) => prev[k]).map((k) => [k, prev[k]])) : {}) };
      return { ...s, scope: sc, ans: { ...s.ans, [sc]: m } };
    });
  }, [sc, update]);
  const onNote = useCallback((it, k, text) => update((s) => {
    const m = { ...(s.ans[sc] || {}) };
    const prev = m[it.id];
    if (!prev) return s;
    m[it.id] = { ...prev, [k]: String(text).slice(0, MAX.note) };
    return { ...s, ans: { ...s.ans, [sc]: m } };
  }), [sc, update]);

  const onCode = useCallback((it, k, on) => update((s) => {
    const m = { ...(s.ans[sc] || {}) };
    const prev = m[it.id];
    if (!prev || prev.v !== 'diff') return s;
    const { c = [], ...rest } = prev;
    const l = on ? [...new Set([...c, k])].sort() : c.filter((x) => x !== k);
    m[it.id] = { ...rest, ...(l.length ? { c: l } : {}) };
    return { ...s, ans: { ...s.ans, [sc]: m } };
  }), [sc, update]);

  const goNext = () => {
    const it = nextTodo(items, live, lastRef.current);
    if (!it) { setMsg('모든 항목에 판정을 표시했습니다. 아래에서 확인서를 내보내 주세요.'); return; }
    setFilter('all');
    requestAnimationFrame(() => {
      const li = document.getElementById(`rv-${it.id}`);
      if (!li) return;
      li.scrollIntoView({ block: 'center' });
      const r = li.querySelector('input[type="radio"]');
      if (r) r.focus({ preventScroll: true });
      lastRef.current = it.id;
    });
  };

  const doSubmit = () => {
    const p = exportProblems(R, sc, st);
    if (!st.att) p.push('위의 확인서 동의에 표시해 주세요.');
    if (!code.trim()) p.push('MedIT에서 받은 참여 코드를 적어 주세요.');
    if (!agree) p.push('이름·소속을 보내는 데 동의해 주세요.');
    setProbs(p); setMsg('');
    if (p.length || sending) return;
    setSending(true);
    submitReview(code, buildExport(R, sc, st)).then((r) => {
      setSending(false);
      setMsg(r.ok ? `제출했습니다${r.id ? ` (접수 번호 ${r.id})` : ''}. MedIT가 확인한 뒤 다음 판의 ‘검수 상태’에 반영합니다.` : r.msg);
    });
  };

  const doExport = (how) => {
    const p = exportProblems(R, sc, st);
    setProbs(p);
    if (p.length) { setExp(null); setMsg(''); return; }
    const obj = buildExport(R, sc, st);
    const text = exportText(obj);
    const name = exportFileName(sc);
    const memos = Object.values(obj.answers).filter((a) => a.m).length;
    setExp({ text, name, n: Object.keys(obj.answers).length, memos, attested: obj.attested });
    const fail = (t) => { setMsg(t); requestAnimationFrame(() => { const b = boxRef.current; if (b) { b.focus(); b.select(); } }); };
    if (how === 'share') {
      shareOut(name, text).then((r) => setMsg(r === 'sent' ? '공유 창으로 넘겼습니다. 보낸 대화방이나 메일에서 잘 갔는지 확인해 주세요.' : r === 'cancel' ? '공유를 닫았습니다. 아직 보내지 않았습니다.' : '공유하지 못했습니다. ‘파일로 저장’이나 ‘복사하기’를 눌러 주세요.'));
    } else if (how === 'file') {
      if (saveAsFile(name, text)) setMsg(`파일 저장을 시작했습니다(${name}). 저장 창이 뜨지 않았다면 ‘복사하기’를 누르거나 아래 글을 직접 복사해 주세요.`);
      else fail('파일로 저장하지 못했습니다. ‘복사하기’를 누르거나 아래 글을 모두 선택해 복사해 주세요.');
    } else {
      copyText(text, () => boxRef.current).then((ok) => (ok ? setMsg('복사했습니다. 메시지나 메일에 붙여 넣어 보내 주세요.') : fail('복사하지 못했습니다. 아래 글을 모두 선택해 복사해 주세요.')));
    }
  };

  const doImport = (text) => {
    const r = parseImport(text, R, scopes);
    if (r.err) { setImpMsg(r.err); return; }
    update((s) => ({
      ...s, scope: r.scope,
      rev: { ...s.rev, name: s.rev.name || r.rev.name, org: s.rev.org || r.rev.org, pub: s.rev.name ? s.rev.pub : r.rev.pub },
      refs: [...new Set([...s.refs, ...r.refs])], ways: [...new Set([...(s.ways || []), ...r.ways])], other: s.other || r.other,
      ans: { ...s.ans, [r.scope]: { ...(s.ans[r.scope] || {}), ...r.answers } },
    }));
    setFilter('all'); setExp(null);
    setImpMsg(`판정 ${nf(r.count)}개를 불러왔습니다(${R.scopes[r.scope].label})` + (r.stale ? ` · 사전 내용이 바뀌어 반영하지 않은 ${nf(r.stale)}개` : '') + (r.unknown ? ` · 알 수 없는 항목 ${nf(r.unknown)}개는 건너뜀` : '') + '. 면허 표시와 확인서 동의는 이 화면에서 직접 다시 표시해 주세요.');
    setPaste('');
  };
  const onFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > MAX.file) { setImpMsg('파일이 너무 큽니다.'); return; }
    const rd = new FileReader();
    rd.onload = () => doImport(String(rd.result || ''));
    rd.onerror = () => setImpMsg('파일을 읽지 못했습니다. 내용을 복사해 아래 칸에 붙여 넣어 주세요.');
    rd.readAsText(f);
  };
  const doClear = () => { const b = clearStore(); stRef.current = b; setSt(b); setSaved(true); setExp(null); setProbs([]); setMsg(''); setImpMsg(''); setAskClear(false); setFilter('all'); };

  const hasAny = Object.values(st.ans).some((m) => Object.keys(m).length) || st.rev.name || st.rev.lic;
  const setRev = (k) => (v) => update((s) => ({ ...s, rev: { ...s.rev, [k]: v } }));
  const toggleWay = (k) => (on) => update((s) => ({ ...s, ways: on ? [...new Set([...(s.ways || []), k])] : (s.ways || []).filter((x) => x !== k) }));
  const toggleRef = (k) => (on) => update((s) => ({ ...s, refs: on ? [...new Set([...s.refs, k])] : s.refs.filter((x) => x !== k) }));

  return (
    <div data-review-work="" className="mt-3">
      <Step n={1}>검수자 정보</Step>
      <div className="grid gap-3">
        <div>
          <label htmlFor="rv-name" className="block text-small-bold text-ink">이름 <span className="font-normal text-mut">(필수 · {MAX.name}자까지)</span></label>
          <input id="rv-name" type="text" autoComplete="name" maxLength={MAX.name} value={st.rev.name} onChange={(e) => setRev('name')(e.target.value)} className={cx(INPUT_CLS, 'mt-1')} />
        </div>
        <div>
          <label htmlFor="rv-org" className="block text-small-bold text-ink">소속 <span className="font-normal text-mut">(선택 · {MAX.org}자까지, 예: ○○약국)</span></label>
          <input id="rv-org" type="text" autoComplete="organization" maxLength={MAX.org} value={st.rev.org} onChange={(e) => setRev('org')(e.target.value)} className={cx(INPUT_CLS, 'mt-1')} />
        </div>
      </div>
      <Check id="rv-lic" checked={st.rev.lic} onChange={setRev('lic')} hint="면허번호와 사본은 받지 않습니다. 운영자(MedIT)가 따로 확인합니다.">약사 면허를 가지고 있습니다.</Check>
      <Check id="rv-pub" checked={st.rev.pub} onChange={setRev('pub')} hint="표시하지 않으면 ‘검수 상태’에는 ‘비공개 약사’로만 셉니다.">‘검수 상태’에 제 이름·소속을 공개해도 좋습니다.</Check>

      <Step n={2}>검수 범위와 참고한 자료</Step>
      <div role="group" aria-label="검수 범위" className="flex flex-wrap gap-2">
        {scopes.map((s) => {
          const tl = tally(R.items[s], liveAnswers(R, s, st.ans[s]).live);
          return <Pill key={s} on={sc === s} onClick={() => { update((x) => ({ ...x, scope: s })); setFilter('all'); setExp(null); }}>{R.scopes[s].label} · {nf(tl.done)}/{nf(tl.n)}</Pill>;
        })}
      </div>
      <p className="mt-2 text-small text-mut">
        {sc === 'law'
          ? '법제처 약사법 본문과 비교해 아래 ‘판정 기준’대로 표시해 주세요. 원문 발췌는 항목마다 펼쳐 볼 수 있습니다.'
          : '한글 성분명과 국내 상품명을 식약처·약학정보원 정보와 비교해 아래 ‘판정 기준’대로 표시해 주세요.'}
      </p>
      <fieldset className="mt-2">
        <legend className="text-small-bold text-ink">참고한 자료 <span className="font-normal text-mut">(해당하는 것 모두 · 어떤 종류를 봤는지만 기록되고 자료의 내용은 남지 않습니다)</span></legend>
        <div className="mt-0.5 flex flex-wrap gap-x-4">
          {REFS.map(([k, label]) => (
            <label key={k} htmlFor={`rv-ref-${k}`} className="flex min-h-11 items-center gap-2 text-base">
              <input id={`rv-ref-${k}`} type="checkbox" checked={st.refs.includes(k)} onChange={(e) => toggleRef(k)(e.target.checked)} className="h-5 w-5 flex-none" />{label}
            </label>
          ))}
        </div>
        {st.refs.includes('other') && (
          <div className="mt-1">
            <label htmlFor="rv-other" className="block text-small text-mut">기타 자료의 이름 ({MAX.other}자까지)</label>
            <input id="rv-other" type="text" maxLength={MAX.other} value={st.other} onChange={(e) => update((s) => ({ ...s, other: e.target.value }))} className={cx(INPUT_CLS, 'mt-1')} />
          </div>
        )}
      </fieldset>
      {waysOf(R).length > 0 && (
        <fieldset className="mt-2" data-review-ways="">
          <legend className="text-small-bold text-ink">검토 방법 <span className="font-normal text-mut">(해당하는 것 모두 · 확인서에 필수 · 항목마다 다르면 그 항목에 따로 적습니다)</span></legend>
          {waysOf(R).map(([k, label]) => (
            <label key={k} htmlFor={`rv-way-${k}`} className="flex min-h-11 items-center gap-2 text-base">
              <input id={`rv-way-${k}`} type="checkbox" checked={(st.ways || []).includes(k)} onChange={(e) => toggleWay(k)(e.target.checked)} className="h-5 w-5 flex-none" />{label}
            </label>
          ))}
        </fieldset>
      )}

      <Step n={3}>항목마다 판정</Step>
      <p className="text-small text-mut">약학정보원·약학정보 책 등은 약사님이 직접 열어 대조해 주세요. 그 글을 이 화면에 옮겨 적거나 붙여 넣지는 말아 주세요(의견도 요지만).{hasAi ? ' 약사님이 먼저 판정하시면 그 아래에 AI 의견과 다른 검토 약사의 의견이 나란히 나옵니다. AI 의견은 검수로 세지 않습니다.' : ''}{hasAi && R.ai.how && R.ai.how[sc] ? ` AI는 ${R.ai.how[sc]}` : ''}</p>
      {checksFor(R, sc === 'names' ? 'ing' : sc).length > 0 && (
        <details open className="mt-2 rounded-xl border border-line bg-surface px-3" data-review-rule="">
          <summary className="min-h-11 cursor-pointer py-2.5 text-base font-semibold text-ink">판정 기준</summary>
          <div className="pb-3 text-small text-ink">
            {(sc === 'names' ? [['ing', '성분 한글명'], ['brand', '국내 상품명']] : [[sc, '']]).map(([k, label]) => (
              <div key={k} className="mb-2">
                {label && <p className="text-small-bold">{label}</p>}
                <ul className="list-disc pl-5">{checksFor(R, k).map(([c, t]) => <li key={c} className="my-0.5"><b>{c}</b> {t}</li>)}</ul>
              </div>
            ))}
            <p><b>맞다</b>: 기준이 모두 맞습니다(확정 권고). <b>다르다</b>: 하나라도 어긋납니다(수정 권장). <b>모르겠다</b>: 자료를 봐도 정할 수 없습니다(판단 보류).</p>
            <p className="mt-1"><b>심사 순서</b>: 약사 {nf(R.need || 1)}명이 ‘맞다’고 하면 확정합니다. ‘다르다’면 MedIT가 다시 조사해 고치고 답을 적어 재심을 받습니다. 의견이 갈리면 서로의 근거를 보고 토의한 뒤 다시 판정합니다.</p>
            <p className="mt-1 text-mut">{sc === 'law' ? '국가법령정보센터의 현행 약사법을 기준으로 봅니다.' : '식약처 의약품안전나라의 허가 정보를 먼저 보고, 없으면 약학정보원을 봅니다.'} 아는 대로가 아니라 자료를 열어 확인한 것만 ‘맞다’로 표시해 주세요.</p>
          </div>
        </details>
      )}
      <div className="mt-2 rounded-xl border border-line bg-bg px-3 py-2">
        <p data-review-progress="" role="status" aria-live="polite" className="text-base">
          <b>판정 {nf(T.done)}/{nf(T.n)}</b> <span className="text-mut">· 맞다 {nf(T.ok)} · 다르다 {nf(T.diff)} · 모르겠다 {nf(T.unsure)}</span>
        </p>
        <div aria-hidden="true" className="mt-1.5 h-2 overflow-hidden rounded-pill bg-line"><div className="h-full bg-pri-fill" style={{ width: `${pct}%` }} /></div>
      </div>
      {stale > 0 && <p className="mt-2 text-small text-warn" data-review-stale="">앱이 새 판이라 내용이 바뀐 항목 {nf(stale)}개는 다시 판정해 주세요(지난 판정은 반영하지 않습니다).</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Btn variant="secondary" onClick={goNext}>다음 안 한 항목으로</Btn>
        <div role="group" aria-label="목록 보기" className="flex flex-wrap gap-2">
          <Pill on={filter === 'all'} onClick={() => setFilter('all')}>전체 {nf(items.length)}</Pill>
          <Pill on={filter === 'issue'} onClick={() => setFilter('issue')}>다르다·모르겠다만 {nf(T.diff + T.unsure)}</Pill>
          {again.length > 0 && <Pill on={filter === 'again'} onClick={() => setFilter('again')}>재심·토의 {nf(again.length)}</Pill>}
          {hasAi && <Pill on={filter === 'ai'} onClick={() => setFilter('ai')}>AI와 다른 것만 {nf(aiDiff.length)}</Pill>}
        </div>
      </div>
      {shown.length === 0
        ? <p className="mt-3 text-small text-mut">{filter === 'again' ? '재심이나 토의를 기다리는 항목이 없습니다.' : filter === 'ai' ? '약사님 판정과 AI 의견이 다른 항목이 아직 없습니다.' : '‘다르다’나 ‘모르겠다’로 표시한 항목이 아직 없습니다.'}</p>
        : <ol data-review-items="" className="mt-3 grid gap-2">{shown.map((it) => <ItemCard key={it.id} it={it} scope={sc} a={live[it.id] || null} ai={aiOpinion(R, sc, it.id)} peer={peerOf(R, sc, it.id)} code={code} setCode={setCode} checks={checksFor(R, sc, it)} onVerdict={onVerdict} onNote={onNote} onCode={onCode} />)}</ol>}

      <Step n={4}>확인서 내보내기</Step>
      <Check id="rv-att" checked={st.att} onChange={(on) => update((s) => ({ ...s, att: on }))} hint="표시하지 않으면 ‘진행 상황 파일’이 됩니다. 진행 상황 파일은 2단계(약사 확인)에는 쓰이지만 3단계(약사 검수 완료)에는 쓰이지 않습니다.">
        저는 약사로서 위 판정을 확인했으며, 이 판정이 ‘약사 검수’ 기록(3단계)에 쓰이는 것과, 적은 의견이 이름 없이 다른 검토 약사와 이 앱·공개 저장소에 보이는 것에 동의합니다.
      </Check>
      {submitOn() && (
        <div data-review-submit="" className="mt-2 rounded-xl border border-line bg-bg px-3 py-3">
          <label htmlFor="rv-code" className="block text-small-bold text-ink">참여 코드 <span className="font-normal text-mut">(MedIT가 면허를 확인한 뒤 드린 코드)</span></label>
          <input id="rv-code" type="text" autoComplete="off" spellCheck={false} maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} className={cx(INPUT_CLS, 'mt-1')} />
          <Check id="rv-agree" checked={agree} onChange={setAgree} hint="받는 곳: MedIT · 쓰는 일: 약사 검수 기록 합치기 · 두는 곳: 일본 도쿄의 Supabase 서버 · 보관: 합친 뒤 지움(공개에 동의한 이름·소속과 이름 없는 의견만 남음). 동의하지 않아도 아래 ‘파일로 저장’으로 참여할 수 있습니다.">
            이름·소속·판정·의견을 MedIT에 보내는 데 동의합니다.
          </Check>
          <div className="mt-1"><Btn onClick={doSubmit} disabled={sending}>{sending ? '보내는 중…' : '바로 제출하기'}</Btn></div>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {shareOk && <Btn variant="secondary" onClick={() => doExport('share')}>공유로 보내기</Btn>}
        <Btn variant={submitOn() ? 'secondary' : undefined} onClick={() => doExport('file')}>파일로 저장(.json)</Btn>
        <Btn variant="secondary" onClick={() => doExport('copy')}>복사하기</Btn>
      </div>
      {probs.length > 0 && (
        <ul role="alert" data-review-problems="" className="mt-2 list-disc rounded-lg border border-notice-line bg-notice-bg py-2 pl-7 pr-3 text-small text-notice-ink">
          {probs.map((t) => <li key={t}>{t}</li>)}
        </ul>
      )}
      <p data-review-msg="" role="status" aria-live="polite" className={cx('text-small text-ink', msg && 'mt-2')}>{msg}</p>
      {exp && (
        <div data-review-export="" className="mt-2">
          <p className="text-small text-mut">
            판정 {nf(exp.n)}개{exp.memos ? ` · 의견 ${nf(exp.memos)}개` : ''} · {exp.attested ? '확인서(3단계에 쓰임)' : '진행 상황 파일(2단계에만 쓰임)'}. 이름·소속은 위에서 적은 대로 들어 있고, 면허번호·연락처는 들어 있지 않습니다.
            저장하거나 복사한 글을 <b className="text-ink">이 앱을 알려 드린 MedIT 담당자</b>에게 보내 주세요.
          </p>
          <label htmlFor="rv-export" className="mt-1 block text-small-bold text-ink">확인서 글 <span className="font-normal text-mut">(복사가 안 될 때: 전체를 선택해 복사)</span></label>
          <textarea id="rv-export" ref={boxRef} readOnly rows={7} value={exp.text} spellCheck={false} className={cx(INPUT_CLS, 'mt-1 font-mono text-small')} onFocus={(e) => e.target.select()} />
        </div>
      )}

      <Step n={5}>이어서 하기 · 불러오기 · 지우기</Step>
      <p className="text-small text-mut" data-review-saved="">
        {saved ? '입력한 내용은 자동으로 이 기기의 브라우저에 저장되어, 다시 열면 이어서 할 수 있습니다. ' + (submitOn() ? '‘바로 제출하기’를 누르기 전에는 서버로 보내지 않습니다.' : '서버로는 보내지 않습니다.') : '이 브라우저는 저장을 막고 있어 이 창을 닫으면 입력이 지워집니다. 중간에 ‘파일로 저장’이나 ‘복사하기’로 진행 상황 파일을 만들어 두세요.'}
        {' '}공용 컴퓨터라면 끝낸 뒤 꼭 ‘이 기기에서 모두 지우기’를 눌러 주세요.
      </p>
      <details className="mt-1 rounded-xl border border-line bg-surface px-3" data-review-import="">
        <summary className="min-h-11 cursor-pointer py-2.5 text-base font-semibold text-ink">저장해 둔 파일 불러오기</summary>
        <div className="pb-3">
          <p className="text-small text-mut">이 앱에서 내보낸 확인서(진행 상황) 파일을 불러와 판정을 합칩니다. 같은 항목은 불러온 파일이 우선합니다.</p>
          <label htmlFor="rv-file" className="mt-2 block text-small-bold text-ink">파일 고르기</label>
          <input id="rv-file" type="file" accept="application/json,.json" onChange={onFile} className="mt-1 block w-full text-base text-ink file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-lg file:border file:border-edge file:bg-surface file:px-3.5 file:py-2.5 file:text-body file:font-bold file:text-ink" />
          <label htmlFor="rv-paste" className="mt-3 block text-small-bold text-ink">또는 파일의 글을 붙여 넣기</label>
          <textarea id="rv-paste" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} spellCheck={false} className={cx(INPUT_CLS, 'mt-1 font-mono text-small')} />
          <div className="mt-2"><Btn variant="secondary" onClick={() => doImport(paste)}>불러오기</Btn></div>
          <p data-review-import-msg="" role="status" aria-live="polite" className={cx('text-small text-ink', impMsg && 'mt-2')}>{impMsg}</p>
        </div>
      </details>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!askClear
          ? <Btn variant="quiet" onClick={() => setAskClear(true)} disabled={!hasAny}>이 기기에서 모두 지우기</Btn>
          : (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-notice-line bg-notice-bg px-3 py-2">
              <span className="text-small text-notice-ink">이름·판정·의견이 모두 지워집니다. 지울까요?</span>
              <Btn variant="primary" onClick={doClear}>지우기</Btn>
              <Btn variant="quiet" onClick={() => setAskClear(false)}>취소</Btn>
            </div>
          )}
        <Btn variant="quiet" onClick={onClose}>접기</Btn>
      </div>
    </div>
  );
}

/** ‘데이터·한계’ 탭의 약사 검수 참여 카드. 검수 자료가 없거나 검수할 범위가 없으면 그리지 않는다. req 가 0보다 커지면(주소 #review · 검수 상태의 안내 버튼) 펼치고 이 카드로 내려간다. */
export function PharmacistSection({ req = 0 }) {
  const R = getReview();
  const scopes = availableScopes();
  const [open, setOpen] = useState(req > 0);
  useEffect(() => {
    if (!req) return undefined;
    setOpen(true);
    const t = setTimeout(() => scrollToCard('about-pharmacist'), 0);
    return () => clearTimeout(t);
  }, [req]);
  if (!R || !scopes.length) return null;
  const names = R.scopes.names ? R.scopes.names.n : 0;
  const law = scopes.includes('law') ? R.scopes.law.n : 0;
  const kept = open ? false : (() => { try { return Object.values(loadStore().ans).some((m) => Object.keys(m).length); } catch (e) { return false; } })();
  return (
    <Card id="about-pharmacist" tabIndex={-1} className="focus:outline-none">
      <h3 className="mb-2 text-heading-m">약사 검수 참여 (약사 면허가 있는 분)</h3>
      <p className="mb-2 text-small text-mut">
        약사 면허가 있는 분이 이 사전의 성분 한글명·국내 상품명 {nf(names)}개{law ? `와 약사법 쉬운 풀이 ${nf(law)}개` : ''}를 항목마다 ‘맞다·다르다·모르겠다’로 표시하는 곳입니다. 검수 2단계(약사 확인)와 3단계(약사 검수 완료)가 이 표시로 채워집니다.
      </p>
      <ol className="mb-2 list-decimal pl-5 text-base">
        <li className="my-1">이 화면에서 항목마다 판정합니다. 약학정보원이나 약학정보 책은 약사님이 직접 열어 대조해 주세요.</li>
        <li className="my-1">{submitOn() ? '‘바로 제출하기’를 누르거나, ‘확인서’ 파일을 저장해 이 앱을 알려 드린 MedIT 담당자에게 보내 주세요. 누르기 전에는 서버로 아무것도 보내지 않습니다.' : '‘확인서’ 파일을 저장하거나 복사해 이 앱을 알려 드린 MedIT 담당자에게 보내 주세요. 이 화면은 서버로 아무것도 보내지 않습니다.'}</li>
        <li className="my-1">MedIT가 약사 면허를 따로 확인한 뒤 확인서를 합칩니다. 합친 다음 판의 ‘검수 상태’에 반영되며, 그 전에는 ‘검수 상태’가 바뀌지 않습니다.</li>
      </ol>
      <p className="mb-2 text-small text-mut">이름·소속은 공개에 동의하신 경우에만 ‘검수 상태’에 나옵니다. 면허번호와 연락처는 받지 않습니다. 확인서에 적은 의견은 이름 없이 다른 검토 약사에게 보입니다.</p>
      {open
        ? <Work R={R} scopes={scopes} onClose={() => setOpen(false)} />
        : <Btn onClick={() => setOpen(true)} data-review-open="">{kept ? '이어서 판정하기 (이 기기에 저장된 판정이 있습니다)' : '검수에 참여하기'}</Btn>}
    </Card>
  );
}
