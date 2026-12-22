import { useDialogFocus } from '../shell/dialogFocus.js';
import { DraggableWindowTitle } from '../sketch/DraggableWindowTitle.js';
import { buildSteelStockList, STEEL_EVIDENCE,
  type FastenerDimensionSeries, type ThreadSeries,
  type SteelProduct, type SteelSectionCatalog } from '@pointercad/model';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { t } from '../i18n/t.js';
import { StandardPartVariant, standardKindForFamily } from './StandardPartVariant.js';
import { CatalogFamilyPicker } from './CatalogFamilyPicker.js';
import { StandardAccessoryFields } from './AccessoryFields.js';
import { MechanicalBatchMountControl } from './MechanicalBatchMountControl.js';
import { supportsStandardBearingMount } from './mechanicalMount.js';
import { activeComponentPick, type ComponentPickSlice } from '../store/componentPickActions.js';
import { PlacePointButton, standardPartPlacement } from './PlacePointButton.js';
import { pickedAccessory, standardAccessoryOptionsFor } from './accessoryChoice.js';
import { DimensionFigure } from './DimensionFigure.js';
import { standardFigurePart } from './dimensionTable.js';
import {
  defaultLengthSource, entryKeyOf, FAMILY_PICKER_FIELD_CATEGORIES, FAMILY_PICKER_CATEGORY_LABELS, pickerJumpState, STANDARD_PART_CATEGORY_LABELS,
  type CatalogFamilyStart, type PickerCategory, type PickerJumpTarget, standardPlacedTarget,
} from './catalogSearch.js';
import { PickerSearch } from './PickerSearch.js';
import { PartGallery, PartGalleryButton, usePickerStage, type PartGalleryRender } from './PartGallery.js';
import { rememberPlacedPart } from './recentStandardParts.js';
import { familyPickerCategory, isFamilyPickerCategory } from './catalogFamilyChoices.js';
import { useCatalogFamilies } from './CatalogLoadStatus.js';
import { FrameMemberTools } from './FrameMemberTools.js';
import { StockCuttingFields } from './StockCuttingFields.js';
import { catalogMiterNote, steelStockCuttingRows } from './stockCuttingView.js';
import { cancelPickerPlacementPoint, pickerFormProps } from './pickerFormHandlers.js';
import { SteelBendEditForm, SteelBendFields } from './SteelBendFields.js';
import { beginSteelBendPlacement, buildSteelBendChoice, DEFAULT_STEEL_BEND_SOURCES,
  selectedSteelBendEditTarget, type SteelBendEditTarget, type SteelBendSources } from './steelBendPicker.js';
import { useAppStore } from '../store/useAppStore.js';
import { exportSteelStockCsv, steelStockIssueText } from './steelStockCsvExport.js';
import { placeEditableSteelBend, placeEditableSteelPart, type EditableSteelPlacementOutcome } from './steelEditablePart.js';
import {
  activeSteelShape, commitStandardPartChoice, DEFAULT_STANDARD_PART_PICKER, defaultStandardPartChoice,
  findStandardPartChoice, PICKER_STANDARD_PART_CATEGORIES, standardPartChoices,
  standardPartUsesDimensionSeries, standardPartUsesThreadSeries, structuralPartChoices,
  type StructuralMaterialChoice, type StandardPartCategory,
  STEEL_CONDITION_LABELS, steelPartDimensionGroups, steelPartChoiceAtDimension,
} from './standardPartPicker.js';
import { steelSectionFields } from './steelSectionFields.js';

type PlacePointProps = React.ComponentProps<typeof PlacePointButton>;
type PlacementError = Parameters<NonNullable<PlacePointProps['onError']>>[0];

type EditableMessage = Exclude<EditableSteelPlacementOutcome, 'placing' | 'invalidLength' | 'unknownChoice'>;
const EDITABLE_MESSAGES: Readonly<Record<EditableMessage, Parameters<typeof t>[0]>> = {
  busy: 'assembly.steel.editable.busy', cancelled: 'assembly.steel.editable.cancelled',
  failed: 'assembly.steel.editable.failed', notSteelStock: 'assembly.steel.editable.notSteelStock',
  unavailable: 'assembly.steel.editable.unavailable',
  internal: 'assembly.error.internal',
};

function categoryFrom(value: string): StandardPartCategory | null {
  return PICKER_STANDARD_PART_CATEGORIES.find((category) => category === value) ?? null;
}

/** 分類の欄の選択肢: 今の 8 分類と、登録口の族の「配管」「アルミフレーム」「機械要素」(保存には使わない値)。 */
function categoryOptions(): React.JSX.Element[] {
  return [...PICKER_STANDARD_PART_CATEGORIES.map((item) => <option key={item} value={item}>{t(STANDARD_PART_CATEGORY_LABELS[item])}</option>),
    ...FAMILY_PICKER_FIELD_CATEGORIES.map((item) => <option key={item} value={item}>{t(FAMILY_PICKER_CATEGORY_LABELS[item])}</option>)];
}

const STANDARD_VERIFICATION_LABELS = {
  draft: 'assembly.steel.standardDraft', 'final-standard': 'assembly.steel.standardFinal',
  unverified: 'assembly.steel.standardUnverified',
} as const;

