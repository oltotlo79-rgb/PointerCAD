import { useMemo, useState } from 'react';
import type { AssemblyInterferenceReport } from '@pointercad/model';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { emptyInterferenceMessageKey, interferencePairFailureText, interferencePairKey, interferenceRows,
  interferenceScopeText } from './interferenceView.js';

function withCount(key: MessageKey, count: number): string {
  return t(key).replace('{count}', String(count));
}

function InterferenceFailures({ failures, names, displayId }: {
  readonly failures: AssemblyInterferenceReport['failures'];
  readonly names: ReadonlyMap<string, string>;
  readonly displayId: (id: string) => string;
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  return <details onToggle={(event) => { setExpanded(event.currentTarget.open); }}>
    <summary>{withCount('assembly.interference.failures', failures.length)}</summary>
    {expanded ? <dl className="pcad-interference__rows">
      {failures.map((failure) => {
        const [a, b] = failure.pair;
        return <div key={interferencePairKey(a, b)}>
          <dt title={`${displayId(a)} × ${displayId(b)}`}>{names.get(a) ?? displayId(a)} × {names.get(b) ?? displayId(b)}</dt>
          <dd>{interferencePairFailureText(failure)}</dd>
        </div>;
      })}
    </dl> : null}
  </details>;
}

export function AssemblyInterferencePanel(): React.JSX.Element | null {
  const document = useAppStore((state) => state.assembly);
  const open = useAppStore((state) => state.assemblyInterferenceOpen);
  const result = useAppStore((state) => state.assemblyInterferenceResult);
  const target = useAppStore((state) => state.assemblyInterferenceTarget);
  const selectedKey = useAppStore((state) => state.assemblyInterferenceSelectedKey);
  const progress = useAppStore((state) => state.assemblyInterferenceProgress);
  const checking = useAppStore((state) => state.isCheckingAssemblyInterference);
  const error = useAppStore((state) => state.assemblyInterferenceError);
  const names = useMemo(() => target?.names ?? new Map(document?.components.map((component) =>
    [component.id, component.name] as const) ?? []), [document, target]);
  const displayId = (id: string): string => target?.displayIds?.get(id) ?? id;
  const rows = useMemo(() => result === null ? []
    : interferenceRows(result, (id) => names.get(id) ?? id), [result, names]);
  if (document === null || !open) return null;
  const emptyKey = result === null || checking ? null : emptyInterferenceMessageKey(result);
  const ignored = result?.skips.filter((skip) => skip.reason === 'ignored').length ?? 0;

  return (
    <section className="pcad-interference" aria-label={t('assembly.interference.title')}>
      <header className="pcad-interference__header">
        <strong>{t('assembly.interference.title')}</strong>
        <button title={t('controlGuide.button.interferenceClose')} type="button" className="pcad-button pcad-interference__close"
          aria-label={t('assembly.interference.close')}
          onClick={() => { useAppStore.getState().closeAssemblyInterference(); }}>
          <span aria-hidden="true">×</span>
        </button>
      </header>
      {target === null ? null : <p title={target.pair?.map(displayId).join(' × ')}>{interferenceScopeText(target)}</p>}
      {checking ? (
        <div className="pcad-interference__progress" role="status">
          <span className="pcad-spinner" aria-hidden="true" />
          <span>{t('assembly.interference.checking')}</span>
          {progress === null ? null : <span>{progress.completedPairs}/{progress.totalPairs}</span>}
        </div>
      ) : null}
      {error === null ? null : <p className="pcad-panel__error" role="alert">{error}</p>}
      {emptyKey === null ? null : <p className="pcad-interference__empty">{t(emptyKey)}</p>}
      <div className="pcad-interference__rows">
        {rows.map((row) => (
          <button title={t('controlGuide.button.interferencePair')} type="button" className="pcad-interference__row" key={row.key}
            aria-pressed={selectedKey === row.key}
            onClick={() => { useAppStore.getState().selectAssemblyInterference(row.key); }}>
            <span title={`${displayId(row.pair.aComponentId)} × ${displayId(row.pair.bComponentId)}`}>{row.aName} × {row.bName}</span>
            <strong>{row.volumeText}</strong>
          </button>
        ))}
      </div>
      {result === null ? null : (
        <footer>
          <div className="pcad-interference__summary">
            <span>{withCount('assembly.interference.checked', result.checkedPairCount)}</span>
            <span>{withCount('assembly.interference.ignored', ignored)}</span>
          </div>
          {result.skippedPairCount === ignored ? null
            : <p>{withCount('assembly.interference.excluded', result.skippedPairCount - ignored)}</p>}
          {result.pendingPairCount === 0 ? null
            : <p>{withCount('assembly.interference.pending', result.pendingPairCount)}</p>}
          {result.failures.length === 0 ? null
            : <InterferenceFailures key={result.requestId} failures={result.failures} names={names} displayId={displayId} />}
        </footer>
      )}
    </section>
  );
}
