import { useState } from 'react';
import { planSupportedSpurGearMesh, PRODUCT_CATALOG_REGISTRY, type SpurGearMeshIssue } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { OccurrenceMotionNote } from './OccurrenceMotionNote.js';

const MESSAGE: Readonly<Record<SpurGearMeshIssue, MessageKey>> = {
  source: 'assembly.gearMesh.source', module: 'assembly.gearMesh.module', supports: 'assembly.gearMesh.supports',
  axes: 'assembly.gearMesh.axes', centerDistance: 'assembly.gearMesh.centerDistance', constraints: 'assembly.gearMesh.constraints',
};

export function SupportedSpurGearMeshControl(): React.JSX.Element | null {
  const document = useAppStore(state => state.assembly);
  const view = useAppStore(state => state.assemblyView);
  const selection = useAppStore(state => state.selection);
  const computing = useAppStore(state => state.isComputing);
  const [failure, setFailure] = useState<{ readonly source: typeof document; readonly selection: typeof selection;
    readonly issue: SpurGearMeshIssue } | null>(null);
  if (document === null || selection.length !== 2) return null;
  const selected = selection.map(id => document.components.find(component => component.id === id));
  if (!selected.every(component => component?.source.kind === 'standardPart' && component.source.catalog === 'catalogItem'
    && PRODUCT_CATALOG_REGISTRY.loaded(component.source.options.family ?? '')?.spurMeshDimensions !== undefined)) return null;
  const ready = view?.sourceDocument === document && view.jointFrames !== undefined && !computing;
  const commit = (): void => {
    const state = useAppStore.getState();
    if (state.assembly !== document || state.selection !== selection || state.assemblyView !== view
      || view?.sourceDocument !== document || view.jointFrames === undefined || state.isComputing
      || state.assemblyPlacement !== null || state.assemblyMateDraft !== null || state.assemblyDrag !== null) return;
    if (selection.some(id => view.placementFallbackIds?.has(id))) {
      setFailure({ source: document, selection, issue: 'supports' });
      return;
    }
    const result = planSupportedSpurGearMesh(document, [selection[0], selection[1]], PRODUCT_CATALOG_REGISTRY,
      view.resolved.placements, view.jointFrames);
    if (!result.ok) {
      setFailure({ source: document, selection, issue: result.issue });
      return;
    }
    state.applyAssembly(result.document);
    setFailure(null);
  };
  return <div className="pcad-section">
    <button type="button" className="pcad-button" disabled={!ready} title={t('assembly.gearMesh.guide')} onClick={commit}>
      {t('assembly.gearMesh.commit')}
    </button>
    <OccurrenceMotionNote />
    {failure?.source === document && failure.selection === selection ? <p role="alert">{t(MESSAGE[failure.issue])}</p> : null}
  </div>;
}
