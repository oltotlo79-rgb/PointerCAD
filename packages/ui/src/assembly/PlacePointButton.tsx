/**
 * 規格部品・族の行・部品のファイルを、3D の画面で押した所に置く釦(G1。統括の決定 2026-11-19 15:4x。設計 wip/pa-pick/g1-design.md)。
 * - 押すと、3D の画面で押した物を欄へ入れる共通の頼み(componentPickActions の「置く点」)を開く。もう一度押すとやめる(aria-pressed)。
 * - 押した点(見えている部品の頂点か、高さ 0 の水平な面の上。固定の方眼なら格子点)に部品の原点が来るように置く。
 *   部品の種類(アルミフレーム・鋼材・機械要素・部品のファイル)では分けない。部品のファイルは押した点の座標を X・Y・Z の欄へ入れる(file)。
 * - 今の「置く」(原点)と流れはそのまま。置く物の指定は、押した時に作り直す(付属の組の欄など、窓の今の値を使う)。
 * - 置く前に回せる頼みの間は、回すキー(R-02。利用者の割当を含む今効くキー)を別の案内に出し、角度を数で入れる欄を開く釦(R-03)を出す。
 *   置く物の種類によらず回せる(R-05。部品のファイルの置く窓と、右の欄の部品の節の「複写して 3D で置く」でも同じ)。
 */
import type { SteelSectionCatalog } from '@pointercad/model';

import { placementTurnHint } from '../commands/commandLabels.js';
import { t, type MessageKey } from '../i18n/t.js';
import { currentShortcutAssignments } from '../settings/shortcutSettings.js';
import { activeComponentPick, awaitsPlacementShape, canTurnPlacement, type ComponentPickSlice } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { pickedAccessory, standardAccessoryOptionsFor } from './accessoryChoice.js';
import { commitCatalogItemChoice } from './catalogFamilyChoices.js';
import { standardPlacedTarget, type PickerJumpTarget } from './catalogSearch.js';
import { useCatalogPlacementShape } from './usePlacementPreviewGeometry.js';
import { PlacementPoseFields } from './PlacementPoseFields.js';
import { openPlacementAngleEntry } from './placementAngle.js';
import { commitStandardPartChoice, type StandardPartCategory, type StructuralMaterialChoice } from './standardPartPicker.js';

type Placement = NonNullable<NonNullable<ComponentPickSlice['assemblyComponentPick']>['placement']>;
/** 置く物の指定を作った結果(規格部品は長さなどの指定が読めない時に断る)。 */
type PlacementError = 'unknownChoice' | 'invalidLength' | 'invalidOption';
type PlacementResult<Reason extends PlacementError = 'unknownChoice' | 'invalidLength'> =
  | { readonly ok: true; readonly value: Placement }
  | { readonly ok: false; readonly reason: Reason };

/**
 * 規格部品(今の 8 分類と鋼材)の置く物。選ぶ窓の「置く」と同じ確かめ(commitStandardPartChoice)を先にする。
 * ねじ山を持つ 4 種の形の表し方は、押した時の置く時の設定を置く物に入れる(X-15e。頼みの間に設定を変えても、押した時の値で置く)。
 */
export function standardPartPlacement(category: StandardPartCategory, choiceKey: string, lengthSource: string,
  dimensionSeries: 'annexJA' | 'main', threadSeries: 'coarse' | 'fine',
  steel: { readonly material: StructuralMaterialChoice; readonly shape: SteelSectionCatalog | null }): PlacementResult {
  const representation = useAppStore.getState().displaySettings.placementThreadRepresentation;
  const committed = commitStandardPartChoice(category, choiceKey, lengthSource, dimensionSeries, threadSeries, representation);
  if (!committed.ok) return { ok: false, reason: committed.reason };
  return { ok: true, value: { kind: 'standardPart', category, choiceKey, lengthSource, dimensionSeries, threadSeries, representation,
    accessory: pickedAccessory(standardAccessoryOptionsFor(category, choiceKey, lengthSource, dimensionSeries, threadSeries)),
    recent: standardPlacedTarget(category, choiceKey, dimensionSeries, steel, lengthSource, threadSeries) } };
}

/** 族の行(アルミフレーム・形材・族の機械要素)の置く物。 */
export function catalogItemPlacement(familyId: string, itemKey: string, values: Readonly<Record<string, string>> | undefined,
  accessory: Extract<Placement, { readonly kind: 'catalogItem' }>['accessory'], recent: PickerJumpTarget): PlacementResult<'unknownChoice' | 'invalidOption'> {
  const committed = commitCatalogItemChoice(familyId, itemKey, values);
  if (!committed.ok) return committed;
  return { ok: true, value: { kind: 'catalogItem', familyId, itemKey, values, accessory, recent } };
}

/** 部品のファイルの置く物(押した点の座標を X・Y・Z の欄へ入れる)。 */
export function partFilePlacement(): PlacementResult {
  return { ok: true, value: { kind: 'partFile' } };
}

