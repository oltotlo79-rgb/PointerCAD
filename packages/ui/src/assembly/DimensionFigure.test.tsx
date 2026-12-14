/**
 * 規格部品の選ぶ窓の「寸法の図と表」(K-07c): 閉じた塊と見出しで始まり、中に線図(role=img と幅・高さの名前)と寸法の表を持つ事。
 * 線図の無い部品は知らせと表だけ、表も線図も印も無い部品は何も出さない事。開いた・閉じたを覚える事(窓を開き直しても同じ)。
 * Node の検査なので、塊の中身は描いた文字と、返した要素の木で見る(PickerSearch.test.tsx と同じ考え)。
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type * as ImportedJsxRuntimeTypes from 'react/jsx-runtime';
import type * as ImportedJsxDevRuntimeTypes from 'react/jsx-dev-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expressionValueFromNumber } from '@pointercad/expression';
import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';

import { t } from '../i18n/t.js';
import { displayNumber } from '../sketch/numericInputPresentation.js';
import { DimensionFigure } from './DimensionFigure.js';
import { familyFigurePart, standardFigurePart, type DimensionFigurePart } from './dimensionTable.js';
import { cachedPartOutline } from './partOutline.js';
import { standardPartChoices } from './standardPartPicker.js';

type ToggleHandler = (event: { readonly currentTarget: { readonly open: boolean } }) => void;

const details = vi.hoisted(() => vi.fn<(handler: ToggleHandler) => void>());

function observeToggle(type: unknown, props: unknown): void {
  if (type === 'details' && typeof props === 'object' && props !== null
    && 'onToggle' in props && typeof props.onToggle === 'function') details(props.onToggle as ToggleHandler);
}
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof ImportedJsxRuntimeTypes>();
  return {
    ...runtime,
    jsx: (...args: Parameters<typeof runtime.jsx>) => {
      observeToggle(args[0], args[1]);
      return runtime.jsx(...args);
    },
    jsxs: (...args: Parameters<typeof runtime.jsxs>) => {
      observeToggle(args[0], args[1]);
      return runtime.jsxs(...args);
    },
  };
});

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof ImportedJsxDevRuntimeTypes>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, key, isStatic, source, self) => {
    observeToggle(type, props);
    return runtime.jsxDEV(type, props, key, isStatic, source, self);
  };
  return { ...runtime, jsxDEV };
});

function boltPart(): DimensionFigurePart {
  const choice = standardPartChoices('hexBolt', 'annexJA').find((candidate) => candidate.size === 'M8');
  if (choice === undefined) throw new Error('六角ボルト M8 が無い');
  return standardFigurePart('hexBolt', choice, 'annexJA', 'coarse');
}
function bearingPart(): DimensionFigurePart {
  return standardFigurePart('deepGrooveBallBearing', standardPartChoices('deepGrooveBallBearing')[0], 'annexJA', 'coarse');
}
/** 返した塊(details)の開閉の受け口を呼ぶ。 */
function toggle(part: DimensionFigurePart, open: boolean): void {
  details.mockClear();
  renderToStaticMarkup(<DimensionFigure part={part} />);
  expect(details).toHaveBeenCalledOnce();
  const handler = details.mock.calls[0][0];
  handler({ currentTarget: { open } });
}

afterEach(() => { toggle(boltPart(), false); });

