import { useLayoutEffect, useRef } from 'react';
import { t } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { leaveDialogFocus } from '../shell/dialogFocusRules.js';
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
  const chooseButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  useDialogFocus(() => root.current, visible);
  // 押した釦は段が替わると消え、焦点は body へ落ちる(Firefox では外れた釦に残る)。焦点の在る窓だけが溶接の窓より上に出る
  // (appShell.css の :focus-within)ので、段が替わるたびと「選び直す」が使えるようになった時に、次に押す釦(出ていれば「選ぶ」か
  // 「差し替え」、無ければ「戻る」)へ焦点を戻す。戻すのは、閉じた窓が開いた元へ焦点を戻す時と同じ決まり(leaveDialogFocus)で、
  // 焦点が案内の中・body・文書から外れた物の時だけ。利用者が案内の外(溶接の窓の欄・木・3D など)へ移した焦点は奪わない。
  // useDialogFocus は開け閉めの時だけ動く(C-03)。使えない釦は焦点を受けない。
  useLayoutEffect(() => {
    const panel = root.current;
    if (panel === null) return;
    leaveDialogFocus({ owns: node => node instanceof Node && panel.contains(node), first: () => null }, document.activeElement,
      document.body, chooseButton.current ?? confirmButton.current ?? backButton.current, null);
  }, [guide, returnReady]);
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
        ? <button ref={chooseButton} type="button" className="pcad-button pcad-button--action" title={t('assembly.weldMesh.choose')}
          onClick={() => { void chooseWeldMeshReplacement(guide); }}>
          {t('assembly.weldMesh.choose')}
        </button> : null}
      {guide.phase === 'confirm'
        ? <button ref={confirmButton} type="button" className="pcad-button pcad-button--action" title={t('assembly.weldMesh.confirm')}
          onClick={() => confirmWeldMeshReplacement(guide)}>
          {t('assembly.weldMesh.confirm')}
        </button> : null}
      <button ref={backButton} type="button" className="pcad-button" disabled={!returnReady}
        title={t(guide.phase === 'done' ? 'assembly.weldMesh.reselect' : 'assembly.weldMesh.back')}
        onClick={() => returnFromWeldMeshGuide(guide)}>
        {t(guide.phase === 'done' ? 'assembly.weldMesh.reselect' : 'assembly.weldMesh.back')}
      </button>
    </div>
  </div>;
}
