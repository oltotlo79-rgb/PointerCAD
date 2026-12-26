/**
 * 置いた部品の位置と向きを打つ欄(R-10)。プロパティ区画の部品の節の畳んだ見出し「位置と向きを打つ」。開いた時の欄の初めは
 * 今の位置の式と向きの角度。打つと動く部品の数か断る理由を予告し、確定は予告と同じ入力で計画を作り直して、通った時だけ
 * 文書を 1 回入れる(元に戻す 1 回で戻る)。中身の計算と確定は componentPose.ts。ほかの操作の途中は押せない(部品を回す欄と同じ条件)。
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AssemblyComponent, AssemblyDocument } from '@pointercad/model';

import { isCompositionKey } from '../commands/compositionKey.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  commitComponentPose, componentPoseDraft, poseDocument, previewComponentPose, type ComponentPoseDraft, type ComponentPosePreview,
  type ComponentPoseRejection,
} from './componentPose.js';
import { componentRotationBusy } from './componentRotationOpen.js';

const REASON_KEYS: Readonly<Record<ComponentPoseRejection, MessageKey>> = {
  unknownComponent: 'propertyPanel.assemblyPose.reason.unknownComponent', noChange: 'propertyPanel.assemblyPose.reason.noChange',
  referenced: 'propertyPanel.assemblyPose.reason.referenced', groupFixed: 'propertyPanel.assemblyPose.reason.groupFixed',
  nonFinitePlacement: 'propertyPanel.assemblyPose.reason.nonFinitePlacement',
};
const ISSUE_KEYS: Readonly<Record<NonNullable<ComponentPosePreview['issue']>, MessageKey>> = {
  position: 'propertyPanel.assemblyPose.issue.position', angle: 'propertyPanel.assemblyPose.issue.angle',
};
const POSITION_KEYS: readonly MessageKey[] = ['propertyPanel.assemblyPose.positionX', 'propertyPanel.assemblyPose.positionY',
  'propertyPanel.assemblyPose.positionZ'];
const ANGLE_KEYS: readonly MessageKey[] = ['propertyPanel.assemblyPose.angleX', 'propertyPanel.assemblyPose.angleY',
  'propertyPanel.assemblyPose.angleZ'];
const AXIS_INDICES = [0, 1, 2] as const;

/** 予告の文: 欄の読めない理由、断る理由、または動く部品の数(組のほかの部品の式が数に置き換わる時はその数も)。 */
function previewText(preview: ComponentPosePreview): string {
  if (preview.issue !== null) return t(ISSUE_KEYS[preview.issue]);
  const plan = preview.plan;
  if (plan === null) return '';
  if (!plan.ok) return t(REASON_KEYS[plan.reason]).replace('{count}', String(plan.count));
  const summary = t('propertyPanel.assemblyPose.summary').replace('{count}', String(plan.movedIds.length));
  return plan.formulaCount === 0 ? summary
    : `${summary} ${t('propertyPanel.assemblyPose.rewriteFormula').replace('{count}', String(plan.formulaCount))}`;
}

interface PoseProps {
  readonly document: AssemblyDocument;
  readonly component: AssemblyComponent;
}

interface PoseFieldActions {
  readonly onCancel: () => void;
  readonly onCommit: (draft: ComponentPoseDraft, fieldName: string | null) => void;
}

