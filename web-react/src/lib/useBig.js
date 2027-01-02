import { useEffect, useSyncExternalStore } from 'react';
import { bigStatus, loadBig, onBig } from './mt.js';

// 화면마다 같은 목록을 쓰도록 여기서 한 번만 정한다.
export const NEW = ['new'], PROD = ['product'], BOTH = ['new', 'product'];

/** 큰 자료(new · product)가 필요한 화면이 쓴다: 그려지는 순간 받기 시작하고 상태를 돌려준다. on 이 false 면 아직 받지 않는다. */
export function useBig(keys, on = true) {
  const id = keys.join();
  const st = useSyncExternalStore(onBig, () => bigStatus(keys));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (on) loadBig(keys); }, [id, on]);
  return st;
}
