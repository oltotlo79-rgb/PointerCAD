/**
 * 規格部品の選ぶ窓の「寸法の図と表」(K-07c)。窓の欄の下の閉じた塊 1 つで、開くと選んだ行の線図(私たちの形の台本の作図面の線と弧。
 * 資料の図は使わない)と寸法の表を出す。開いた・閉じたはアプリを閉じるまで覚える(設定にも文書にも持たない。K-07b の D1 と同じ)。
 * 欄・釦は足さない(見出しの summary は Tab で止まり、Enter・Space で開閉する)。図は role=img と幅・高さの入った名前を持ち、中の線と数は読み上げない。
 */
import { expandedMetalOpeningSample, type RaisedExpandedMetalSpec } from '@pointercad/model';
import { useId, useState } from 'react';
import { type MessageKey, t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { focusedDimensionAxis } from './catalogDimensionFocus.js';
import type { DimensionFigureAxis, DimensionFigurePart, DimensionFocus } from './dimensionTable.js';
import { cachedPartOutline } from './partOutline.js';
import './dimensionFigure.css';

/** 塊を開いているか(窓を開き直しても、分類を替えても同じ。アプリを閉じるまで)。 */
let figureOpen = false;

type Outline = NonNullable<ReturnType<typeof cachedPartOutline>>;

/** 図の読み上げの名前(外形の幅と高さ。有効 6 桁)。 */
function figureLabel(widthMm: number, heightMm: number): string {
  return t('catalog.dimensionFigure.label').replace('{width}', displayNumber(widthMm).text).replace('{height}', displayNumber(heightMm).text);
}

function outlineSvg(outline: Outline, highlighted?: DimensionFigureAxis): React.JSX.Element {
  const { widthLine, heightLine } = outline;
  return <svg className="pcad-dimension-figure__svg" role="img" width={outline.viewWidth} height={outline.viewHeight}
    viewBox={`0 0 ${String(outline.viewWidth)} ${String(outline.viewHeight)}`}
    aria-label={figureLabel(widthLine.valueMm, heightLine.valueMm)}>
    <g aria-hidden="true">
      {outline.paths.map((path, index) => <path key={index} className="pcad-dimension-figure__outline" d={path} />)}
      <path className="pcad-dimension-figure__dimension" data-highlighted={highlighted === 'width' || undefined} d={widthLine.path} />
      <path className="pcad-dimension-figure__dimension" data-highlighted={highlighted === 'height' || undefined} d={heightLine.path} />
      <text className="pcad-dimension-figure__value" data-highlighted={highlighted === 'width' || undefined} x={widthLine.textX} y={widthLine.textY} textAnchor="middle">
        {`${displayNumber(widthLine.valueMm).text} mm`}</text>
      <text className="pcad-dimension-figure__value" data-highlighted={highlighted === 'height' || undefined} x={heightLine.textX} y={heightLine.textY} textAnchor="start">
        {`${displayNumber(heightLine.valueMm).text} mm`}</text>
    </g>
  </svg>;
}

function ExpandedOpeningFigure({ recipe, longSide }: {
  readonly recipe: RaisedExpandedMetalSpec;
  readonly longSide: string;
}): React.JSX.Element | null {
  const clipId = useId();
  const sample = expandedMetalOpeningSample(recipe);
  if (sample === null) return null;
  const label = t('catalog.steelStock.expandedOpeningFigure')
    .replace('{longSide}', longSide)
    .replace('{longPitch}', displayNumber(recipe.longPitch).text).replace('{shortPitch}', displayNumber(recipe.shortPitch).text)
    .replace('{phaseLong}', displayNumber(recipe.phaseLongMm).text).replace('{phaseShort}', displayNumber(recipe.phaseShortMm).text);
  return <>
    <svg className="pcad-dimension-figure__svg" role="img" width={220} height={220 * sample.shortMm / sample.longMm}
      viewBox={`0 0 ${sample.longMm} ${sample.shortMm}`} aria-label={label}>
      <defs><clipPath id={clipId}><rect width={sample.longMm} height={sample.shortMm} /></clipPath></defs>
      <g aria-hidden="true" clipPath={`url(#${clipId})`} fill="currentColor">
        {sample.polygons.map((polygon, index) => <polygon key={index} points={polygon.map(([x, y]) => `${x},${y}`).join(' ')} />)}
      </g>
      <rect aria-hidden="true" className="pcad-dimension-figure__outline" vectorEffect="non-scaling-stroke"
        width={sample.longMm} height={sample.shortMm} />
    </svg>
    <p aria-hidden="true">{label}</p>
  </>;
}

function dimensionTable(rows: DimensionFigurePart['rows'], lineFor: (focus: DimensionFocus) => DimensionFigureAxis | undefined,
  select: (focus: DimensionFocus | null) => void): React.JSX.Element {
  return <table className="pcad-dimension-figure__table">
    <caption>{t('catalog.dimensionFigure.tableCaption')}</caption>
    <thead><tr>
      <th scope="col">{t('catalog.dimensionFigure.name')}</th>
      <th scope="col">{t('catalog.dimensionFigure.value')}</th>
      <th scope="col">{t('catalog.dimensionFigure.unit')}</th>
    </tr></thead>
    <tbody>{rows.map((row) => {
      const shown = displayNumber(row.value);
      const focus: DimensionFocus = { key: row.key, unit: row.unit, source: row.source ?? 'row' };
      const canFocus = lineFor(focus) !== undefined;
      return <tr key={row.key}><th scope="row">{t(row.label)}</th>
        <td className="pcad-dimension-figure__number" title={shown.full} tabIndex={canFocus ? 0 : undefined}
          onFocus={canFocus ? () => { select(focus); } : undefined}
          onBlur={canFocus ? () => { select(null); } : undefined}>{shown.text}</td><td>{row.unit}</td></tr>;
    })}</tbody>
  </table>;
}

/** 印の種類ごとの文の鍵(種類を足した時に書き漏れると型検査で分かる)。 */
const MARK_MESSAGES: Readonly<Record<DimensionFigurePart['marks'][number]['kind'], MessageKey>> = {
  unverified: 'catalog.dimensionFigure.unverified', confirmed: 'catalog.dimensionFigure.confirmed',
  measuredCorners: 'catalog.dimensionFigure.measuredCorners',
  simplified: 'catalog.dimensionFigure.simplified', toolScreen: 'catalog.dimensionFigure.toolScreen',
};

function markLines(marks: DimensionFigurePart['marks']): React.JSX.Element[] {
  return marks.map((mark) => {
    const parts = mark.kind === 'toolScreen' ? mark.parts.map((key) => t(key)) : mark.parts;
    return <p key={mark.kind} role="status">{t(MARK_MESSAGES[mark.kind]).replace('{parts}', parts.join(t('display.listSeparator')))}</p>;
  });
}

export function DimensionFigure({ part, focus = null }: {
  readonly part: DimensionFigurePart | null;
  readonly focus?: DimensionFocus | null;
}): React.JSX.Element | null {
  const [localFocus, setLocalFocus] = useState<{ readonly partKey: string; readonly dimension: DimensionFocus } | null>(null);
  if (part === null) return null;
  const longSide = part.expandedMetalLongSide;
  const recipe = longSide === undefined ? undefined : part.build()?.expandedCatalogShape;
  const outline = longSide === undefined ? cachedPartOutline(part.key, part.build) : null;
  if (outline === null && part.rows.length === 0 && part.marks.length === 0) return null;
  const lineFor = (dimension: DimensionFocus | null): DimensionFigureAxis | undefined => outline === null ? undefined
    : focusedDimensionAxis(part, dimension, { width: outline.widthLine.valueMm, height: outline.heightLine.valueMm });
  const highlighted = lineFor(localFocus?.partKey === part.key ? localFocus.dimension : focus);
  return <details className="pcad-popover__hint pcad-dimension-figure" open={highlighted !== undefined || figureOpen}
    onToggle={(event) => { if (highlighted === undefined) figureOpen = event.currentTarget.open; }}>
    <summary title={t('catalog.dimensionFigure.guide')}>{t('catalog.dimensionFigure.title')}</summary>
    {recipe !== undefined && longSide !== undefined ? <ExpandedOpeningFigure recipe={recipe} longSide={longSide} /> : null}
    {recipe !== undefined ? null : outline === null ? <p>{t('catalog.dimensionFigure.noFigure')}</p> : <>
      {outlineSvg(outline, highlighted)}
      <p>{t('catalog.dimensionFigure.scale')}</p>
    </>}
    {part.rows.length === 0 ? null : dimensionTable(part.rows, lineFor, (dimension) => {
      setLocalFocus(dimension === null ? null : { partKey: part.key, dimension });
    })}
    {markLines(part.marks)}
  </details>;
}