function PoseFields({ document, component, onCancel, onCommit }: PoseProps & PoseFieldActions): React.JSX.Element {
  const composing = useRef(false);
  const compositionKey = useRef(false);
  const busy = useAppStore(componentRotationBusy);
  const [draft, setDraft] = useState<ComponentPoseDraft>(() => componentPoseDraft(component));
  const preview = useMemo(() => previewComponentPose(document, component.id, draft), [document, component.id, draft]);
  const setAt = (field: keyof ComponentPoseDraft, index: 0 | 1 | 2, value: string): void => {
    const next: [string, string, string] = [...draft[field]];
    next[index] = value;
    setDraft({ ...draft, [field]: next });
  };
  return (
    <form className="pcad-coupling-form" aria-label={t('propertyPanel.assemblyPose.title')}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }}
      onPointerDownCapture={() => { compositionKey.current = false; }}
      onKeyDown={(event) => {
        compositionKey.current = composing.current || isCompositionKey(event.nativeEvent);
        if (compositionKey.current || event.key !== 'Escape' || busy) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (composing.current || compositionKey.current) return;
        const form = event.currentTarget;
        const active = form.ownerDocument.activeElement;
        onCommit(draft, active instanceof HTMLInputElement && active.form === form ? active.name : null);
      }}>
      {AXIS_INDICES.map((index) => <label key={`position-${String(index)}`} className="pcad-field">
        <span className="pcad-field__label">{t(POSITION_KEYS[index] ?? 'propertyPanel.assemblyPose.positionX')}</span>
        <input className="pcad-field__input" name={`position-${String(index)}`} data-testid={`assembly-pose-position-${String(index)}`}
          value={draft.position[index]}
          title={t('propertyPanel.assemblyPose.positionGuide')} onChange={(event) => { setAt('position', index, event.currentTarget.value); }} />
      </label>)}
      {AXIS_INDICES.map((index) => <label key={`angle-${String(index)}`} className="pcad-field">
        <span className="pcad-field__label">{t(ANGLE_KEYS[index] ?? 'propertyPanel.assemblyPose.angleX')}</span>
        <input className="pcad-field__input" name={`angle-${String(index)}`} data-testid={`assembly-pose-angle-${String(index)}`}
          value={draft.angles[index]}
          title={t('propertyPanel.assemblyPose.angleGuide')} onChange={(event) => { setAt('angles', index, event.currentTarget.value); }} />
      </label>)}
      <p role="status">{previewText(preview)}</p>
      {component.fixed ? <p>{t('propertyPanel.assemblyPose.fixedGuide')}</p> : null}
      <button type="submit" className="pcad-button" data-testid="assembly-pose-commit" disabled={busy || preview.plan?.ok !== true}
        title={t('propertyPanel.assemblyPose.commitGuide')}>{t('propertyPanel.assemblyPose.commit')}</button>
      <button type="button" className="pcad-button" onClick={onCancel} title={t('propertyPanel.assemblyPose.cancelGuide')}>{t('propertyPanel.assemblyPose.cancel')}</button>
    </form>
  );
}

/**
 * 部品の節の畳んだ見出し「位置と向きを打つ」。開いた時だけ欄を作る。配置が替わった時(確定・元に戻す・ほかの操作)は、
 * 欄を今の配置から作り直す(配置の中身を鍵にする)。
 */
export function ComponentPoseForm(props: PoseProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const { document } = props;
  const view = useAppStore((state) => state.assemblyView);
  const posed = useMemo(() => poseDocument(document, view), [document, view]);
  const component = posed.components.find(({ id }) => id === props.component.id) ?? props.component;
  const poseKey = placementKey(component);
  const focusAfterCommit = useRef<{ readonly componentId: string; readonly poseKey: string; readonly fieldName: string | null } | null>(null);
  useLayoutEffect(() => {
    const pending = focusAfterCommit.current;
    if (pending === null || pending.poseKey === poseKey) return;
    focusAfterCommit.current = null;
    const section = details.current;
    if (!open || pending.componentId !== component.id || section === null) return;
    const active = section.ownerDocument.activeElement;
    if (active !== null && active !== section.ownerDocument.body && !section.contains(active)) return;
    const form = section.querySelector('form');
    const field = pending.fieldName === null ? null : form?.elements.namedItem(pending.fieldName);
    if (field instanceof HTMLInputElement && !field.disabled) field.focus();
    else summary.current?.focus();
  }, [component.id, open, poseKey]);

  const commit = (draft: ComponentPoseDraft, fieldName: string | null): void => {
    if (focusAfterCommit.current !== null) return;
    focusAfterCommit.current = { componentId: component.id, poseKey, fieldName };
    if (!commitComponentPose(document, component.id, draft)) focusAfterCommit.current = null;
  };
  const cancel = (): void => {
    focusAfterCommit.current = null;
    summary.current?.focus();
    setOpen(false);
  };
  return (
    <details ref={details} className="pcad-coupling-group" open={open} onToggle={(event) => { setOpen(event.currentTarget.open); }}>
      <summary ref={summary} className="pcad-section__title" title={t('propertyPanel.assemblyPose.titleGuide')}>
        {t('propertyPanel.assemblyPose.title')}</summary>
      {open ? <PoseFields key={poseKey} document={posed} component={component} onCancel={cancel} onCommit={commit} /> : null}
    </details>
  );
}

/** 配置の中身から作る鍵(配置が替わると欄を今の値で作り直す)。 */
function placementKey(component: AssemblyComponent): string {
  const { position, rotation } = component.placement;
  return JSON.stringify([component.id, position.map(({ source, value }) => [source, value]), rotation]);
}
