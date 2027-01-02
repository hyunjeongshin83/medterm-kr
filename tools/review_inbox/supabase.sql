-- 약사 검수 ‘바로 제출하기’를 받는 곳 (Supabase · PostgreSQL 15 이상)
-- 켜기 전에는 아무 데도 적용되지 않는 준비 파일이다. 켜는 순서는 docs/약사검수_데이터_모으기.md.
-- 밖에서 할 수 있는 일은 public.medterm_submit_review 호출 하나뿐이다. 표는 API 로 드러나지 않는 스키마에 있어 밖에서 읽거나 고칠 수 없다.
create schema if not exists medterm_review;
revoke all on schema medterm_review from public;

-- 참여 코드: 면허를 확인한 약사마다 하나. 코드 글자는 저장하지 않고 해시만 둔다.
create table if not exists medterm_review.codes (
  code_hash   text primary key,
  label       text not null,                      -- 운영자가 알아볼 이름(예: 1번 약사). 면허번호는 적지 않는다
  verified_on date not null default current_date, -- 면허를 확인한 날
  revoked     boolean not null default false
);
create table if not exists medterm_review.submissions (
  id          bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  code_hash   text not null references medterm_review.codes,
  scope       text not null check (scope in ('names', 'law')),
  payload     jsonb,                              -- 확인서 전체. 합친 뒤 medterm_review.done() 이 비운다
  merged_at   timestamptz
);
create index if not exists submissions_code_day on medterm_review.submissions (code_hash, received_at);
alter table medterm_review.codes enable row level security;
alter table medterm_review.submissions enable row level security;

-- 코드 발급(운영자만): select medterm_review.issue('1번 약사');  → 코드가 한 번 나온다
create or replace function medterm_review.issue(p_label text) returns text
language plpgsql set search_path = '' as $$
declare v text := upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 12));
begin
  insert into medterm_review.codes (code_hash, label) values (encode(sha256(convert_to(v, 'UTF8')), 'hex'), p_label);
  return v;
end $$;

-- 합친 제출의 이름·메모를 지운다(운영자만): select medterm_review.done(접수번호);
create or replace function medterm_review.done(p_id bigint) returns void
language sql set search_path = '' as $$ update medterm_review.submissions set payload = null, merged_at = now() where id = p_id $$;

revoke all on all functions in schema medterm_review from public;

-- 제출(앱이 부르는 단 하나의 문). 잘못된 코드와 형식은 저장하지 않는다.
create or replace function public.medterm_submit_review(code text, payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hash text; v_id bigint; v_n int; v_clean jsonb;
begin
  v_hash := encode(sha256(convert_to(upper(btrim(coalesce(code, ''))), 'UTF8')), 'hex');
  perform 1 from medterm_review.codes c where c.code_hash = v_hash and not c.revoked for update; -- 같은 코드의 동시 제출을 줄 세워 횟수를 바르게 센다
  if not found then return '{"ok": false, "error": "code"}'; end if;
  if payload is null or octet_length(payload::text) > 400000 or jsonb_typeof(payload) <> 'object'
     or payload->>'schema' is distinct from 'medterm-kr-review/1'
     or coalesce(payload->>'scope', '') not in ('names', 'law')
     or payload->'attested' is distinct from 'true'::jsonb
     or payload#>'{reviewer,license_claimed}' is distinct from 'true'::jsonb
     or jsonb_typeof(payload->'answers') is distinct from 'object' or payload->'answers' = '{}'::jsonb
  then return '{"ok": false, "error": "format"}'; end if;
  select count(*) into v_n from medterm_review.submissions s where s.code_hash = v_hash and s.received_at > now() - interval '1 day';
  if v_n >= 20 then return '{"ok": false, "error": "limit"}'; end if;
  -- 정해진 칸만 골라 담는다. 그 밖의 칸(연락처·면허번호 등)이 섞여 와도 저장되지 않는다.
  select jsonb_build_object(
    'schema', payload->'schema', 'scope', payload->'scope', 'scope_hash', payload->'scope_hash', 'app', payload->'app', 'created', payload->'created',
    'reviewer', jsonb_build_object('name', payload#>'{reviewer,name}', 'affiliation', payload#>'{reviewer,affiliation}', 'public', payload#>'{reviewer,public}', 'license_claimed', true),
    'refs', payload->'refs', 'ways', coalesce(payload->'ways', '[]'::jsonb), 'refs_other', payload->'refs_other', 'attested', true,
    'answers', (select jsonb_object_agg(a.key, jsonb_strip_nulls(jsonb_build_object('v', a.value->'v', 'h', a.value->'h', 'c', a.value->'c', 's', a.value->'s', 'w', a.value->'w', 'm', a.value->'m', 'd', a.value->'d'))) from jsonb_each(payload->'answers') a)
  ) into v_clean;
  insert into medterm_review.submissions (code_hash, scope, payload) values (v_hash, payload->>'scope', v_clean) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;
revoke all on function public.medterm_submit_review(text, jsonb) from public;
grant execute on function public.medterm_submit_review(text, jsonb) to anon;
revoke all on function public.medterm_submit_review(text, jsonb) from authenticated; -- 앱은 로그인 없이 공개용 키로만 부른다

comment on schema medterm_review is 'MedTerm-KR 약사 검수 결과를 받는 곳. 대시보드에서만 본다. 합친 뒤 medterm_review.done(접수번호)로 이름·메모를 지운다.';
