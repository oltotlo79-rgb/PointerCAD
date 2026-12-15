import { useLayoutEffect, useRef, useState } from 'react';
import {
  applyReplacement, catalogItemRejection, componentReferenceCount, createCatalogItemSource, findComponent, partKeyOf,
  placedPartName, planReplacement, PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource,
  type AssemblyDocument, type MateTarget, type StandardPartSource,
} from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { catalogOptionFields } from './CatalogFamilyPicker.js';
import { commitCatalogItemChoice, familyHintKey, messageKeyOr } from './catalogFamilyChoices.js';
import { partEditViewReady } from './documentModeSwitch.js';
import { requiresMeasuredSpringPlacement, resolveMeasuredSpringPlacement } from './measuredSpringPlacement.js';
import { compositionFormProps } from './pickerFormHandlers.js';

interface MeasuredSpringOptionsProps {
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

function selectedOwner(state: AppState, componentId: string, source: StandardPartSource): boolean {
  return state.assembly !== null && state.partEdit === null && !state.assemblyReplacementBusy
    && state.assemblyReplacementPreview === null && !state.standardPartPickerOpen
    && state.selection.length === 1 && state.selection[0] === componentId
    && findComponent(state.assembly, componentId)?.source === source;
}

const NAMES = { registry: PRODUCT_CATALOG_REGISTRY, buildStandardPartFromSource };

export function MeasuredSpringOptions({ componentId, source }: MeasuredSpringOptionsProps): React.JSX.Element | null {
  if (source.catalog !== 'catalogItem' || !requiresMeasuredSpringPlacement(source.options.family ?? '')) return null;
  return <SpringInputs key={partKeyOf(source)} componentId={componentId} source={source} />;
}

function SpringInputs({ componentId, source }: MeasuredSpringOptionsProps): React.JSX.Element | null {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(source.options.family ?? '');
  const row = family?.rows.find(({ key }) => key === source.options.item);
  const ready = useAppStore((state) => selectedOwner(state, componentId, source) && partEditViewReady(state, componentId));
  const [values, setValues] = useState<Readonly<Record<string, string>> | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const pending = useRef<object | null>(null);
  const composing = useRef(false), compositionKey = useRef(false);
  useLayoutEffect(() => () => { pending.current = null; }, []);
  if (family === undefined || row === undefined) return null;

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
  if (values === null) return <button type="button" className="pcad-button" disabled={!ready}
    title={t('catalog.mechanical.measuredSpring.reedit')} onClick={begin}>
    {t('catalog.mechanical.measuredSpring.reedit')}
  </button>;

  const verify = async (): Promise<void> => {
    if (pending.current !== null) return;
    const before = useAppStore.getState();
    const { assembly, assemblyReplacementRunner: runner } = before;
    if (assembly === null || runner === null || !selectedOwner(before, componentId, source) || !partEditViewReady(before, componentId)) return;
    const selected = commitCatalogItemChoice(family.id, row.key, values);
    if (!selected.ok) { setError('catalog.mechanical.measuredSpring.editInputs'); return; }
    if (partKeyOf(selected.value.source) === partKeyOf(source)) { close(); return; }
    if (hasShapeDependencies(assembly, componentId)) { setError('catalog.mechanical.measuredSpring.editReferenced'); return; }
    const request = beginDocumentRequest('editMeasuredSpring', before);
    const ownership = {};
    pending.current = ownership;
    setChecking(true);
    setError(null);
    const current = () => pending.current === ownership && request.isCurrent() && selectedOwner(useAppStore.getState(), componentId, source);
    try {
      const bodies = await resolveMeasuredSpringPlacement(runner, selected.value.source, current);
      if (!current()) return;
      if (bodies.length !== 1) { setError('catalog.mechanical.measuredSpring.editGeometry'); return; }
      const plan = planReplacement(assembly, componentId, selected.value.source, { bodies },
        { before: placedPartName(source, NAMES), after: selected.value.name });
      if (plan === null || plan.unmatchedCount > 0) { setError('catalog.mechanical.measuredSpring.editReferenced'); return; }
      useAppStore.getState().applyAssembly(applyReplacement(plan));
      close();
    } catch {
      if (current()) setError('catalog.mechanical.measuredSpring.editGeometry');
    } finally {
      if (pending.current === ownership) {
        pending.current = null;
        setChecking(false);
      }
    }
  };
  const dimensions = createCatalogItemSource(family, row, values);
  const invalid = error === 'catalog.mechanical.measuredSpring.editInputs' ? catalogItemRejection(dimensions)?.fields : undefined;
  const rejected = family.options.filter(({ key }) => invalid?.includes(key) === true)
    .map(({ labelKey }) => t(messageKeyOr(labelKey, 'catalog.mechanical.length')));
  const hint = familyHintKey(family);
  return <form aria-label={t('catalog.mechanical.measuredSpring.reedit')} {...compositionFormProps({ composing, compositionKey },
    () => { void verify(); }, close)}>
    {hint === null ? null : <p>{t(hint)}</p>}
    {catalogOptionFields(family, row, values, invalid ?? [], (key, value) => {
      pending.current = null;
      setChecking(false);
      setError(null);
      setValues({ ...values, [key]: value });
    }, () => undefined)}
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
