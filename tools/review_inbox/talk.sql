-- 약사 검수 ‘함께 토의하기’ (supabase.sql 을 먼저 적용한 뒤). 켜기 전에는 아무 데도 적용되지 않는 준비 파일이다.
-- 글 읽기·쓰기는 참여 코드로만 되고, AI 호출 기록 함수는 엣지 함수(service_role)만 부를 수 있다.
create table if not exists medterm_review.talks (
  id        bigint generated always as identity primary key,
  item      text not null,
  h         text not null,                        -- 어느 판의 글을 두고 하는 토의인지(항목의 내용 표시)
  packet    jsonb not null,                       -- 사전 글·근거·기준·이름 없는 의견. tools/merge_pharmacist_reviews.py --talk 이 만든다
  closed    boolean not null default false,
  opened_at timestamptz not null default now(),
  unique (item, h)
);
create table if not exists medterm_review.talk_msgs (
  id        bigint generated always as identity primary key,
  talk_id   bigint not null references medterm_review.talks on delete cascade,
  code_hash text references medterm_review.codes,  -- 비어 있으면 AI 사회자
  body      text,
  ai        jsonb,
  at        timestamptz not null default now(),
  check ((code_hash is null) = (ai is not null) and (body is null) = (ai is not null))
);
create index if not exists talk_msgs_talk on medterm_review.talk_msgs (talk_id, id);
create table if not exists medterm_review.ai_calls (
  id        bigint generated always as identity primary key,
  talk_id   bigint not null references medterm_review.talks on delete cascade,
  code_hash text not null references medterm_review.codes,
  at        timestamptz not null default now(),
  ok        boolean,                              -- 비어 있으면 아직 부르는 중
  err       text,
  tokens_in  integer,
  tokens_out integer
);
create index if not exists ai_calls_at on medterm_review.ai_calls (at);
alter table medterm_review.talks enable row level security;
alter table medterm_review.talk_msgs enable row level security;
alter table medterm_review.ai_calls enable row level security;

-- 토의방 열기(운영자만): select medterm_review.open_talk('{…}'::jsonb);   마치기: update medterm_review.talks set closed = true where id = …;
create or replace function medterm_review.open_talk(p jsonb) returns bigint
language sql set search_path = '' as $$
  insert into medterm_review.talks (item, h, packet) values (p->>'item', p->>'h', p->'packet')
  on conflict (item, h) do update set packet = excluded.packet returning id $$;

create or replace function medterm_review.code_of(p_code text) returns text
language sql stable set search_path = '' as $$
  select c.code_hash from medterm_review.codes c where c.code_hash = encode(sha256(convert_to(upper(btrim(coalesce(p_code, ''))), 'UTF8')), 'hex') and not c.revoked $$;

-- 글 목록. 글쓴이는 방마다 처음 글을 쓴 순서로 1, 2, 3… 으로만 보인다.
create or replace function medterm_review.talk_list(p_talk bigint, p_hash text) returns jsonb
language sql stable set search_path = '' as $$
  with who as (select m.code_hash, row_number() over (order by min(m.id)) n from medterm_review.talk_msgs m where m.talk_id = p_talk and m.code_hash is not null group by m.code_hash)
  select coalesce(jsonb_agg(case when m.ai is not null then jsonb_build_object('id', m.id, 'ai', m.ai)
                                 else jsonb_build_object('id', m.id, 'by', w.n, 'me', m.code_hash = p_hash, 'text', m.body) end order by m.id), '[]'::jsonb)
  from medterm_review.talk_msgs m left join who w on w.code_hash = m.code_hash where m.talk_id = p_talk $$;

