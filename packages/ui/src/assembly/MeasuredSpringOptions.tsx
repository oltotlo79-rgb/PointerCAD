import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import {
  applyReplacement, CATALOG_FAMILY_ID, catalogItemRejection, componentReferenceCount, createCatalogItemSource, emptyEmbeddedPartAttachments, findComponent, partKeyOf,
  placedPartName, planReplacement, PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource,
  type AssemblyDocument, type MateTarget, type StandardPartSource,
} from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { catalogOptionFields, SteelStockDetails } from './CatalogFamilyPicker.js';
import { changeExpandedStockOption } from './expandedStockInput.js';
import { DimensionFigure } from './DimensionFigure.js';
import { dimensionRows, familyFigurePart } from './dimensionTable.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { commitCatalogItemChoice, familyHintKey, messageKeyOr } from './catalogFamilyChoices.js';
import { partEditViewReady } from './documentModeSwitch.js';
import { requiresMechanicalTerminalPlacement, requiresMeasuredSpringPlacement, requiresMeasuredSteelPlacement, resolveMeasuredSpringPlacement,
  resolveSingleCatalogBody, resolveVerifiedCatalogPlacement } from './measuredSpringPlacement.js';
import { compositionFormProps } from './pickerFormHandlers.js';
import { issuePlacementPreview } from './placementPreviewSettlement.js';

interface CatalogSourceOptionsProps {
  readonly componentId: string;
  readonly source: StandardPartSource;
}

function hasShapeDependencies(document: AssemblyDocument, componentId: string): boolean {
  const pointsAtShape = (target: MateTarget): boolean => target.componentId === componentId && target.kind !== 'origin';
  if ([...document.mates, ...document.joints].some(({ a, b }) => pointsAtShape(a) || pointsAtShape(b))) return true;
  if (document.assemblyDimensions?.some((dimension) => pointsAtShape(dimension.a)
    || (dimension.kind !== 'radius' && pointsAtShape(dimension.b)))) return true;
  if (componentReferenceCount({ ...document, mates: [], joints: [], presentation: [] }, [componentId]) > 0) return true;
  const quoted = JSON.stringify(componentId);
  return [document.frameJoints, document.accessorySets, document.drives]
    .some((records) => records !== undefined && JSON.stringify(records).includes(quoted));
}

function sourceUsesCatalogVersion(source: StandardPartSource,
  family: Pick<StandardPartSource, 'catalogRevision' | 'generatorRevision'>): boolean {
  return family.catalogRevision === source.catalogRevision && family.generatorRevision === source.generatorRevision;
}

function sourceEditIsReferenced(document: AssemblyDocument, componentId: string, protectReferences: boolean): boolean {
  return (protectReferences && componentReferenceCount(document, [componentId]) > 0)
    || hasShapeDependencies(document, componentId);
}

function selectedOwner(state: AppState, componentId: string, source: StandardPartSource): boolean {
  return state.assembly !== null && state.partEdit === null && !state.assemblyReplacementBusy
    && state.assemblyReplacementPreview === null && !state.standardPartPickerOpen
    && state.selection.length === 1 && state.selection[0] === componentId
    && findComponent(state.assembly, componentId)?.source === source;
}

interface SourceEditor {
  readonly channel: string;
  readonly title: MessageKey;
  readonly geometryError: MessageKey;
  readonly resolve: typeof resolveMeasuredSpringPlacement;
  readonly protectReferences: boolean;
  readonly requiresSteelRow?: boolean;
  readonly lengthOnly?: boolean;
}

const SPRING_EDIT: SourceEditor = {
  channel: 'editMeasuredSpring', title: 'catalog.mechanical.measuredSpring.reedit',
  geometryError: 'catalog.mechanical.measuredSpring.editGeometry',
  resolve: resolveMeasuredSpringPlacement, protectReferences: false,
};

const STEEL_EDIT: SourceEditor = {
  channel: 'editMeasuredSteelStock', title: 'catalog.steelStock.reedit',
  geometryError: 'catalog.mechanical.invalidOption',
  resolve: async (runner, source, current) => {
    if (requiresMeasuredSteelPlacement(source.options.family ?? '')) return resolveVerifiedCatalogPlacement(runner, source, current);
    const document = buildStandardPartFromSource(source);
    if (!current() || document === null || document.solids.length === 0) return [];
    const bodies = await issuePlacementPreview(runner, document, emptyEmbeddedPartAttachments(), crypto.randomUUID(), () => !current());
    const [body] = bodies;
    return current() && bodies.length === 1 && body?.bodyKind === 'solid' && body.isValid
      && Number.isFinite(body.volume) && body.volume > 0 && body.mesh.indices.length > 0 ? bodies : [];
  },
  protectReferences: true,
  requiresSteelRow: true,
};

