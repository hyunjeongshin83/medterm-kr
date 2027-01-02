#!/usr/bin/env python3
"""AI 1차 검토: 약사가 보기 전에 AI가 검수 항목 113개를 먼저 읽고 의견을 남긴다. 약사 검수를 대신하지 않는다.

흐름
  ① python3 -I tools/ai_prereview.py --packet 검토묶음.json
       검수 항목마다 대조할 근거를 붙인 묶음을 만든다(약사법: 현행 조문 글 · 성분/상품명: 심평원 약가마스터·확장 수록과 맞춰 본 결과). 네트워크를 쓰지 않는다.
  ② 검토묶음을 AI(예: Claude Code)에게 주고 항목마다 의견을 받는다 → 답.json  {"L-2_1": {"v": "ok|diff|unsure", "why": "이유 한두 문장"}, …}
  ③ python3 -I tools/ai_prereview.py --apply 답.json --made 2027-01-01
       빠진 항목·모르는 항목·형식을 검사하고 data/review/ai_prereview.json 에 저장한다. 항목의 내용 표시(h)를 함께 적어, 사전이 바뀐 항목의 의견은 화면에 나오지 않는다.
  ④ python3 build/make_bundle.py → 웹 빌드
  점검:   python3 -I tools/ai_prereview.py --check     (내용이 바뀌어 다시 검토할 항목을 알려 준다)
  모으기: python3 -I tools/ai_prereview.py --dataset 검수데이터.csv     (항목 · AI 의견 · 약사 판정을 한 표로. 면허를 확인해 합친 판정만 센다)

원칙: AI 의견은 2·3단계(약사 확인·검수 완료)에 세지 않는다. 화면에서는 약사가 먼저 판정한 뒤에만 보여 준다(AI 의견에 끌려가지 않게).
"""
import argparse, csv, datetime, importlib.util, io, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'build'))
import review_lib as RL  # noqa: E402

MAX_WHY = 200
HOW = {'names': '심평원 약가마스터·위키데이터에서 뽑은 이름과 비교했습니다. 식약처 허가 정보는 보지 않았습니다.', 'law': '현행 약사법 조문(시행 2026-12-23)과 풀이를 문장마다 비교했습니다.'}
V_KO = {'ok': '맞다', 'diff': '다르다', 'unsure': '모르겠다'}


def _mod(name, *rel):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ROOT, *rel))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def packet(data_dir):
    items = RL.build_items(data_dir)['items']
    nc = _mod('names_check', 'tools', 'names_check.py')
    core, ext, prod = nc.load()
    vt = {r['rxcui']: r for r in nc.vtm_names(core, ext)}
    br = {(r['en'], r['brand']): r for r in nc.brand_names(core, ext, prod)}
    law = {}
    for head, body in re.findall(r'^\[([^\]\n]+)\]\n(.*?)(?=^\[(?:제|시행 예정)|\Z)', open(os.path.join(ROOT, 'build', 'law_source', 'yaksabeop_20261223.txt'), encoding='utf-8').read(), re.S | re.M):
        law.setdefault(re.search(r'제\d+조(?:의\d+)?$', head)[0], []).append({'판': head, '글': body.strip()})
    out = []
    for it in items['names']:
        if it['k'] == 'ing':
            r = vt[it['id'].split('-', 1)[1]]
            out.append({'id': it['id'], '물음': '이 한글 성분명이 맞습니까?', '영문': it['en'], '한글': it['ko'], '다른 표기': it['alt'], '근거': {'심평원·위키데이터의 한글 이름': r['ext_ko'][:6]}})
        else:
            r = br[(it['en'], it['b'])]
            out.append({'id': it['id'], '물음': '이 상품명이 이 성분의 국내 상품명으로 맞습니까?', '상품명': it['b'], '성분': it['ko'], '영문': it['en'], '근거': {'심평원 품목 수(취소 제외)': r['n_products'], '예': r['example'], '연결': r['status']}})
    for it in items['law']:
        art = re.match(r'제\d+조(?:의\d+)?', it['a'])[0]
        out.append({'id': it['id'], '물음': '원문과 비교해 이 쉬운 풀이가 맞습니까?', '조문': it['a'], '용어': it['t'], '시행 상태': it['st'], '시행일': it.get('eff', ''), '쉬운 풀이': it['pl'], '현행 조문(옮긴 부분)': law.get(art, [])})
    return out


def apply(answers, data_dir, made):
    items = RL.build_items(data_dir)['items']
    known = {it['id']: (sid, it['h']) for sid, lst in items.items() for it in lst}
    if not isinstance(answers, dict):
        raise RL.ReviewError('답이 JSON 객체가 아닙니다')
    miss, unknown = [i for i in known if i not in answers], [i for i in answers if i not in known]
    if miss or unknown:
        raise RL.ReviewError(f'빠진 항목 {len(miss)}개 {miss[:5]} · 모르는 항목 {len(unknown)}개 {unknown[:5]}')
    out = {sid: {} for sid in items}
    for iid, (sid, h) in known.items():
        a = answers[iid]
        if not isinstance(a, dict) or a.get('v') not in RL.VERDICTS:
            raise RL.ReviewError(f'{iid}: v 는 {"/".join(RL.VERDICTS)} 중 하나여야 합니다')
        out[sid][iid] = {'h': h, 'v': a['v'], 'why': RL.clean_text(a.get('why'), MAX_WHY, f'{iid} 이유', required=True, one_line=False)}
    datetime.date.fromisoformat(made)
    return {'meta': {'schema': 1, 'made': made, 'how': HOW, 'note': 'AI가 약사보다 먼저 읽고 남긴 참고 의견입니다. 약사의 판정이 아니며 검수 2·3단계에 세지 않습니다. 만든 법은 tools/ai_prereview.py 에 있습니다.'}, 'items': out}


