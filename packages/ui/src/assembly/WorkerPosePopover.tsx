import { useAppStore } from '../store/useAppStore.js';
import { WorkerPoseForm } from './WorkerPoseForm.js';
import { currentWorkerPoseDraft } from './workerPoseActions.js';

/** Mount the form per editing session, even when close and reopen share one store render. */
export function WorkerPosePopover(): React.JSX.Element | null {
  const draft = useAppStore(currentWorkerPoseDraft);
  return draft === null ? null : <WorkerPoseForm key={draft.sessionId} draft={draft} />;
}
