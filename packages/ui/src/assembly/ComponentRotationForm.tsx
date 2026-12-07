/**
 * 部品を回す欄(N-30 の F22)。プロパティ区画の部品の節に置く(「組む」のメニューの道具の並びと説明書の写真は変えない)。
 * 畳んだ見出しを開いた時だけ中心を測る(部品を選ぶたびに形の網を読まない)。軸・回す中心・角度を入れると、回す中心と回す部品の数、
 * または断る理由を予告する。確定は予告と同じ入力で計画を作り直し、通った時だけ文書を 1 回入れる(元に戻す 1 回で戻る)。
 * アルミフレーム・鋼材・機械要素・部品のファイル・部分組立のどれを選んでも同じ欄。3D の右クリックの輪とキーの命令
 * 「選んだ部品を回す」(R-04。componentRotationOpen.ts)からも開き、その時は角度の欄へ焦点を移す。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AssemblyComponent, AssemblyDocument } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import type { AppState } from '../store/appState.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  COMPONENT_ROTATION_AXES, COMPONENT_ROTATION_PIVOTS, INITIAL_COMPONENT_ROTATION_DRAFT, previewComponentRotation,
  type ComponentRotationAxis, type ComponentRotationDraft, type ComponentRotationPivot, type ComponentRotationPlan,
  type ComponentRotationPreview, type ComponentRotationRejection,
} from './componentRotation.js';
import { componentRotationRequest } from './componentRotationOpen.js';

const AXIS_KEYS: Readonly<Record<ComponentRotationAxis, MessageKey>> = {
  0: 'assembly.dimensionMove.axis.x', 1: 'assembly.dimensionMove.axis.y', 2: 'assembly.dimensionMove.axis.z',
};
const PIVOT_KEYS: Readonly<Record<ComponentRotationPivot, MessageKey>> = {
  center: 'propertyPanel.assemblyRotate.pivot.center', origin: 'propertyPanel.assemblyRotate.pivot.origin',
};
const ISSUE_KEYS: Readonly<Record<NonNullable<ComponentRotationPreview['issue']>, MessageKey>> = {
  stale: 'assembly.dimensionMove.issue.stale', noCenter: 'propertyPanel.assemblyRotate.issue.noCenter',
  angle: 'propertyPanel.assemblyRotate.issue.angle',
};
const REASON_KEYS: Readonly<Record<ComponentRotationRejection, MessageKey>> = {
  unknownComponent: 'propertyPanel.assemblyRotate.reason.unknownComponent', nonFinite: 'propertyPanel.assemblyRotate.reason.nonFinite',
  noChange: 'propertyPanel.assemblyRotate.reason.noChange', fixed: 'propertyPanel.assemblyRotate.reason.fixed',
  referenced: 'propertyPanel.assemblyRotate.reason.referenced',
};

const axesText = (axes: readonly ComponentRotationAxis[]): string => axes.map((axis) => t(AXIS_KEYS[axis])).join(t('display.listSeparator'));

/** 計画の文: 断る理由か、回す部品の数(式を入れていた座標が数になる時はその旨)。 */
function planText(plan: ComponentRotationPlan): string {
  if (!plan.ok) return t(REASON_KEYS[plan.reason]).replace('{count}', String(plan.count));
  const summary = t('propertyPanel.assemblyRotate.summary').replace('{count}', String(plan.movedIds.length));
  return plan.formulaAxes.length === 0 ? summary
    : `${summary} ${t('propertyPanel.assemblyRotate.rewriteFormula').replace('{axes}', axesText(plan.formulaAxes))}`;
}

/** 予告の文(回す中心〔表示の網で測った時は誤差の上限〕と計画の文、または入力の理由)。数は有効 6 桁。 */
function previewText(preview: ComponentRotationPreview): string {
  if (preview.issue !== null) return t(ISSUE_KEYS[preview.issue]);
  const parts: string[] = [];
  const center = preview.center;
  if (center !== null) {
    const [x, y, z] = center.point;
    parts.push(t('propertyPanel.assemblyRotate.center').replace('{x}', displayNumber(x).text).replace('{y}', displayNumber(y).text)
      .replace('{z}', displayNumber(z).text));
    if (center.errorMm > 0) parts.push(t('assembly.dimensionMove.meshApproximate').replace('{error}', displayNumber(center.errorMm).text));
  }
  if (preview.plan !== null) parts.push(planText(preview.plan));
  return parts.join(' ');
}

interface RotationProps {
  readonly document: AssemblyDocument;
  readonly view: AssemblyView;
  readonly component: AssemblyComponent;
}

interface RotationFieldsProps extends RotationProps {
  /** 輪とキーの命令で開いた頼みの通し番号(R-04)。来た時に角度の欄へ焦点を移す。頼みが無い時は null。 */
  readonly focusSerial: number | null;
}