def check(ai, data_dir):
    """(오류, 다시 검토할 항목 id)."""
    items = RL.build_items(data_dir)['items']
    errs, redo = [], []
    if ai.get('meta', {}).get('schema') != 1:
        errs.append('형식(meta.schema)이 맞지 않습니다')
    for sid, lst in items.items():
        got = ai.get('items', {}).get(sid, {})
        errs += [f'{i}: 사전에 없는 항목' for i in got if i not in {it['id'] for it in lst}]
        for it in lst:
            a = got.get(it['id'])
            if not a or a.get('h') != it['h']:
                redo.append(it['id'])
            elif a.get('v') not in RL.VERDICTS or not isinstance(a.get('why'), str) or not 1 <= len(a['why']) <= MAX_WHY:
                errs.append(f"{it['id']}: 의견 형식이 맞지 않습니다")
    return errs, redo


HEAD = ['항목번호', '범위', '물음 대상', '사전 내용', 'AI 의견', 'AI 이유', '약사 수', '맞다', '다르다', '모르겠다', '약사 결론', 'AI와 약사가 같은가', '어긋난 기준(수)']


def dataset(data_dir):
    """항목마다 한 줄. 면허 확인일이 있는 검수 기록 가운데 지금 내용에 대한 판정만 센다. 이름·메모는 넣지 않는다."""
    items = RL.build_items(data_dir)
    ai = RL.load_ai(os.path.join(data_dir, 'review', RL.AI_NAME), items) or {'items': {}}
    store = RL.load_store(os.path.join(data_dir, 'review', RL.STORE_NAME))
    rows = []
    for sid, lst in items['items'].items():
        for it in lst:
            got = [r['answers'][it['id']] for r in store.get('reviews', []) if r['scope'] == sid and r.get('verified_on') and r['answers'].get(it['id'], {}).get('h') == it['h']]
            vs = [a['v'] for a in got]
            n = {v: vs.count(v) for v in RL.VERDICTS}
            codes = [c for a in got for c in a.get('c', [])]
            end = '' if not vs else 'diff' if n['diff'] else 'ok' if n['ok'] else 'unsure'
            a = ai['items'].get(sid, {}).get(it['id'], {})
            what, text = (f"{it['a']} {it['t']}", it['pl']) if sid == 'law' else (it['en'], it.get('b') or it['ko'])
            rows.append([it['id'], RL.SCOPE_LABEL[sid], what, text, V_KO.get(a.get('v'), ''), a.get('why', ''), len(vs), n['ok'], n['diff'], n['unsure'], V_KO.get(end, '판정 전'),
                         '' if not (end and a) else '같음' if end == a['v'] else '다름', ' '.join(f'{c}({codes.count(c)})' for c in sorted(set(codes)))])
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--packet', metavar='파일'); g.add_argument('--apply', metavar='답.json'); g.add_argument('--check', action='store_true'); g.add_argument('--dataset', metavar='CSV')
    ap.add_argument('--made', default=datetime.date.today().isoformat(), help='검토한 날(YYYY-MM-DD)')
    ap.add_argument('--data-dir', default=os.path.join(ROOT, 'data'))
    a = ap.parse_args(argv)
    path = os.path.join(a.data_dir, 'review', RL.AI_NAME)
    try:
        if a.packet:
            p = packet(a.data_dir)
            json.dump(p, open(a.packet, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
            print(f'{a.packet}: {len(p)}개 항목')
        elif a.apply:
            o = apply(json.load(open(a.apply, encoding='utf-8')), a.data_dir, a.made)
            open(path, 'w', encoding='utf-8', newline='\n').write(json.dumps(o, ensure_ascii=False, indent=1) + '\n')
            for sid, m in o['items'].items():
                print(RL.SCOPE_LABEL[sid], {V_KO[v]: sum(1 for x in m.values() if x['v'] == v) for v in RL.VERDICTS})
        elif a.check:
            errs, redo = check(json.load(open(path, encoding='utf-8')), a.data_dir)
            print('\n'.join(errs) if errs else '형식 이상 없음', f'· 다시 검토할 항목 {len(redo)}개', ', '.join(redo[:20]))
            return 1 if errs or redo else 0
        else:
            buf = io.StringIO(newline='')
            w = csv.writer(buf); w.writerow(HEAD); w.writerows(dataset(a.data_dir))
            open(a.dataset, 'wb').write(('\ufeff' + buf.getvalue()).encode('utf-8'))
            print(f'{a.dataset}: {len(dataset(a.data_dir))}행')
    except (RL.ReviewError, ValueError, OSError) as e:
        print(f'오류: {e}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
