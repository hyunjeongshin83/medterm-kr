// Supabase 엣지 함수 medterm-talk. 참여 코드로 스스로 확인하므로 verify_jwt 는 끄고 올린다.
// 비밀 값(Supabase 대시보드 Edge Functions → Secrets 에 직접 넣는다. 저장소와 대화에는 적지 않는다):
//   MEDTERM_ANTHROPIC_API_KEY   AI 사회자를 부르는 키. 없으면 사람끼리만 토의한다. 같은 프로젝트의 다른 함수가 쓰는 ANTHROPIC_API_KEY 와 일부러 나눴다
//   MEDTERM_TALK_MODEL  (선택) 쓸 모델 이름
import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0';
import { handle } from './talk.js';

const env = (k: string) => Deno.env.get(k) ?? '';
const key = env('MEDTERM_ANTHROPIC_API_KEY');
const ai = key ? new Anthropic({ apiKey: key, timeout: 60_000, maxRetries: 0 }) : null; // 실패하면 바로 정해 둔 질문으로 넘어간다
const service = env('SUPABASE_SERVICE_ROLE_KEY');

async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: service, Authorization: `Bearer ${service}` }, body: JSON.stringify(args), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw Object.assign(new Error('db'), { name: `db:${r.status}` });
  return await r.json();
}

Deno.serve((req: Request) => handle(req, {
  rpc,
  // deno-lint-ignore no-explicit-any
  ask: ai ? (q: any) => ai.beta.messages.create(q) : null,
  model: env('MEDTERM_TALK_MODEL') || 'claude-opus-5-5',
  log: (m: string) => console.error('medterm-talk', m),
}));
