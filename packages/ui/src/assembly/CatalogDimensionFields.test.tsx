/**
 * 選ぶ窓の寸法の欄(P-01)の描き方。状態を持たない部品なので、実際の族の宣言と絞りの結果を渡して静的に描き、
 * 欄の名前・説明・選択肢と、絞った時の数・0 件の時の理由(どの欄で 0 件か・この種類の値の範囲)の文を見る。
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { PRODUCT_CATALOG_REGISTRY } from '@pointercad/model';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { listedRows } from './catalogFamilyChoices.js';
import { CatalogDimensionFields } from './CatalogDimensionFields.js';
import { filterRowsByDimensions, type DimensionDraft } from './catalogRowFilter.js';

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(['angular-contact-ball-bearing', 'o-ring-p', 'cam-follower-stud-metric', 'flange-nut', 'parallel-pin']);
});

/** 族の宣言と欄の値で描いた文字(HTML)。 */
function draw(id: string, drafts: Readonly<Record<string, DimensionDraft>>): string {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
  if (family?.filterFields === undefined) throw new Error(`${id} に寸法の欄の宣言が無い`);
  const rows = listedRows(family);
  return renderToStaticMarkup(<CatalogDimensionFields fields={family.filterFields} rows={rows} drafts={drafts}
    result={filterRowsByDimensions(rows, family.filterFields, drafts)} onChange={vi.fn()} />);
}

const named = (key: Parameters<typeof t>[0], field: Parameters<typeof t>[0]): string => t(key).replace('{field}', t(field));

describe('寸法の欄', () => {
  it('範囲の欄は名前ごとに最小・最大の 2 つの欄と単位を出し、何も入れていない時は数の文を出さない', () => {
    const html = draw('angular-contact-ball-bearing', {});
    for (const field of ['catalog.dimension.innerDiameter', 'catalog.dimension.outerDiameter', 'catalog.dimension.width'] as const) {
      expect(html).toContain(`aria-label="${named('catalog.filter.min', field)}"`);
      expect(html).toContain(`aria-label="${named('catalog.filter.max', field)}"`);
    }
    expect(html.match(/<input /gu)).toHaveLength(6);
    expect(html.match(/title="([^"]*)"/gu)).toEqual(Array<string>(6).fill(`title="${t('catalog.filter.rangeGuide')}"`));
    expect(html.match(/>mm</gu)).toHaveLength(3);
    expect(html).not.toContain('role="status"');
  });

  it('絞っている時は「当てはまる呼び 残り / 寸法で絞る前」を出す', () => {
    const html = draw('angular-contact-ball-bearing', { boreDiameter: { min: '20', max: '20' } });
    expect(html).toContain(t('catalog.filter.count').replace('{count}', '9').replace('{total}', '183'));
    expect(html).toContain('value="20"');
  });

  it('0 件の時は、どの欄で 0 件になったかと理由を出す(行の範囲の外は、この種類の値の範囲)', () => {
    const combination = draw('angular-contact-ball-bearing', { boreDiameter: { min: '20', max: '20' },
      outsideDiameter: { min: '50', max: '60' }, width: { min: '', max: '10' } });
    expect(combination).toContain(named('catalog.filter.empty.combination', 'catalog.dimension.width'));
    expect(draw('angular-contact-ball-bearing', { boreDiameter: { min: '30', max: '20' } }))
      .toContain(named('catalog.filter.empty.inverted', 'catalog.dimension.innerDiameter'));
    expect(draw('angular-contact-ball-bearing', { outsideDiameter: { min: '500', max: '' } }))
      .toContain(named('catalog.filter.empty.noMatch', 'catalog.dimension.outerDiameter')
        .replace('{min}', '26').replace('{max}', '215').replace('{unit}', 'mm'));
  });

  it('読めない文字の欄は誤りの印を付け、絞りに使っていない旨を出す', () => {
    const html = draw('angular-contact-ball-bearing', { width: { min: '1+', max: '' } });
    expect(html).toContain('pcad-field pcad-field--error');
    expect(html.match(/aria-invalid="true"/gu)).toHaveLength(2);
    expect(html).toContain(t('catalog.filter.unreadable'));
  });

  it('一致の欄は「指定なし」と表にある値の選択肢で、選んだ値を欄に出す', () => {
    const html = draw('o-ring-p', { crossSection: { min: '3.5', max: '3.5' } });
    expect(html).toContain(`aria-label="${t('catalog.dimension.crossSection')}"`);
    expect(html).toContain(`title="${t('catalog.filter.exactGuide')}"`);
    const choices = [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/gu)].map((match) => [match[1], match[2]]);
    expect(choices).toEqual([['', t('catalog.filter.any')], ['1.9', '1.9'], ['2.4', '2.4'], ['3.5', '3.5'], ['5.7', '5.7'], ['8.4', '8.4']]);
    expect(html).toContain('<option value="3.5" selected="">3.5</option>');
    expect(html).toContain(t('catalog.filter.count').replace('{count}', '28').replace('{total}', '122'));
  });

  it('同じ窓の寸法の表が同じ鍵を別の名前で出す欄は、共通の名前に表の名前を補う(同じ語は 2 度出さない)', () => {
    const withTable = (field: Parameters<typeof t>[0], table: Parameters<typeof t>[0]): string =>
      t('catalog.filter.fieldWithTable').replace('{field}', t(field)).replace('{table}', t(table));
    const minOf = (label: string): string => `aria-label="${t('catalog.filter.min').replace('{field}', label)}"`;
    // camFollower.ts:85 の呼び径は表ではスタッドの径、:87 の長さは表では全長。:84 の外径は表と同じ名前、:86 の幅(ringWidth)は表に無い鍵。
    const cam = draw('cam-follower-stud-metric', {});
    expect(cam).toContain(`aria-label="${withTable('catalog.dimension.nominalDiameter', 'catalog.dimension.studDiameter')}"`);
    expect(cam).toContain(minOf(withTable('catalog.dimension.length', 'catalog.dimension.overallLength')));
    expect(cam).toContain(minOf(t('catalog.dimension.outerDiameter')));
    expect(cam).toContain(minOf(t('catalog.dimension.width')));
    // flangeNut.ts:66 の高さは、表の名前(高さ（最大）)が共通の名前で始まるので表の名前だけ。0 件の理由の文も同じ名前。
    expect(draw('flange-nut', {})).toContain(minOf(t('catalog.dimension.heightMax')));
    expect(draw('flange-nut', { heightMax: { min: '9', max: '1' } }))
      .toContain(t('catalog.filter.empty.inverted').replace('{field}', t('catalog.dimension.heightMax')));
    // parallelPin.ts:79 の呼び径は、共通の名前が表の名前(径)で終わるので共通の名前だけ。
    expect(draw('parallel-pin', {})).toContain(`aria-label="${t('catalog.dimension.nominalDiameter')}"`);
  });
});
