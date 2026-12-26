import { paperSizeOf, renderDrawing, toSvg, type DimensionTarget, type DrawingRenderElement, type Point2 } from '@pointercad/drawing';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { t } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { cancelDerivedThreadRepair, commitDerivedThreadRepair, previewDerivedThreadRepair, readDerivedThreadRepair } from './derivedThreadReferenceHost.js';
import { derivedThreadRepairTargets, isDerivedThreadRepairPick,
  type DerivedThreadRepairOffer, type DerivedThreadRepairPreview } from './derivedThreadReferenceEdit.js';
import { drawingEditPointerMatches, drawingPaperPoint } from './drawingNavigation.js';
import { drawingFont } from './drawingFont.js';
import { pickDrawingFace, pickDrawingGeometry } from './drawingPick.js';
import { drawingProjectionRenderViews } from './projectionDisplay.js';

export function DrawingDerivedThreadRepair(): React.JSX.Element | null {
  const failed = useAppStore(state => state.drawingResolution?.ok === false && !state.drawingBusy);
  const version = useAppStore(state => state.documentVersion);
  const offer = failed ? readDerivedThreadRepair() : null;
  if (offer === null || offer.documentVersion !== version) return null;
  return <ThreadRepairEditor key={JSON.stringify([offer.documentId, offer.documentVersion, offer.plan.viewId])} offer={offer} />;
}

interface RepairChoice {
  readonly target: DimensionTarget;
  readonly point: Point2;
}

