/**
 * 選ぶ窓の族の分類(「機械要素」「アルミフレーム」。登録口の族)の中身: 分類 → 種類 → 材質(行の材質が 2 つ以上ある族だけ) →
 * 寸法の欄(族が宣言した欄だけ。P-01) → 呼び → 長さなどの指定 → 置く(設計 §5.6 の最小の所)。族の表はこの分類を選んだ時にその分類の分だけ登録口が読み込み(`useCatalogFamilies`)、
 * 読み込みの状態の 1 行をここに出す。
 * 検索の寸法の語(「内径 20」など。P-02)で選び直した時は、その語の値を寸法の欄の初めの値にする(呼びの一覧は同じ値で絞った行)。
 * 長さを持つ族(フレームなど)は、置いた部品の切断の一覧の表(`CatalogStockTable`)も出す。
 * 置いた後も窓と選択を残し、Enter でもう 1 個置ける(今の規格部品の窓と同じ。NFR-UX-4)。
 */
import {
  CATALOG_FAMILY_ID, CATALOG_STRUCTURED_TEXT_LIMIT, catalogItemRejection, createCatalogItemSource, isRepresentationOption, PRODUCT_CATALOG_REGISTRY, type CatalogRegistry,
} from '@pointercad/model';
import { Fragment, useMemo, useRef, useState, type RefObject } from 'react';

import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useAppStore } from '../store/useAppStore.js';
import { useMeasuredSpringSubmission } from './useMeasuredSpringSubmission.js';
import { changeExpandedStockOption, expandedStockOptionGuide } from './expandedStockInput.js';
import { requiresMechanicalTerminalPlacement, requiresMeasuredSteelPlacement } from './measuredSpringPlacement.js';
import {
  catalogFamilyEntries, catalogRowLabel, FAMILY_KIND_FIELD_KEYS, familyHintKey, familyKindKey, familyMaterials, listedRows, messageKeyOr,
  optionDefault, PIPING_PICKER_CATEGORY, withPlacementRepresentation, type FamilyPickerCategory,
} from './catalogFamilyChoices.js';
import { catalogSteelPublishedLengths } from './catalogSteelReportText.js';
import { StandardPartVariant, standardKindForFamily } from './StandardPartVariant.js';
import type { CatalogLoadState } from './catalogFamilyLoading.js';
import { entryKeyOf, FAMILY_PICKER_CATEGORY_LABELS, type CatalogFamilyStart, type PickerJumpTarget } from './catalogSearch.js';
import { CatalogDimensionFields } from './CatalogDimensionFields.js';
import { CatalogLoadLine } from './CatalogLoadStatus.js';
import { filterRowsByDimensions, type DimensionDraft } from './catalogRowFilter.js';
import { catalogFamilyOptions } from './catalogFamilyGroups.js';
import { CatalogSizeTable } from './CatalogSizeTable.js';
import { CatalogStockTable } from './CatalogStockTable.js';
import { AccessoryFields } from './AccessoryFields.js';
import { familyAccessoryProps, pickedAccessory } from './accessoryChoice.js';
import { DimensionFigure } from './DimensionFigure.js';
import { familyFigurePart, type DimensionFocus } from './dimensionTable.js';
import { FrameMemberTools } from './FrameMemberTools.js';
import { FramePanelDetails } from './FramePanelDetails.js';
import { cancelPickerPlacementPoint, pickerFormProps } from './pickerFormHandlers.js';
import { PickerSearch } from './PickerSearch.js';
import { PartGalleryButton, type PartGalleryRender } from './PartGallery.js';
import { rememberPlacedPart } from './recentStandardParts.js';
import { FRAME_PANEL_FAMILIES } from './framePanelActions.js';
import { catalogItemPlacement, PlacePointButton } from './PlacePointButton.js';
import { MechanicalBatchMountControl, renderFittedSleevePickGuide } from './MechanicalBatchMountControl.js';
import { sideSeatDistance, supportsFixedSideSeat, supportsSideSeat } from './sideSeatMount.js';
import { isFlangedHousingMountFamily, supportsMechanicalMount } from './mechanicalMount.js';
import { structuralPartChoices } from './standardPartPicker.js';
import { activeComponentPick, awaitsPlacementShape, type ComponentPickSlice } from '../store/componentPickActions.js';

type LoadedFamily = NonNullable<ReturnType<CatalogRegistry['loaded']>>;

type CatalogPickerError = 'unknownChoice' | 'invalidOption' | 'invalidMeasuredGeometry' | 'invalidTerminalGeometry';

function catalogPickerErrorMessage(error: CatalogPickerError, invalidLabels: readonly string[]): string {
  if (error === 'invalidTerminalGeometry') return t('catalog.mechanical.reeditShaftOrCouplingGeometry');
  if (error === 'invalidMeasuredGeometry') return t('catalog.mechanical.measuredSpring.editGeometry');
  const message = t(error === 'invalidOption' ? 'catalog.mechanical.invalidOption' : 'assembly.standardPart.unknownChoice');
  if (error !== 'invalidOption' || invalidLabels.length === 0) return message;
  const detail = t('catalog.mechanical.invalidDimensionFields')
    .replace('{fields}', invalidLabels.join(t('inspection.listSeparator')));
  return `${message} ${detail}`;
}


