import { firstFittingPopover, POPOVER_GAP, POPOVER_INSET } from '../shell/popoverPlacement.js';
import { isCompositionKey } from '../commands/compositionKey.js';
import { PlanarHoleBasisInfo } from './PlanarHoleBasisInfo.js';
import { EdgeDistanceHoleInfo } from './EdgeDistanceHoleInfo.js';
import { SweepOptionsHints } from './SweepOptionsHints.js';
import { picksHoleEdges } from '../solid/edgeDistanceHoleInput.js';
import type { ScreenRect } from '../solid/faceScreenRect.js';
import { DraggableWindowTitle } from './DraggableWindowTitle.js';
import { useEffect, useRef, useState } from 'react';

import { isPendingFieldError, pendingFieldVariables } from '../shell/propertyFieldUnits.js';
import { failureMessage } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import { toolCommandHelpTopic } from '../commands/toolCommandHelp.js';
import { selectedExtrudeProfiles } from '../solid/sketchRefs.js';
import { supportsSolidOperation } from '../solid/solidOperation.js';
import { stagedExtrusionMessageKey } from '../solid/extrudePreview.js';
import { partErrorMessage } from '../solid/surfaceBodyFailureText.js';
import { SolidResultSuggestion } from '../solid/SolidResultSuggestion.js';
import { currentStagedSolid, type StagedSolidState } from '../store/recomputeSlice.js';
import { useAppStore } from '../store/useAppStore.js';
import { applyNumericTransition, previewExtrudeTransition, stagesImportedSew } from './commitToStore.js';
import { ExpressionField } from './ExpressionField.js';
import { NumericMathDialog, type NumericMathTarget } from './NumericMathDialog.js';
import { coordinateModesFor } from './freeSketch.js';
import {
  applyNumericInputKey,
  chooseNumericInput,
  evaluateNumericInput,
  focusedTarget,
  asksCoordinate,
  MODE_LABEL_KEYS,
  MODE_TOOLTIP_KEYS,
  NUMERIC_INPUT_KEYS,
  numericChoiceOptionLabel,
  numericToggleEnabled,
  reduceNumericInput,
  splineFinishStateFrom,
  STEP_TITLE_KEYS,
  toggleNumericInput,
  type CoordinateMode,
  type NumericChoice,
  type NumericFocusTarget,
  type NumericInputKey,
  type NumericInputState,
} from './numericInput.js';

/** 折り返し判定に使う見込みの大きさ(画素)。css の .pcad-popover の width と揃える。 */
const POPOVER_WIDTH_PIXELS = 260;
/**
 * 高さの見込み(画素)。実際の高さは欄の数と誤り文の折り返しで変わるため、
 * いちばん背の高い段より少し大きい値を採って下端からはみ出しにくくする。
 *
 * 段が増え、いちばん背が高いのは外ねじ(欄 2 つ+選択肢 3 つ+つまみ 1 つ)に
 * なった。選択肢 1 つぶんが見出しと横並びのボタンで約 46px なので、以前の見込み(3 欄+
 * 誤り文 1 行 = 280px)に選択肢 2 つぶんを足して 372px にする。
 * **見込みが小さいと下端で切れる**だけで、大きすぎても上へ寄るだけなので安全側へ倒す。
 */
const POPOVER_HEIGHT_PIXELS = 372;

/** 入力欄の高さの下限(画素)。ビューポートがこれより低くても、見出しと 1 欄は見せる。 */
const MIN_POPOVER_HEIGHT_PIXELS = 120;

/**
 * 入力欄の高さの上限(画素)。置いた位置から下端の余白までに収め、入りきらない分は入力欄の中で
 * 縦に送る。押し出しのように選択肢とつまみが多い段でも、低い窓で「決定」「取消」「形を確かめる」が
 * 画面の外へ出ない。位置の決め方(`clampAnchor`)は他の入力欄と共有するので変えない。
 */
export function popoverMaxHeight(top: number, viewportHeight: number): number {
  return Math.max(MIN_POPOVER_HEIGHT_PIXELS, viewportHeight - top - POPOVER_INSET);
}

