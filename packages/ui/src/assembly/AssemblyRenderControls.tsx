import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';

export function AssemblyRenderControls({ componentId }: { readonly componentId?: string }) {
  const rendering = useAppStore(state => state.assemblyRendering);
  const documentId = useAppStore(state => state.activeDocumentId);
  const current = rendering?.documentId === documentId ? rendering : undefined;
  const preference = current?.all ?? 'real';
  const individual = componentId === undefined ? undefined : current?.overrides.get(componentId);
  const update = (mode: 'inherit' | 'real' | 'simple', id?: string): void => {
    const state = useAppStore.getState();
    if (state.assembly === null || state.activeDocumentId !== documentId) return;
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
    {componentId === undefined ? null : <label>
      {t('assembly.render.component')}
      <select value={individual ?? 'inherit'} title={t('assembly.render.component')} onChange={event => {
        const value = event.currentTarget.value;
        update(value === 'simple' || value === 'real' ? value : 'inherit', componentId);
      }}>
        <option value="inherit">{t('assembly.render.inherit')}</option>
        <option value="real">{t('assembly.render.real')}</option>
        <option value="simple">{t('assembly.render.simple')}</option>
      </select>
    </label>}
  </section>;
}
