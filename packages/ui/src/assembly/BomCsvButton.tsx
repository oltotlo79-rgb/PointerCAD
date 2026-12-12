import type { AssemblyDocument, BomColumnId } from '@pointercad/model';
import { useEffect, useRef, useState } from 'react';
import { serializeCsvReport } from '../file/csvReport.js';
import { saveFileAsThrough } from '../file/fileGateway.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import type { BomTableRow } from './bomTableRows.js';

export const BOM_SOURCE_LABELS = ['assembly.bom.column.standardNumber', 'assembly.bom.column.sourceCheck'] as const;

interface BomCsvProps {
  readonly document: AssemblyDocument;
  readonly requiresCatalog: boolean;
  readonly disabled: boolean;
  readonly rows: readonly BomTableRow[];
  readonly columns: readonly BomColumnId[];
  readonly labels: Readonly<Record<BomColumnId, MessageKey>>;
}

export function BomCsvButton({ document, rows, columns, labels, requiresCatalog, disabled }: BomCsvProps): React.JSX.Element {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ owner: AssemblyDocument; key: MessageKey; error: boolean } | null>(null);
  useEffect(() => () => { pending.current?.abort(); }, []);

  const save = async (): Promise<void> => {
    const { fileGateway } = useAppStore.getState();
    const controller = new AbortController();
    const isCurrent = (): boolean => {
      const state = useAppStore.getState();
      return !controller.signal.aborted && state.assembly === document && state.fileGateway === fileGateway
        && (!requiresCatalog || state.assemblyView?.sourceDocument === document);
    };
    if (disabled || pending.current !== null || !isCurrent()) return;
    pending.current = controller;
    setBusy(true); setNotice(null);
    const unsubscribe = useAppStore.subscribe(() => { if (!isCurrent()) controller.abort(); });
    try {
      const data = [[...columns.map((id) => t(labels[id])), ...BOM_SOURCE_LABELS.map(t)],
        ...rows.map((row) => [...columns.map((id) => row.cells[id]), ...(row.standardCells ?? ['', ''])])];
      const saved = await saveFileAsThrough(fileGateway, 'assembly-bom.csv', 'csv', serializeCsvReport(data), { signal: controller.signal, isCurrent });
      if (isCurrent()) setNotice({ owner: document,
        key: saved ? 'assembly.bom.csv.saved' : 'assembly.bom.csv.cancelled', error: false });
    } catch {
      if (isCurrent()) setNotice({ owner: document, key: 'assembly.bom.csv.failed', error: true });
    } finally {
      unsubscribe();
      pending.current = null;
      setBusy(false);
    }
  };
  return <>
    <button type="button" className="pcad-button" disabled={disabled || busy} title={t('assembly.bom.csv.exportGuide')} onClick={() => { void save(); }}>
      {t('assembly.bom.csv.export')}
    </button>
    {notice?.owner === document ? <p role={notice.error ? 'alert' : 'status'}>{t(notice.key)}</p> : null}
  </>;
}