type OptionValues = Readonly<Record<string, string>>;
const EMPTY_OPTIONS: OptionValues = Object.freeze({});

/** 置けなかった時に赤くする欄の鍵(null は欄を 1 つに決められない時)と、その欄の名前。 */
function rejectedOptions(error: CatalogPickerError | null, family: LoadedFamily | undefined,
  row: LoadedFamily['rows'][number] | undefined, values: OptionValues, measuredRequired: boolean):
{ readonly invalidLabels: readonly string[]; readonly invalidOptions: readonly string[] | null } {
  const specifiedDesign = family?.id === 'shaft-holder-specified' || family?.id === 'ball-screw-specified';
  const steppedShaft = family?.id === CATALOG_FAMILY_ID.keywaySteppedShaft
    || family?.id === CATALOG_FAMILY_ID.retainingGrooveShaft;
  const rejection = error === 'invalidOption'
    && (measuredRequired || specifiedDesign || steppedShaft || row?.steelStock !== undefined)
    && family !== undefined && row !== undefined
    ? catalogItemRejection(createCatalogItemSource(family, row, values)) : null;
  const invalidFields = rejection?.code === 'invalid-option-value' ? rejection.fields : [];
  const invalidLabels = family?.options.filter(spec => invalidFields.includes(spec.key))
    .map(spec => t(messageKeyOr(spec.labelKey, 'catalog.mechanical.length'))) ?? [];
  return { invalidLabels, invalidOptions: error === 'invalidOption' && invalidFields.length === 0 ? null : invalidFields };
}

function withRowMeasurements(values: OptionValues, measurements: string | undefined): OptionValues {
  const result = { ...values };
  if (measurements === undefined) delete result.measurements;
  else result.measurements = measurements;
  return result;
}

function useFamilyOptionValues(initial: CatalogFamilyStart | null, family: LoadedFamily | undefined,
  row: LoadedFamily['rows'][number] | undefined) {
  const [ordinaryValues, setOrdinaryValues] = useState<OptionValues | null>(null);
  const [rowValues, setRowValues] = useState<ReadonlyMap<string, OptionValues>>(() => new Map());
  // Coupling measurements describe both hubs. Steel stock, springs and shafts keep row-specific inputs.
  const steelRow = row?.steelStock !== undefined;
  const sharedMeasurements = !steelRow && family?.stockGeometryFor !== undefined;
  const pairedHub = family?.id === CATALOG_FAMILY_ID.fixedFlangedCouplingMeasured
    || family?.id === CATALOG_FAMILY_ID.flexibleFlangedCouplingMeasured;
  const measuredRow = steelRow
    || family?.id === CATALOG_FAMILY_ID.openExtensionSpringMeasured
    || family?.id === CATALOG_FAMILY_ID.torsionSpringArmsMeasured
    || family?.id === CATALOG_FAMILY_ID.retainingGrooveShaft
    || family?.id === CATALOG_FAMILY_ID.keywaySteppedShaft;
  const hasRowChoices = family?.options.some((option) => option.rowChoices !== undefined) === true;
  const rowOptionsKey = family !== undefined && row !== undefined
    && (pairedHub || measuredRow || sharedMeasurements || hasRowChoices)
    ? JSON.stringify([family.id, family.catalogRevision, family.generatorRevision, pairedHub ? null : row.key]) : null;
  const sameInitialFamily = family !== undefined && initial?.familyId === family.id;
  const sameInitialScope = sameInitialFamily && row !== undefined && (pairedHub || initial?.itemKey === row.key);
  const scopedOptions = pairedHub || measuredRow || hasRowChoices || sharedMeasurements || family?.group === 'steel';
  const initialValues = sameInitialScope || (!scopedOptions && sameInitialFamily) ? initial?.values : undefined;
  const perRow = rowOptionsKey === null ? undefined : rowValues.get(rowOptionsKey);
  const baseValues = (rowOptionsKey === null || sharedMeasurements ? ordinaryValues : perRow) ?? initialValues ?? EMPTY_OPTIONS;
  const measurements = perRow?.measurements ?? initialValues?.measurements;
  const values = useMemo(() => sharedMeasurements ? withRowMeasurements(baseValues, measurements) : baseValues,
    [baseValues, measurements, sharedMeasurements]);
  const updateValues = (key: string, value: string): void => {
    if (rowOptionsKey === null || (sharedMeasurements && key !== 'measurements')) {
      setOrdinaryValues((previous) => ({ ...(previous ?? values), [key]: value }));
      return;
    }
    setRowValues((previous) => {
      const next = new Map(previous);
      next.set(rowOptionsKey, sharedMeasurements ? { measurements: value }
        : changeExpandedStockOption(family?.id, previous.get(rowOptionsKey) ?? values, key, value));
      return next;
    });
  };
  return { values, updateValues, clearOrdinaryValues: () => { setOrdinaryValues(EMPTY_OPTIONS); } };
}

