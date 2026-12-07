/**
 * 選ぶ窓の族の分類(「機械要素」「アルミフレーム」。登録口の族)の中身: 分類 → 種類 → 材質(行の材質が 2 つ以上ある族だけ) →
 * 寸法の欄(族が宣言した欄だけ。P-01) → 呼び → 長さなどの指定 → 置く(設計 §5.6 の最小の所)。族の表はこの分類を選んだ時にその分類の分だけ登録口が読み込み(`useCatalogFamilies`)、
 * 読み込みの状態の 1 行をここに出す。
 * 検索の寸法の語(「内径 20」など。P-02)で選び直した時は、その語の値を寸法の欄の初めの値にする(呼びの一覧は同じ値で絞った行)。
 * 長さを持つ族(フレームなど)は、置いた部品の切断の一覧の表(`CatalogStockTable`)も出す。
 * 置いた後も窓と選択を残し、Enter でもう 1 個置ける(今の規格部品の窓と同じ。NFR-UX-4)。
 */
import { PRODUCT_CATALOG_REGISTRY, type CatalogRegistry } from '@pointercad/model';
import { useRef, useState, type RefObject } from 'react';

import { t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  catalogFamilyEntries, catalogRowLabel, FAMILY_KIND_FIELD_KEYS, familyHintKey, familyKindKey, familyMaterials, listedRows, messageKeyOr,
  optionDefault, type FamilyPickerCategory,
} from './catalogFamilyChoices.js';
import type { CatalogLoadState } from './catalogFamilyLoading.js';
import type { CatalogFamilyStart, PickerJumpTarget } from './catalogSearch.js';
import { CatalogDimensionFields } from './CatalogDimensionFields.js';
import { CatalogLoadStatus } from './CatalogLoadStatus.js';
import { filterRowsByDimensions, type DimensionDraft } from './catalogRowFilter.js';
import { CatalogStockTable } from './CatalogStockTable.js';
import { AccessoryFields } from './AccessoryFields.js';
import { familyAccessoryProps, pickedAccessory } from './accessoryChoice.js';
import { DimensionFigure } from './DimensionFigure.js';
import { familyFigurePart } from './dimensionTable.js';
import { FrameMemberTools } from './FrameMemberTools.js';
import { FramePanelDetails } from './FramePanelDetails.js';
import { cancelPickerPlacementPoint, pickerFormProps } from './pickerFormHandlers.js';
import { PickerSearch } from './PickerSearch.js';
import { rememberPlacedPart } from './recentStandardParts.js';
import { FRAME_PANEL_FAMILIES } from './framePanelActions.js';
import { catalogItemPlacement, PlacePointButton } from './PlacePointButton.js';
import { MechanicalBatchMountControl } from './MechanicalBatchMountControl.js';
import { sideSeatDistance, supportsFixedSideSeat, supportsSideSeat } from './sideSeatMount.js';
import { supportsMechanicalMount } from './mechanicalMount.js';
import { activeComponentPick } from '../store/componentPickActions.js';

type LoadedFamily = NonNullable<ReturnType<CatalogRegistry['loaded']>>;

export interface CatalogFamilyPickerProps {
  /** 族の分類(機械要素・アルミフレーム)。種類の一覧をこの分類の族で絞る。 */
  readonly group: FamilyPickerCategory;
  /** 分類の欄(窓を開いた時に焦点を置く)。 */
  readonly firstRef: RefObject<HTMLSelectElement | null>;
  readonly catalogState: CatalogLoadState;
  /** 分類を変えた時(今の規格部品の分類へ戻る)。 */
  readonly onCategory: (value: string) => void;
  /** 分類の欄の選択肢(今の窓と同じ物)。 */
  readonly categoryOptions: readonly React.JSX.Element[];
  /** 検索で選び直した時の初めの種類・材質・呼び(無ければ最初の種類。K-07a)と寸法の欄の値(寸法の語で探した時。P-02)。 */
  readonly start: CatalogFamilyStart | null;
  /** 検索の行を選んだ時(窓をその行へ選び直す)。 */
  readonly onJump: (target: PickerJumpTarget) => void;
}

/**
 * 族の長さなどの指定の欄(式の欄は入力、選択肢の欄は選ぶ欄)。入れていない欄は選んだ行の既定の値を出す。
 * 任意の欄(フレームの留め)は一括配置だけが書くので、ここには出さない。
 */