/**
 * 選択肢の一覧をこの個数を超えて持つときは、横並びのボタンではなく畳んだ一覧にする
 * (「呼び径のような長い一覧は畳んだ一覧にする」)。呼び径(28個)だけが該当し、
 * 軸・向き・系列・決め方・巻き方向・求める値(いずれも4個以下)は横並びのままにする。
 */
const LONG_CHOICE_OPTION_THRESHOLD = 6;

/** 焦点の置き場所を、依存配列へ入れられる素の値で表す。 */
type FocusKind = NumericFocusTarget['kind'] | 'none';

/** 画面からはみ出さない位置を求める。ビューポートが小さいときは左上の余白を優先する。 */
export function clampAnchor(
  anchor: readonly [number, number],
  viewportWidth: number,
  viewportHeight: number,
): { readonly left: number; readonly top: number } {
  const maxLeft = Math.max(
    POPOVER_INSET,
    viewportWidth - POPOVER_WIDTH_PIXELS - POPOVER_INSET,
  );
  const maxTop = Math.max(
    POPOVER_INSET,
    viewportHeight - POPOVER_HEIGHT_PIXELS - POPOVER_INSET,
  );
  return {
    left: Math.min(Math.max(anchor[0] + POPOVER_GAP, POPOVER_INSET), maxLeft),
    top: Math.min(Math.max(anchor[1] + POPOVER_GAP, POPOVER_INSET), maxTop),
  };
}

/** 窓をどこに出したか(M-10 ①)。`unplaced` は、避ける箱があるのにどの側にも収まらなかった時。 */
type PopoverPlacement = 'anchor' | 'right' | 'left' | 'below' | 'above' | 'unplaced';

/**
 * 窓の左上を決める(M-10 ①)。
 *
 * 避ける箱(選んだ面の画面の外形)が無ければ `clampAnchor` と同じ。有れば、箱の右・左・下・上の順に、
 * 窓(見込みの大きさ、縁 `POPOVER_INSET`)が画面の内に収まる所を選ぶ。どの側も箱から
 * `POPOVER_GAP` 離すので、箱と重ならない。どこにも収まらない(画面いっぱいの面など)時は
 * `clampAnchor` と同じ位置にして `unplaced` と印を付ける(窓の `data-placement`。帯には出さない。
 * 辺を選ぶ間に窓を小さくする案 ② を作るかは、この印が出る場面が見つかってから決める)。
 */
function placePopover(
  anchor: readonly [number, number],
  avoid: ScreenRect | null,
  viewportWidth: number,
  viewportHeight: number,
): { readonly left: number; readonly top: number; readonly placement: PopoverPlacement } {
  const fallback = clampAnchor(anchor, viewportWidth, viewportHeight);
  if (avoid === null) {
    return { ...fallback, placement: 'anchor' };
  }
  const position = firstFittingPopover(['right', 'left', 'below', 'above'], avoid, fallback,
    { width: POPOVER_WIDTH_PIXELS, height: POPOVER_HEIGHT_PIXELS }, { width: viewportWidth, height: viewportHeight });
  return position ?? { ...fallback, placement: 'unplaced' };
}

/** 窓の左上(M-10 ①)。開いた時に店が受けた避ける箱(`numericInputAvoid`)を使う。開いていない時の値は使われない。 */
function usePopoverPosition(
  anchor: readonly [number, number] | null,
  viewportWidth: number,
  viewportHeight: number,
): ReturnType<typeof placePopover> {
  const avoid = useAppStore((store) => store.numericInputAvoid);
  return placePopover(anchor ?? [0, 0], avoid, viewportWidth, viewportHeight);
}

/**
 * ポップアップの中で意味を持つキーだけを取り出す。
 * それ以外は欄へそのまま通す(文字の入力・カーソル移動を邪魔しない)。
 *
 * Space と ← → は、焦点がつまみ・選択肢にあるときだけ拾う。欄に焦点があるときに
 * 拾うと、空白が打てなくなり、カーソルも動かせなくなるため。
 */
