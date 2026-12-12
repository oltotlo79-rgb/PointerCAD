import React, { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createAssemblyDocument } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { WorkerPoseForm } from './WorkerPoseForm.js';
import { WorkerPosePopover } from './WorkerPosePopover.js';
import { cancelWorkerPose, openWorkerPose, updateWorkerPose, type WorkerPoseDraft } from './workerPoseActions.js';

interface FormHandlers {
  readonly onKeyDown: (event: { readonly key: string; readonly nativeEvent: Pick<KeyboardEvent, 'key' | 'keyCode' | 'isComposing'>;
    readonly preventDefault: () => void; readonly stopPropagation: () => void }) => void;
  readonly onSubmit: (event: { readonly preventDefault: () => void }) => void;
  readonly onCompositionStart: () => void;
  readonly onCompositionEnd: () => void;
  readonly onPointerDownCapture: () => void;
}

function workerForm(): FormHandlers {
  let handlers: FormHandlers | undefined;
  function Probe(): null {
    const editor = WorkerPosePopover();
    if (!isValidElement<{ readonly draft: WorkerPoseDraft }>(editor) || editor.type !== WorkerPoseForm) return null;
    expect(editor.key).toBe(String(editor.props.draft.sessionId));
    const tree = WorkerPoseForm(editor.props);
    if (isValidElement<FormHandlers>(tree) && tree.type === 'form') handlers = tree.props;
    return null;
  }
  renderToStaticMarkup(<Probe />);
  if (handlers === undefined) throw new Error('Missing worker pose form');
  return handlers;
}

const state = useAppStore.getState;

function key(form: FormHandlers, value: string, keyCode: number): ReturnType<typeof vi.fn> {
  const preventDefault = vi.fn();
  form.onKeyDown({ key: value, nativeEvent: { key: value, keyCode, isComposing: false },
    preventDefault, stopPropagation: vi.fn() });
  return preventDefault;
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  state().openAssembly(createAssemblyDocument('組立'));
  openWorkerPose();
});

afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('作業員のフォームと一時編集', () => {
  it.each(['Enter', 'pointer'] as const)('IME確定直後のsubmitは無視し、後続の%sで一度だけ置く', (activation) => {
    const form = workerForm(), before = state(), draft = before.workerPoseDraft;
    if (draft === null) throw new Error('Missing worker pose draft');
    form.onCompositionStart();
    updateWorkerPose({ ...draft.input, position: ['１２．５', '0', '0'] });
    expect(key(form, 'Enter', 229)).not.toHaveBeenCalled();
    form.onCompositionEnd();
    const submitDefault = vi.fn();
    form.onSubmit({ preventDefault: submitDefault });
    expect(submitDefault).toHaveBeenCalledOnce();
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
    if (activation === 'pointer') form.onPointerDownCapture();
    else key(form, 'Enter', 13);
    form.onSubmit({ preventDefault: vi.fn() });
    form.onSubmit({ preventDefault: vi.fn() });
    expect(state().assembly?.workerPoses?.map(({ pose }) => pose.position)).toEqual([[12.5, 0, 0]]);
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
  });

  it('IMEのEscapeは変換へ渡し、次の普通のEscapeは文書履歴に触れず下書きを閉じる', () => {
    const form = workerForm(), before = state();
    form.onCompositionStart();
    expect(key(form, 'Escape', 229)).not.toHaveBeenCalled();
    expect(state().workerPoseDraft).toBe(before.workerPoseDraft);
    form.onCompositionEnd();
    expect(key(form, 'Escape', 27)).toHaveBeenCalledOnce();
    expect(state().workerPoseDraft).toBeNull();
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
  });
});

it('変換中に外から閉じて開き直しても、新フォームから置けて旧フォームは新しい下書きを確定しない', () => {
  const old = workerForm(), first = state().workerPoseDraft;
  old.onCompositionStart();
  cancelWorkerPose();
  openWorkerPose();
  expect(state().workerPoseDraft?.sessionId).not.toBe(first?.sessionId);
  const current = workerForm(), before = state();
  old.onCompositionEnd();
  old.onPointerDownCapture();
  old.onSubmit({ preventDefault: vi.fn() });
  expect(state().workerPoseDraft).toBe(before.workerPoseDraft);
  expect(state().assembly).toBe(before.assembly);
  key(current, 'Enter', 13);
  current.onSubmit({ preventDefault: vi.fn() });
  expect(state().assembly?.workerPoses).toHaveLength(1);
});
