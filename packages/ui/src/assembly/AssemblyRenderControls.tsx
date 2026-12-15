import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';

type RenderSelection = Pick<ReturnType<typeof useAppStore.getState>, 'assembly' | 'assemblyView' | 'selection'>;
type PublishedAssemblyView = NonNullable<RenderSelection['assemblyView']>;

const nestedStandardParts = new WeakMap<PublishedAssemblyView, ReadonlySet<string>>();

function selectedRenderComponent(state: RenderSelection, componentId: string | undefined): string | undefined {
  const { assembly, assemblyView: view, selection } = state;
  const selectedId = selection.length === 1 ? selection[0] : undefined;
  if (assembly === null || selectedId === undefined) return undefined;
  if (selectedId === componentId && assembly.components.some(component => component.id === selectedId)) return selectedId;
  if (!selectedId.includes('/') || view === null || view.sourceDocument !== assembly) return undefined;

  let componentIds = nestedStandardParts.get(view);
  if (componentIds === undefined) {
    const geometry = flattenAssemblyGeometry(assembly, view.resolved);
    componentIds = new Set(geometry.components.filter(component => component.source.kind === 'standardPart'
      && (geometry.occurrencePaths?.get(component.id)?.length ?? 0) > 1).map(component => component.id));
    nestedStandardParts.set(view, componentIds);
  }
  return componentIds.has(selectedId) ? selectedId : undefined;
}

export function AssemblyRenderControls({ componentId }: { readonly componentId?: string }) {
  const rendering = useAppStore(state => state.assemblyRendering);
  const documentId = useAppStore(state => state.activeDocumentId);
  const selectedId = useAppStore(state => selectedRenderComponent(state, componentId));
  const nestedView = useAppStore(state => selectedId !== undefined && selectedId !== componentId ? state.assemblyView : null);
  const current = rendering?.documentId === documentId ? rendering : undefined;
  const preference = current?.all ?? 'real';
  const individual = selectedId === undefined ? undefined : current?.overrides.get(selectedId);
  const update = (mode: 'inherit' | 'real' | 'simple', id?: string): void => {
    const state = useAppStore.getState();
    if (state.assembly === null || state.activeDocumentId !== documentId) return;
    if (id !== undefined && (selectedRenderComponent(state, componentId) !== id
      || (id !== componentId && state.assemblyView !== nestedView))) return;
    const previous = state.assemblyRendering?.documentId === documentId ? state.assemblyRendering : undefined;
    const overrides = new Map(previous?.overrides);
    if (id !== undefined) {
      if (mode === 'inherit') overrides.delete(id);
      else overrides.set(id, mode);
    }
    useAppStore.setState({ assemblyRendering: { documentId, overrides,
      all: id === undefined && mode !== 'inherit' ? mode : previous?.all ?? 'real' } });
  };
  return <section className="pcad-section">
    <label>
      {t('assembly.render.all')}
      <select value={preference} title={t('assembly.render.all')} onChange={event => {
        update(event.currentTarget.value === 'simple' ? 'simple' : 'real');
      }}>
        <option value="real">{t('assembly.render.real')}</option>
        <option value="simple">{t('assembly.render.simple')}</option>
      </select>
    </label>
    {selectedId === undefined ? null : <label>
      {t('assembly.render.component')}
      <select value={individual ?? 'inherit'} title={t('assembly.render.component')} onChange={event => {
        const value = event.currentTarget.value;
        update(value === 'simple' || value === 'real' ? value : 'inherit', selectedId);
      }}>
        <option value="inherit">{t(selectedId === componentId ? 'assembly.render.inherit' : 'assembly.render.inheritNested')}</option>
        <option value="real">{t('assembly.render.real')}</option>
        <option value="simple">{t('assembly.render.simple')}</option>
      </select>
    </label>}
  </section>;
}