/** Display-only ledger notes; producer editions and saved product standard strings stay separate. */
export function SteelStandardEditionNote({ standardEdition }: {
  readonly standardEdition: SteelProduct['standardEdition'];
}): React.JSX.Element {
  return <>{(['material', 'dimensions'] as const).map((kind) => {
    const standard = standardEdition[kind];
    return <p key={kind}>
      {t(kind === 'material' ? 'assembly.steel.materialStandardEdition' : 'assembly.steel.dimensionStandardEdition')}
      {' '}{standard.number}:{standard.edition || t('assembly.steel.standardUnverified')}
      {' / '}{t(STANDARD_VERIFICATION_LABELS[standard.verification])}
      <br /><span>{standard.verificationNote}</span>
    </p>;
  })}</>;
}

/** 選んだ鋼材の規格・状態・形の種類・長さ・出どころの注(窓の下の状態の欄。StandardPartPicker から分けた。K-07a)。 */
function steelChoiceNotes(steel: SteelProduct): React.JSX.Element {
  return (
    <div className="pcad-popover__hint" role="status">
      <p>{steel.materialStandard} / {steel.evidence === 'flat' && steel.materialGrade === 'SS400'
        ? t('assembly.steel.producerFlatDimensions') : steel.productStandard}</p>
      <SteelStandardEditionNote standardEdition={steel.standardEdition} />
      <p>{t(STEEL_CONDITION_LABELS[steel.condition])}</p>
      <p>{t(steel.geometry === 'simplifiedSection'
        ? 'assembly.steel.simplified' : steel.geometry === 'profileSection'
          ? 'assembly.steel.profile' : 'assembly.steel.nominal')}</p>
      <p>{t('assembly.steel.lengthBounds')}</p>
      <p>{t('assembly.steel.catalogLengths')} {steel.standardLengthsMm.length === 0
        ? t('assembly.steel.unknownLength') : `${steel.standardLengthsMm.join(' / ')} mm`}</p>
      <p>{STEEL_EVIDENCE[steel.evidence].title}</p>
      {steel.materialEvidence === undefined ? null : <p>{t('assembly.steel.gradeSource')} · {STEEL_EVIDENCE[steel.materialEvidence].title}</p>}
      {steel.profileEvidence === undefined ? null : <p>{t('assembly.steel.profileSource')} · {steel.profileEvidence.title}</p>}
      <p>{t('assembly.steel.referenceOnly')}</p>
    </div>
  );
}

interface StandardPartFields {
  readonly category: Parameters<typeof defaultStandardPartChoice>[0];
  readonly first: React.RefObject<HTMLSelectElement | null>;
  readonly changeCategory: (value: string) => void;
  readonly changeVariant: (familyId: string | null) => void;
  readonly isSteel: boolean;
  readonly steelMaterial: StructuralMaterialChoice;
  readonly setSteelMaterial: (next: StructuralMaterialChoice) => void;
  readonly activeShape: SteelSectionCatalog | undefined;
  readonly setSteelShape: (next: SteelSectionCatalog) => void;
  readonly choices: ReturnType<typeof standardPartChoices>;
  readonly choice: ReturnType<typeof defaultStandardPartChoice>;
  readonly setChoiceKey: (key: string) => void;
  readonly setError: (error: null) => void;
  readonly dimensionSeries: FastenerDimensionSeries;
  readonly setDimensionSeries: (next: FastenerDimensionSeries) => void;
  readonly threadSeries: ThreadSeries;
  readonly setThreadSeries: (next: ThreadSeries) => void;
  readonly dimensionGroups: ReturnType<typeof steelPartDimensionGroups> | null;
  readonly dimensionGroup: NonNullable<ReturnType<typeof steelPartDimensionGroups>>['groups'][number] | undefined;
  readonly sizeField: React.JSX.Element;
  readonly steel: ReturnType<typeof defaultStandardPartChoice>['steelProduct'];
  readonly bendEnabled: boolean;
  readonly setBendEnabled: (enabled: boolean) => void;
  readonly setBendPlacementError: (failed: boolean) => void;
  readonly editable: boolean;
  readonly setEditable: (editable: boolean) => void;
  readonly setEditableMessage: (message: null) => void;
  readonly bending: boolean;
  readonly bendSources: SteelBendSources;
  readonly setBendSources: (sources: SteelBendSources) => void;
  readonly bend: ReturnType<typeof buildSteelBendChoice> | null;
  readonly lengthSource: string;
  readonly setLengthSource: (source: string) => void;
  readonly error: PlacementError | null;
}

