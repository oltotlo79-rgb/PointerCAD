import { useRef } from 'react';
import { t } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useAppStore } from '../store/useAppStore.js';
import { chooseWeldMeshReplacement, confirmWeldMeshReplacement, dismissWeldMeshGuide,
  returnFromWeldMeshGuide, weldMeshReturnReady } from './weldMeshReplacement.js';

const ISSUES = {
  file: 'assembly.weldMesh.issue.file',
  shape: 'assembly.weldMesh.issue.shape',
  references: 'assembly.weldMesh.issue.references',
  stale: 'assembly.weldMesh.issue.stale',
} as const;

export function WeldMeshReplacementPopover(): React.JSX.Element | null {
  const guide = useAppStore(state => state.assemblyWeldMeshGuide);
  const activeId = useAppStore(state => state.activeDocumentId);
  const returnReady = useAppStore(weldMeshReturnReady);
  const visible = guide !== null && guide.target.documentId === activeId;
  const root = useRef<HTMLDivElement>(null);
  useDialogFocus(() => root.current, visible);
  if (guide === null || !visible) return null;
  const title = t('assembly.weldMesh.title');
  const help = guide.phase === 'done' ? t('assembly.weldMesh.done')
    : guide.phase === 'opening' ? t('assembly.weldMesh.opening')
      : guide.phase === 'confirm' ? t('assembly.weldMesh.confirmText').replace('{name}', guide.nextName)
        : t(guide.target.meshOnly ? 'assembly.weldMesh.meshOnly' : 'assembly.weldMesh.mixed');
  return <div className="pcad-popover" ref={root} role="dialog" aria-label={title} style={{ left: '16px', top: '16px' }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismissWeldMeshGuide(guide);
      } else if (event.key === 'Enter') {
        event.stopPropagation();
      }
    }}>
    <DraggableWindowTitle className="pcad-popover__title">{title}</DraggableWindowTitle>
    <p>{t('assembly.weldMesh.target').replace('{name}', guide.target.name).replace('{path}', guide.target.path.join(' → '))}</p>
    <p className="pcad-popover__hint">{help}</p>
    {guide.phase === 'choose' && guide.issue !== undefined
      ? <p role="alert">{t(ISSUES[guide.issue])}</p> : null}
    <div className="pcad-popover__actions">
      {guide.phase === 'choose' && guide.target.meshOnly && guide.issue !== 'stale'
        ? <button type="button" className="pcad-button pcad-button--action" title={t('assembly.weldMesh.choose')}
          onClick={() => { void chooseWeldMeshReplacement(guide); }}>
          {t('assembly.weldMesh.choose')}
        </button> : null}
      {guide.phase === 'confirm'
        ? <button type="button" className="pcad-button pcad-button--action" title={t('assembly.weldMesh.confirm')}
          onClick={() => confirmWeldMeshReplacement(guide)}>
          {t('assembly.weldMesh.confirm')}
        </button> : null}
      <button type="button" className="pcad-button" disabled={!returnReady}
        title={t(guide.phase === 'done' ? 'assembly.weldMesh.reselect' : 'assembly.weldMesh.back')}
        onClick={() => returnFromWeldMeshGuide(guide)}>
        {t(guide.phase === 'done' ? 'assembly.weldMesh.reselect' : 'assembly.weldMesh.back')}
      </button>
    </div>
  </div>;
}
