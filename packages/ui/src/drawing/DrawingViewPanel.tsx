import { useState } from 'react';
import { paperSizeOf, type DrawingDocument, type DrawingView } from '@pointercad/drawing';
import type { NamedView } from '@pointercad/model';
import { useAppStore } from '../store/useAppStore.js';
import { t } from '../i18n/t.js';
import { suggestedFirstAngleViewPosition } from './drawingProjectionMethod.js';
import { commitDrawingView, sourceExplodedSteps } from './viewCommands.js';
import { DrawingConstructedViewPanel } from './DrawingConstructedViewPanel.js';
import { DrawingCenterMarksPanel } from './DrawingCenterMarksPanel.js';

export function DrawingViewPanel({ embedded = false }: { readonly embedded?: boolean }): React.JSX.Element | null {
  const drawing = useAppStore((state) => state.drawing);
  const library = useAppStore((state) => state.drawingSources);
  const selection = useAppStore((state) => state.drawingSelectedIds);
  const editor = useAppStore((state) => state.drawingEditor);
  if (drawing === null) return null;
  const cameras = library.sources.find((entry) => entry.metadata.sourceRef === drawing.source.sourceRef)?.document.namedViews ?? [];
  const view = drawing.views.find((entry) => selection.includes(entry.id));
  const cameraId = editor?.kind === 'view' ? editor.cameraId : undefined;
  const constructionKind = view?.construction?.kind ?? (editor?.kind === 'view' ? editor.constructionKind : undefined);
  const form = constructionKind !== undefined ? <DrawingConstructedViewPanel key={JSON.stringify([view, editor])} drawing={drawing} view={view}
    kind={constructionKind} sourceViewId={editor?.kind === 'view' ? editor.sourceViewId : undefined}
    targets={editor?.kind === 'view' ? editor.targets ?? [] : []} />
    : <ViewForm key={`${drawing.id}:${JSON.stringify(view)}:${cameraId ?? ''}`} drawing={drawing} view={view} cameras={cameras} cameraId={cameraId} embedded={embedded} />;
  return <>{form}{view === undefined ? null : <DrawingCenterMarksPanel key={view.id} drawing={drawing} view={view} />}</>;
}

function ViewForm({ drawing, view, cameras, cameraId: initialCameraId, embedded }: {
  readonly drawing: DrawingDocument; readonly view: DrawingView | undefined; readonly cameras: readonly NamedView[];
  readonly cameraId: string | undefined;
  readonly embedded: boolean;
}): React.JSX.Element {
  const paper = paperSizeOf(drawing.sheet.paperSizeId);
  const camera = cameras.find((entry) => entry.id === initialCameraId) ?? cameras[0];
  const [cameraId, setCameraId] = useState(view === undefined ? camera?.id ?? '' : '');
  const [name, setName] = useState(view?.name ?? camera?.name ?? '');
  const initialPosition = view?.position ?? suggestedFirstAngleViewPosition(drawing, camera?.id ?? '');
  const [x, setX] = useState(String(initialPosition?.[0] ?? (paper?.width ?? 420) / 2));
  const [y, setY] = useState(String(initialPosition?.[1] ?? (paper?.height ?? 297) / 2));
  const [positionEdited, setPositionEdited] = useState(false);
  const [scale, setScale] = useState(view?.scale == null ? '' : String(view.scale));
  const [hidden, setHidden] = useState(view?.showHidden ?? true);
  const [centers, setCenters] = useState(view?.showCenterLines ?? true);
  const [explodedStepId, setExplodedStepId] = useState(view?.explodedStepId ?? '');
  const steps = drawing.source.sourceKind === 'assembly' ? sourceExplodedSteps() : [];
  const [error, setError] = useState(false);
  const busy = useAppStore((state) => state.drawingBusy);
  return <section className="pcad-section pcad-drawing-settings">
    {embedded ? null : <h3 className="pcad-section__title">{t('drawing.property.view')}</h3>}
    <form onSubmit={(event) => {
      event.preventDefault();
      setError(!commitDrawingView({ cameraId, name, position: [x.trim() === '' ? NaN : Number(x), y.trim() === '' ? NaN : Number(y)],
        scale: scale.trim() === '' ? null : Number(scale), showHidden: hidden, showCenterLines: centers, explodedStepId }, view?.id));
    }}>
      <label title={t('drawing.view.camera.controlHint')}>{t('drawing.view.camera')}<select className="pcad-field__input" aria-label={t('drawing.view.camera')} value={cameraId} onChange={(event) => {
        setCameraId(event.target.value); const camera = cameras.find((entry) => entry.id === event.target.value);
        if (camera !== undefined) setName(camera.name);
        if (view === undefined && !positionEdited) {
          const position = suggestedFirstAngleViewPosition(drawing, event.target.value);
          setX(String(position?.[0] ?? (paper?.width ?? 420) / 2));
          setY(String(position?.[1] ?? (paper?.height ?? 297) / 2));
        }
      }}>
        {view === undefined ? null : <option value="">{t('drawing.view.keepDirection')}</option>}
        {cameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
      </select></label>
      <p>{t('drawing.view.cameraHint')}</p>
      {steps.length === 0 && explodedStepId === '' ? null : <label>{t('drawing.view.explosion')}
        <select title={t('drawing.view.explosion.hint')} className="pcad-field__input" value={explodedStepId}
          onChange={(event) => setExplodedStepId(event.currentTarget.value)}>
          <option value="">{t('drawing.view.explosion.none')}</option>
          {explodedStepId === '' || steps.some((step) => step.id === explodedStepId) ? null
            : <option value={explodedStepId}>{t('drawing.view.explosion.missing')}</option>}
          {steps.map((step) => <option key={step.id} value={step.id}>{step.name}</option>)}
        </select>
      </label>}
      <label title={t('drawing.view.name.controlHint')}>{t('drawing.view.name')}<input className="pcad-field__input" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></label>
      <label title={t('drawing.view.x.controlHint')}>{t('drawing.view.x')}<input className="pcad-field__input" value={x} inputMode="decimal" onChange={(event) => { setPositionEdited(true); setX(event.target.value); }} /></label>
      <label title={t('drawing.view.y.controlHint')}>{t('drawing.view.y')}<input className="pcad-field__input" value={y} inputMode="decimal" onChange={(event) => { setPositionEdited(true); setY(event.target.value); }} /></label>
      <label title={t('drawing.view.scale.controlHint')}>{t('drawing.view.scale')}<input className="pcad-field__input" value={scale} inputMode="decimal" onChange={(event) => setScale(event.target.value)} /></label>
      <label><input title={t('drawing.controlHint.hiddenLines')} type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />{t('drawing.view.hidden')}</label>
      <label><input title={t('drawing.controlHint.centerLines')} type="checkbox" checked={centers} onChange={(event) => setCenters(event.target.checked)} />{t('drawing.view.centers')}</label>
      {error ? <p role="alert">{t('drawing.view.invalid')}</p> : null}
      <button title={t('drawing.controlHint.applyView')} type="submit" className="pcad-button" disabled={busy || view === undefined && cameras.length === 0}>
        {t(view === undefined ? 'drawing.view.add' : 'drawing.view.apply')}
      </button>
      {view === undefined ? null : <button title={t('drawing.controlHint.newView')} type="button" className="pcad-button" onClick={() => useAppStore.getState().openDrawingEditor({ kind: 'view' })}>{t('drawing.view.new')}</button>}
    </form>
  </section>;
}
