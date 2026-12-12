import { useRef } from 'react';

import { t } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useAppStore } from '../store/useAppStore.js';
import { compositionFormProps } from './pickerFormHandlers.js';
import { WorkerPoseFields } from './WorkerPoseFields.js';
import { cancelWorkerPose, commitWorkerPose, currentWorkerPoseDraft, removeWorkerPose, selectWorkerPose, updateWorkerPose, workerPoseOfDraft, type WorkerPoseDraft } from './workerPoseActions.js';

export function WorkerPoseForm({ draft }: { readonly draft: WorkerPoseDraft }): React.JSX.Element {
  const root = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLSelectElement>(null);
  const composing = useRef(false);
  const compositionKey = useRef(false);
  useDialogFocus(() => root.current, true, { initial: () => first.current });
  const canCommit = workerPoseOfDraft(draft) !== null;
  const inSession = (action: () => void): void => {
    if (currentWorkerPoseDraft(useAppStore.getState())?.sessionId === draft.sessionId) action();
  };
  const cancel = () => inSession(cancelWorkerPose);
  return <form ref={root} className="pcad-popover" role="dialog" aria-label={t('assembly.worker.title')}
    style={{ left: '16px', top: '16px', maxHeight: 'calc(100% - 32px)', overflowY: 'auto' }}
    {...compositionFormProps({ composing, compositionKey }, () => inSession(commitWorkerPose), cancel)}>
    <DraggableWindowTitle className="pcad-popover__title">{t('assembly.worker.title')}</DraggableWindowTitle>
    <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.worker.target')}</span>
      <select ref={first} className="pcad-field__input" value={draft.record?.id ?? ''} title={t('assembly.worker.targetGuide')}
        onChange={(event) => inSession(() => selectWorkerPose(event.currentTarget.value))}>
        <option value="">{t('assembly.worker.new')}</option>
        {draft.assembly.workerPoses?.map((record, index) => <option key={record.id} value={record.id}>
          {t('assembly.worker.option').replace('{number}', String(index + 1)).replace('{height}', String(record.pose.heightMm / 10))}
        </option>)}
      </select>
    </label>
    <WorkerPoseFields value={draft.input} onChange={(input) => inSession(() => updateWorkerPose(input))} />
    <div className="pcad-popover__actions">
      <button type="button" className="pcad-button"
        onClick={() => useAppStore.getState().viewCameraController?.fit('all', [])} title={t('assembly.worker.fitGuide')}>{t('assembly.worker.fit')}</button>
      <button type="submit" className="pcad-button pcad-button--action" disabled={!canCommit} title={t(draft.record === null ? 'assembly.worker.placeGuide' : 'assembly.worker.applyGuide')}>
        {t(draft.record === null ? 'assembly.place.commit' : 'assembly.worker.apply')}
      </button>
      {draft.record === null ? null : <button type="button" className="pcad-button" onClick={() => inSession(removeWorkerPose)} title={t('assembly.worker.removeGuide')}>{t('assembly.worker.remove')}</button>}
      <button type="button" className="pcad-button" onClick={cancel} title={t('assembly.worker.cancelGuide')}>{t('assembly.place.cancel')}</button>
    </div>
  </form>;
}