function renderStandardPartFields(fields: StandardPartFields): React.JSX.Element {
  const {
    category, first, changeCategory, changeVariant, isSteel, steelMaterial, setSteelMaterial, activeShape, setSteelShape,
    choices, choice, setChoiceKey, setError, dimensionSeries, setDimensionSeries, threadSeries, setThreadSeries,
    dimensionGroups, dimensionGroup, sizeField, steel, bendEnabled, setBendEnabled, setBendPlacementError,
    editable, setEditable, setEditableMessage, bending, bendSources, setBendSources, bend, lengthSource, setLengthSource, error,
  } = fields;
  return (
    <div className="pcad-popover__fields">
      <label className="pcad-field">
        <span className="pcad-field__label">{t('assembly.standardPart.category')}</span>
        <select title={t('assembly.guide.standardCategory')} ref={first} className="pcad-field__input" value={category}
          onChange={(event) => { changeCategory(event.currentTarget.value); }}>
          {categoryOptions()}
        </select>
      </label>
      <StandardPartVariant category={category} onChange={changeVariant} />
      {isSteel ? steelSectionFields({ steelMaterial, activeShape, setSteelMaterial, setSteelShape, setChoiceKey, setError }) : null}
      {standardPartUsesDimensionSeries(category) ? (
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.standardPart.dimensionSeries')}</span>
          <select data-standard-part-field="dimension-series" title={t('assembly.guide.standardDimensions')} className="pcad-field__input" value={dimensionSeries}
            onChange={(event) => {
              const next: FastenerDimensionSeries = event.currentTarget.value === 'main'
                ? 'main' : 'annexJA';
              setDimensionSeries(next);
              setChoiceKey(defaultStandardPartChoice(category, next).key);
              setError(null);
            }}>
            <option value="annexJA">{t('assembly.standardPart.dimensionSeries.annexJA')}</option>
            <option value="main">{t('assembly.standardPart.dimensionSeries.main')}</option>
          </select>
        </label>
      ) : null}
      {standardPartUsesThreadSeries(category) ? (
        <label className="pcad-field">
          <span className="pcad-field__label">{t('assembly.standardPart.threadSeries')}</span>
          <select title={t('assembly.guide.standardThread')} className="pcad-field__input" value={threadSeries}
            onChange={(event) => {
              setThreadSeries(event.currentTarget.value === 'fine' ? 'fine' : 'coarse');
              setError(null);
            }}>
            <option value="coarse">{t('assembly.standardPart.threadSeries.coarse')}</option>
            <option value="fine">{t('assembly.standardPart.threadSeries.fine')}</option>
          </select>
        </label>
      ) : null}
      {dimensionGroups === null || dimensionGroup === undefined ? sizeField : <>
        <label className="pcad-field">
          <span className="pcad-field__label">{t(dimensionGroups.dimension === 'thickness'
            ? 'assembly.steel.selectThickness' : 'assembly.steel.selectDiameter')}</span>
          <select className="pcad-field__input" value={String(dimensionGroup.value)}
            title={t(dimensionGroups.dimension === 'thickness'
              ? 'assembly.steel.selectThicknessGuide' : 'assembly.steel.selectDiameterGuide')}
            onChange={(event) => {
              const next = steelPartChoiceAtDimension(choices, choice.key, event.currentTarget.value);
              if (next === undefined) return;
              setChoiceKey(next.key); setError(null);
            }}>
            {dimensionGroups.groups.map((group) => <option key={group.value} value={String(group.value)}>
              {group.value} mm
            </option>)}
          </select>
        </label>
        <label className="pcad-field">
          <span className="pcad-field__label">{t(dimensionGroups.dimension === 'thickness'
            ? 'assembly.steel.selectWidth' : 'assembly.standardPart.size')}</span>
          <select data-standard-part-field="size" className="pcad-field__input" value={choice.key} title={t('assembly.steel.selectWidthGuide')}
            onChange={(event) => {
              if (!dimensionGroup.choices.some((item) => item.key === event.currentTarget.value)) return;
              setChoiceKey(event.currentTarget.value); setError(null);
            }}>
            {dimensionGroup.choices.map((item) => <option key={item.key} value={item.key}>
              {dimensionGroups.dimension === 'thickness' ? `${item.steelProduct?.dimensions?.width} mm` : item.size}
              {item.steelProduct !== undefined && dimensionGroup.choices.some((other) => other.key !== item.key
                && other.size === item.size) ? ` / ${t(STEEL_CONDITION_LABELS[item.steelProduct.condition])}` : ''}
            </option>)}
          </select>
        </label>
        <details className="pcad-popover__hint">
          <summary>{t('assembly.steel.allSizes')}</summary>
          {sizeField}
        </details>
      </>}
      {steel === undefined ? null : <label className="pcad-field">
        <span className="pcad-field__label">{t('assembly.steel.bend.enable')}</span>
        <input type="checkbox" checked={bendEnabled} title={t('assembly.steel.bend.enableGuide')}
          onChange={(event) => { setBendEnabled(event.currentTarget.checked); setBendPlacementError(false); }} />
      </label>}
      {steel === undefined ? null : <label className="pcad-field">
        <span className="pcad-field__label">{t('assembly.steel.editable.enable')}</span>
        <input type="checkbox" checked={editable} title={t('assembly.steel.editable.enableGuide')}
          onChange={(event) => { setEditable(event.currentTarget.checked); setEditableMessage(null); }} />
      </label>}
      {bending ? <SteelBendFields sources={bendSources} result={bend}
        onChange={(next) => { setBendSources(next); setBendPlacementError(false); }} /> : null}
      {choice.requiresLength && !bending ? (
        <label className={'pcad-field' + (error === 'invalidLength' ? ' pcad-field--error' : '')}>
          <span className="pcad-field__label">{t('assembly.standardPart.length')}</span>
          <input title={t('assembly.guide.standardLength')} className="pcad-field__input" value={lengthSource}
            aria-invalid={error === 'invalidLength' ? true : undefined}
            onChange={(event) => { setLengthSource(event.currentTarget.value); setError(null); }} />
          <span className="pcad-field__unit">mm</span>
        </label>
      ) : null}
    </div>
  );
}