const STEEL_LENGTH_EDIT: SourceEditor = { ...STEEL_EDIT, lengthOnly: true };

const SHAFT_OR_COUPLING_EDIT: SourceEditor = {
  channel: 'editCatalogShaftOrCoupling',
  title: 'catalog.mechanical.reeditShaftOrCoupling',
  geometryError: 'catalog.mechanical.reeditShaftOrCouplingGeometry',
  protectReferences: true,
  resolve: resolveVerifiedCatalogPlacement,
};

const PULLEY_DIMENSION_EDIT: SourceEditor = {
  channel: 'editCatalogPulleyDimensions',
  title: 'catalog.mechanical.editPulleyDimensions',
  geometryError: 'catalog.mechanical.invalidOption',
  protectReferences: true,
  resolve: resolveSingleCatalogBody,
};

const CONFIRMED_COLD_RIVET_ROWS = new Set(["d-10", "d-12", "d-13", "d-14"]);
const PROTECTED_LENGTH_EDIT = {
  geometryError: 'catalog.mechanical.invalidOption', lengthOnly: true, protectReferences: true,
  resolve: resolveSingleCatalogBody,
} satisfies Pick<SourceEditor, 'geometryError' | 'lengthOnly' | 'protectReferences' | 'resolve'>;

const RIVET_LENGTH_EDIT: SourceEditor = {
  ...PROTECTED_LENGTH_EDIT, channel: 'editColdRivetLength', title: 'catalog.mechanical.editColdRivetLength',
};

const TAPER_KEY_LENGTH_EDIT: SourceEditor = {
  ...PROTECTED_LENGTH_EDIT, channel: 'editHeadlessTaperKeyLength', title: 'catalog.mechanical.editHeadlessTaperKeyLength',
};

const NAMES = { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource };

export function MeasuredSpringOptions({ componentId, source }: CatalogSourceOptionsProps): React.JSX.Element | null {
  if (source.catalog !== 'catalogItem' || !requiresMeasuredSpringPlacement(source.options.family ?? '')) return null;
  return <CatalogSourceInputs key={JSON.stringify([componentId, partKeyOf(source)])} componentId={componentId} source={source} editor={SPRING_EDIT} />;
}

export function MeasuredSteelStockOptions({ componentId, source }: CatalogSourceOptionsProps): React.JSX.Element | null {
  const documentId = useAppStore((state) => state.activeDocumentId);
  const assembly = useAppStore((state) => state.assembly);
  if (source.catalog !== 'catalogItem') return null;
  const familyId = source.options.family ?? '';
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  if (family?.group !== 'steel') return null;
  const row = family.rows.find(({ key }) => key === source.options.item);
  if (row === undefined || !sourceUsesCatalogVersion(source, family)) return <p>{t('catalog.steelStock.readOnlyVersion')}</p>;
  const stock = row.steelStock;
  if (stock === undefined) return null;
  const catalogGeometry = stock.geometry;
  const lengthEditable = family?.stock === 'linear' && (
    (catalogGeometry === 'publishedNominal' && family.options.some(({ key, kind }) => key === 'length' && kind === 'lengthExpression'))
    || (catalogGeometry === 'referenceDesign' && family.options.some(({ key }) => key === 'profileSelection'))
  ) && catalogItemRejection(source) === null;
  // Required measurements come from the row. A family with derived geometry also supports optional measurements.
  const measured = catalogGeometry === 'measured' || requiresMeasuredSteelPlacement(familyId)
    || (catalogGeometry !== undefined && family?.stockGeometryFor !== undefined);
  const recordedGeometry = family.stockGeometryFor?.(row, source.options) ?? catalogGeometry;
  const fixedPlate = family.stock === 'count' && family.options.length === 0 && catalogGeometry === 'publishedNominal';
  const savedDimensions = fixedPlate || lengthEditable || recordedGeometry !== catalogGeometry
    ? familyFigurePart(family, row, source.options).rows : [];
  const key = JSON.stringify([documentId, componentId, partKeyOf(source)]);
  const referenced = assembly !== null && sourceEditIsReferenced(assembly, componentId, STEEL_EDIT.protectReferences);
  return <>
    <SteelStockDetails stock={stock} geometry={recordedGeometry} materialLabel={row.materialLabel} />
    {savedDimensions.length === 0 ? null : <dl className="pcad-property-list">
      {savedDimensions.map(({ key, label, value, unit }) =>
        <Fragment key={key}><dt>{t(label)}</dt><dd>{displayNumber(value).text} {unit}</dd></Fragment>)}
    </dl>}
    {fixedPlate ? <p>{t('catalog.steelStock.readOnlyCatalogDimensions')}</p> : null}
    {measured || lengthEditable ? <>
      {referenced ? <p>{t('catalog.mechanical.measuredSpring.editReferenced')}</p> : null}
      <CatalogSourceInputs key={key} componentId={componentId} source={source}
        editor={measured ? STEEL_EDIT : STEEL_LENGTH_EDIT} />
    </> : null}
  </>;
}