/** 複写して置く物(R-05。押した点に、この部品と同じ部品を足す)。 */
function copyPlacement(componentId: string): PlacementResult {
  return { ok: true, value: { kind: 'copy', componentId } };
}

interface PlacePointButtonProps<Reason extends PlacementError> {
  /** 置く物の指定を作る口(押した時に呼ぶ)。null の時は釦を出さない(曲げ・編集できる部品など、押した所に置けない置き方)。 */
  readonly placement: (() => PlacementResult<Reason>) | null;
  /** 部品のファイルの配置の窓(欄へ入れる。釦の名前と説明が替わる)。 */
  readonly file?: boolean;
  /** 右の欄の部品の節の複写して置く釦(R-05。釦の名前と説明が替わる)。 */
  readonly copy?: boolean;
  /** 置く物の指定が読めない時(選ぶ窓の「置く」と同じ理由を窓に出す)。 */
  readonly onError?: (reason: Reason) => void;
}

/** 釦の名前と説明の鍵(部品のファイル・複写・規格部品と族の行)。 */
const BUTTON_TEXT: Readonly<Record<'file' | 'copy' | 'part', { readonly label: MessageKey; readonly guide: MessageKey }>> = {
  file: { label: 'assembly.placePoint.fileLabel', guide: 'assembly.placePoint.fileGuide' },
  copy: { label: 'assembly.placePoint.copyLabel', guide: 'assembly.placePoint.copyGuide' },
  part: { label: 'assembly.placePoint.label', guide: 'assembly.placePoint.guide' },
};

export function PlacePointButton<Reason extends PlacementError>({
  placement, file = false, copy = false, onError,
}: PlacePointButtonProps<Reason>): React.JSX.Element | null {
  useCatalogPlacementShape(placement !== null && !file && !copy);
  const pick = useAppStore((state) => activeComponentPick(state));
  const assembly = useAppStore((state) => state.assembly);
  const turnable = useAppStore((state) => canTurnPlacement(state));
  const awaitingShape = useAppStore(awaitsPlacementShape);
  const assignments = useAppStore((state) => currentShortcutAssignments(state.displaySettings));
  if (placement === null) return null;
  const picking = pick?.purpose === 'placementPoint';
  const adjustment = picking ? pick.placementAdjustment : undefined;
  const adjustable = !file && !copy;
  const previewLoading = picking && (awaitingShape || pick.previewGeometry?.phase === 'loading') ? t('assembly.place.previewLoading') : undefined;
  const text = BUTTON_TEXT[file ? 'file' : copy ? 'copy' : 'part'];
  const toggle = (adjust = false): void => {
    const built = picking && adjust === (adjustment !== undefined) ? null : placement();
    if (built !== null && !built.ok) { onError?.(built.reason); return; }
    useAppStore.getState().toggleComponentPick('placementPoint', [], built?.value, adjust);
  };
  return <>
    <button type="button" className="pcad-button" aria-pressed={picking && adjustment === undefined} title={t(text.guide)} onClick={() => toggle() }>
      {t(text.label)}</button>
    {adjustable ? <button type="button" className="pcad-button" aria-pressed={adjustment !== undefined} title={t('assembly.place.adjustGuide')}
      onClick={() => toggle(true)}>{t('assembly.place.adjust')}</button> : null}
    {adjustment === undefined || assembly === null ? null : <>
      <PlacementPoseFields assembly={assembly} sources={adjustment.position}
        onChange={(index, source) => useAppStore.getState().updatePlacementAdjustment('position', index, source)} />
      <PlacementPoseFields assembly={assembly} sources={adjustment.angles} angles
        onChange={(index, source) => useAppStore.getState().updatePlacementAdjustment('angles', index, source)} />
    </>}
    {picking ? <p className="pcad-popover__hint" aria-live="polite">
      {t(pick?.notice === 'notPlaced' ? 'assembly.placePoint.refused' : adjustment === undefined ? 'assembly.placePoint.hint' : 'assembly.place.adjustHint')}</p> : null}
    {picking && !file && !copy ? <p role="status" className="pcad-status-line" title={previewLoading}>{previewLoading}</p> : null}
    {picking && turnable ? <p className="pcad-popover__hint">{placementTurnHint(assignments)}</p> : null}
    {picking && turnable ? <button type="button" className="pcad-button" title={t('assembly.placeAngle.openGuide')}
      onClick={() => { openPlacementAngleEntry(); }}>{t('assembly.placeAngle.open')}</button> : null}
  </>;
}

/**
 * 右の欄の部品の節の「複写して 3D で置く」(R-05)。選ぶ窓と部品を置く窓が開いていない時だけ出す(その間は複写の頼みを開けない。
 * componentPickActions.ts の placementPointOpen)。
 */
export function CopyPlacePointButton({ componentId }: { readonly componentId: string }): React.JSX.Element | null {
  const free = useAppStore((state) => !state.standardPartPickerOpen && state.assemblyPlacement === null);
  return free ? <PlacePointButton copy placement={() => copyPlacement(componentId)} /> : null;
}
