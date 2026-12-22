import { buildStandardPartFromSource, emptyEmbeddedPartAttachments, type SolidBody } from '@pointercad/model';
import { useEffect } from 'react';

import { activeComponentPick } from '../store/componentPickActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { placementShownBodies, placementSourceFor } from './placementGhost.js';
import { issuePlacementPreview } from './placementPreviewSettlement.js';
import { requiresVerifiedCatalogPlacement, resolveVerifiedCatalogPlacement } from './measuredSpringPlacement.js';
import type { PlacementPreviewGeometry } from './placementPreviewGeometry.js';

function previewResult(bodies: readonly SolidBody[]): PlacementPreviewGeometry {
  return bodies.some((body) => body.isValid && body.mesh.indices.length > 0)
    ? { phase: 'ready', bodies } : { phase: 'unavailable' };
}

export function useFilePlacementShape(): void {
  const ready = useAppStore((state) => !state.isComputing && state.assemblyPlacement?.kind === 'ready' ? state.assemblyPlacement : null);
  const requestId = ready?.requestId;
  const document = ready?.document;
  const attachments = ready?.attachments;
  const runner = useAppStore((state) => state.assemblyReplacementRunner);
  useEffect(() => {
    if (document === undefined || document.solids.length === 0 || attachments === undefined || requestId === undefined
      || runner?.resolvePlacementPreview === undefined) return;
    let cancelled = false;
    const current = () => {
      const state = useAppStore.getState();
      const draft = state.assemblyPlacement;
      return !cancelled && !state.isComputing && draft?.kind === 'ready' && draft.requestId === requestId
        && draft.documentId === state.activeDocumentId && state.assembly !== null ? draft : null;
    };
    const publish = (previewGeometry: PlacementPreviewGeometry): void => {
      const draft = current();
      if (draft !== null) useAppStore.setState({ assemblyPlacement: { ...draft, previewGeometry } });
    };
    publish({ phase: 'loading' });
    void issuePlacementPreview(runner, document, attachments, requestId, () => current() === null)
      .then((bodies) => publish(previewResult(bodies)), () => publish({ phase: 'unavailable' }));
    return () => { cancelled = true; };
  }, [requestId, document, attachments, runner]);
}

export function useCatalogPlacementShape(enabled: boolean): void {
  const target = useAppStore((state) => {
    if (!enabled || state.isComputing) return null;
    const pick = activeComponentPick(state);
    return pick?.purpose === 'placementPoint' ? pick.placement : null;
  });
  const visible = useAppStore((state) => placementShownBodies(target, state.assemblyView?.bodies ?? null, state.assemblyView?.resolved.partKeys));
  const runner = useAppStore((state) => state.assemblyReplacementRunner);
  useEffect(() => {
    if (target === null || target.kind === 'partFile' || target.kind === 'copy'
      || runner?.resolvePlacementPreview === undefined) return;
    const requiresSolid = target.kind === 'catalogItem' && requiresVerifiedCatalogPlacement(target.familyId);
    if (!requiresSolid && visible !== undefined) return;
    let cancelled = false;
    const current = () => {
      const state = useAppStore.getState();
      const pick = activeComponentPick(state);
      return !cancelled && !state.isComputing && pick?.purpose === 'placementPoint' && pick.placement === target ? pick : null;
    };
    const publish = (previewGeometry: PlacementPreviewGeometry): void => {
      const pick = current();
      if (pick !== null) useAppStore.setState({ assemblyComponentPick: { ...pick, previewGeometry } });
    };
    const source = placementSourceFor(target);
    if (source === null) return;
    publish({ phase: 'loading' });
    const generate = async (): Promise<readonly SolidBody[]> => {
      if (current() === null) return [];
      if (requiresSolid) return resolveVerifiedCatalogPlacement(runner, source, () => current() !== null);
      const document = buildStandardPartFromSource(source, () => undefined);
      return document === null ? [] : issuePlacementPreview(runner, document, emptyEmbeddedPartAttachments(),
        crypto.randomUUID(), () => current() === null);
    };
    void generate().then((bodies) => publish(previewResult(bodies)), () => publish({ phase: 'unavailable' }));
    return () => { cancelled = true; };
  }, [target, visible, runner]);
}