interface SteelStockCsvControls {
  readonly csvBusy: boolean;
  readonly csvError: string;
  readonly csvStatus: string;
  readonly exportCsv: () => void;
  readonly cancelCsv: () => void;
}

function renderSteelStockList(show: boolean, stock: ReturnType<typeof buildSteelStockList> | null,
  stockOpen: boolean, setStockOpen: (open: boolean) => void, csv: SteelStockCsvControls): React.JSX.Element | null {
  const { csvBusy, csvError, csvStatus, exportCsv, cancelCsv } = csv;
  return show ? (
    <details className="pcad-popover__hint" open={stockOpen}
      onToggle={(event) => { setStockOpen(event.currentTarget.open); }}>
      <summary>{t('assembly.steel.stockList')}</summary>
      {stock === null ? null : <>
      <p>{t('assembly.steel.stockScope')}</p>
      {stock.issues.length === 0 ? null : <p role="status">{t('assembly.steel.stockPartial')}</p>}
      {stock.rows.length === 0 ? <p>{t('assembly.steel.stockEmpty')}</p> : (
        <div className="pcad-bom__scroll"><table className="pcad-bom__table">
          <thead><tr>
            <th scope="col">{t('assembly.steel.material')}</th>
            <th scope="col">{t('assembly.standardPart.size')}</th>
            <th scope="col">{t('assembly.steel.stockLength')} (mm)</th>
            <th scope="col">{t('assembly.steel.finishedLength')} (mm)</th>
            <th scope="col">{t('assembly.steel.quantity')}</th>
            <th scope="col">{t('assembly.steel.totalLength')} (mm)</th>
            <th scope="col">{t('assembly.steel.csv.catalogRevision')}</th>
            <th scope="col">{t('assembly.steel.csv.generatorRevision')}</th>
          </tr></thead>
          <tbody>{stock.rows.map((row) => <tr key={row.key}>
            <td>{row.product.materialGrade}</td><td>{row.product.size + catalogMiterNote(row)}</td>
            <td>{row.lengthMm}</td><td>{row.finishedLengthMm ?? t('assembly.steel.finishedUnknown')}</td><td>{row.quantity}</td><td>{row.totalLengthMm}</td>
            <td>{row.catalogRevision}</td><td>{row.generatorRevision}</td>
          </tr>)}</tbody>
          <tfoot><tr>
            <th scope="row" colSpan={4}>{t('assembly.steel.stockTotal')}</th>
            <td>{stock.totalQuantity}</td><td colSpan={3}>{stock.totalLengthMm}</td>
          </tr></tfoot>
        </table></div>
      )}
      {stock.issues.length === 0 ? null : <ul>
        {stock.issues.map((issue, index) => <li key={index}>
          {issue.occurrenceNames.join(' › ')}: {steelStockIssueText(issue)}
        </li>)}
      </ul>}
      {stock.rows.length === 0 ? null : <StockCuttingFields rows={steelStockCuttingRows(stock.rows)} />}
      <button type="button" className="pcad-button" disabled={csvBusy}
        title={t('assembly.steel.csv.exportGuide')} onClick={exportCsv}>{t('assembly.steel.csv.export')}</button>
      {csvBusy ? <p role="status">{t('assembly.steel.csv.busy')}
        <button type="button" className="pcad-button" title={t('assembly.steel.csv.cancelGuide')}
          onClick={cancelCsv}>{t('assembly.steel.csv.cancel')}</button>
      </p> : null}
      {csvError === '' ? null : <p role="alert">{csvError}</p>}
      {csvStatus === '' ? null : <p role="status">{csvStatus}</p>}
      </>}
    </details>
  ) : null;
}

/** Non-modal picker that keeps the last choice so Enter can place repeated parts. */
function renderStandardSizeField(choices: StandardPartFields['choices'], choice: StandardPartFields['choice'],
  steel: StandardPartFields['steel'], setChoiceKey: StandardPartFields['setChoiceKey'], setError: StandardPartFields['setError']): React.JSX.Element {
  const repeatedSizes = new Set(choices.filter((item, index) =>
    choices.findIndex((other) => other.size === item.size) !== index).map((item) => item.size));
  return <label className="pcad-field">
    <span className="pcad-field__label">{t('assembly.standardPart.size')}</span>
    <select data-standard-part-field="size" title={t('assembly.guide.standardSize')} className="pcad-field__input" value={choice.key}
      onChange={(event) => {
        if (choices.some((item) => item.key === event.currentTarget.value)) {
          setChoiceKey(event.currentTarget.value); setError(null);
        }
      }}>
      {choices.map((item) => (
        <option key={item.key} value={item.key}>
          {item.size}
          {item.steelProduct !== undefined && repeatedSizes.has(item.size) ? ` / ${t(STEEL_CONDITION_LABELS[item.steelProduct.condition])}` : ''}
          {item.verified ? '' : ` ${t('assembly.standardPart.unverifiedShort')}`}
        </option>
      ))}
    </select>
    {steel?.catalog !== 'steelPipe' ? null : <span className="pcad-popover__hint">
      {t('assembly.steel.pipeDimensions')
        .replace('{diameter}', String(steel.dimensions?.outsideDiameter))
        .replace('{thickness}', String(steel.dimensions?.wallThickness))}
    </span>}
  </label>;
}

