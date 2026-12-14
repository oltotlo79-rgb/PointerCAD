import { useEffect, useState } from 'react';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import type { ExchangeKernel } from './exchangeFile.js';

interface IgesProbe {
  readonly kernel: ExchangeKernel;
  readonly available: boolean;
}

/** Probe the attached worker when an exchange panel opens. */
export function useIgesSupport(): 'checking' | 'supported' | 'unavailable' {
  const kernel = useAppStore(state => state.exchangeKernel);
  const [probe, setProbe] = useState<IgesProbe | null>(null);
  useEffect(() => {
    if (kernel?.supportsIges === undefined) return;
    let current = true;
    void kernel.supportsIges().then(available => {
      if (current) setProbe({ kernel, available });
    }, () => {
      if (current) setProbe({ kernel, available: false });
    });
    return () => { current = false; };
  }, [kernel]);
  if (kernel?.supportsIges === undefined) return 'unavailable';
  if (probe?.kernel !== kernel) return 'checking';
  return probe.available ? 'supported' : 'unavailable';
}

/**
 * IGES の釦を押せない理由(確かめている間・扱えない時)。押せる時は undefined。
 * 書き出し・読み込みの窓は、答えによらず IGES の釦を同じ所に置き、押せない間はこの文を title に出す(答えが来た時に後ろの釦を動かさない)。
 */
export function igesBlockedGuide(support: ReturnType<typeof useIgesSupport>): string | undefined {
  if (support === 'supported') return undefined;
  return t(support === 'checking' ? 'exchange.igesChecking' : 'exchangeError.igesUnavailable');
}