function numericInputKeyFor(
  event: React.KeyboardEvent,
  coordinateStep: boolean,
  focusKind: FocusKind,
  modes: readonly CoordinateMode[],
): NumericInputKey | null {
  // 日本語入力の変換中に押した Enter は確定の合図なので、こちらでは扱わない。
  if (isCompositionKey(event.nativeEvent)) {
    return null;
  }
  if (event.key === 'Tab') {
    return event.shiftKey ? 'ShiftTab' : 'Tab';
  }
  if (event.key === 'Enter') {
    return 'Enter';
  }
  if (event.key === 'Escape') {
    return 'Escape';
  }
  if (event.key === ' ' && focusKind === 'toggle') {
    return 'Space';
  }
  if (focusKind === 'choice') {
    if (event.key === 'ArrowLeft') {
      return 'ArrowLeft';
    }
    if (event.key === 'ArrowRight') {
      return 'ArrowRight';
    }
  }
  if (event.altKey && coordinateStep) {
    if (event.key === '1') {
      return 'Alt1';
    }
    if (event.key === '2') {
      return 'Alt2';
    }
    // 3D スケッチでは極座標のタブを出さないので、
    // そのときは Alt+3 も効かせない(見えていない指定方法へ切り替わらないように)。
    if (event.key === '3' && modes.includes('polar')) {
      return 'Alt3';
    }
  }
  return null;
}

function solidStageMessage(stage: StagedSolidState | null): string | null {
  if (stage === null) return null;
  switch (stage.status) {
    case 'pending':
      return t(stage.confirmRequested ? 'numericInput.directEditConfirming' : 'numericInput.extrudePreviewComputing');
    case 'ready':
      return stage.confirmRequested ? null : t('numericInput.extrudePreviewReady');
    case 'failed':
      return stage.errors[0] !== undefined ? partErrorMessage(stage.errors[0]) : stage.errorMessage ?? t('directEditError.failed');
  }
}

function SolidStageMessages({ input }: { readonly input: NumericInputState }): React.JSX.Element {
  const extrude = input.toolId === 'extrude';
  const stagedMessageKey = useAppStore(store => extrude ? stagedExtrusionMessageKey(store) : null);
  const otherStage = !extrude && (supportsSolidOperation(input.toolId) || input.step === 'holeTranslateVector'
    || input.step === 'faceRotateAngle' || input.step === 'faceOffsetDistance' || input.step === 'cutPlane');
  const directStage = useAppStore(store => (otherStage || stagesImportedSew(input.toolId, store)) ? currentStagedSolid(store) : null);
  const directMessage = solidStageMessage(directStage);
  return (
    <>
      {stagedMessageKey === null ? null : (
        <p className={stagedMessageKey.startsWith('solidError.') ? 'pcad-field__error' : 'pcad-field__message'}
          role={stagedMessageKey.startsWith('solidError.') ? 'alert' : 'status'}>{t(stagedMessageKey)}</p>
      )}
      {directStage?.status === 'ready' && !directStage.confirmRequested
        && input.choices.some(choice => choice.key === 'extrudeOperation' && choice.value === 'new')
        ? <SolidResultSuggestion input={input} bodies={directStage.result?.bodies ?? []} toolId={directStage.finalFeatureId} /> : null}
      {directMessage === null ? null : (
        <p className={directStage?.status === 'failed' ? 'pcad-field__error' : 'pcad-field__message'}
          role={directStage?.status === 'failed' ? 'alert' : 'status'}>{directMessage}</p>
      )}
    </>
  );
}

interface ChoiceGroupProps {
  readonly choice: NumericChoice;
  /** 現在フォーカスがある要素(選択肢の並び1つぶん)へ入れる ref。 */
  readonly registerRef: (element: HTMLButtonElement | null) => void;
  readonly onSelect: (value: string) => void;
  /** ボタンを押しても欄から焦点を奪わない(NFR-UX-2)。 */
  readonly keepFocus: (event: React.MouseEvent) => void;
}

/**
 * 選択肢の見出し。値が提案で入った時(押し出しの「提案して見せる」、M-01)は「提案」の札を添える。
 * 札の見た目は木の札(.pcad-tree__badge。小さな文字・控えめの色・枠)と同じにして、新しい規則を足さない。
 */