export function ShaftOrCouplingOptions({ componentId, source }: CatalogSourceOptionsProps): React.JSX.Element | null {
  const documentId = useAppStore((state) => state.activeDocumentId);
  if (source.catalog !== 'catalogItem' || !requiresMechanicalTerminalPlacement(source.options.family ?? '')) return null;
  const key = JSON.stringify([documentId, componentId, partKeyOf(source)]);
  return <CatalogSourceInputs key={key} componentId={componentId} source={source} editor={SHAFT_OR_COUPLING_EDIT} />;
}

function confirmedP11LengthEditor(source: StandardPartSource): SourceEditor | undefined {
  const { family, item } = source.options;
  if (family === CATALOG_FAMILY_ID.headlessTaperKey) return TAPER_KEY_LENGTH_EDIT;
  if (family === CATALOG_FAMILY_ID.coldCountersunkRivet90) return RIVET_LENGTH_EDIT;
  if (family === CATALOG_FAMILY_ID.coldCountersunkRivet75 && CONFIRMED_COLD_RIVET_ROWS.has(item ?? '')) return RIVET_LENGTH_EDIT;
  return undefined;
}

export function ConfirmedP11LengthOptions({ componentId, source }: CatalogSourceOptionsProps): React.JSX.Element | null {
  const documentId = useAppStore(state => state.activeDocumentId);
  if (source.catalog !== 'catalogItem') return null;
  const editor = confirmedP11LengthEditor(source);
  if (editor === undefined || catalogItemRejection(source) !== null) return null;
  const key = JSON.stringify([documentId, componentId, partKeyOf(source)]);
  return <CatalogSourceInputs key={key} componentId={componentId} source={source} editor={editor} />;
}

export function PulleyDimensionOptions({ componentId, source }: CatalogSourceOptionsProps): React.JSX.Element | null {
  const documentId = useAppStore((state) => state.activeDocumentId);
  if (source.catalog !== 'catalogItem') return null;
  const { family } = source.options;
  if (family !== CATALOG_FAMILY_ID.classicalVPulley && family !== CATALOG_FAMILY_ID.measuredRibbedPulley) return null;
  if (catalogItemRejection(source) !== null) return null;
  const key = JSON.stringify([documentId, componentId, partKeyOf(source)]);
  return <CatalogSourceInputs key={key} componentId={componentId} source={source} editor={PULLEY_DIMENSION_EDIT} />;
}

