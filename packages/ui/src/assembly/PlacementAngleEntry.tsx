/**
 * 置く前に回す角度を数で入れる欄(R-03)。規格部品の窓とは別の、その場の窓にする(部品の窓の form は、欄が変わると置く頼みを閉じ、
 * Enter で部品を置くため。pickerFormHandlers.ts)。置く前の回しに途中の回しが在る間だけ出る(開く・閉じるは placementAngle.ts)。
 * - 軸と角度(度。式と組立のパラメータも使える)を入れるたびに途中の回しが替わり、仮の姿がその向きに動く。Enter・回すで決め、
 *   Esc・やめるで閉じる(決めた回しと置く頼みは残る)。
 * - aria-modal は付けない(付けると右クリックの道具一覧が出なくなる。RadialCommandMenu.tsx の blocked)。
 * - 開いた時は角度の欄へ、閉じた時は開いた元(輪から開いた時は 3D の画面、部品の窓の釦から開いた時はその釦)へ焦点を戻す(C-03)。
 */
import { useRef, useState, type RefObject } from 'react';

import { isCompositionKey } from '../commands/compositionKey.js';
import { t, type MessageKey } from '../i18n/t.js';
import { useDialogFocus } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { placementRotationOf } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { COMPONENT_ROTATION_AXES, type ComponentRotationAxis } from './componentRotation.js';
import { closePlacementAngleEntry, commitPlacementAngle, previewPlacementAngle, type PlacementAngleIssue } from './placementAngle.js';
import type { PlacementRotation, PlacementTurn } from './placementRotation.js';

const AXIS_KEYS: Readonly<Record<ComponentRotationAxis, MessageKey>> = {
  0: 'assembly.dimensionMove.axis.x', 1: 'assembly.dimensionMove.axis.y', 2: 'assembly.dimensionMove.axis.z',
};
const ISSUE_KEYS: Readonly<Record<PlacementAngleIssue, MessageKey>> = {
  expression: 'propertyPanel.assemblyRotate.issue.angle', noChange: 'propertyPanel.assemblyRotate.reason.noChange',
};

/**
 * 置く向きの文(R-05。部品のファイルの置く窓に、押した時に移した回しを出す): 決めた回しを回した順に「X 90°、Z -90°」の形で並べる
 * (角度は有効 6 桁)。回していない時は null。
 */
export function placementRotationText(rotation: PlacementRotation): string | null {
  if (rotation.turns.length === 0) return null;
  const turns = rotation.turns.map((turn) => t('assembly.place.turn').replace('{axis}', t(AXIS_KEYS[turn.axis]))
    .replace('{angle}', displayNumber(turn.angleDeg).text));
  return t('assembly.place.rotation').replace('{turns}', turns.join(t('assembly.place.turnSeparator')));
}

/** 状態の文: 入力の理由、空の時は使い方、ほかは今の予告の軸と角度(有効 6 桁)。 */
function statusText(issue: PlacementAngleIssue | null, source: string, pending: PlacementTurn): string {
  if (issue !== null) return t(ISSUE_KEYS[issue]);
  if (source.trim() === '') return t('assembly.placeAngle.hint');
  return t('assembly.placeAngle.preview').replace('{axis}', t(AXIS_KEYS[pending.axis]))
    .replace('{angle}', displayNumber(pending.angleDeg).text);
}

interface AngleFormProps {
  /** 今の途中の回し(予告に出している軸と角度)。 */
  readonly pending: PlacementTurn;
  readonly root: RefObject<HTMLFormElement | null>;
  readonly field: RefObject<HTMLInputElement | null>;
}

/** 欄の中身。開くたびに作り直す(打った文字と理由は開いている間だけ持つ)。軸の初めは、開いた時の途中の回しの軸。 */
function AngleForm({ pending, root, field }: AngleFormProps): React.JSX.Element {
  const [axis, setAxis] = useState<ComponentRotationAxis>(pending.axis);
  const [source, setSource] = useState('');
  const [issue, setIssue] = useState<PlacementAngleIssue | null>(null);
  const title = t('assembly.placeAngle.title');
  return (
    <form ref={root} className="pcad-popover pcad-popover--placement-angle" role="dialog" aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        const refused = commitPlacementAngle(axis, source);
        if (refused !== null) setIssue(refused);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || isCompositionKey(event.nativeEvent)) return;
        event.preventDefault();
        event.stopPropagation();
        closePlacementAngleEntry();
      }}>
      <DraggableWindowTitle className="pcad-popover__title">{title}</DraggableWindowTitle>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('propertyPanel.assemblyRotate.axis')}</span>
        <select className="pcad-field__input" title={t('assembly.placeAngle.axisGuide')} value={String(axis)}
          onChange={(event) => {
            const value = event.currentTarget.value;
            const next = COMPONENT_ROTATION_AXES.find((choice) => String(choice) === value) ?? axis;
            setAxis(next);
            setIssue(previewPlacementAngle(next, source));
          }}>
          {COMPONENT_ROTATION_AXES.map((choice) => <option key={choice} value={String(choice)}>{t(AXIS_KEYS[choice])}</option>)}
        </select>
      </label>
      <label className="pcad-field">
        <span className="pcad-field__label">{t('propertyPanel.assemblyRotate.angle')}</span>
        <input ref={field} className="pcad-field__input" title={t('assembly.placeAngle.angleGuide')} value={source}
          onChange={(event) => {
            const text = event.currentTarget.value;
            setSource(text);
            setIssue(previewPlacementAngle(axis, text));
          }} />
      </label>
      <p role="status">{statusText(issue, source, pending)}</p>
      <div className="pcad-popover__actions">
        <button type="submit" className="pcad-button pcad-button--action" title={t('assembly.placeAngle.commitGuide')}>
          {t('propertyPanel.assemblyRotate.commit')}</button>
        <button type="button" className="pcad-button" title={t('assembly.placeAngle.cancelGuide')}
          onClick={() => { closePlacementAngleEntry(); }}>{t('assembly.placeAngle.cancel')}</button>
      </div>
    </form>
  );
}

/** 置く前の回しに途中の回しが在る間だけ出す、角度を数で入れる欄。 */
export function PlacementAngleEntry(): React.JSX.Element | null {
  const pending = useAppStore((state) => placementRotationOf(state)?.pending ?? null);
  const root = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useDialogFocus(() => root.current, pending !== null, { initial: () => field.current });
  return pending === null ? null : <AngleForm pending={pending} root={root} field={field} />;
}