describe('寸法の図と表', () => {
  it('キャスターの止めに、足を上げた位置の高さを mm で表示する', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['cap-foot-box']);
    const family = PRODUCT_CATALOG_REGISTRY.loaded('cap-foot-box');
    const stop = family?.rows.find((row) => row.key === 'caster-lock-105x118x97.5-fe');
    const bracket = family?.rows.find((row) => row.key === 'anchor-bracket-105.4x38x150-al');
    if (family === undefined || stop === undefined || bracket === undefined) throw new Error('足回りの部品がない');
    const figure = familyFigurePart(family, stop, {});
    expect(figure.rows.filter((row) => row.key === 'height' || row.key === 'heightMin')
      .map((row) => [row.key, t(row.label), row.value, row.unit]))
      .toEqual([['height', '高さ', 97.5, 'mm'], ['heightMin', '高さ（最小）', 82.5, 'mm']]);
    expect(renderToStaticMarkup(<DimensionFigure part={figure} />))
      .toContain('<th scope="row">高さ（最小）</th><td class="pcad-dimension-figure__number" title="82.5">82.5</td><td>mm</td>');
    expect(familyFigurePart(family, bracket, {}).rows.some((row) => row.key === 'heightMin')).toBe(false);
  });

  it('閉じた塊と見出し(説明つき)で始まり、中に線図(幅と高さの名前)と寸法の表を持つ', () => {
    const part = boltPart();
    const html = renderToStaticMarkup(<DimensionFigure part={part} />);
    expect(html).toMatch(/^<details class="pcad-popover__hint pcad-dimension-figure">/u);
    expect(html).toContain(`<summary title="${t('catalog.dimensionFigure.guide')}">${t('catalog.dimensionFigure.title')}</summary>`);
    const outline = cachedPartOutline(part.key, part.build);
    expect(outline).not.toBeNull();
    if (outline === null) return;
    const label = t('catalog.dimensionFigure.label').replace('{width}', displayNumber(outline.widthLine.valueMm).text)
      .replace('{height}', displayNumber(outline.heightLine.valueMm).text);
    expect(html).toContain(`role="img"`);
    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain(`<caption>${t('catalog.dimensionFigure.tableCaption')}</caption>`);
    expect(html).toContain(`<th scope="row">${t('catalog.dimension.acrossFlats')}</th>`);
    expect(html).not.toContain(t('catalog.dimensionFigure.noFigure'));
  });

  it('線図の無い部品(深溝玉軸受)は知らせと表だけ', () => {
    const html = renderToStaticMarkup(<DimensionFigure part={bearingPart()} />);
    expect(html).not.toContain('role="img"');
    expect(html).toContain(t('catalog.dimensionFigure.noFigure'));
    expect(html).toContain(`<th scope="row">${t('catalog.dimension.innerDiameter')}</th>`);
  });

  it('長さが空の皿リベットは、既定の長さの線図と表を出す', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['cold-countersunk-rivet-75']);
    const family = PRODUCT_CATALOG_REGISTRY.loaded('cold-countersunk-rivet-75');
    const row = family?.rows[0];
    if (family === undefined || row === undefined) throw new Error('75度の皿リベットがありません');
    // 長さの欄が空だと作れないので、既定の長さ(族の 20。coldCountersunkRivet.ts:60)の形で描く(dimensionTable.ts:265 の build)。
    const empty = familyFigurePart(family, row, { length: '' });
    const html = renderToStaticMarkup(<DimensionFigure part={empty} />);
    expect(html).toContain('role="img"');
    expect(html).not.toContain(t('catalog.dimensionFigure.noFigure'));
    expect(html).toContain('<td>°</td>');
    // 線図の高さは軸の上の端(partOutline.ts:81・:269)。軸の起点は頭の高さを 12 桁に丸めた座標(partPrimitives.ts:48、
    // createSketchDocument.ts:140)、軸の長さは全長 − 頭の高さ(coldCountersunkRivet.ts:51)。
    const shankTop = (total: number): number => expressionValueFromNumber(row.dims.height).value + (total - row.dims.height);
    expect(cachedPartOutline(empty.key, empty.build)?.heightLine.valueMm).toBe(shankTop(20));
    // 打った値は族の既定の 20 と違う値にする(打った値で作れずに既定へ戻った時に通らないように)。
    const selected = familyFigurePart(family, row, { length: '10 + 5' });
    const outline = cachedPartOutline(selected.key, selected.build);
    if (outline === null) throw new Error('入力済みリベットの線図がありません');
    expect(outline.widthLine.valueMm).toBe(row.dims.headDiameter);
    expect(outline.heightLine.valueMm).toBe(shankTop(15));
    expect(selected.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'countersinkAngle', value: 75, unit: '°' }),
      expect.objectContaining({ key: 'length', value: 15, unit: 'mm', source: 'option' }),
    ]));
  });

  it('表も線図も印も無い部品と、部品が無い時は何も出さない。印だけの部品は印を出す', () => {
    const empty: DimensionFigurePart = { key: 'test:empty', build: () => null, rows: [], marks: [] };
    expect(renderToStaticMarkup(<DimensionFigure part={empty} />)).toBe('');
    expect(renderToStaticMarkup(<DimensionFigure part={null} />)).toBe('');
    const marked: DimensionFigurePart = { ...empty, key: 'test:marked', marks: [{ kind: 'unverified', parts: ['理由'] }] };
    expect(renderToStaticMarkup(<DimensionFigure part={marked} />))
      .toContain(t('catalog.dimensionFigure.unverified').replace('{parts}', '理由'));
  });

  it('開いた・閉じたを覚える(窓を開き直しても、ほかの部品の塊も同じ)', () => {
    toggle(boltPart(), true);
    expect(renderToStaticMarkup(<DimensionFigure part={bearingPart()} />)).toMatch(/^<details class="[^"]*" open="">/u);
    toggle(boltPart(), false);
    expect(renderToStaticMarkup(<DimensionFigure part={boltPart()} />)).not.toContain('open=""');
  });
});