function CatalogSourceInputs({ componentId, source, editor }: CatalogSourceOptionsProps & {
  readonly editor: SourceEditor;
}): React.JSX.Element | null {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(source.options.family ?? '');
  const row = family?.rows.find(({ key }) => key === source.options.item);
  const editReady = (state: AppState): boolean => selectedOwner(state, componentId, source)
    && state.assemblyReplacementRunner !== null && partEditViewReady(state, componentId);
  const ready = useAppStore(editReady);
  const [values, setValues] = useState<Readonly<Record<string, string>> | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const pending = useRef<{ readonly current: () => boolean } | null>(null);
  const composing = useRef(false), compositionKey = useRef(false);
  useLayoutEffect(() => {
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      const ownerLost = state.activeDocumentId !== previous.activeDocumentId
        || (selectedOwner(previous, componentId, source) && !selectedOwner(state, componentId, source));
      if (ownerLost) {
        pending.current = null;
        setChecking(false);
        setValues(null);
        setError(null);
      } else if (pending.current?.current() === false) {
        pending.current = null;
        setChecking(false);
      }
    });
    return () => {
      unsubscribe();
      pending.current = null;
    };
  }, [componentId, source]);
  if (family === undefined || row === undefined) return null;
  if (editor.requiresSteelRow && row.steelStock === undefined) return null;
  if (editor.protectReferences && !sourceUsesCatalogVersion(source, family)) return null;

  const close = (): void => {
    pending.current = null;
    setChecking(false);
    setValues(null);
    setError(null);
  };
  const begin = (): void => {
    setValues(source.options);
    setError(null);
  };
  if (values === null) return <>
    {family.id === CATALOG_FAMILY_ID.keywaySteppedShaft ? <p>
      {dimensionRows(row.dims, family.id).map(({ key, label, value, unit }, index) =>
        <span key={key}>{index === 0 ? null : ' / '}{t(label)} {displayNumber(value).text} {unit}</span>)}
    </p> : null}
    <button type="button" className="pcad-button" disabled={!ready} title={t(editor.title)} onClick={begin}>
      {t(editor.title)}
    </button>
  </>;

  const verify = async (): Promise<void> => {
    if (pending.current !== null) return;
    const before = useAppStore.getState();
    const { assembly, assemblyReplacementRunner: runner } = before;
    if (assembly === null || runner === null || !editReady(before)) return;
    const submitted = editor.lengthOnly ? { ...source.options, length: values.length ?? '' } : values;
    const selected = commitCatalogItemChoice(family.id, row.key, submitted);
    if (!selected.ok) { setError('catalog.mechanical.measuredSpring.editInputs'); return; }
    if (partKeyOf(selected.value.source) === partKeyOf(source)) { close(); return; }
    if (sourceEditIsReferenced(assembly, componentId, editor.protectReferences)) {
      setError('catalog.mechanical.measuredSpring.editReferenced');
      return;
    }
    const request = beginDocumentRequest(editor.channel, before);
    const ownership = {
      current: (): boolean => {
        const state = useAppStore.getState();
        return request.isCurrent() && editReady(state)
          && state.assemblyReplacementRunner === runner && state.assemblyView === before.assemblyView;
      },
    };
    pending.current = ownership;
    setChecking(true);
    setError(null);
    const current = () => pending.current === ownership && ownership.current();
    try {
      const bodies = await editor.resolve(runner, selected.value.source, current);
      if (!current()) return;
      if (bodies.length === 0) { setError(editor.geometryError); return; }
      const plan = planReplacement(assembly, componentId, selected.value.source, { bodies },
        { before: placedPartName(source, NAMES), after: selected.value.name });
      if (plan === null || plan.unmatchedCount > 0) { setError('catalog.mechanical.measuredSpring.editReferenced'); return; }
      useAppStore.getState().applyAssembly(applyReplacement(plan));
      close();
    } catch {
      if (current()) setError(editor.geometryError);
    } finally {
      if (pending.current === ownership) {
        pending.current = null;
        setChecking(false);
      }
    }
  };
  const fields = editor.lengthOnly ? { ...family, options: family.options.filter(({ key }) => key === 'length') } : family;
  const dimensions = createCatalogItemSource(family, row, values);
  const invalid = error === 'catalog.mechanical.measuredSpring.editInputs' ? catalogItemRejection(dimensions)?.fields : undefined;
  const rejected = family.options.filter(({ key }) => invalid?.includes(key) === true)
    .map(({ labelKey }) => t(messageKeyOr(labelKey, 'catalog.mechanical.length')));
  const hint = familyHintKey(family);
  const figure = editor.protectReferences ? familyFigurePart(family, row, values) : null;
  return <form aria-label={t(editor.title)} {...compositionFormProps({ composing, compositionKey },
    () => { void verify(); }, close)}>
    {hint === null ? null : <p>{t(hint)}</p>}
    {catalogOptionFields(fields, row, values, invalid ?? [], (key, value) => {
      pending.current = null;
      setChecking(false);
      setError(null);
      setValues(previous => changeExpandedStockOption(family.id, previous ?? values, key, value));
    }, () => undefined)}
    {figure === null ? null : <DimensionFigure part={figure} />}
    {error === null ? null : <p role="alert">{t(error)}{rejected.length > 0 ? ` ${rejected.join(t('inspection.listSeparator'))}` : ''}</p>}
    {checking ? <p role="status">{t('assembly.place.previewLoading')}</p> : null}
    <button type="submit" className="pcad-button" disabled={checking || !ready} title={t('catalog.mechanical.measuredSpring.apply')}>
      {t('catalog.mechanical.measuredSpring.apply')}
    </button>
    <button type="button" className="pcad-button" title={t('catalog.mechanical.measuredSpring.cancel')} onClick={close}>
      {t('catalog.mechanical.measuredSpring.cancel')}
    </button>
  </form>;
}
