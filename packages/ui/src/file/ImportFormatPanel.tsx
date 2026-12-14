import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { importFile } from './exchangeActions.js';
import { IMPORT_FILE_KINDS, type ImportFileKind } from './exchangeFile.js';
import { igesBlockedGuide, useIgesSupport } from './useIgesSupport.js';
import { useMountedPanelFit } from '../sketch/useViewportFit.js';
import './importFormat.css';

/** ファイルを開く前の形式選択。DWGではファイル選択を起動せず、変換手順を出す。 */
export function ImportFormatPanel({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null);
  const formRef = useMountedPanelFit<HTMLFormElement>(); // 画面の中へ収める(X-11)
  const [dwg, setDwg] = useState(false);
  const igesSupport = useIgesSupport();
  const igesAvailable = igesSupport === 'supported';
  // IGES の釦は、確かめている間・扱えない時も同じ所に押せない形で置く(答えが来た時に後ろの釦を動かさない)。
  const igesGuide = igesBlockedGuide(igesSupport);
  const documentId = useAppStore(state => state.document.id);
  useEffect(() => {
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && container.current !== null && !container.current.contains(event.target)) onClose();
    };
    globalThis.addEventListener('pointerdown', outside);
    return () => { globalThis.removeEventListener('pointerdown', outside); };
  }, [onClose]);
  const initialDocumentId = useRef(documentId);
  useEffect(() => { if (documentId !== initialDocumentId.current) onClose(); }, [documentId, onClose]);
  const choose = (kind?: ImportFileKind): void => {
    if (kind === 'dwg') { setDwg(true); return; }
    // The common picker freezes its extension filter when it opens.
    if (kind === undefined && igesSupport === 'checking') return;
    onClose();
    void importFile(kind, igesAvailable);
  };
  return <div className="pcad-menu pcad-menu--exchange" ref={container}>
    <form ref={formRef} className="pcad-menu__panel pcad-exchange pcad-import-format" aria-label={t('exchange.importTitle')}
      data-help-topic="dxf" onSubmit={event => { event.preventDefault(); if (!dwg) choose(); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <span className="pcad-exchange__title">{t('exchange.importTitle')}</span>
      <p className="pcad-exchange__notice">{t('exchange.chooseImportFormat')}</p>
      <button title={t('controlGuide.button.importChoose')} type="button" className="pcad-button pcad-button--action"
        aria-disabled={igesSupport === 'checking'} autoFocus onClick={() => { choose(); }}>{t('exchange.chooseImportFile')}</button>
      <div className="pcad-import-format__kinds" role="group" aria-label={t('exchange.format')}>
        {IMPORT_FILE_KINDS.map(kind => <button title={kind === 'iges' && igesGuide !== undefined ? igesGuide
          : t(kind === 'dwg' ? 'controlGuide.button.importDwg' : 'controlGuide.button.importFormat')} key={kind} type="button" className="pcad-button pcad-button--action"
          aria-disabled={kind === 'iges' && igesGuide !== undefined ? true : undefined}
          onClick={() => { if (kind !== 'iges' || igesGuide === undefined) choose(kind); }} aria-pressed={kind === 'dwg' && dwg}>
          {kind === 'glb' ? 'glTF' : kind.toUpperCase()}{kind === 'dwg' ? ` (${t('exchange.conversionRequired')})` : ''}
        </button>)}
      </div>
      {dwg ? <div className="pcad-import-format__guide" role="status">
        <p>{t('exchange.dwgGuide')}</p>
        <button title={t('controlGuide.button.importDwgHelp')} type="button" className="pcad-button pcad-button--action" onClick={() => {
          useAppStore.getState().openHelpTopic('dxf');
        }}>{t('exchange.dwgHelp')}</button>
        <button title={t('controlGuide.button.importConvertedDxf')} type="button" className="pcad-button pcad-button--action" onClick={() => { choose('dxf'); }}>{t('exchange.chooseConvertedDxf')}</button>
      </div> : null}
      <button title={t('controlGuide.button.importClose')} type="button" className="pcad-button pcad-button--action" onClick={onClose}>{t('exchange.cancel')}</button>
    </form>
  </div>;
}