function renderStandardMountFields(mount: ComponentPickSlice['assemblyComponentPick'], reversed: boolean,
  setReversed: (reversed: boolean) => void, beginMount: (multiple: boolean) => void): React.JSX.Element {
  return <>
    <label><input type="checkbox" checked={reversed} title={t('assembly.mechanicalMount.reverse')}
      onChange={(event) => { setReversed(event.currentTarget.checked); }} />
    {t('assembly.mechanicalMount.reverse')}</label>
    <button type="button" className="pcad-button" aria-pressed={mount !== null && mount.mountBatch === undefined} title={t('assembly.mechanicalMount.axis')}
      onClick={() => { beginMount(false); }}>{t('assembly.mechanicalMount.label')}</button>
    <button type="button" className="pcad-button" aria-pressed={mount?.mountBatch !== undefined} title={t('assembly.mechanicalMount.batchAxis')}
      onClick={() => { beginMount(true); }}>{t('assembly.mechanicalMount.batchLabel')}</button>
    {mount === null ? null : <p className="pcad-popover__hint">{t('assembly.mechanicalMount.batchGeometry')}</p>}
    <MechanicalBatchMountControl />
    {mount === null || mount.mountBatch !== undefined ? null : <p className="pcad-popover__hint" aria-live="polite">
      {mount.notice === 'notPlaced' ? t('assembly.mechanicalMount.invalid') : null}
      {t(mount.mountAxis === undefined ? 'assembly.mechanicalMount.axis' : 'assembly.mechanicalMount.seat')}
    </p>}
    {mount?.mountBatch === undefined && mount?.mountAxis !== undefined
      ? <button type="button" className="pcad-button" title={t('assembly.mechanicalMount.axisAgain')} onClick={() => {
        useAppStore.getState().resetMechanicalMountAxis();
      }}>{t('assembly.mechanicalMount.axisAgain')}</button> : null}
  </>;
}

function submitStandardPickerChoice({
  category, choice, lengthSource, dimensionSeries, threadSeries, steelMaterial, activeShape,
  bending, bend, editable, editing, setBendPlacementError, setEditableMessage, setError,
}: Pick<StandardPartFields, 'category' | 'choice' | 'lengthSource' | 'dimensionSeries' | 'threadSeries'
    | 'steelMaterial' | 'activeShape' | 'bending' | 'bend' | 'editable' | 'setBendPlacementError'> & {
  readonly editing: boolean;
  readonly setEditableMessage: (message: EditableMessage | null) => void;
  readonly setError: (error: StandardPartFields['error']) => void;
}): void {
  if (useAppStore.getState().assemblyComponentPick?.purpose === 'placementMount') return;
  if (bending) {
    if (bend?.ok !== true) return;
    if (!editable) { setBendPlacementError(!beginSteelBendPlacement(bend)); return; }
    setEditableMessage(null);
    void placeEditableSteelBend(bend).then((outcome) => { if (outcome !== 'placing') setEditableMessage(outcome); });
    return;
  }
  if (editing) {
    setEditableMessage(null);
    void placeEditableSteelPart(choice.key, lengthSource).then((outcome) => {
      if (outcome === 'invalidLength' || outcome === 'unknownChoice') setError(outcome);
      else if (outcome !== 'placing') setEditableMessage(outcome);
    });
    return;
  }
  // ねじ山を持つ 4 種の形の表し方は、押した時の置く時の設定(X-15e)。
  const representation = useAppStore.getState().displaySettings.placementThreadRepresentation;
  const result = commitStandardPartChoice(category, choice.key, lengthSource, dimensionSeries, threadSeries, representation);
  if (!result.ok) {
    setError(result.reason);
    return;
  }
  if (useAppStore.getState().placeStandardPart(
    category, choice.key, lengthSource, dimensionSeries, threadSeries,
    { accessory: pickedAccessory(standardAccessoryOptionsFor(category, choice.key, lengthSource, dimensionSeries, threadSeries)),
      representation },
  )) { setError(null); rememberPlacedPart(standardPlacedTarget(category, choice.key, dimensionSeries, { material: steelMaterial, shape: activeShape ?? null }, lengthSource, threadSeries)); }
}

function renderStandardPickerFooter({
  error, steel, bending, bend, bendPlacementError, editing, editable, editableMessage, gallery,
  setError, placement, mountFields,
}: Pick<StandardPartFields, 'error' | 'steel' | 'bending' | 'bend' | 'editable'> & {
  readonly bendPlacementError: boolean;
  readonly editing: boolean;
  readonly editableMessage: EditableMessage | null;
  readonly gallery: PartGalleryRender;
  readonly setError: (error: StandardPartFields['error']) => void;
  readonly placement: PlacePointProps['placement'];
  readonly mountFields: () => React.JSX.Element | null;
}): React.JSX.Element {
  const placementMessages: Readonly<Record<PlacementError, Parameters<typeof t>[0]>> = {
    unknownChoice: 'assembly.standardPart.unknownChoice',
    invalidLength: steel === undefined ? 'assembly.standardPart.invalidLength' : 'assembly.steel.invalidLength',
    invalidOption: 'catalog.mechanical.invalidOption',
  };
  return <>
    {error === null ? null : (
      <p className="pcad-field__message" role="alert">
        {t(placementMessages[error])}
      </p>
    )}
    {bendPlacementError && bending ? <p role="alert">{t('assembly.steel.bend.unavailable')}</p> : null}
    {gallery === null && (editing || (bending && editable)) ? <p className="pcad-popover__hint">{t('assembly.steel.editable.hint')}</p> : null}
    {(editing || (bending && editable)) && editableMessage !== null ? <p role={editableMessage === 'cancelled' ? 'status' : 'alert'}>
      {t(EDITABLE_MESSAGES[editableMessage])}</p> : null}
    {gallery !== null ? null : <>
    <p className="pcad-popover__hint">{t('assembly.standardPart.hint')}</p>
    <PlacePointButton onError={setError} placement={placement} />
    {mountFields()}
    </>}
    <div className="pcad-popover__actions">
      <button type="submit" className="pcad-button pcad-button--action"
        disabled={bending && bend?.ok !== true}
        title={t(bending ? 'assembly.steel.bend.enableGuide'
          : editing ? 'assembly.steel.editable.enableGuide' : 'assembly.guide.standardPlace')}>
        {t(bending ? 'assembly.steel.bend.place'
          : editing ? 'assembly.steel.editable.place' : 'assembly.standardPart.place')}
      </button>
      <button type="button" className="pcad-button" title={t('assembly.guide.standardCancel')}
        onClick={() => { useAppStore.getState().closeStandardPartPicker(); }}>{t('assembly.standardPart.close')}</button>
    </div>
  </>;
}

