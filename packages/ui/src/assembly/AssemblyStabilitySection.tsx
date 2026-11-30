/**
 * 部品表の窓の「外形・重心・転倒の角度」の節(N-30。統括の決定 2026-12-01: 入口は部品表の窓)。
 * 「求める」で今の組立と画面の配置(関節の操作・動きの再生の配置が在ればそれ。入れ子の組の中の部品も)から求め、始めた時と結果を変え得る物
 * (組立の文書・表示の解と形・部品の文書・画面の配置)が今と同じ時だけ結果を出す(古い結果は出さない。表示の所有だけの差し替えでは捨てない:
 * assemblyStabilityRun.ts の sameStabilitySource)。求めている間に変わったら止めて、その事を出す。再生中・引っぱり中は押せない。
 * 求めている間は進み具合と取消の釦を出す。数は有効 6 桁で出し、全部の桁はマウスを載せた時の説明に出す。結果は保存しない。
 */
import { useEffect, useRef, useState } from 'react';
import { subVec3, type AssemblyDocument, type Vec3 } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import type { AppState } from '../store/appState.js';
import { shownOccurrencePlacements } from '../store/assemblyOccurrenceDriveSlice.js';
import { useAppStore } from '../store/useAppStore.js';
import type { FloorPoint } from './assemblyStability.js';
import {
  runAssemblyStability, sameStabilitySource, stabilityScene, type StabilityResult, type StabilitySource,
} from './assemblyStabilityRun.js';
import { componentDragPlacements } from './dragComponentActions.js';

type RunState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly source: StabilitySource; readonly done: number; readonly total: number }
  | { readonly kind: 'done'; readonly source: StabilitySource; readonly result: StabilityResult }
  | { readonly kind: 'failed'; readonly source: StabilitySource }
  | { readonly kind: 'stopped'; readonly reason: 'changed' | 'cancelled' };

const REASON_KEYS: Readonly<Record<'support' | 'outside', MessageKey>> = {
  support: 'assembly.stability.reason.support',
  outside: 'assembly.stability.reason.outside',
};
const MASS_REASON_KEYS: Readonly<Record<'massUnknown' | 'excluded', MessageKey>> = {
  massUnknown: 'assembly.stability.reason.massUnknown',
  excluded: 'assembly.stability.reason.excluded',
};
const STOPPED_KEYS: Readonly<Record<'changed' | 'cancelled', MessageKey>> = {
  changed: 'assembly.stability.reason.changed',
  cancelled: 'assembly.stability.reason.cancelled',
};