function ThreadRepairEditor({ offer }: { readonly offer: DerivedThreadRepairOffer }): React.JSX.Element {
  const [preview, setPreview] = useState<DerivedThreadRepairPreview | null>(null);
  const [choices, setChoices] = useState<readonly RepairChoice[]>([]);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'checking' | 'failed'>('idle');
  const attempt = useRef<object | null>(null);
  const ownedPreview = useRef<DerivedThreadRepairPreview | null>(null);
  useEffect(() => () => {
    attempt.current = null;
    if (ownedPreview.current !== null) cancelDerivedThreadRepair(ownedPreview.current);
  }, [offer]);
  const shown = useMemo(() => {
    if (preview?.offer !== offer) return null;
    const views = preview.projection.views.filter(view => view.viewId === preview.plan.parentViewId);
    const parent = preview.document.views.find(view => view.id === preview.plan.parentViewId);
    if (parent === undefined) return null;
    // 知らない用紙では renderDrawing が例外を投げる。投げる前に図なしにし、理由は下で窓に出す。
    if (paperSizeOf(preview.document.sheet.paperSizeId) === undefined) return null;
    const markers: DrawingRenderElement[] = choices.map(({ point }, index) => ({
      ownerId: `thread-repair-marker-${index}`, layerId: parent.layerId, style: { color: '#2563eb' },
      curves: [{ kind: 'arc', center: point, radius: 0.8, startAngle: 0, endAngle: Math.PI * 2 }],
    }));
    const rendered = renderDrawing({ document: preview.document, views: drawingProjectionRenderViews(views), elements: markers },
      { outlineText: drawingFont.outline });
    const svg = toSvg(rendered.document);
    if (svg === null) return null;
    return { svg, height: rendered.document.heightMm, views };
  }, [choices, offer, preview]);

  const cancel = (): void => {
    attempt.current = null;
    if (ownedPreview.current !== null) cancelDerivedThreadRepair(ownedPreview.current);
    ownedPreview.current = null;
    setPreview(null);
    setChoices([]);
    setPhase('idle');
  };
  const currentAttempt = (ticket: object): boolean => attempt.current === ticket && readDerivedThreadRepair() === offer;
  async function open(): Promise<void> {
    if (attempt.current !== null) return;
    const ticket = {};
    attempt.current = ticket;
    setPhase('loading');
    const value = await previewDerivedThreadRepair(offer, () => currentAttempt(ticket));
    if (!currentAttempt(ticket)) {
      if (value !== null) cancelDerivedThreadRepair(value);
      return;
    }
    attempt.current = null;
    ownedPreview.current = value;
    setPreview(value);
    setPhase(value === null ? 'failed' : 'ready');
  }
  async function confirm(): Promise<void> {
    if (preview === null || choices.length !== preview.plan.targetIndices.length || phase !== 'ready' || attempt.current !== null) return;
    const ticket = {};
    attempt.current = ticket;
    setPhase('checking');
    const result = await commitDerivedThreadRepair(preview, choices.map(({ target }) => target), () => currentAttempt(ticket));
    if (!currentAttempt(ticket)) {
      if (result.status === 'next') cancelDerivedThreadRepair(result.preview);
      return;
    }
    attempt.current = null;
    if (result.status === 'next') {
      ownedPreview.current = result.preview;
      setPreview(result.preview);
      setChoices([]);
      setPhase('ready');
    } else if (result.status === 'refused') setPhase('failed');
  }

  function pick(event: PointerEvent<HTMLDivElement>): void {
    const modifier = useAppStore.getState().displaySettings.selectionModifier;
    if (!drawingEditPointerMatches(event.nativeEvent, modifier) || phase !== 'ready' || shown === null || preview === null
      || readDerivedThreadRepair() !== offer) return;
    const index = preview.plan.targetIndices[choices.length];
    if (index === undefined) return;
    const previous = derivedThreadRepairTargets(preview)[index];
    const svg = event.currentTarget.querySelector('svg');
    if (!(event.target instanceof Element) || event.target.closest('svg') !== svg) return;
    const matrix = svg?.getScreenCTM();
    if (previous?.kind !== 'subShape' || matrix == null) return;
    const hit = drawingPaperPoint(matrix, shown.height, event.clientX, event.clientY);
    if (hit === null) return;
    const explosion = preview.source.viewFrames?.get(preview.plan.parentViewId)?.explosion;
    const source = explosion === undefined ? preview.source : { ...preview.source, dimensionInstances: explosion.dimensionInstances };
    const selected = previous.ref.fingerprint.kind === 'face'
      ? pickDrawingFace(preview.document, source, shown.views, hit.point, true, true)
      : pickDrawingGeometry(preview.document, source, shown.views, hit.point, hit.tolerance, 'uniqueVertex');
    if (selected === null || !isDerivedThreadRepairPick(preview, index, selected)) return;
    setChoices([...choices, { target: selected, point: hit.point }]);
  }

  const plan = preview?.plan ?? offer.plan;
  const title = offer.document.views.find(view => view.id === plan.viewId)?.name ?? '';
  const parent = offer.document.views.find(view => view.id === plan.parentViewId)?.name ?? '';
  const nextIndex = plan.targetIndices[choices.length];
  const nextTarget = preview === null || nextIndex === undefined ? null : derivedThreadRepairTargets(preview)[nextIndex];
  const nextHint = nextTarget?.kind !== 'subShape' ? null : nextTarget.ref.fingerprint.kind === 'face'
    ? t('drawing.threadRepair.nextFace') : t('drawing.threadRepair.nextPoint').replace('{index}', String((nextIndex ?? 0) + 1));
  const remaining = plan.remainingCount - choices.length;
  // 親図を開けたのに図を作れない時は、黙って空にせず理由と次の操作を出す。古い offer の preview は数えない。
  const undrawable = preview?.offer === offer && shown === null
    ? t(paperSizeOf(preview.document.sheet.paperSizeId) === undefined
      ? 'drawing.threadRepair.paperUnsupported' : 'drawing.threadRepair.undrawable') : null;
  return <section className="pcad-section" aria-label={t('drawing.threadRepair.title')}
    onKeyDown={event => {
      if (event.key !== 'Escape' || phase === 'idle') return;
      event.preventDefault(); event.stopPropagation(); cancel();
    }}>
    <h3 className="pcad-section__title">{t('drawing.threadRepair.title')}</h3>
    <p>{t(plan.externalThread === true ? 'drawing.threadRepair.message' : 'drawing.threadRepair.representationMessage')
      .replace('{view}', title)}</p>
    <p role="status">{t('drawing.threadRepair.remaining').replace('{count}', String(remaining))}</p>
    {phase === 'idle' ? <button className="pcad-button pcad-button--action" type="button" title={t('drawing.threadRepair.openHint')}
      onClick={() => { void open(); }}>{t('drawing.threadRepair.open')}</button> : <>
      {shown === null ? null : <>
        <p>{t('drawing.threadRepair.parent').replace('{parent}', parent)}</p>
        {nextHint === null ? null : <p>{nextHint}</p>}
        <div aria-label={t('drawing.threadRepair.parent').replace('{parent}', parent)}
          style={{ maxBlockSize: '40dvh', overflow: 'auto' }} onPointerDown={pick}
          dangerouslySetInnerHTML={{ __html: shown.svg }} />
        <p role="status">{t('drawing.threadRepair.picked').replace('{count}', String(choices.length))
          .replace('{total}', String(plan.targetIndices.length))}</p>
      </>}
      {undrawable === null ? null : <p role="alert">{undrawable}</p>}
      {phase === 'loading' || phase === 'checking' ? <p role="status">{t('drawing.threadRepair.working')}</p> : null}
      {phase === 'failed' ? <p role="alert">{t('drawing.threadRepair.refused')}</p> : null}
      {phase === 'ready' ? <>
        <button className="pcad-button pcad-button--action" type="button" disabled={choices.length !== plan.targetIndices.length}
          title={t(remaining === 0 ? 'drawing.threadRepair.commitHint' : 'drawing.threadRepair.nextHint')}
          onClick={() => { void confirm(); }}>{t(remaining === 0 ? 'drawing.threadRepair.commit' : 'drawing.threadRepair.next')}</button>
        <button className="pcad-button" type="button" disabled={choices.length === 0}
          title={t('drawing.threadRepair.resetHint')} onClick={() => setChoices([])}>{t('drawing.threadRepair.reset')}</button>
      </> : null}
      <button className="pcad-button" type="button" title={t('drawing.threadRepair.cancelHint')} onClick={cancel}>{t('drawing.threadRepair.cancel')}</button>
    </>}
  </section>;
}