interface StandardPickerFocus {
  readonly open: boolean;
  readonly jumpCount: number;
  readonly first: React.RefObject<HTMLSelectElement | null>;
  readonly favoriteFocusPending: React.RefObject<boolean>;
  readonly variantFocusPending: React.RefObject<boolean>;
}

function useStandardPickerFocus({ open, jumpCount, first, favoriteFocusPending,
  variantFocusPending }: StandardPickerFocus): void {
  // 開いた時は検索の欄へ焦点を入れ(どの段で開いてもすぐ打てる。X-03)、閉じた時は開いた元(メニューから開いた時はメニューの釦)へ戻す(C-03)。
  // 分類によって窓の form が替わる(族の分類は CatalogFamilyPicker)ので、窓の箱と検索の欄は両方の form が持つ class で探す。
  useDialogFocus(() => document.querySelector<HTMLElement>('.pcad-popover--standard-part'), open,
    { initial: () => document.querySelector<HTMLElement>('.pcad-popover--standard-part .pcad-picker-search__input') });

  useLayoutEffect(() => {
    if (variantFocusPending.current) {
      variantFocusPending.current = false;
      document.querySelector<HTMLSelectElement>('.pcad-popover--standard-part [data-standard-part-variant]')?.focus();
      return;
    }
    if (!favoriteFocusPending.current) return;
    favoriteFocusPending.current = false;
    if (!open) return;
    const place = document.querySelector<HTMLButtonElement>(
      '.pcad-popover--standard-part .pcad-popover__actions button[type="submit"]:not(:disabled)');
    (place ?? first.current)?.focus();
  }, [first, jumpCount, open, favoriteFocusPending, variantFocusPending]);
}