function optionFields(family: LoadedFamily, row: LoadedFamily['rows'][number] | undefined, values: Readonly<Record<string, string>>,
  invalid: boolean, change: (key: string, value: string) => void): React.JSX.Element[] {
  return family.options.filter((spec) => spec.optional !== true).map((spec) => <label key={spec.key}
    className={'pcad-field' + (invalid ? ' pcad-field--error' : '')}>
    <span className="pcad-field__label">{t(messageKeyOr(spec.labelKey, 'catalog.mechanical.length'))}</span>
    {spec.kind === 'choice' ? <select title={t('catalog.mechanical.optionGuide')} className="pcad-field__input"
      value={values[spec.key] ?? optionDefault(spec, row)} onChange={(event) => { change(spec.key, event.currentTarget.value); }}>
      {(spec.choices ?? []).map((choice) => <option key={choice} value={choice}>{choice}</option>)}
    </select> : <input title={t('catalog.mechanical.optionGuide')} className="pcad-field__input"
      value={values[spec.key] ?? optionDefault(spec, row)} aria-invalid={invalid ? true : undefined}
      onChange={(event) => { change(spec.key, event.currentTarget.value); }} />}
    {spec.kind === 'lengthExpression' ? <span className="pcad-field__unit">mm</span> : null}
  </label>);
}

