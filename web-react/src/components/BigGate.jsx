import { bigKb, loadBig } from '../lib/mt.js';
import { useBig } from '../lib/useBig.js';
import { Btn, Card } from './ui.jsx';

/** 큰 자료가 있어야 그릴 수 있는 화면을 감싼다. 받는 동안과 못 받았을 때 무엇을 기다리는지, 무엇을 하면 되는지 알려 준다. */
export function BigGate({ keys, name, children }) {
  const st = useBig(keys);
  if (st === 'ready') return children;
  if (st === 'error') {
    return (
      <Card data-big-gate="error" role="alert">
        <p className="text-base">{name} 자료를 받지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.</p>
        <Btn className="mt-3" onClick={() => loadBig(keys)}>다시 시도</Btn>
      </Card>
    );
  }
  const mb = (bigKb(keys) / 1024).toFixed(1);
  return <Card data-big-gate="loading" role="status"><p className="text-base">{name} 자료를 불러오는 중입니다(약 {mb}MB). 한 번 받으면 다음에는 바로 열립니다.</p></Card>;
}
