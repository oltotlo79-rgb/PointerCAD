import { useEffect, useRef, useState } from 'react';
import {
  type AssemblyDocument, type ContextReferenceLink, type ContextReferenceRejectionCode, contextTargetsOccurrence, createSubShapeReference,
  findComponent, type JointOccurrencePath, nestedComponentEditScope, type SubShapeRef,
} from '@pointercad/model';
import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { currentAssemblyContext } from './assemblyContextGeometry.js';
import { occurrenceComponentName } from './mateTargetOccurrence.js';
import { nextContextLinkId } from './partEditPlaneCopy.js';
import { contextBodiesOf, runContextReferenceCommit, type ContextReferenceCommandResult } from './contextReferenceCommand.js';

/** Keep the model's specific refusal codes intact and require a distinct translated reason for every code. */
export const CONTEXT_REFERENCE_REJECTION_MESSAGES = {
  targetComponentMissing: 'assembly.context.reason.targetComponentMissing',
  sourceComponentMissing: 'assembly.context.reason.sourceComponentMissing',
  targetNotEmbeddedPart: 'assembly.context.reason.targetNotEmbeddedPart',
  samePart: 'assembly.context.reason.samePart',
  targetReferenceMissing: 'assembly.context.reason.targetReferenceMissing',
  targetReferenceNotPoint: 'assembly.context.reason.targetReferenceNotPoint',
  sourceUnresolved: 'assembly.context.reason.sourceUnresolved',
  invalidPlacement: 'assembly.context.reason.invalidPlacement',
  cyclicReference: 'assembly.context.reason.cyclicReference',
  unsupportedSource: 'assembly.context.reason.unsupportedSource',
  targetPartShared: 'assembly.context.reason.targetPartShared',
  duplicateTarget: 'assembly.context.reason.duplicateTarget',
} as const satisfies Record<ContextReferenceRejectionCode, MessageKey>;

/** 選んだ基準点を今決めている結び付け。結び付けは先の配置と基準点の組で1つ(model・io が断る重複は作らない)。`path` は先の道。 */
export function contextLinkOfPoint(
  document: AssemblyDocument, componentId: string, pointId: string, path: JointOccurrencePath = [componentId],
): ContextReferenceLink | undefined {
  return document.contextReferences?.find(link => contextTargetsOccurrence(link, path) && link.targetReferenceId === pointId);
}

/**
 * 確定する結び付け。選んだ基準点に結び付けがあれば、その id のまま元を置き換える(別の基準点の結び付けは変えない)。
 * 無ければ新しい id で作る。
 */
export function contextLinkToCommit(
  document: AssemblyDocument, componentId: string, pointId: string, sourceComponentId: string, source: SubShapeRef,
): ContextReferenceLink {
  const existing = contextLinkOfPoint(document, componentId, pointId);
  return { id: existing?.id ?? nextContextLinkId(document), targetComponentId: componentId, targetReferenceId: pointId,
    sourceComponentId, source };
}

/**
 * 組立の文脈の参照。選んだ置いた部品(先)の基準点を、別に置いた部品(元)の面の中心に合わせる。
 * 選んだ基準点の結び付けは同じ id のまま「参照から更新」で計算し直す。確定は `runContextReferenceCommit` だけを通す。
 *
 * 部分組立の中の部品(`path` が根からの道)では、在る作図面の結び付けの更新・置き換え・解除だけを出す(基準点を合わせるのは根の部品だけ)。
 */