function ChoiceLabel({ choice, groupLabel }: { readonly choice: NumericChoice; readonly groupLabel: string }): React.JSX.Element {
  return (
    <span className="pcad-popover__choice-label">
      {groupLabel}
      {choice.suggestion === undefined ? null : (
        <> <span className="pcad-tree__badge" title={t('numericInput.extrudeSuggestion.badgeTooltip')}>
          {t('numericInput.extrudeSuggestion.badge')}</span></>
      )}
    </span>
  );
}

/** 提案の理由の一言(`{name}` に相手の名前)。理由の無い選択肢では何も出さない。 */
function ChoiceNote({ choice }: { readonly choice: NumericChoice }): React.JSX.Element | null {
  const reasonKey = choice.suggestion?.reasonKey;
  if (reasonKey === undefined) return null;
  return <p className="pcad-field__message">{t(reasonKey).replace('{name}', choice.suggestion?.name ?? '')}</p>;
}

/**
 * 選択肢1つぶんの見出しと並び。
 * 短い一覧(4個以下)は横並びのボタン、長い一覧(呼び径28個)は畳んだ一覧
 * (Toolbar.tsx の吸着の種別の一覧と同じ pcad-menu の作り)にする。
 *
 * 開閉は見た目だけの一時状態なのでここでだけ持つ
 * (rules/04-設計の規律.md「useState は表示専用の一時状態だけ」)。
 */