export function CatalogFamilyPicker({ group, firstRef, catalogState, onCategory, categoryOptions, start, onJump }: CatalogFamilyPickerProps):
React.JSX.Element {
  const entries = catalogFamilyEntries(group);
  const [familyId, setFamilyId] = useState(start?.familyId ?? entries[0]?.id ?? '');
  const [material, setMaterial] = useState(start?.material ?? '');
  const [itemKey, setItemKey] = useState(start?.itemKey ?? '');
  const [values, setValues] = useState<Readonly<Record<string, string>>>(start?.values ?? {});
  const [error, setError] = useState<'unknownChoice' | 'invalidOption' | null>(null);
  const composing = useRef(false);
  const compositionKey = useRef(false);
  const [sideDistanceText, setSideDistanceText] = useState('');
  const sideDistance = sideSeatDistance(sideDistanceText);
  const [mountReversed, setMountReversed] = useState(false);
  const [reviewMountSeat, setReviewMountSeat] = useState(false);
  const [dimensionDrafts, setDimensionDrafts] = useState<Readonly<Partial<Record<string, DimensionDraft>>>>(start?.dimensionDrafts ?? {});
  const mount = useAppStore((state) => {
    const pick = activeComponentPick(state);
    return pick?.purpose === 'placementMount' ? pick : null;
  });
  const entry = entries.find((candidate) => candidate.id === familyId) ?? entries[0];
  const family = entry === undefined ? undefined : PRODUCT_CATALOG_REGISTRY.loaded(entry.id);
  const materials = family === undefined ? [] : familyMaterials(family);
  const activeMaterial = materials.includes(material) ? material : materials[0];
  const listed = (family === undefined ? [] : listedRows(family))
    .filter((candidate) => materials.length < 2 || candidate.materialLabel === activeMaterial);
  const narrowed = filterRowsByDimensions(listed, family?.filterFields ?? [], dimensionDrafts);
  const rows = narrowed.rows;
  const row = rows.find((candidate) => candidate.key === itemKey) ?? rows[0];
  const hintKey = family === undefined ? null : familyHintKey(family);
  const accessory = familyAccessoryProps(family, row, values);
  const submit = (): void => {
    if (useAppStore.getState().assemblyComponentPick?.purpose === 'placementMount') return;
    if (family === undefined || row === undefined) { setError('unknownChoice'); return; }
    const placed = useAppStore.getState().placeCatalogItem(family.id, row.key, values, pickedAccessory(accessory.options));
    // 置けた物を最近使った物に覚える(材質の欄を出さない族は材質を持たない。K-07b)。
    if (placed) rememberPlacedPart({ kind: 'family', group, start: { familyId: family.id,
      material: materials.length >= 2 ? activeMaterial ?? '' : '', itemKey: row.key, values } });
    setError(placed ? null : family.options.length > 0 ? 'invalidOption' : 'unknownChoice');
  };
  const isD19 = family?.id === 'cam-follower-stud-metric' && row?.key === 'D19';
  const beginMount = (mountMultiple: boolean, mountSideDistance?: number): void => {
    if (family === undefined || row === undefined) return;
    useAppStore.getState().toggleComponentPick('placementMount', [], {
      kind: 'catalogItem', familyId: family.id, itemKey: row.key, values, accessory: pickedAccessory(accessory.options), mountReversed, mountMultiple,
      ...(isD19 && reviewMountSeat && !mountMultiple ? { reviewMountSeat: true } : {}),
      ...(mountSideDistance === undefined ? {} : { mountSideDistance }),
      recent: { kind: 'family', group, start: { familyId: family.id,
        material: materials.length >= 2 ? activeMaterial ?? '' : '', itemKey: row.key, values } },
    });
  };
  const sideMount = mount?.placement?.kind === 'catalogItem' && mount.placement.mountSideDistance !== undefined ? mount : null;
  const choose = (setter: (value: string) => void, value: string): void => { setter(value); setItemKey(''); setError(null); };
  return (
    <form className="pcad-popover pcad-popover--standard-part" role="dialog"
      aria-label={t('assembly.standardPart.title')} {...pickerFormProps({ composing, compositionKey }, submit)}>
      <DraggableWindowTitle className="pcad-popover__title">{t('assembly.standardPart.title')}</DraggableWindowTitle>
      <PickerSearch onPick={(target) => {
        cancelPickerPlacementPoint();
        onJump(target);
      }} />
      <CatalogLoadStatus state={catalogState} />
      <div className="pcad-popover__fields">
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.standardPart.category')}</span>
          <select title={t('assembly.guide.standardCategory')} ref={firstRef} className="pcad-field__input"
            value={group} onChange={(event) => { onCategory(event.currentTarget.value); }}>
            {categoryOptions}
          </select>
        </label>
        <label className="pcad-field">
          <span className="pcad-field__label">{t(FAMILY_KIND_FIELD_KEYS[group].label)}</span>
          <select title={t(FAMILY_KIND_FIELD_KEYS[group].guide)} className="pcad-field__input" value={entry?.id ?? ''}
            onChange={(event) => {
              if (!entries.some((candidate) => candidate.id === event.currentTarget.value)) return;
              choose(setFamilyId, event.currentTarget.value); setMaterial(''); setValues({}); setDimensionDrafts({});
            }}>
            {entries.map((candidate) => <option key={candidate.id} value={candidate.id}>{t(familyKindKey(candidate.kindKey))}</option>)}
          </select>
        </label>
        {materials.length < 2 ? null : <label className="pcad-field">
          <span className="pcad-field__label">{t('catalog.mechanical.material')}</span>
          <select title={t('catalog.mechanical.materialGuide')} className="pcad-field__input" value={activeMaterial}
            onChange={(event) => { if (materials.includes(event.currentTarget.value)) choose(setMaterial, event.currentTarget.value); }}>
            {materials.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>}
        {family?.filterFields === undefined ? null : <CatalogDimensionFields fields={family.filterFields} rows={listed}
          drafts={dimensionDrafts} result={narrowed} onChange={(key, draft) => {
            setDimensionDrafts({ ...dimensionDrafts, [key]: draft }); setError(null);
          }} />}
        {family === undefined || (row === undefined && narrowed.empty === null) ? <p className="pcad-popover__hint" role="status">
          {t('catalog.mechanical.notLoaded')}</p> : row === undefined ? null : <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.standardPart.size')}</span>
          <select title={t('catalog.mechanical.sizeGuide')} className="pcad-field__input" value={row.key}
            onChange={(event) => {
              if (!rows.some((candidate) => candidate.key === event.currentTarget.value)) return;
              setItemKey(event.currentTarget.value); setError(null);
            }}>
            {rows.map((candidate) => <option key={candidate.key} value={candidate.key}>
              {catalogRowLabel(family, candidate)}</option>)}
          </select>
        </label>}
        {family === undefined ? null : optionFields(family, row, values, error === 'invalidOption', (key, value) => {
          setValues({ ...values, [key]: value }); setError(null);
        })}
      </div>
      <AccessoryFields options={accessory.options} lengthMm={accessory.lengthMm} showEnds />
      <DimensionFigure part={family === undefined || row === undefined ? null : familyFigurePart(family, row, values)} />
      {hintKey === null ? null : <p className="pcad-popover__hint">{t(hintKey)}</p>}
      <p className="pcad-popover__hint">{t('catalog.mechanical.simplified')}</p>
      {family?.stock === 'linear' ? <CatalogStockTable /> : null}
      {family?.sectionBounds === undefined || row === undefined ? null
        : <FrameMemberTools member={{ kind: 'catalogItem', familyId: family.id, itemKey: row.key, values }} />}
      {family !== undefined && FRAME_PANEL_FAMILIES.includes(family.id) && row !== undefined
        ? <FramePanelDetails key={row.key} catalogItemKey={row.key} catalogFamilyId={family.id} /> : null}
      {error === null ? null : <p className="pcad-field__message" role="alert">
        {t(error === 'invalidOption' ? 'catalog.mechanical.invalidOption' : 'assembly.standardPart.unknownChoice')}</p>}
      <p className="pcad-popover__hint">{t('assembly.standardPart.hint')}</p>
      <PlacePointButton placement={family === undefined || row === undefined ? null : () => catalogItemPlacement(family.id, row.key, values,
        pickedAccessory(accessory.options), { kind: 'family', group, start: { familyId: family.id,
          material: materials.length >= 2 ? activeMaterial ?? '' : '', itemKey: row.key, values } })} />
      {family === undefined || row === undefined || !supportsMechanicalMount(family.id, row.key) ? null : <>
        <label><input type="checkbox" checked={mountReversed} title={t('assembly.mechanicalMount.reverse')}
          onChange={(event) => { setMountReversed(event.currentTarget.checked); }} />
        {t('assembly.mechanicalMount.reverse')}</label>
        {isD19 ? <label><input type="checkbox" checked={reviewMountSeat} title={t('assembly.mechanicalMount.reviewSeat')}
          onChange={(event) => { setReviewMountSeat(event.currentTarget.checked); }} />
          {t('assembly.mechanicalMount.reviewSeat')}</label> : null}
        <button type="button" className="pcad-button" aria-pressed={mount !== null && mount.mountBatch === undefined} title={t('assembly.mechanicalMount.axis')}
          onClick={() => { beginMount(false); }}>{t('assembly.mechanicalMount.label')}</button>
        <button type="button" className="pcad-button" aria-pressed={mount?.mountBatch !== undefined} title={t('assembly.mechanicalMount.batchAxis')}
          onClick={() => { beginMount(true); }}>{t('assembly.mechanicalMount.batchLabel')}</button>
        {mount === null ? null : <p className="pcad-popover__hint">{t('assembly.mechanicalMount.batchGeometry')}</p>}
        <MechanicalBatchMountControl />
        {mount === null || mount.mountBatch !== undefined ? null : <p className="pcad-popover__hint" aria-live="polite">
          {mount.notice === 'notPlaced' ? t('assembly.mechanicalMount.invalid') : null}
          {mount.mountSeat === undefined ? t(mount.mountAxis === undefined ? 'assembly.mechanicalMount.axis' : 'assembly.mechanicalMount.seat') : null}
        </p>}
        {mount?.mountBatch === undefined && mount?.mountAxis !== undefined
          ? <button type="button" className="pcad-button" title={t('assembly.mechanicalMount.axisAgain')} onClick={() => {
            useAppStore.getState().resetMechanicalMountAxis();
          }}>{t('assembly.mechanicalMount.axisAgain')}</button> : null}
        {mount?.mountBatch === undefined && mount?.mountSeat !== undefined && mount.mountAxis !== undefined
          ? <button type="button" className="pcad-button" disabled={mount.notice !== null} title={t('assembly.sideSeat.confirm')}
            onClick={() => { useAppStore.getState().confirmMechanicalMountSeat(); }}>
            {t('assembly.sideSeat.confirm')}
          </button> : null}
      </>}
      {family === undefined || row === undefined || !supportsSideSeat(family.id, row.key) ? null : <>
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.sideSeat.distance')}</span>
          <input className="pcad-field__input" inputMode="decimal" value={sideDistanceText} title={t('assembly.sideSeat.distance')}
            onChange={(event) => { setSideDistanceText(event.currentTarget.value); }} />
        </label>
        <button type="button" className="pcad-button" disabled={sideDistance === null} aria-pressed={sideMount !== null} title={t('assembly.sideSeat.start')}
          onClick={() => { if (sideDistance !== null) beginMount(false, sideDistance); }}>{t('assembly.sideSeat.start')}</button>
        {sideMount === null ? null : <>
          <p className="pcad-popover__hint" aria-live="polite">
            {sideMount.notice === 'notPlaced' ? t('assembly.sideSeat.invalid') :
              sideMount.mountSideOrigin !== undefined
                ? t(supportsFixedSideSeat(family.id, row.key) ? 'assembly.sideSeat.fixedPreview' : 'assembly.sideSeat.preview')
                  .replace('{position}', sideMount.mountSideOrigin.map((mm) => displayNumber(mm).text).join(', '))
                : t(sideMount.mountSeat === undefined ? 'assembly.sideSeat.seat' : 'assembly.sideSeat.end')}
          </p>
          <button type="button" className="pcad-button"
            disabled={sideMount.mountSideOrigin === undefined || sideMount.notice !== null} title={t('assembly.sideSeat.confirm')}
            onClick={() => { useAppStore.getState().confirmSideSeatMount(); }}>{t('assembly.sideSeat.confirm')}</button>
          <button type="button" className="pcad-button"
            onClick={() => { useAppStore.getState().cancelComponentPick(); }} title={t('assembly.sideSeat.cancel')}>{t('assembly.sideSeat.cancel')}</button>
        </>}
      </>}
      <div className="pcad-popover__actions">
        <button type="submit" className="pcad-button pcad-button--action" disabled={row === undefined}
          title={t('catalog.mechanical.placeGuide')}>{t('assembly.standardPart.place')}</button>
        <button type="button" className="pcad-button" title={t('assembly.guide.standardCancel')}
          onClick={() => { useAppStore.getState().closeStandardPartPicker(); }}>{t('assembly.standardPart.close')}</button>
      </div>
    </form>
  );
}