export function AssemblyContextReferenceForm(props: {
  readonly componentId: string; readonly path?: JointOccurrencePath;
}): React.JSX.Element | null {
  const document = useAppStore(state => state.assembly);
  const library = useAppStore(state => state.assemblyLibrary);
  const view = useAppStore(state => state.assemblyView);
  const computing = useAppStore(state => state.isComputing);
  const planeView = useAppStore(currentAssemblyContext);
  const targetPath: JointOccurrencePath = props.path ?? [props.componentId];
  const nested = targetPath.length > 1;
  const rootTarget = document === null ? undefined : findComponent(document, props.componentId);
  const target = document === null || !nested ? rootTarget : nestedComponentEditScope(document, library, targetPath)?.component;
  const part = target?.source.kind === 'part' ? library.parts.get(target.source.partRef) : undefined;
  const bindings = document?.contextReferences?.filter(link => contextTargetsOccurrence(link, targetPath) && link.plane !== undefined) ?? [];
  const driven = new Set(bindings.flatMap(link => link.plane?.pointIds ?? []));
  const points = part?.references.filter(feature => (!nested && feature.kind === 'referencePoint' && !driven.has(feature.id))
    || (feature.kind === 'referencePlane' && bindings.some(link => link.targetReferenceId === feature.id))) ?? [];
  const sources = document?.components.filter(component => (nested || component.id !== props.componentId) && !component.suppressed) ?? [];
  const first = document?.contextReferences?.find(link => contextTargetsOccurrence(link, targetPath));
  const [pointId, setPointId] = useState(first?.targetReferenceId ?? points[0]?.id ?? '');
  const [sourceId, setSourceId] = useState(first?.sourceComponentId ?? sources[0]?.id ?? '');
  const [faceKey, setFaceKey] = useState('');
  const [result, setResult] = useState<ContextReferenceCommandResult | null>(null);
  const formRevision = useRef(0);
  useEffect(() => () => { formRevision.current += 1; }, [props.componentId]);
  if (document === null || target === undefined || part === undefined || ((view === null || nested) && bindings.length === 0)) return null;
  const existing = contextLinkOfPoint(document, target.id, pointId, targetPath);
  const source = findComponent(document, sourceId);
  const bodies = source === undefined || view === null ? [] : contextBodiesOf(view, source) ?? [];
  const faces = bodies.flatMap(body => body.isValid ? body.faces.map(face => ({ key: `${body.featureId}:${String(face.index)}`,
    body, index: face.index, label: `${body.featureId} ${t('assembly.context.face')} ${String(face.index + 1)}` })) : []);
  const ready = view?.sourceDocument === document && !computing && (existing?.plane === undefined || planeView === view);
  const apply = (link: ContextReferenceLink, operation: 'commit' | 'detach' = 'commit'): void => {
    const revision = ++formRevision.current;
    const ownsForm = () => formRevision.current === revision;
    void runContextReferenceCommit(useAppStore.getState, link, operation, ownsForm).then(outcome => {
      if (!ownsForm() || (outcome.status === 'stale' && useAppStore.getState().assembly !== document)) return;
      if (operation === 'detach' && outcome.status === 'committed') {
        setPointId(part.references.find(point => point.kind === 'referencePoint')?.id ?? '');
      }
      setResult(outcome);
    });
  };
  const create = (): void => {
    const face = faces.find(candidate => candidate.key === faceKey);
    const reference = face === undefined ? null : createSubShapeReference(face.body, 'face', face.index);
    if (!ready || reference === null || source === undefined || pointId === '') return;
    if (existing?.plane === undefined) {
      if (points.some(point => point.id === pointId && point.kind === 'referencePoint')) {
        apply(contextLinkToCommit(document, target.id, pointId, source.id, reference));
      }
      return;
    }
    if (source.source.kind !== 'part') return;
    const sourcePartId = library.parts.get(source.source.partRef)?.id;
    if (sourcePartId === undefined) return;
    const { targetPartRef, targetPartId, pointIds } = existing.plane;
    // 選び直す元は根の部品なので、前の元の道を残さない。
    apply({ ...existing, sourcePath: undefined, sourceComponentId: source.id, source: reference,
      plane: { targetPartRef, targetPartId, pointIds, sourcePartRef: source.source.partRef, sourcePartId } });
  };
  return (
    <form aria-label={t('assembly.context.title')} data-testid="assembly-context-form"
      onKeyDown={event => {
        // 変換中の Enter は確定に使わない(既存の popover と同じ)。
        if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
      }}
      onSubmit={event => { event.preventDefault(); create(); }}>
      <h4>{t('assembly.context.title')}</h4>
      <label className="pcad-field"><span>{t(bindings.length === 0 ? 'assembly.context.point' : 'assembly.context.target')}</span>
        <select className="pcad-field__input" data-testid="assembly-context-point" value={pointId} disabled={!ready}
          onChange={event => { formRevision.current += 1; setPointId(event.currentTarget.value); setResult(null); }}
          title={t('assembly.guide.contextPoint')}>
          {points.map(point => <option key={point.id} value={point.id}>{point.name}</option>)}
        </select></label>
      <label className="pcad-field"><span>{t('assembly.context.source')}</span>
        <select className="pcad-field__input" data-testid="assembly-context-source" value={sourceId} disabled={!ready}
          onChange={event => { formRevision.current += 1; setSourceId(event.currentTarget.value); setFaceKey(''); }} title={t('assembly.guide.contextSource')}>
          {sources.map(component => <option key={component.id} value={component.id}>
            {existing?.sourcePath === undefined || existing.sourceComponentId !== component.id ? component.name
              : occurrenceComponentName(document, view?.resolved, [component.id, ...existing.sourcePath])}</option>)}
        </select></label>
      <label className="pcad-field"><span>{t('assembly.context.face')}</span>
        <select className="pcad-field__input" data-testid="assembly-context-face" value={faceKey} disabled={!ready}
          onChange={event => { formRevision.current += 1; setFaceKey(event.currentTarget.value); }} title={t('assembly.guide.contextFace')}>
          <option value="">{t('assembly.context.chooseFace')}</option>
          {faces.map(face => <option key={face.key} value={face.key}>{face.label}</option>)}
        </select></label>
      <button type="submit" className="pcad-button" disabled={!ready || points.length === 0 || faceKey === ''} title={t('assembly.guide.contextCommit')}>
        {t(existing === undefined ? 'assembly.context.create' : 'assembly.context.replace')}</button>
      {existing === undefined ? null : <button type="button" className="pcad-button" data-testid="assembly-context-update"
        disabled={!ready} onClick={() => { apply(existing); }} title={t('assembly.guide.contextUpdate')}>{t('assembly.context.update')}</button>}
      {existing?.plane === undefined ? null : <button type="button" className="pcad-button"
        onClick={() => { apply(existing, 'detach'); }} title={t('assembly.guide.contextDetach')}>{t('assembly.context.detach')}</button>}
      {result === null || result.status === 'committed' || result.status === 'unchanged' ? null
        : <p role="alert">{t(result.status === 'rejected' ? CONTEXT_REFERENCE_REJECTION_MESSAGES[result.rejection.code]
          : result.status === 'saveFailed' ? 'assembly.partEdit.commitFailed' : 'assembly.context.stale')}</p>}
    </form>
  );
}