function ChoiceGroup({ choice, registerRef, onSelect, keepFocus }: ChoiceGroupProps): React.JSX.Element {
  const isLong = choice.presentation === 'menu' || choice.options.length > LONG_CHOICE_OPTION_THRESHOLD;
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const groupLabel = t(choice.labelKey);

  useEffect(() => {
    if (!open) {
      return;
    }
    // 外を押したら閉じる。モーダルの覆いを作らないので、押した先の操作はそのまま通る。
    const onPointerDown = (event: PointerEvent): void => {
      const container = containerRef.current;
      if (container !== null && event.target instanceof Node && !container.contains(event.target)) {
        setOpen(false);
      }
    };
    globalThis.addEventListener('pointerdown', onPointerDown);
    return () => {
      globalThis.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  if (!isLong) {
    return (
      <div className="pcad-popover__choice">
        <ChoiceLabel choice={choice} groupLabel={groupLabel} />
        <div
          className="pcad-segmented pcad-popover__choice-options"
          role="group"
          aria-label={groupLabel}
        >
          {choice.options.map((option) => (
            <button title={t('controlGuide.button.choose').replace('{group}', groupLabel).replace('{value}', numericChoiceOptionLabel(option))}
              key={option.value}
              ref={option.value === choice.value ? registerRef : null}
              type="button"
              className="pcad-button"
              aria-pressed={option.value === choice.value}
              onMouseDown={keepFocus}
              onClick={() => {
                onSelect(option.value);
              }}
            >
              {numericChoiceOptionLabel(option)}
            </button>
          ))}
        </div>
        <ChoiceNote choice={choice} />
      </div>
    );
  }

  const selected = choice.options.find((option) => option.value === choice.value) ?? null;

  return (
    <div className="pcad-popover__choice">
      <ChoiceLabel choice={choice} groupLabel={groupLabel} />
      <div className="pcad-menu" ref={containerRef}>
        <button title={t('controlGuide.button.expand').replace('{group}', groupLabel)}
          ref={registerRef}
          type="button"
          className="pcad-button pcad-menu__trigger"
          aria-haspopup="true"
          aria-expanded={open}
          onMouseDown={keepFocus}
          data-menu-trigger=""
          onClick={() => {
            setOpen(!open);
          }}
        >
          <span className="pcad-menu__count">{selected === null ? '' : numericChoiceOptionLabel(selected)}</span>
        </button>
        {open ? (
          <div className="pcad-menu__panel" role="group" aria-label={groupLabel}>
            {choice.options.map((option) => (
              <button title={t('controlGuide.button.choose').replace('{group}', groupLabel).replace('{value}', numericChoiceOptionLabel(option))}
                key={option.value}
                type="button"
                role="menuitem"
                className="pcad-button pcad-menu__item"
                aria-pressed={option.value === choice.value}
                onMouseDown={keepFocus}
                onClick={() => {
                  onSelect(option.value);
                  setOpen(false);
                }}
              >
                {numericChoiceOptionLabel(option)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <ChoiceNote choice={choice} />
    </div>
  );
}

export interface NumericInputPopoverProps {
  /** ビューポートの大きさ(画素)。端での折り返しに使う。 */
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

function canPreviewSolidInput(store: ReturnType<typeof useAppStore.getState>): boolean {
  const tool = store.numericInput?.toolId;
  return tool !== undefined && (tool === 'curvePattern' || stagesImportedSew(tool, store)
    || (supportsSolidOperation(tool)
      && (tool !== 'extrude' || selectedExtrudeProfiles(store.document, store.selection).length < 2)));
}

/**
 * 平面の穴の置き方で、部品座標の基準(PlanarHoleBasisInfo)を見せる段か。基準は形の計算と面の受け入れの答えで出入りするので、
 * 窓の一番下(釦と答えの行より後)に置く。辺からの穴の案内とは同時に出ない(下の 2 か所で同じ判定を使う)。
 */
function showsPlanarHoleBasis(state: NumericInputState): boolean {
  return (state.step === 'holeSize' || state.step === 'threadSize')
    && state.choices.some(choice => choice.key === 'holePlacement' && choice.value === 'plane-face');
}

type NumericInputLengthUnit = ReturnType<typeof useAppStore.getState>['displaySettings']['lengthUnit'];

function renderNumericExpressionFields(state: NumericInputState, evaluation: ReturnType<typeof evaluateNumericInput>,
  lengthUnit: NumericInputLengthUnit, update: (next: NumericInputState) => void,
  setMathTarget: (target: NumericMathTarget) => void): React.JSX.Element | null {
  // 欄が1つだけの段(押し出し・回転・縫合・R面取り)は、見出しの幅を内容に合わせる
  // (css の .pcad-popover__fields--wide の意図どおり)。2欄以上の段は座標の段と同じ
  // 固定幅に揃える(欄ごとに見出しの長さが大きく違っても列がずれないようにするため)。
  const wideFields = state.fields.length === 1;

  /*
    欄を持たない段(スプラインの決め方)では入れ物ごと出さない。
    .pcad-popover は縦並びの gap を持つので、空の入れ物を置くと見出しと選択肢の間に
    すき間が 1 つ余分に空くため(欄が 0 個の段がある)。
  */
  return state.fields.length === 0 ? null : (
    <div className={wideFields ? 'pcad-popover__fields pcad-popover__fields--wide' : 'pcad-popover__fields'}>
      {state.fields.map((field, index) => (
        <ExpressionField
          key={field.key}
          field={field}
          result={evaluation.results[index]}
          lengthUnit={lengthUnit}
          focused={index === state.focusedIndex}
          onMath={() => { const current = useAppStore.getState(); setMathTarget({ document: current.document,
            documentVersion: current.documentVersion, input: state, index, lengthUnit }); }}
          onChange={(source) => {
            update(reduceNumericInput(state, { type: 'edit', index, source }));
          }}
          onFocus={() => {
            update(reduceNumericInput(state, { type: 'focus', index }));
          }}
        />
      ))}
    </div>
  );
}

interface NumericInputActions {
  readonly state: NumericInputState;
  readonly canPreview: boolean;
  readonly canCommit: boolean;
  readonly update: (next: NumericInputState) => void;
  readonly handleKey: (key: NumericInputKey) => void;
  readonly keepFocus: (event: React.MouseEvent) => void;
  readonly preview: () => void;
}

function renderNumericInputActions(actions: NumericInputActions): React.JSX.Element {
  const { state, canPreview, canCommit, update, handleKey, keepFocus, preview } = actions;
  return (
    <div className="pcad-popover__actions">
      {/*
        スプラインだけは「点をいくつ置くか」が決まっていないので、Enter は点を 1 つ置く
        合図のままにして、置き終えたことを伝えるボタンをここへ出す(FR-317)。
        押すと「決め方」の段(通過点/制御点・閉じる)へ進む。
      */}
      {state.step === 'splinePoint' ? (
        <button
          type="button"
          className="pcad-button pcad-button--action"
          title={t('numericInput.splineFinishTooltip')}
          onMouseDown={keepFocus}
          onClick={() => {
            update(splineFinishStateFrom(state));
          }}
        >
          {t('numericInput.splineFinish')}
        </button>
      ) : null}
      {/*
        結果を選べる道具では、確定する前に同じ候補の形を計算して表示できる。
        確定(Enter・決定)と同じ入力の評価を通り、文書と取り消しには触れない。
      */}
      {canPreview ? (
        <button
          type="button"
          className="pcad-button"
          aria-disabled={!canCommit}
          title={t('numericInput.extrudePreviewTooltip')}
          onMouseDown={keepFocus}
          onClick={() => {
            preview();
          }}
        >
          {t('numericInput.extrudePreview')}
        </button>
      ) : null}
      <button
        type="button"
        className="pcad-button pcad-button--action"
        aria-disabled={!canCommit}
        title={t(NUMERIC_INPUT_KEYS.commitTooltip)}
        onMouseDown={keepFocus}
        onClick={() => {
          handleKey('Enter');
        }}
      >
        {t(NUMERIC_INPUT_KEYS.commit)}
      </button>
      <button
        type="button"
        className="pcad-button"
        title={t(NUMERIC_INPUT_KEYS.cancelTooltip)}
        onMouseDown={keepFocus}
        onClick={() => {
          handleKey('Escape');
        }}
      >
        {t(NUMERIC_INPUT_KEYS.cancel)}
      </button>
    </div>
  );
}

/**
 * ビューポート内に浮かぶその場数値入力(NFR-UX-2)。モーダルではないので、
 * 開いている間も背後の視点操作とホバーはそのまま効く。
 *
 * 状態はストアの `numericInput` 1 本で、この部品は表示とキーの詰め替えだけを受け持つ。
 * 欄の巡回・確定・取消の規則は `numericInput.ts` の純関数が決める。
 *
 * 選択肢(choices)は配列で持ち、ばね(FR-414)は2段構えにしている。
 * ばねの1段目の確定は `kind: 'open'` で返る(まだ利用者へ渡す完成した加工ではないため)。
 */
export function NumericInputPopover({
  viewportWidth,
  viewportHeight,
}: NumericInputPopoverProps): React.JSX.Element | null {
  const [mathTarget, setMathTarget] = useState<NumericMathTarget | null>(null);
  const state = useAppStore((store) => store.numericInput?.toolId === 'text' ? null : store.numericInput);
  const anchor = useAppStore((store) => store.numericInputAnchor);
  const position = usePopoverPosition(anchor, viewportWidth, viewportHeight);
  // 3D スケッチ(FR-330)では極座標の指定方法を隠す。
  const workPlaneId = useAppStore((store) => store.workPlaneId);
  const modes = coordinateModesFor(workPlaneId);
  /*
   * パラメータ表の変数表(FR-207、FR-201)。ここで渡さないと、
   * `板厚 * 2` がプロパティの欄では通るのに、その場入力では「知らない名前です」に
   * なってしまう(3 つの入口へ**同じ表**を渡す)。
   * 評価と確定の両方へ渡す。片方だけだと、欄では緑なのに決定で断られる。
   */
  const analysis = useAppStore((store) => store.parameterAnalysis);
  const canPreview = useAppStore(canPreviewSolidInput);
  const pendingVariables = useAppStore(pendingFieldVariables);
  /*
   * 表示の単位(FR-811)。単位を書かない入力を inch とみなすかどうかが
   * これで決まるので、**評価・確定・札のすべてへ同じ値を渡す**(片方だけだと欄の
   * 「= 値」と実際に作られる形が食い違う)。長さでない名前の集合も同じ理由で一緒に渡す。
   */
  const lengthUnit = useAppStore((store) => store.displaySettings.lengthUnit);
  const nonLengthVariables = useAppStore((store) => store.nonLengthVariables);
  // つまみと選択肢は入力欄ではないので、焦点は状態機械の指示でこちらから移す。
  const toggleRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const choiceRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const target = state === null ? null : focusedTarget(state);
  const focusKind: FocusKind = target === null ? 'none' : target.kind;
  const focusToggleIndex = target !== null && target.kind === 'toggle' ? target.index : -1;
  const focusChoiceIndex = target !== null && target.kind === 'choice' ? target.index : -1;

  useEffect(() => {
    const element =
      focusKind === 'toggle'
        ? (toggleRefs.current[focusToggleIndex] ?? null)
        : focusKind === 'choice'
          ? (choiceRefs.current[focusChoiceIndex] ?? null)
          : null;
    if (element === null || element.ownerDocument.activeElement === element) {
      return;
    }
    element.focus();
  }, [focusKind, focusToggleIndex, focusChoiceIndex]);

  if (state === null || anchor === null) {
    return null;
  }

  const evaluation = evaluateNumericInput(state, analysis.variables, { lengthUnit, nonLengthVariables, exactVariables: analysis.exactVariables, pendingVariables });
  const coordinateStep = asksCoordinate(state.step);
  const update = (next: NumericInputState): void => {
    useAppStore.getState().updateNumericInput(next);
  };

  /** 押した先へ焦点の印も移す。Tab の続きが押した場所から始まるようにする。 */
  const updateAndFocus = (next: NumericInputState, index: number): void => {
    update(reduceNumericInput(next, { type: 'focus', index }));
  };

  /*
   * 決めた・取り消したときの反映は `commitToStore.ts` の `applyNumericTransition` が
   * 1 か所で受け持つ。コマンドライン(`shell/CommandLine.tsx`)も
   * まったく同じ関数を通るので、どちらから打っても同じ道筋になる(NFR-UX-1)。
   */
  const handleKey = (key: NumericInputKey): void => {
    applyNumericTransition(
      applyNumericInputKey(state, key, { ...analysis, lengthUnit }),
    );
  };

  /** ボタンを押しても欄から焦点を奪わない(NFR-UX-2 の「焦点を外へ逃がさない」)。 */
  const keepFocus = (event: React.MouseEvent): void => {
    event.preventDefault();
  };

  return (
    <><div
      className="pcad-popover"
      data-help-topic={toolCommandHelpTopic(state.toolId)} data-placement={position.placement}
      style={{ left: `${String(position.left)}px`, top: `${String(position.top)}px`,
        maxHeight: `${String(popoverMaxHeight(position.top, viewportHeight))}px`, overflowY: 'auto' }}
      role="dialog"
      aria-label={t(STEP_TITLE_KEYS[state.step])}
      onKeyDown={(event) => {
        // 押し出しの「形を確かめる」は Alt+P でも押せる(欄の Tab の巡回はボタンへ移らないため)。
        if (canPreview && event.altKey && event.code === 'KeyP'
          && !isCompositionKey(event.nativeEvent)) {
          event.preventDefault();
          event.stopPropagation();
          previewExtrudeTransition(applyNumericInputKey(state, 'Enter', { ...analysis, lengthUnit }));
          return;
        }
        const key = numericInputKeyFor(event, coordinateStep, focusKind, modes);
        if (key === null) {
          return;
        }
        // 扱うキーだけを止める。ビューポートの視点操作へは流さない。
        // つまみの上での Space / Enter は、ここで止めることで押下が二重に起きない。
        event.preventDefault();
        event.stopPropagation();
        handleKey(key);
      }}
    >
      <DraggableWindowTitle className="pcad-popover__title">{t(STEP_TITLE_KEYS[state.step])}</DraggableWindowTitle>
      {!showsPlanarHoleBasis(state) && picksHoleEdges(state) ? <EdgeDistanceHoleInfo key={`${state.toolId}:${state.step}`} /> : null}
      {state.previousStage === undefined ? null : (
        <button title={t('controlGuide.button.numericPrevious')} type="button" className="pcad-button"
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}
          onClick={() => { if (state.previousStage !== undefined) update(state.previousStage); }}>
          {t('numericInput.previousStage')}
        </button>
      )}

      {coordinateStep ? (
        <div
          className="pcad-segmented pcad-popover__modes"
          role="group"
          aria-label={t('numericInput.modeGroupLabel')}
        >
          {modes.map((mode) => (
            <button
              key={mode}
              type="button"
              className="pcad-button"
              aria-pressed={state.mode === mode}
              title={t(MODE_TOOLTIP_KEYS[mode])}
              onMouseDown={keepFocus}
              onClick={() => {
                update(reduceNumericInput(state, { type: 'setMode', mode }));
              }}
            >
              {t(MODE_LABEL_KEYS[mode])}
            </button>
          ))}
        </div>
      ) : null}

      {renderNumericExpressionFields(state, evaluation, lengthUnit, update, setMathTarget)}

      {state.choices.map((choice, choiceIndex) => (
        <ChoiceGroup
          key={choice.key}
          choice={choice}
          keepFocus={keepFocus}
          registerRef={(element) => {
            choiceRefs.current[choiceIndex] = element;
          }}
          onSelect={(value) => {
            // 選んだ後の欄の数で焦点位置を数える。C面取りは「等距離」で欄が1つに
            // 減る(numericInput.ts の `visibleWhen`)ため、選ぶ前の
            // state.fields.length を使うと輪の位置がずれる。
            const next = chooseNumericInput(state, choice.key, value);
            updateAndFocus(next, next.fields.length + choiceIndex);
          }}
        />
      ))}

      {state.toggles.length === 0 ? null : (
        <div className="pcad-popover__toggles">
          {state.toggles.map((toggle, index) => (
            <button title={t('controlGuide.button.toggle').replace('{name}', t(toggle.labelKey))}
              key={toggle.key}
              ref={(element) => {
                toggleRefs.current[index] = element;
              }}
              type="button"
              role="switch"
              data-help-topic={toggle.key === 'splitIntersections' ? 'sketch-intersections' : undefined}
              className="pcad-switch"
              aria-checked={toggle.value}
              disabled={!numericToggleEnabled(state, toggle.key)}
              onClick={() => {
                /*
                  切り替えた後の欄の数で焦点位置を数える。拡大縮小の
                  「軸ごと」のように**つまみで欄が 1 つから 3 つへ増える**段があるので、
                  切り替える前の state.fields.length を使うと輪の位置がずれる
                  (選択肢の onSelect が next.fields.length を使うのと同じ理由)。
                */
                const next = toggleNumericInput(state, toggle.key);
                updateAndFocus(next, next.fields.length + next.choices.length + index);
              }}
            >
              <span className="pcad-switch__track" aria-hidden="true">
                <span className="pcad-switch__thumb" />
              </span>
              <span>{t(toggle.labelKey)}</span>
            </button>
          ))}
        </div>
      )}

      {state.step === 'sweepOptions' ? <SweepOptionsHints state={state} /> : null}
      <p className="pcad-popover__hint">{t('numericInput.keyHint')}</p>

      {renderNumericInputActions({ state, canPreview, canCommit: evaluation.canCommit, update, handleKey, keepFocus,
        preview: () => { previewExtrudeTransition(applyNumericInputKey(state, 'Enter', { ...analysis, lengthUnit })); },
      })}
      {/* 計算部の答えで出入りする行(計算待ちの変数の印・予告の計算中と結果・提案・平面の穴の基準)は、釦より後に置く(予告を押した直後と答えが来た時に、予告・確定・取り消しを動かさない)。 */}
      {evaluation.carriedError === undefined ? null : (
        <p className={isPendingFieldError(evaluation.carriedError) ? 'pcad-field__message' : 'pcad-field__error'}
          role={isPendingFieldError(evaluation.carriedError) ? 'status' : 'alert'}>{evaluation.carriedErrorText === undefined ? evaluation.carriedError.message : failureMessage(evaluation.carriedErrorText)}
        </p>
      )}
      <SolidStageMessages input={state} />
      {showsPlanarHoleBasis(state) ? <PlanarHoleBasisInfo /> : null}
    </div>
    {mathTarget === null ? null : <NumericMathDialog target={mathTarget} onClose={() => setMathTarget(null)} />}</>
  );
}