const fill = (key: MessageKey, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce((text, [name, value]) => text.split(`{${name}}`).join(value), t(key));
const shown = (value: number): string => displayNumber(value).text;
const full = (value: number): string => displayNumber(value).full;
const pointValues = (point: Vec3, digits: (value: number) => string): Readonly<Record<string, string>> =>
  ({ x: digits(point[0]), y: digits(point[1]), z: digits(point[2]) });
const floorValues = (prefix: string, point: FloorPoint, digits: (value: number) => string): Readonly<Record<string, string>> =>
  ({ [`${prefix}x`]: digits(point[0]), [`${prefix}y`]: digits(point[1]) });

/** 組を作るのに読むストアの欄。 */
type SourceState = Pick<AppState, 'assembly' | 'assemblyView' | 'assemblyLibrary' | 'assemblyMotionPlacements' | 'assemblyMotionSourceDocument'
  | 'assemblyOccurrenceDrives'>;

/**
 * 今の組(組立か表示が無ければ null)。根の配置は動きの配置が在ればそれ(干渉の検査 assemblySlice.ts の runAssemblyInterference と同じ選び方)、
 * 入れ子の組の動きの配置は表示と同じ shownOccurrencePlacements。
 */
function sourceOf(state: SourceState): StabilitySource | null {
  const document = state.assembly, view = state.assemblyView;
  if (document === null || view === null) return null;
  const placements = state.assemblyMotionPlacements !== null && state.assemblyMotionSourceDocument === document
    ? state.assemblyMotionPlacements : view.resolved.placements;
  return { document, view, documents: state.assemblyLibrary.parts, placements, occurrencePlacements: shownOccurrencePlacements(state) };
}

/** 画面の配置が動いている(関節の動きの再生中か、部品を引っぱっている)。 */
function movingOf(state: AppState): boolean {
  const view = state.assemblyView;
  return state.assemblyMotionPlaying || (view !== null && componentDragPlacements(state) !== view.resolved.placements);
}

/** 求めた結果の表(外形・重心・最小の角度と各辺の角度。求められない時は理由の文)。 */
function StabilityResultView({ result }: { readonly result: StabilityResult }): React.JSX.Element {
  const { outline, excluded, mass, tipping } = result;
  const excludedNote = excluded > 0 && mass === null
    ? <p className="pcad-panel__note" role="status">{fill('assembly.stability.reason.excluded', { count: String(excluded) })}</p> : null;
  if (outline === null) return <><p className="pcad-panel__note" role="status">{t('assembly.stability.reason.noParts')}</p>{excludedNote}</>;
  const [w, d, h] = outline.size;
  const corner: Vec3 | null = mass?.ok === true ? subVec3(mass.centroid, outline.min) : null;
  const minimum = tipping?.ok === true ? tipping.edges[tipping.minimumIndex] : undefined;
  const minimumText = (digits: (value: number) => string): string => minimum === undefined ? ''
    : fill('assembly.stability.minimumValue', { angle: digits(minimum.angleDegrees), ...floorValues('d', minimum.toward, digits) });
  return <>
    <dl className="pcad-properties">
      <dt className="pcad-properties__key">{t('assembly.stability.outline')}</dt>
      <dd className="pcad-properties__value" title={fill('assembly.stability.outlineValue', { w: full(w), d: full(d), h: full(h) })}>
        {fill('assembly.stability.outlineValue', { w: shown(w), d: shown(d), h: shown(h) })}
        {excluded > 0 ? t('assembly.stability.partial') : ''}
        {outline.approximate ? t('assembly.stability.approximate') : ''}</dd>
      {mass?.ok !== true || corner === null ? null : <>
        <dt className="pcad-properties__key">{t('assembly.stability.centroid')}</dt>
        <dd className="pcad-properties__value" title={fill('assembly.stability.point', pointValues(mass.centroid, full))}>
          {fill('assembly.stability.point', pointValues(mass.centroid, shown))}</dd>
        <dt className="pcad-properties__key">{t('assembly.stability.centroidFromCorner')}</dt>
        <dd className="pcad-properties__value" title={fill('assembly.stability.point', pointValues(corner, full))}>
          {fill('assembly.stability.point', pointValues(corner, shown))}</dd>
      </>}
      {minimum === undefined ? null : <>
        <dt className="pcad-properties__key">{t('assembly.stability.minimum')}</dt>
        <dd className="pcad-properties__value" title={minimumText(full)}>
          {minimumText(shown)}
          {tipping?.approximate === true ? t('assembly.stability.approximate') : ''}</dd>
      </>}
    </dl>
    {mass?.ok === false ? <p className="pcad-panel__note" role="status">
      {fill(MASS_REASON_KEYS[mass.reason], { count: String(mass.count) })}</p> : null}
    {tipping?.ok === false ? <p className="pcad-panel__note" role="status">{t(REASON_KEYS[tipping.reason])}</p> : null}
    {tipping?.ok !== true ? null : <details className="pcad-popover__hint">
      <summary>{t('assembly.stability.edges')}</summary>
      <ol>{tipping.edges.map((edge, index) => {
        const edgeText = (digits: (value: number) => string): string => fill('assembly.stability.edge', {
          ...floorValues('a', edge.start, digits), ...floorValues('b', edge.end, digits), ...floorValues('d', edge.toward, digits),
          angle: digits(edge.angleDegrees),
        });
        return <li key={`tipping-edge:${String(index)}`} title={edgeText(full)}>{edgeText(shown)}</li>;
      })}</ol>
    </details>}
  </>;
}

/** 部品表の後に置く節(組立が開いている時だけ出す。部品表の節 .pcad-bom の外に置き、部品表の説明書の写真を変えない)。 */
export function AssemblyStabilitySection(): React.JSX.Element {
  const document = useAppStore((state) => state.assembly);
  return document === null ? <></> : <StabilitySection document={document} />;
}

function StabilitySection({ document }: { readonly document: AssemblyDocument }): React.JSX.Element {
  const view = useAppStore((state) => state.assemblyView);
  const computing = useAppStore((state) => state.isComputing);
  const measureBody = useAppStore((state) => state.assemblyInterferenceRunner?.measureBody);
  const library = useAppStore((state) => state.assemblyLibrary);
  const motion = useAppStore((state) => state.assemblyMotionPlacements);
  const motionDocument = useAppStore((state) => state.assemblyMotionSourceDocument);
  const drives = useAppStore((state) => state.assemblyOccurrenceDrives);
  const moving = useAppStore(movingOf);
  const [run, setRun] = useState<RunState>({ kind: 'idle' });
  const token = useRef<object | null>(null);
  // 窓を閉じた(この節が消えた)時は、求めている途中の結果を捨てる。
  useEffect(() => () => { token.current = null; }, []);
  const current = sourceOf({ assembly: document, assemblyView: view, assemblyLibrary: library, assemblyMotionPlacements: motion,
    assemblyMotionSourceDocument: motionDocument, assemblyOccurrenceDrives: drives });
  const ready = view !== null && view.sourceDocument === document && !computing && !moving && measureBody !== undefined;
  const start = (): void => {
    if (!ready || current === null || view === null || measureBody === undefined) return;
    const own = {};
    token.current = own;
    const source = current;
    const stale = (): boolean => {
      const now = sourceOf(useAppStore.getState());
      return token.current !== own || now === null || !sameStabilitySource(source, now);
    };
    const scene = stabilityScene(document, view.resolved, source.placements, source.occurrencePlacements);
    setRun({ kind: 'running', source, done: 0, total: 0 });
    void runAssemblyStability({ scene, bodies: view.bodies, parts: view.resolved.parts, documents: library.parts, measure: measureBody }, {
      shouldCancel: stale, now: () => performance.now(),
      yieldNow: () => new Promise((resolve) => { setTimeout(resolve, 0); }),
      progress: (done, total) => { if (token.current === own) setRun({ kind: 'running', source, done, total }); },
    }).then((result) => {
      if (token.current !== own) return;
      setRun(result === null || stale() ? { kind: 'stopped', reason: 'changed' } : { kind: 'done', source, result });
    }, (error: unknown) => {
      if (token.current !== own) return;
      if (stale()) {
        setRun({ kind: 'stopped', reason: 'changed' });
        return;
      }
      console.error('PointerCAD assembly stability', error);
      setRun({ kind: 'failed', source });
    });
  };
  const cancel = (): void => {
    token.current = null;
    setRun({ kind: 'stopped', reason: 'cancelled' });
  };
  // 始めた時の組が今と同じ時だけ、途中の印と結果を出す(止めた事の文は次に求めるまで出す)。
  const shownRun = run.kind === 'idle' || run.kind === 'stopped' || current === null || !sameStabilitySource(run.source, current) ? null : run;
  const guide: MessageKey = moving ? 'assembly.stability.moving' : ready ? 'assembly.stability.computeGuide' : 'assembly.stability.unavailable';
  return (
    <section className="pcad-section">
      <h3 className="pcad-section__title">{t('assembly.stability.title')}</h3>
      <p className="pcad-panel__note">{t('assembly.stability.scope')}</p>
      <button type="button" className="pcad-button" disabled={!ready || shownRun?.kind === 'running'} title={t(guide)} onClick={start}>
        {t('assembly.stability.compute')}</button>
      {shownRun?.kind === 'running' ? <>
        <p className="pcad-panel__note" role="status">
          {fill('assembly.stability.computing', { done: String(shownRun.done), total: String(shownRun.total) })}</p>
        <button type="button" className="pcad-button" title={t('assembly.stability.cancelGuide')} onClick={cancel}>
          {t('assembly.stability.cancel')}</button>
      </> : null}
      {run.kind === 'stopped' ? <p className="pcad-panel__note" role="status">{t(STOPPED_KEYS[run.reason])}</p> : null}
      {shownRun?.kind === 'failed' ? <p className="pcad-panel__note" role="alert">{t('assembly.stability.reason.failed')}</p> : null}
      {shownRun?.kind === 'done' ? <StabilityResultView result={shownRun.result} /> : null}
    </section>
  );
}
