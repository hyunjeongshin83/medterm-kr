#!/usr/bin/env python3
"""AI 1차 검토 자료와 도구 점검 — python3 -I tests/test_ai_prereview.py"""
import copy, json, os, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, 'build'), os.path.join(ROOT, 'tools')]
import ai_prereview as A  # noqa: E402
import review_lib as RL  # noqa: E402

DATA = os.path.join(ROOT, 'data')
n = bad = 0


def ok(msg, c, extra=''):
    global n, bad
    n += 1
    if not c:
        bad += 1
        print('FAIL', msg, extra)


def refuses(f, word):
    try:
        f()
    except (RL.ReviewError, ValueError) as e:
        return word in str(e)
    return False


items = RL.build_items(DATA)
path = os.path.join(DATA, 'review', RL.AI_NAME)
ai = json.load(open(path, encoding='utf-8'))
errs, redo = A.check(ai, DATA)
ok('저장된 의견: 형식 이상이 없고 113개 모두 지금 내용에 대한 의견', not errs and not redo, (errs[:3], redo[:5]))
ok('저장된 의견: 약사의 판정이 아니라는 말이 있음', '약사의 판정이 아니' in ai['meta']['note'])
pay = RL.app_payload(DATA)
ok('앱에 담는 덩어리: 범위마다 의견이 있고 칸은 v·why 뿐', all(len(pay['ai']['items'][s]) == pay['scopes'][s]['n'] for s in pay['scopes']) and all(set(a) == {'v', 'why'} for m in pay['ai']['items'].values() for a in m.values()))
ok('현황(2·3단계)은 AI 의견이 있어도 그대로 0', all(s['answered'] == 0 and not s['stage2'] and not s['stage3'] for s in RL.compute_status(items, RL.empty_store())['scopes'].values()))

old = copy.deepcopy(ai)
first = next(iter(old['items']['law']))
old['items']['law'][first]['h'] = 'old'
with tempfile.TemporaryDirectory() as td:
    p = os.path.join(td, 'ai.json')
    json.dump(old, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
    got = RL.load_ai(p, items)
    ok('사전 내용이 바뀐 항목의 의견은 앱에 담지 않고 다시 검토할 목록에 나옴', first not in got['items']['law'] and got['stale'] == 1 and A.check(old, DATA)[1] == [first])
    ok('의견 파일이 없으면 없는 것으로 처리', RL.load_ai(os.path.join(td, 'none.json'), items) is None)

ans = {i: {'v': a['v'], 'why': a['why']} for m in ai['items'].values() for i, a in m.items()}
ok('--apply: 같은 답이면 저장된 자료와 같음', A.apply(ans, DATA, ai['meta']['made']) == ai)
ok('--apply: 빠진 항목 · 모르는 항목 · 틀린 판정값 · 빈 이유 · 긴 이유를 거부', refuses(lambda: A.apply({k: v for k, v in ans.items() if k != first}, DATA, '2027-01-01'), '빠진 항목 1개')
   and refuses(lambda: A.apply({**ans, 'X-1': ans[first]}, DATA, '2027-01-01'), '모르는 항목 1개') and refuses(lambda: A.apply({**ans, first: {'v': 'yes', 'why': '가'}}, DATA, '2027-01-01'), '중 하나')
   and refuses(lambda: A.apply({**ans, first: {'v': 'ok', 'why': ' '}}, DATA, '2027-01-01'), '비어') and refuses(lambda: A.apply({**ans, first: {'v': 'ok', 'why': '가' * 201}}, DATA, '2027-01-01'), '200자'))
ok('--packet: 113개이고 약사법 항목마다 대조할 현행 조문이 있음', len(A.packet(DATA)) == 113 and all(p['현행 조문(옮긴 부분)'] for p in A.packet(DATA) if p['id'].startswith('L-')))

# 약사 판정을 모은 표: 확인서를 합친 기록이 있으면 결론과 AI 비교가 채워진다
with tempfile.TemporaryDirectory() as td:
    d = os.path.join(td, 'data')
    import shutil
    shutil.copytree(DATA, d, ignore=shutil.ignore_patterns('medterm_ext*', 'medterm_kr*', 'medterm_new*', '*.ttl', '*.csv'))
    unsure = next(i for i, a in ai['items']['names'].items() if a['v'] == 'unsure')
    h = {it['id']: it['h'] for lst in items['items'].values() for it in lst}
    st = RL.empty_store()
    sub = lambda nm, a: {'schema': RL.SCHEMA, 'scope': 'names', 'created': '2027-01-01', 'attested': True, 'refs': [], 'refs_other': '', 'answers': a,
                         'reviewer': {'name': nm, 'affiliation': '', 'public': False, 'license_claimed': True}}
    import datetime
    t = datetime.date(2027, 1, 1)
    RL.merge_submission(st, items, sub('가', {'N-161': {'v': 'ok', 'h': h['N-161']}, unsure: {'v': 'ok', 'h': h[unsure]}}), True, '2027-01-01', today=t)
    RL.merge_submission(st, items, sub('나', {'N-161': {'v': 'diff', 'h': h['N-161'], 'c': ['I2'], 'm': '비밀 메모'}}), True, '2027-01-01', today=t)
    open(os.path.join(d, 'review', RL.STORE_NAME), 'w', encoding='utf-8').write(RL.dump_store(st))
    rows = {r[0]: r for r in A.dataset(d)}
    ok('모은 표: 113행 · 한 명이라도 다르다면 결론이 다르다 · AI와 비교', len(rows) == 113 and rows['N-161'][6:] == [2, 1, 1, 0, '다르다', '다름', 'I2(1)'] and rows[unsure][6:] == [1, 1, 0, 0, '맞다', '다름', ''] and rows['N-5640'][10:] == ['판정 전', '', ''], rows['N-161'])
    ok('모은 표: 이름과 메모는 들어 있지 않음', '비밀 메모' not in json.dumps(list(rows.values()), ensure_ascii=False))

print(f'AI 1차 검토 점검: {n - bad}개 통과, {bad}개 실패')
sys.exit(1 if bad else 0)