function catalogSizeControls(family: LoadedFamily | undefined, rows: readonly LoadedFamily['rows'][number][],
  row: LoadedFamily['rows'][number] | undefined, controls: {
    readonly showLoading: boolean;
    readonly focusableDimensions: readonly string[];
    readonly onFocus: (dimension: DimensionFocus | null) => void;
    readonly onSelect: (key: string) => void;
    /** 置く物の値(X-15f。呼びの簡略の印を選んだ形に合わせる)。 */
    readonly values: Readonly<Record<string, string>>;
  }): React.JSX.Element | null {
  if (family === undefined || (rows.length === 0 && controls.showLoading)) {
    return <p className="pcad-popover__hint" role="status">{t('catalog.mechanical.notLoaded')}</p>;
  }
  if (rows.length === 0) return null;
  return <>
    <label className="pcad-field">
      <span className="pcad-field__label">{t('assembly.standardPart.size')}</span>
      <select data-standard-part-field="size" title={t('catalog.mechanical.sizeGuide')} className="pcad-field__input" value={row?.key ?? ''}
        onChange={(event) => {
          if (rows.some((candidate) => candidate.key === event.currentTarget.value)) controls.onSelect(event.currentTarget.value);
        }}>
        {row === undefined ? <option value="" disabled>{t('catalog.steel.chooseUnconfirmed')}</option> : null}
        {rows.map((candidate) => <option key={candidate.key} value={candidate.key}>
          {catalogRowLabel(family, candidate, undefined, controls.values)}</option>)}
      </select>
    </label>
    <CatalogSizeTable key={family.id} family={family} rows={rows} selectedKey={row?.key ?? ''}
      onDimensionFocus={controls.onFocus} focusableDimensions={controls.focusableDimensions} onSelect={controls.onSelect}
      values={controls.values} />
  </>;
}

export interface CatalogFamilyPickerProps {
  /** 族の分類(機械要素・アルミフレーム)。種類の一覧をこの分類の族で絞る。 */
  readonly group: FamilyPickerCategory;
  /** 欄へ戻る時の焦点(機械要素では種類、ほかは分類)。 */
  readonly firstRef: RefObject<HTMLSelectElement | null>;
  readonly catalogState: CatalogLoadState;
  /** 分類を変えた時(今の規格部品の分類へ戻る)。 */
  readonly onCategory: (value: string) => void;
  /** 分類の欄の選択肢(今の窓と同じ物)。 */
  readonly categoryOptions: readonly React.JSX.Element[];
  /** 検索で選び直した時の初めの種類・材質・呼び(無ければ最初の種類。K-07a)と寸法の欄の値(寸法の語で探した時。P-02)。 */
  readonly start: CatalogFamilyStart | null;
  readonly scopedKind?: string;
  readonly onVariant?: (familyId: string | null) => void;
  /** 検索の行を選んだ時(窓をその行へ選び直す)。 */
  readonly onJump: (target: PickerJumpTarget, origin?: 'favorite') => void;
  /** 1 段目「絵で選ぶ」を描く関数(X-03。2 段目の時は null で、今までの欄を出す)。置く・Enter の失敗の知らせは段の枝の外で、どちらの段でも出す。 */
  readonly gallery: PartGalleryRender;
  /** 2 段目の「絵で選ぶ」で 1 段目へ戻る。 */
  readonly onGallery: () => void;
}

/** 1 段目に出す今の選択の名前(分類・種類・呼び。族の表を読み込んでいない時は分類と種類まで)。 */
function currentFamilyName(group: FamilyPickerCategory, entry: { readonly kindKey: string } | undefined,
  family: LoadedFamily | undefined, row: LoadedFamily['rows'][number] | undefined, values: Readonly<Record<string, string>>): string {
  return [t(FAMILY_PICKER_CATEGORY_LABELS[group]), entry === undefined ? '' : t(familyKindKey(entry.kindKey)),
    family === undefined || row === undefined ? '' : catalogRowLabel(family, row, undefined, values)].filter((part) => part !== '').join(' ');
}

/**
 * 族の長さなどの指定の欄(式の欄は入力、選択肢の欄は選ぶ欄)。入れていない欄は選んだ行の既定の値を出す。
 * 任意の欄(フレームの留め)は一括配置だけが書くので、ここには出さない(`shownInPicker` の欄だけは選ぶ画面にも出す)。
 */
type SteelStock = NonNullable<LoadedFamily['rows'][number]['steelStock']>;

const STEEL_AVAILABILITY = {
  marked: 'catalog.steel.marked', unconfirmed: 'catalog.steel.unconfirmed', specialOrder: 'catalog.steel.specialOrder',
} as const satisfies Readonly<Record<SteelStock['availability'], MessageKey>>;
const STEEL_GEOMETRY = {
  publishedNominal: 'catalog.steel.publishedNominal', referenceDesign: 'catalog.steel.referenceDesign', measured: 'catalog.steel.measured',
} as const satisfies Readonly<Record<SteelStock['geometry'], MessageKey>>;