create or replace function public.medterm_talk(p_code text, p_item text, p_h text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hash text := medterm_review.code_of(p_code); v_t medterm_review.talks;
begin
  if v_hash is null then return '{"ok": false, "error": "code"}'; end if;
  select * into v_t from medterm_review.talks t where t.item = p_item and t.h = p_h;
  if not found then return '{"ok": false, "error": "none"}'; end if;
  return jsonb_build_object('ok', true, 'closed', v_t.closed, 'msgs', medterm_review.talk_list(v_t.id, v_hash));
end $$;

create or replace function public.medterm_talk_say(p_code text, p_item text, p_h text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hash text := medterm_review.code_of(p_code); v_t medterm_review.talks; v_body text := btrim(coalesce(p_body, ''));
begin
  if v_hash is null then return '{"ok": false, "error": "code"}'; end if;
  if char_length(v_body) not between 1 and 1000 then return '{"ok": false, "error": "length"}'; end if;
  select * into v_t from medterm_review.talks t where t.item = p_item and t.h = p_h for update; -- 같은 방의 동시 글을 줄 세운다
  if not found then return '{"ok": false, "error": "none"}'; end if;
  if v_t.closed then return '{"ok": false, "error": "closed"}'; end if;
  perform 1 from medterm_review.codes c where c.code_hash = v_hash for update; -- 같은 코드의 동시 글도 줄 세워 횟수를 바르게 센다
  if (select count(*) from medterm_review.talk_msgs m where m.code_hash = v_hash and m.at > now() - interval '1 day') >= 60
     or (select count(*) from medterm_review.talk_msgs m where m.talk_id = v_t.id) >= 300
  then return '{"ok": false, "error": "limit"}'; end if;
  insert into medterm_review.talk_msgs (talk_id, code_hash, body) values (v_t.id, v_hash, v_body);
  return '{"ok": true}';
end $$;

-- AI 를 부르기 전: 코드·횟수를 확인하고 자리를 잡는다. 한 방에서 한 번에 하나, 방마다 40번 · 코드마다 하루 20번 · 전체 하루 100번.
create or replace function public.medterm_talk_ai_begin(p_code text, p_item text, p_h text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hash text := medterm_review.code_of(p_code); v_t medterm_review.talks; v_call bigint; v_last_ai boolean;
begin
  if v_hash is null then return '{"ok": false, "error": "code"}'; end if;
  perform pg_advisory_xact_lock(hashtext('medterm_talk_ai')); -- 전체 횟수를 바르게 세도록 잠깐 줄 세운다
  select * into v_t from medterm_review.talks t where t.item = p_item and t.h = p_h for update;
  if not found then return '{"ok": false, "error": "none"}'; end if;
  if v_t.closed then return '{"ok": false, "error": "closed"}'; end if;
  if exists (select 1 from medterm_review.ai_calls a where a.talk_id = v_t.id and a.ok is null and a.at > now() - interval '2 minutes') then return '{"ok": false, "error": "busy"}'; end if;
  select m.ai is not null into v_last_ai from medterm_review.talk_msgs m where m.talk_id = v_t.id order by m.id desc limit 1;
  if v_last_ai then return '{"ok": false, "error": "wait"}'; end if; -- 마지막 글이 AI 이면 새 글이 올라올 때까지 부르지 않는다
  if (select count(*) from medterm_review.ai_calls a where a.talk_id = v_t.id) >= 40
     or (select count(*) from medterm_review.ai_calls a where a.code_hash = v_hash and a.at > now() - interval '1 day') >= 20
     or (select count(*) from medterm_review.ai_calls a where a.at > now() - interval '1 day') >= 100
  then return '{"ok": false, "error": "limit"}'; end if;
  insert into medterm_review.ai_calls (talk_id, code_hash) values (v_t.id, v_hash) returning id into v_call;
  return jsonb_build_object('ok', true, 'call', v_call, 'packet', v_t.packet, 'msgs', medterm_review.talk_list(v_t.id, null));
end $$;

create or replace function public.medterm_talk_ai_end(p_call bigint, p_ai jsonb, p_err text, p_in integer, p_out integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_talk bigint;
begin
  update medterm_review.ai_calls a set ok = p_ai is not null, err = left(p_err, 60), tokens_in = p_in, tokens_out = p_out where a.id = p_call and a.ok is null returning a.talk_id into v_talk;
  if v_talk is null then return '{"ok": false}'; end if;
  if p_ai is not null then insert into medterm_review.talk_msgs (talk_id, ai) values (v_talk, p_ai); end if;
  return '{"ok": true}';
end $$;

revoke all on all functions in schema medterm_review from public;
revoke all on function public.medterm_talk(text, text, text), public.medterm_talk_say(text, text, text, text) from public, authenticated;
grant execute on function public.medterm_talk(text, text, text), public.medterm_talk_say(text, text, text, text) to anon;
revoke all on function public.medterm_talk_ai_begin(text, text, text), public.medterm_talk_ai_end(bigint, jsonb, text, integer, integer) from public, anon, authenticated;
grant execute on function public.medterm_talk_ai_begin(text, text, text), public.medterm_talk_ai_end(bigint, jsonb, text, integer, integer) to service_role;