export function StandardPartPicker(): React.JSX.Element | null {
  const open = useAppStore((state) => state.standardPartPickerOpen);
  const assembly = useAppStore((state) => state.assembly);
  const library = useAppStore((state) => state.assemblyLibrary);
  const selection = useAppStore((state) => state.selection);
  const [category, setCategory] = useState<PickerCategory>(DEFAULT_STANDARD_PART_PICKER.category);
  const [choiceKey, setChoiceKey] = useState(DEFAULT_STANDARD_PART_PICKER.choiceKey);
  const [lengthSource, setLengthSource] = useState(DEFAULT_STANDARD_PART_PICKER.lengthSource);
  const [dimensionSeries, setDimensionSeries] = useState<FastenerDimensionSeries>(DEFAULT_STANDARD_PART_PICKER.dimensionSeries);
  const [threadSeries, setThreadSeries] = useState<ThreadSeries>(
    DEFAULT_STANDARD_PART_PICKER.threadSeries,
  );
  const [mountReversed, setMountReversed] = useState(false);
  const mount = useAppStore((state) => {
    const pick = activeComponentPick(state);
    return pick?.purpose === 'placementMount' && pick.placement?.kind === 'standardPart' ? pick : null;
  });
  const [bendEnabled, setBendEnabled] = useState(false);
  const [bendSources, setBendSources] = useState<SteelBendSources>(DEFAULT_STEEL_BEND_SOURCES);
  const [bendPlacementError, setBendPlacementError] = useState(false);
  const [editable, setEditable] = useState(false);
  const [editableMessage, setEditableMessage] = useState<EditableMessage | null>(null);
  const [steelMaterial, setSteelMaterial] = useState<StructuralMaterialChoice>('SS400');
  const [steelShape, setSteelShape] = useState<SteelSectionCatalog>('flatBar');
  const [error, setError] = useState<PlacementError | null>(null);
  const first = useRef<HTMLSelectElement>(null);
  const composing = useRef(false);
  const compositionKey = useRef(false);
  const pendingCsv = useRef<AbortController | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvError, setCsvError] = useState('');
  const [csvStatus, setCsvStatus] = useState('');
  const [stockOpen, setStockOpen] = useState(false);
  const [bendEdit, setBendEdit] = useState<SteelBendEditTarget | null>(null);
  const [jump, setJump] = useState<{ readonly count: number; readonly family: CatalogFamilyStart | null }>({ count: 0, family: null });
  const favoriteFocusPending = useRef(false);
  const variantFocusPending = useRef(false);
  const scopedFamily = jump.family !== null && standardKindForFamily(jump.family.familyId) === category ? jump.family : null;
  const catalogState = useCatalogFamilies(open, scopedFamily === null ? familyPickerCategory(category) : 'mechanical');
  const [stage, setStage] = usePickerStage(first);
  useStandardPickerFocus({ open, jumpCount: jump.count, first, favoriteFocusPending, variantFocusPending });

  useEffect(() => {
    composing.current = false;
    compositionKey.current = false;
    if (!open) {
      setBendEdit(null);
      setJump((previous) => {
        if (previous.family?.dimensionDrafts === undefined) return previous;
        const family = { ...previous.family };
        delete family.dimensionDrafts;
        return { ...previous, family };
      });
    }
  }, [open]);
  useEffect(() => () => {
    const pending = pendingCsv.current;
    pendingCsv.current = null;
    pending?.abort();
  }, []);
  useEffect(() => {
    if (!open || category !== 'structuralSection') pendingCsv.current?.abort();
    setCsvError('');
    setCsvStatus('');
  }, [open, category, assembly, library]);

  if (!open) return null;
  if (bendEdit !== null) return <SteelBendEditForm target={bendEdit} onClose={() => {
    setBendEdit(null); useAppStore.getState().closeStandardPartPicker();
  }} />;
  const changeCategory = (value: string): void => {
    if (value === 'plainWasher') {
      jumpTo({ kind: 'family', group: 'mechanical', start: { familyId: 'plain-washer-normal', material: '', itemKey: '', values: {} } });
      return;
    }
    const next = familyPickerCategory(value) ?? categoryFrom(value);
    if (next === null) return;
    setCategory(next);
    if (!isFamilyPickerCategory(next)) setChoiceKey(defaultStandardPartChoice(next, dimensionSeries).key);
    setLengthSource(defaultLengthSource(next));
    setError(null); setJump({ count: jump.count, family: null });
  };
  // 検索の行を選んだ時: 分類・寸法系・鋼材の材質と断面・呼びを選び直す。族の窓は初めの値を渡して作り直す(K-07a)。
  const jumpTo = (target: PickerJumpTarget, origin?: 'favorite'): void => {
    favoriteFocusPending.current = origin === 'favorite';
    cancelPickerPlacementPoint();
    const next = pickerJumpState(target, { category, choiceKey, lengthSource, dimensionSeries });
    if (target.kind === 'standard' && target.threadSeries !== undefined) setThreadSeries(target.threadSeries);
    const kind = target.kind === 'family' ? standardKindForFamily(target.start.familyId) : undefined;
    const nextCategory = kind === undefined ? next.category : categoryFrom(kind) ?? next.category;
    setCategory(nextCategory);
    setChoiceKey(next.choiceKey);
    setLengthSource(kind === undefined ? next.lengthSource
      : nextCategory === category ? lengthSource : defaultLengthSource(nextCategory));
    setDimensionSeries(next.dimensionSeries);
    if (next.steel !== null) { setSteelMaterial(next.steel.material); if (next.steel.shape !== null) setSteelShape(next.steel.shape); }
    setJump((previous) => ({ count: previous.count + 1, family: next.family })); setError(null); setStage('fields');
  };
  // 1 段目「絵で選ぶ」(X-03。札を押すと分類の欄・検索の行と同じ受け口で選び直して 2 段目へ)。2 段目の時は null。
  // 分類の札は欄の change を出さない(窓の onChangeCapture を通らない)ので、変える前の指定で置く頼みをここで閉じる。
  // 置く・Enter はどちらの段でも効くので、失敗の知らせ(error・曲げ・編集の知らせ)は段の枝の外に置き、絵の段でも画面と読み上げに出す。
  const gallery: PartGalleryRender = stage === 'fields' ? null : (current) => <PartGallery current={current}
    selection={{ category, steelMaterial, steelShape }} onCategory={(value) => { cancelPickerPlacementPoint(); changeCategory(value); }}
    onJump={jumpTo} onFields={() => { setStage('fields'); }} />;
  const showGallery = (): void => {
    cancelPickerPlacementPoint();
    setStage('gallery');
  };
  const changeVariant = (familyId: string | null): void => {
    cancelPickerPlacementPoint();
    variantFocusPending.current = true;
    if (familyId === null) {
      setJump((previous) => ({ count: previous.count + 1, family: null }));
      return;
    }
    jumpTo({ kind: 'family', group: 'mechanical', start: { familyId, material: '', itemKey: '', values: {} } });
  };
  if (isFamilyPickerCategory(category) || scopedFamily !== null) return <CatalogFamilyPicker
    key={`${category}:${String(jump.count)}`} group={isFamilyPickerCategory(category) ? category : 'mechanical'}
    {...(scopedFamily === null ? {} : { scopedKind: category, onVariant: changeVariant })}
    firstRef={first} catalogState={catalogState} onCategory={changeCategory} categoryOptions={categoryOptions()} start={jump.family}
    onJump={jumpTo} gallery={gallery} onGallery={showGallery} />;
  const selectedBend = selectedSteelBendEditTarget({ ...useAppStore.getState(), assembly, assemblyLibrary: library, selection });
  const isSteel = category === 'structuralSection';
  const stock = isSteel && stockOpen && assembly !== null
    ? buildSteelStockList(assembly, library.assemblies, library.parts) : null;
  const activeShape = activeSteelShape(steelMaterial, steelShape);
  const choices = isSteel ? structuralPartChoices(steelMaterial, activeShape)
    : standardPartChoices(category, dimensionSeries);
  const choice = choices.find((candidate) => candidate.key === choiceKey)
    ?? (isSteel ? choices[0] : findStandardPartChoice(category, choiceKey, dimensionSeries)
      ?? defaultStandardPartChoice(category, dimensionSeries));
  const steel = choice?.steelProduct;
  if (choice === undefined) return null;
  const dimensionGroups = isSteel ? steelPartDimensionGroups(choices) : null;
  const dimensionGroup = dimensionGroups?.groups.find((group) => group.choices.some((item) => item.key === choice.key));
  const sizeField = renderStandardSizeField(choices, choice, steel, setChoiceKey, setError);

  const bending = isSteel && steel !== undefined && bendEnabled;
  const bend = bending ? buildSteelBendChoice(steel, bendSources) : null;
  // A new editable part file from the same source as 置く; existing placements are never converted.
  const editing = isSteel && steel !== undefined && editable && !bending;
  const eligibleMount = category === 'deepGrooveBallBearing' && supportsStandardBearingMount(choice.key);
  const beginMount = (mountMultiple: boolean): void => {
    if (!eligibleMount) return;
    const built = standardPartPlacement(category, choice.key, lengthSource, dimensionSeries, threadSeries,
      { material: steelMaterial, shape: activeShape ?? null });
    if (built.ok && built.value.kind === 'standardPart') {
      useAppStore.getState().toggleComponentPick('placementMount', [], { ...built.value, mountReversed, mountMultiple });
    }
  };
  const submit = (): void => submitStandardPickerChoice({
    category, choice, lengthSource, dimensionSeries, threadSeries, steelMaterial, activeShape,
    bending, bend, editable, editing, setBendPlacementError, setEditableMessage, setError,
  });

  return (
    <form className="pcad-popover pcad-popover--standard-part" role="dialog"
      aria-label={t('assembly.standardPart.title')} {...pickerFormProps({ composing, compositionKey }, submit)}>
      <DraggableWindowTitle className="pcad-popover__title">{t('assembly.standardPart.title')}</DraggableWindowTitle>
      <PickerSearch onPick={jumpTo} favoriteKey={entryKeyOf(standardPlacedTarget(
        category, choice.key, dimensionSeries, { material: steelMaterial, shape: activeShape ?? null }, lengthSource, threadSeries))} />
      {selectedBend === null ? null : <button type="button" className="pcad-button"
        title={t('assembly.steel.bend.reedit.entryGuide')} onClick={() => { cancelPickerPlacementPoint(); setBendEdit(selectedBend); }}>
        {t('assembly.steel.bend.reedit.entry')}</button>}
      {gallery !== null ? gallery(`${t(STANDARD_PART_CATEGORY_LABELS[category])} ${choice.size}`) : <>
      <PartGalleryButton onClick={showGallery} />
      {renderStandardPartFields({
        category, first, changeCategory, changeVariant, isSteel, steelMaterial, setSteelMaterial, activeShape, setSteelShape,
        choices, choice, setChoiceKey, setError, dimensionSeries, setDimensionSeries, threadSeries, setThreadSeries,
        dimensionGroups, dimensionGroup, sizeField, steel, bendEnabled, setBendEnabled, setBendPlacementError,
        editable, setEditable, setEditableMessage, bending, bendSources, setBendSources, bend, lengthSource, setLengthSource, error,
      })}
      <DimensionFigure part={standardFigurePart(category, choice, dimensionSeries, threadSeries, lengthSource)} />
      <StandardAccessoryFields choice={{ category, key: choice.key, lengthSource, dimensionSeries, threadSeries }} />
      {isSteel && steelMaterial === 'unspecified' ? <p className="pcad-popover__hint" role="status">{t('assembly.steel.unspecifiedHint')}</p> : null}
      {steel === undefined ? null : steelChoiceNotes(steel)}
      {steel === undefined || bending || editing ? null : <FrameMemberTools member={{ kind: 'steel', choiceKey: choice.key }} />}
      {renderSteelStockList(isSteel && assembly !== null, stock, stockOpen, setStockOpen, {
        csvBusy, csvError, csvStatus,
        exportCsv: () => {
          if (assembly !== null) void exportSteelStockCsv({ pending: pendingCsv, assembly, library,
            busy: setCsvBusy, error: setCsvError, status: setCsvStatus });
        },
        cancelCsv: () => { pendingCsv.current?.abort(); },
      })}
      {choice.verified ? null : <p className="pcad-popover__hint" role="status">
        {t('assembly.standardPart.unverified').replace('{reason}', choice.note)}</p>}
      </>}
      {renderStandardPickerFooter({
        error, steel, bending, bend, bendPlacementError, editing, editable, editableMessage, gallery, setError,
        placement: bending || editing ? null : () => standardPartPlacement(category, choice.key, lengthSource,
          dimensionSeries, threadSeries, { material: steelMaterial, shape: activeShape ?? null }),
        mountFields: () => eligibleMount ? renderStandardMountFields(mount, mountReversed, setMountReversed, beginMount) : null,
      })}
    </form>
  );
}