export function SteelStockDetails({ stock, geometry, materialLabel }: {
  readonly stock: SteelStock;
  readonly geometry: SteelStock['geometry'];
  readonly materialLabel: string | undefined;
}): React.JSX.Element {
  const { section, finish, availability } = stock;
  const details = [
    ['section', section], ['material', materialLabel], ['finish', finish], ['availability', t(STEEL_AVAILABILITY[availability])],
    ['geometry', t(STEEL_GEOMETRY[geometry])],
    ['lengths', catalogSteelPublishedLengths(stock)],
  ] as const;
  return <p className="pcad-popover__hint">
    {details.filter(([, label]) => label).map(([kind, label], index) =>
      <Fragment key={kind}>{index > 0 && ' / '}<span>{label}</span></Fragment>)}
  </p>;
}

export function catalogOptionFields(family: LoadedFamily, row: LoadedFamily['rows'][number] | undefined, values: Readonly<Record<string, string>>,
  invalidFields: readonly string[] | null, change: (key: string, value: string) => void, onDimensionFocus: (focus: DimensionFocus | null) => void): React.JSX.Element[] {
  return family.options.filter((spec) => spec.optional !== true || spec.shownInPicker === true).map((spec) => {
    const invalid = invalidFields === null || invalidFields.includes(spec.key);
    const value = values[spec.key] ?? optionDefault(spec, row);
    const choices = row === undefined || spec.rowChoices === undefined ? spec.choices ?? [] : spec.rowChoices(row);
    const guide = expandedStockOptionGuide(family.id, row, spec)
      ?? (spec.guideKey === undefined ? null : t(messageKeyOr(spec.guideKey, 'catalog.mechanical.optionGuide')));
    return <label key={spec.key}
      className={'pcad-field' + (invalid ? ' pcad-field--error' : '')}>
      <span className="pcad-field__label">{t(messageKeyOr(spec.labelKey, 'catalog.mechanical.length'))}</span>
      {spec.kind === 'structuredText' ? <textarea rows={5} maxLength={CATALOG_STRUCTURED_TEXT_LIMIT}
        title={guide ?? t('catalog.mechanical.optionGuide')} className="pcad-field__input"
        value={values[spec.key] ?? optionDefault(spec, row)} aria-invalid={invalid ? true : undefined}
        onChange={(event) => { change(spec.key, event.currentTarget.value); }}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.stopPropagation(); }} />
        : spec.kind === 'choice' ? <select title={t('catalog.mechanical.optionGuide')} className="pcad-field__input"
        value={spec.choicePlaceholderKey !== undefined && !choices.includes(value) ? '' : value}
        aria-invalid={invalid && spec.choicePlaceholderKey !== undefined ? true : undefined}
        onChange={(event) => { change(spec.key, event.currentTarget.value); }}>
        {spec.choicePlaceholderKey === undefined ? null
        : <option value="" disabled>{t(messageKeyOr(spec.choicePlaceholderKey, 'catalog.mechanical.kind'))}</option>}
      {choices.filter((choice) => choice !== '' || spec.choicePlaceholderKey === undefined).map((choice) => {
        const label = spec.choiceLabelKeys?.[choice];
        return <option key={choice} value={choice}>{label === undefined ? choice : t(messageKeyOr(label, 'catalog.mechanical.kind'))}</option>;
      })}
      </select> : <input title={t('catalog.mechanical.optionGuide')} className="pcad-field__input"
        value={values[spec.key] ?? optionDefault(spec, row)} aria-invalid={invalid ? true : undefined}
        onFocus={() => {
          if (spec.kind === 'lengthExpression') onDimensionFocus({ key: spec.key, unit: 'mm', source: 'option',
            ...(row === undefined ? {} : { rowKey: row.key }) });
        }}
        onBlur={() => { onDimensionFocus(null); }}
        onChange={(event) => { change(spec.key, event.currentTarget.value); }} />}
      {spec.kind === 'lengthExpression' ? <span className="pcad-field__unit">mm</span> : null}
      {guide === null ? null : <span className="pcad-popover__hint">{guide}</span>}
    </label>;
  });
}

/**
 * 配管の分類の「管を選ぶ」釦(X-03)。継手の族に管そのものは無いので、鋼材の窓の配管用炭素鋼鋼管(ガス管)の最初の呼びへ選び直す
 * (検索の行を選んだ時と同じ飛び先。保存の形は変えない)。単体の検査が釦をたどれるよう、部品ではなく描く関数にする。
 */
function pipingSteelPipeJump(group: FamilyPickerCategory, onJump: (target: PickerJumpTarget) => void): React.JSX.Element | null {
  if (group !== PIPING_PICKER_CATEGORY) return null;
  const first = structuralPartChoices('SGP', 'steelPipe')[0];
  return <button type="button" className="pcad-button" title={t('catalog.piping.steelPipeJumpGuide')} onClick={() => {
    cancelPickerPlacementPoint();
    onJump({ kind: 'steel', material: 'SGP', shape: 'steelPipe', choiceKey: first.key, lengthSource: null });
  }}>{t('catalog.piping.steelPipeJump')}</button>;
}