/** ほかの操作の途中(計算・置く・合わせる・引っぱる)か。途中は回さない。 */
const busyOf = (state: AppState): boolean => state.isComputing || state.assemblyPlacement !== null
  || state.assemblyMateDraft !== null || state.assemblyDrag !== null;

function RotationFields({ document, view, component, focusSerial }: RotationFieldsProps): React.JSX.Element {
  const busy = useAppStore(busyOf);
  const [draft, setDraft] = useState<ComponentRotationDraft>(INITIAL_COMPONENT_ROTATION_DRAFT);
  const angleInput = useRef<HTMLInputElement>(null);
  // 輪とキーの命令で開いた時は角度の欄へ焦点を移して全選択する(数を打てば入れ替わり、Enter で「回す」が動く)。
  useEffect(() => {
    if (focusSerial === null) return;
    angleInput.current?.focus();
    angleInput.current?.select();
  }, [focusSerial]);
  const preview = useMemo(() => previewComponentRotation(document, view, component.id, draft), [document, view, component.id, draft]);
  const commit = (): void => {
    const state = useAppStore.getState();
    if (busyOf(state) || state.assembly !== document || state.assemblyView !== view) return;
    // 予告と同じ入力で作り直し、通った時だけ入れる(予告の後に文書・表示が替わっていれば、上の照らしで入れない)。
    const plan = previewComponentRotation(document, view, component.id, draft).plan;
    if (plan === null || !plan.ok) return;
    state.applyAssembly(plan.document);
    useAppStore.getState().setSelection([component.id]);
  };
  return (
    <form className="pcad-coupling-form" aria-label={t('propertyPanel.assemblyRotate.title')}
      onSubmit={(event) => { event.preventDefault(); commit(); }}>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('propertyPanel.assemblyRotate.axis')}</span>
        <select className="pcad-field__input" title={t('propertyPanel.assemblyRotate.axisGuide')} value={String(draft.axis)}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setDraft({ ...draft, axis: COMPONENT_ROTATION_AXES.find((axis) => String(axis) === value) ?? draft.axis });
          }}>
          {COMPONENT_ROTATION_AXES.map((axis) => <option key={axis} value={String(axis)}>{t(AXIS_KEYS[axis])}</option>)}
        </select>
      </label>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('propertyPanel.assemblyRotate.pivot')}</span>
        <select className="pcad-field__input" title={t('propertyPanel.assemblyRotate.pivotGuide')} value={draft.pivot}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setDraft({ ...draft, pivot: COMPONENT_ROTATION_PIVOTS.find((pivot) => pivot === value) ?? draft.pivot });
          }}>
          {COMPONENT_ROTATION_PIVOTS.map((pivot) => <option key={pivot} value={pivot}>{t(PIVOT_KEYS[pivot])}</option>)}
        </select>
      </label>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('propertyPanel.assemblyRotate.angle')}</span>
        <input ref={angleInput} className="pcad-field__input" title={t('propertyPanel.assemblyRotate.angleGuide')} value={draft.angle}
          onChange={(event) => { setDraft({ ...draft, angle: event.currentTarget.value }); }} />
      </label>
      <p role="status">{previewText(preview)}</p>
      <button type="submit" className="pcad-button" disabled={busy || preview.plan?.ok !== true}
        title={t('propertyPanel.assemblyRotate.commitGuide')}>{t('propertyPanel.assemblyRotate.commit')}</button>
    </form>
  );
}

/**
 * 部品の節の畳んだ見出し「部品を回す」。開いた時だけ欄を作る(閉じている間は形を測らない)。輪とキーの命令の頼み(R-04)が
 * この部品を指す間は、描いた最初から開いて欄を作り、角度の欄へ焦点を移す。
 */
export function ComponentRotationForm(props: RotationProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const request = componentRotationRequest(useAppStore((state) => state.focusRequest), props.component.id);
  const serial = request?.serial ?? null;
  const mine = request?.mine === true;
  // 頼みは描いた後に消す(子の欄の効果が先に走るので、焦点を移した後に消える)。ほかの部品を指す古い頼みは、開かずに消す。
  useEffect(() => {
    if (serial === null) return;
    if (mine) setOpen(true);
    useAppStore.getState().consumeFocusRequest(serial);
  }, [serial, mine]);
  const shown = open || mine;
  return (
    <details className="pcad-coupling-group" open={shown} onToggle={(event) => { setOpen(event.currentTarget.open); }}>
      <summary className="pcad-section__title" title={t('propertyPanel.assemblyRotate.titleGuide')}>
        {t('propertyPanel.assemblyRotate.title')}</summary>
      {shown ? <RotationFields {...props} focusSerial={mine ? serial : null} /> : null}
    </details>
  );
}