function SideSeatMountFields({ familyId, rowKey, sideDistanceText, sideDistance, sideMount, setSideDistanceText, onMount }:
{ readonly familyId: string; readonly rowKey: string; readonly sideDistanceText: string; readonly sideDistance: number | null;
  readonly sideMount: ReturnType<typeof activeComponentPick>; readonly setSideDistanceText: (value: string) => void;
  readonly onMount: (distance: number) => void }): React.JSX.Element | null {
  if (!supportsSideSeat(familyId, rowKey)) return null;
  return <>
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.sideSeat.distance')}</span>
          <input className="pcad-field__input" inputMode="decimal" value={sideDistanceText} title={t('assembly.sideSeat.distance')}
            onChange={(event) => { setSideDistanceText(event.currentTarget.value); }} />
        </label>
        <button type="button" className="pcad-button" disabled={sideDistance === null} aria-pressed={sideMount !== null} title={t('assembly.sideSeat.start')}
          onClick={() => { if (sideDistance !== null) onMount(sideDistance); }}>{t('assembly.sideSeat.start')}</button>
        {sideMount === null ? null : <>
          <p className="pcad-popover__hint" aria-live="polite">
            {sideMount.notice === 'notPlaced' ? t('assembly.sideSeat.invalid') :
              sideMount.mountSideOrigin !== undefined
                ? t(supportsFixedSideSeat(familyId, rowKey) ? 'assembly.sideSeat.fixedPreview' : 'assembly.sideSeat.preview')
                  .replace('{position}', sideMount.mountSideOrigin.map((mm) => displayNumber(mm).text).join(', '))
                : t(sideMount.mountSeat === undefined ? 'assembly.sideSeat.seat' : 'assembly.sideSeat.end')}
          </p>
          <button type="button" className="pcad-button"
            disabled={sideMount.mountSideOrigin === undefined || sideMount.notice !== null} title={t('assembly.sideSeat.confirm')}
            onClick={() => { useAppStore.getState().confirmSideSeatMount(); }}>{t('assembly.sideSeat.confirm')}</button>
          <button type="button" className="pcad-button"
            onClick={() => { useAppStore.getState().cancelComponentPick(); }} title={t('assembly.sideSeat.cancel')}>{t('assembly.sideSeat.cancel')}</button>
        </>}
      </>;
}

interface CatalogMountControlProps {
  readonly supported: boolean;
  readonly mount: ComponentPickSlice['assemblyComponentPick'];
  readonly mountReversed: boolean;
  readonly reviewMountSeat: boolean;
  readonly isD19: boolean;
  readonly housingOnly: boolean;
  readonly setMountReversed: (value: boolean) => void;
  readonly setReviewMountSeat: (value: boolean) => void;
  readonly beginMount: (multiple: boolean) => void;
}

function renderCatalogMountControls({ supported, mount, mountReversed, reviewMountSeat, isD19, housingOnly,
  setMountReversed, setReviewMountSeat, beginMount }: CatalogMountControlProps): React.JSX.Element | null {
  if (!supported) return null;
  const sleeveGuide = mount === null ? null : renderFittedSleevePickGuide(mount);
  return <>
    {!housingOnly && <label><input type="checkbox" checked={mountReversed} title={t('assembly.mechanicalMount.reverse')}
      onChange={(event) => { setMountReversed(event.currentTarget.checked); }} />
    {t('assembly.mechanicalMount.reverse')}</label>}
    {isD19 ? <label><input type="checkbox" checked={reviewMountSeat} title={t('assembly.mechanicalMount.reviewSeat')}
      onChange={(event) => { setReviewMountSeat(event.currentTarget.checked); }} />
      {t('assembly.mechanicalMount.reviewSeat')}</label> : null}
    <button type="button" className="pcad-button" aria-pressed={mount !== null && mount.mountBatch === undefined} title={t(housingOnly ? 'catalog.mechanical.flangedBushing.mountHole' : 'assembly.mechanicalMount.axis')}
      onClick={() => { beginMount(false); }}>
      {t(housingOnly ? 'catalog.mechanical.flangedBushing.mountLabel' : 'assembly.mechanicalMount.label')}
    </button>
    {housingOnly ? <p className="pcad-popover__hint">{t('catalog.mechanical.flangedBushing.manualShaft')}</p> : <>
    <button type="button" className="pcad-button" aria-pressed={mount?.mountBatch !== undefined} title={t('assembly.mechanicalMount.batchAxis')}
      onClick={() => { beginMount(true); }}>{t('assembly.mechanicalMount.batchLabel')}</button>
    {mount === null ? null : <p className="pcad-popover__hint">{t('assembly.mechanicalMount.batchGeometry')}</p>}
    <MechanicalBatchMountControl />
    </>}
    {mount === null || mount.mountBatch !== undefined ? null : sleeveGuide ?? <p className="pcad-popover__hint" aria-live="polite">
      {mount.notice === 'notPlaced'
        ? t(housingOnly ? 'catalog.mechanical.flangedBushing.invalidSeat' : 'assembly.mechanicalMount.invalid') : null}
      {mount.mountSeat === undefined ? t(mount.mountAxis === undefined
        ? housingOnly ? 'catalog.mechanical.flangedBushing.mountHole' : 'assembly.mechanicalMount.axis'
        : housingOnly ? 'catalog.mechanical.flangedBushing.mountSeat' : 'assembly.mechanicalMount.seat') : null}
    </p>}
    {sleeveGuide !== null && mount?.mountBatch === undefined
      ? <button type="button" className="pcad-button" title={t('assembly.mechanicalMount.sleeveManual')} onClick={() => {
        const state = useAppStore.getState();
        if (activeComponentPick(state) === mount) state.cancelComponentPick();
      }}>
        {t('assembly.mechanicalMount.sleeveManual')}
      </button> : null}
    {mount?.mountBatch === undefined && mount?.mountAxis !== undefined
      ? <button type="button" className="pcad-button" title={t('assembly.mechanicalMount.axisAgain')} onClick={() => {
        useAppStore.getState().resetMechanicalMountAxis();
      }}>{t('assembly.mechanicalMount.axisAgain')}</button> : null}
    {mount?.mountBatch === undefined && mount?.mountSeat !== undefined && mount.mountAxis !== undefined
      ? <button type="button" className="pcad-button" disabled={mount.notice !== null} title={t('assembly.sideSeat.confirm')}
        onClick={() => { useAppStore.getState().confirmMechanicalMountSeat(); }}>
        {t('assembly.sideSeat.confirm')}
      </button> : null}
  </>;
}

export function CatalogFamilyPicker({ group, firstRef, catalogState, onCategory, categoryOptions, start, scopedKind, onVariant, onJump, gallery, onGallery }:
CatalogFamilyPickerProps): React.JSX.Element {
  const entries = catalogFamilyEntries(group).filter(({ id }) => standardKindForFamily(id) === scopedKind);
  // A search may name a family outside this picker. Seed only a family offered here.
  const initial = start !== null && entries.some(({ id }) => id === start.familyId) ? start : null;
  const [familyId, setFamilyId] = useState(initial?.familyId ?? entries[0]?.id ?? '');
  const [material, setMaterial] = useState(initial?.material ?? '');
  const [itemKey, setItemKey] = useState(initial?.itemKey ?? '');
  const [error, setError] = useState<CatalogPickerError | null>(null);
  const composing = useRef(false);
  const compositionKey = useRef(false);
  const [sideDistanceText, setSideDistanceText] = useState('');
  const sideDistance = sideSeatDistance(sideDistanceText);
  const [mountReversed, setMountReversed] = useState(false);
  const [reviewMountSeat, setReviewMountSeat] = useState(false);
  const [dimensionFocus, setDimensionFocus] = useState<{ readonly familyId: string; readonly focus: DimensionFocus } | null>(null);
  const [editedDrafts, setDimensionDrafts] = useState<Readonly<Partial<Record<string, DimensionDraft>>> | null>(null);
  const mount = useAppStore((state) => {
    const pick = activeComponentPick(state);
    return pick?.purpose === 'placementMount' ? pick : null;
  });
  const entry = entries.find((candidate) => candidate.id === familyId) ?? entries[0];
  const family = entry === undefined ? undefined : PRODUCT_CATALOG_REGISTRY.loaded(entry.id);
  const materials = family === undefined ? [] : familyMaterials(family);
  const steel = family?.group === 'steel';
  const activeMaterial = materials.includes(material) ? material : steel ? '' : materials[0];
  const listed = (family === undefined ? [] : listedRows(family))
    .filter((candidate) => materials.length < 2 || (steel && activeMaterial === '') || candidate.materialLabel === activeMaterial);
  const initialDrafts = initial?.familyId === family?.id
    && listed.some(({ key }) => key === initial?.itemKey) ? initial?.dimensionDrafts : undefined;
  const dimensionDrafts = editedDrafts ?? initialDrafts ?? {};
  const narrowed = filterRowsByDimensions(listed, family?.filterFields ?? [], dimensionDrafts);
  const rows = narrowed.rows;
  const explicit = rows.find((candidate) => candidate.key === itemKey);
  const row = explicit ?? rows.find((candidate) => candidate.steelStock?.availability !== 'unconfirmed');
  const { values, updateValues, clearOrdinaryValues } = useFamilyOptionValues(initial, family, row);
  const threadSetting = useAppStore((state) => state.displaySettings.placementThreadRepresentation);
  // 置く物の値(X-15): 表示・照らし・予告・置く・取付・点指定に使う。最近使った物と点指定の始まりは、利用者が選んだ values を覚える。
  const placementValues = useMemo(() => family === undefined ? values : withPlacementRepresentation(family, values, threadSetting),
    [family, values, threadSetting]);
  const figurePart = gallery !== null || family === undefined || row === undefined ? null : familyFigurePart(family, row, placementValues);
  const focus = dimensionFocus !== null && dimensionFocus.familyId === family?.id
    && (dimensionFocus.focus.rowKey === undefined || dimensionFocus.focus.rowKey === row?.key) ? dimensionFocus.focus : null;
  const focusDimension = (dimension: DimensionFocus | null): void => {
    setDimensionFocus(dimension === null || family === undefined ? null : { familyId: family.id, focus: dimension });
  };
  const hintKey = family === undefined ? null : familyHintKey(family);
  const measuredSpring = useMeasuredSpringSubmission(family?.id, row?.key, placementValues);
  const awaitingShape = useAppStore(awaitsPlacementShape);
  const { invalidLabels, invalidOptions } = rejectedOptions(error, family, row, placementValues, measuredSpring.required);
  const accessory = familyAccessoryProps(family, row, placementValues);
  const submit = (): void => {
    if (useAppStore.getState().assemblyComponentPick?.purpose === 'placementMount') return;
    if (family === undefined || row === undefined) { setError('unknownChoice'); return; }
    const selectedAccessory = pickedAccessory(accessory.options);
    const finish = (placed: boolean) => {
      // 置けた物を最近使った物に覚える(材質の欄を出さない族は材質を持たない。K-07b)。
      if (placed) rememberPlacedPart({ kind: 'family', group, start: { familyId: family.id,
        material: materials.length >= 2 ? activeMaterial ?? '' : '', itemKey: row.key, values } });
      // 形の表し方の欄は置けない理由にならないので数えない(その欄だけを持つ族は、今までどおり選び直しの文)。
      setError(placed ? null : family.options.some((spec) => !isRepresentationOption(spec)) ? 'invalidOption' : 'unknownChoice');
    };
    if (measuredSpring.required) {
      void measuredSpring.submit(selectedAccessory).then((result) => {
        if (result === 'invalidGeometry') {
          if (requiresMechanicalTerminalPlacement(family.id)) setError('invalidTerminalGeometry');
          else setError(requiresMeasuredSteelPlacement(family.id) ? 'invalidOption' : 'invalidMeasuredGeometry');
        } else if (result !== 'stale') finish(result === 'placed');
      });
    } else {
      finish(useAppStore.getState().placeCatalogItem(family.id, row.key, placementValues, selectedAccessory));
    }
  };
  const isD19 = family?.id === 'cam-follower-stud-metric' && row?.key === 'D19';
  const housingOnly = isFlangedHousingMountFamily(family?.id);
  const beginMount = (mountMultiple: boolean, mountSideDistance?: number): void => {
    if (family === undefined || row === undefined) return;
    useAppStore.getState().toggleComponentPick('placementMount', [], {
      kind: 'catalogItem', familyId: family.id, itemKey: row.key, values: placementValues, accessory: pickedAccessory(accessory.options),
      mountReversed: !housingOnly && mountReversed, mountMultiple: !housingOnly && mountMultiple,
      ...(isD19 && reviewMountSeat && !mountMultiple ? { reviewMountSeat: true } : {}),
      ...(mountSideDistance === undefined ? {} : { mountSideDistance }),
      recent: { kind: 'family', group, start: { familyId: family.id,
        material: materials.length >= 2 ? activeMaterial ?? '' : '', itemKey: row.key, values } },
    });
  };
  const sideMount = mount?.placement?.kind === 'catalogItem' && mount.placement.mountSideDistance !== undefined ? mount : null;
  const choose = (setter: (value: string) => void, value: string): void => { setter(value); setItemKey(''); setError(null); };
  const chooseRow = (key: string): void => {
    cancelPickerPlacementPoint();
    setItemKey(key);
    setError(null);
  };
  const form = pickerFormProps({ composing, compositionKey }, submit);
  return (
    <form className="pcad-popover pcad-popover--standard-part pcad-popover--catalog-family" role="dialog"
      aria-label={t('assembly.standardPart.title')} {...form} onChangeCapture={(event) => {
        measuredSpring.invalidate();
        form.onChangeCapture(event);
      }}>
      <DraggableWindowTitle className="pcad-popover__title">{t('assembly.standardPart.title')}</DraggableWindowTitle>
      <PickerSearch favoriteKey={family === undefined || row === undefined ? undefined : entryKeyOf({
        kind: 'family', group, start: { familyId: family.id, itemKey: row.key, material: '', values: {} },
      })} onPick={(target, origin) => {
        cancelPickerPlacementPoint();
        onJump(target, origin);
      }} />
      <CatalogLoadLine state={catalogState} />
      {measuredSpring.checking ? <p role="status">{t('assembly.place.previewLoading')}</p> : null}
      <div className="pcad-catalog-family__body">
      {gallery !== null ? gallery(currentFamilyName(group, entry, family, row, placementValues)) : <>
      <PartGalleryButton onClick={onGallery} />
      <div className="pcad-popover__fields">
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.standardPart.category')}</span>
          <select title={t('assembly.guide.standardCategory')} ref={group === 'mechanical' && scopedKind === undefined ? undefined : firstRef} className="pcad-field__input"
            value={scopedKind ?? group} onChange={(event) => { onCategory(event.currentTarget.value); }}>
            {categoryOptions}
          </select>
        </label>
        {scopedKind !== undefined && onVariant !== undefined
          ? <StandardPartVariant category={scopedKind} {...(entry === undefined ? {} : { familyId: entry.id })} onChange={onVariant} />
          : <label className="pcad-field">
          <span className="pcad-field__label">{t(FAMILY_KIND_FIELD_KEYS[group].label)}</span>
          <select data-standard-part-field="family" title={t(FAMILY_KIND_FIELD_KEYS[group].guide)} className="pcad-field__input" value={entry?.id ?? ''}
            size={group === 'mechanical' ? 10 : undefined} ref={group === 'mechanical' ? firstRef : undefined}
            onChange={(event) => {
              if (!entries.some((candidate) => candidate.id === event.currentTarget.value)) return;
              choose(setFamilyId, event.currentTarget.value); setMaterial(''); clearOrdinaryValues(); setDimensionDrafts({});
            }}>
            {catalogFamilyOptions(group, entries)}
          </select>
        </label>}
        {pipingSteelPipeJump(group, onJump)}
        {materials.length < 2 ? null : <label className="pcad-field">
          <span className="pcad-field__label">{t('catalog.mechanical.material')}</span>
          <select title={t('catalog.mechanical.materialGuide')} className="pcad-field__input" value={activeMaterial}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if ((!materials.includes(next) && !(steel && next === '')) || next === activeMaterial) return;
              choose(setMaterial, next);
              setDimensionDrafts({});
            }}>
            {steel ? <option value="">{t('catalog.steel.allGrades')}</option> : null}
            {materials.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>}
        {family?.filterFields === undefined ? null : <CatalogDimensionFields fields={family.filterFields} rows={listed}
          drafts={dimensionDrafts} result={narrowed} onDimensionFocus={focusDimension} onChange={(key, draft) => {
            setDimensionDrafts({ ...dimensionDrafts, [key]: draft }); setError(null);
          }} />}
        {catalogSizeControls(family, rows, row, { showLoading: narrowed.empty === null, onFocus: focusDimension, onSelect: chooseRow,
          focusableDimensions: figurePart?.outlineDimensions?.filter(({ source }) => source === 'row').map(({ key }) => key) ?? [],
          values: placementValues })}
        {row?.steelStock?.geometry === 'measured'
          ? <p className="pcad-popover__hint">{t('catalog.x14.measureBeforePlacement')}</p> : null}
        {family === undefined ? null : catalogOptionFields(family, row, placementValues, invalidOptions, (key, value) => {
          cancelPickerPlacementPoint();
          updateValues(key, value);
          setError(null);
        }, focusDimension)}
      </div>
      <AccessoryFields options={accessory.options} lengthMm={accessory.lengthMm} showEnds />
      {row?.steelStock === undefined ? null : <SteelStockDetails stock={row.steelStock} materialLabel={row.materialLabel}
        geometry={family?.stockGeometryFor?.(row, placementValues) ?? row.steelStock.geometry} />}
      <DimensionFigure part={figurePart} focus={focus} />
      {hintKey === null ? null : <p className="pcad-popover__hint">{t(hintKey)}</p>}
      <p className="pcad-popover__hint">{t('catalog.mechanical.simplified')}</p>
      {family?.stock === 'linear' ? <CatalogStockTable /> : null}
      {family?.sectionBounds === undefined || row === undefined ? null
        : <FrameMemberTools member={{ kind: 'catalogItem', familyId: family.id, itemKey: row.key, values }} />}
      {family !== undefined && FRAME_PANEL_FAMILIES.includes(family.id) && row !== undefined
        ? <FramePanelDetails key={row.key} catalogItemKey={row.key} catalogFamilyId={family.id} /> : null}
      <p className="pcad-popover__hint">{t('assembly.standardPart.hint')}</p>
      <PlacePointButton onError={setError} placement={family === undefined || row === undefined ? null : () => catalogItemPlacement(family.id, row.key, placementValues,
        pickedAccessory(accessory.options), { kind: 'family', group, start: { familyId: family.id,
          material: materials.length >= 2 ? activeMaterial ?? '' : '', itemKey: row.key, values } })} />
      {renderCatalogMountControls({ supported: family !== undefined && row !== undefined && supportsMechanicalMount(family.id, row.key),
        mount, mountReversed, reviewMountSeat, isD19, housingOnly, setMountReversed, setReviewMountSeat, beginMount })}
      {family === undefined || row === undefined ? null : <SideSeatMountFields familyId={family.id} rowKey={row.key}
        sideDistanceText={sideDistanceText} sideDistance={sideDistance} sideMount={sideMount}
        setSideDistanceText={setSideDistanceText} onMount={(distance) => beginMount(false, distance)} />}
      </>}
      </div>
      {error === null ? null : <p className="pcad-field__message" role="alert">
        {catalogPickerErrorMessage(error, invalidLabels)}
      </p>}
      <div className="pcad-popover__actions">
        <button type="submit" className="pcad-button pcad-button--action" disabled={row === undefined || awaitingShape}
          title={t(awaitingShape ? 'assembly.place.previewLoading' : 'catalog.mechanical.placeGuide')}>{t('assembly.standardPart.place')}</button>
        <button type="button" className="pcad-button" title={t('assembly.guide.standardCancel')}
          onClick={() => { useAppStore.getState().closeStandardPartPicker(); }}>{t('assembly.standardPart.close')}</button>
      </div>
    </form>
  );
}
