/**
 * 規格品の窓の 1 段目「絵で選ぶ」の札(X-03): 札の並びが窓の分類の欄・鋼材の断面の欄・族の 3 分類と同じ物であり、名前が重ならない事。
 * すべての札が絵を持ち、絵は札の枠に収まる事。札を押した時の飛び先(分類・鋼材の断面の最初の呼び・そのまま欄へ)。
 */
import { describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { ALUMINUM_FRAME_PICKER_CATEGORY, MECHANICAL_PICKER_CATEGORY, PIPING_PICKER_CATEGORY } from './catalogFamilyChoices.js';
import { FAMILY_PICKER_CATEGORIES } from './catalogSearch.js';
import {
  isCurrentTile, PART_TILE_GROUPS, PART_TILES, partTileFigure, TILE_FIGURE, tileAction, type PartTile, type PickerSelection,
} from './partGalleryTiles.js';
import { STANDARD_PART_CATEGORIES, STEEL_SECTION_ENTRIES, structuralPartChoices } from './standardPartPicker.js';

const tile = (key: string): PartTile => {
  const found = PART_TILES.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`札 ${key} がありません。`);
  return found;
};
const selection = (overrides: Partial<PickerSelection> = {}): PickerSelection =>
  ({ category: 'hexBolt', steelMaterial: 'SS400', steelShape: 'flatBar', ...overrides });

/** path の数(M・L・A の後の座標)を全部読む。 */
function coordinates(path: string): number[] {
  const tokens = path.split(' ');
  return tokens.flatMap((token, index) => {
    if (token === 'M' || token === 'L') return [Number(tokens[index + 1]), Number(tokens[index + 2])];
    return token === 'A' ? [Number(tokens[index + 6]), Number(tokens[index + 7])] : [];
  });
}

describe('札の並び', () => {
  it('締結部品・軸受 7 分類 → 鋼材の断面の欄の行 → 族の 3 分類の順で、どれも元の一覧と同じ並び', () => {
    expect(PART_TILES.filter((item) => item.group === 'fastener').map((item) => item.key))
      .toEqual(STANDARD_PART_CATEGORIES.filter((category) => category !== 'structuralSection'));
    expect(PART_TILES.filter((item) => item.group === 'steel').map((item) => item.key))
      .toEqual(STEEL_SECTION_ENTRIES.map((entry) => `steel:${entry.value}`));
    expect(PART_TILES.filter((item) => item.group === 'catalog').map((item) => item.key)).toEqual(FAMILY_PICKER_CATEGORIES);
    // 族の並びは分類の定数(正本)から作った物で、配管 → アルミフレーム → 機械要素の 3 つ(写しと比べずに正本と比べる)。
    expect(FAMILY_PICKER_CATEGORIES).toEqual([PIPING_PICKER_CATEGORY, ALUMINUM_FRAME_PICKER_CATEGORY, MECHANICAL_PICKER_CATEGORY]);
    expect(PART_TILE_GROUPS.map((group) => group.group)).toEqual(['fastener', 'steel', 'catalog']);
  });

  it('札の鍵と名前は重ならず、名前と群の見出しは空でない', () => {
    expect(new Set(PART_TILES.map((item) => item.key)).size).toBe(PART_TILES.length);
    const labels = PART_TILES.map((item) => t(item.labelKey));
    expect(new Set(labels).size).toBe(labels.length);
    expect([...labels, ...PART_TILE_GROUPS.map((group) => t(group.labelKey))].every((label) => label.trim() !== '')).toBe(true);
  });
});

describe('札の絵(寸法の表から作る SVG)', () => {
  it('すべての札が絵を持ち、座標は全部、札の枠(幅 48・高さ 32)の中の有限の数', () => {
    for (const item of PART_TILES) {
      const paths = partTileFigure(item);
      expect(paths.length, item.key).toBeGreaterThan(0);
      const values = paths.flatMap(coordinates);
      expect(values.every((value) => Number.isFinite(value)), item.key).toBe(true);
      const xs = values.filter((_, index) => index % 2 === 0);
      const ys = values.filter((_, index) => index % 2 === 1);
      expect(Math.min(...xs), item.key).toBeGreaterThanOrEqual(-0.01);
      expect(Math.max(...xs), item.key).toBeLessThanOrEqual(TILE_FIGURE.width + 0.01);
      expect(Math.min(...ys), item.key).toBeGreaterThanOrEqual(-0.01);
      expect(Math.max(...ys), item.key).toBeLessThanOrEqual(TILE_FIGURE.height + 0.01);
    }
  });

  it('形の数: 平座金は円 2、六角ナットは六角と穴、軸受は外径・内径と玉 8、丸鋼は円 1、鋼管は円 2、山形鋼は断面の輪 1', () => {
    expect(partTileFigure(tile('plainWasher'))).toHaveLength(2);
    expect(partTileFigure(tile('hexNut'))).toHaveLength(2);
    expect(partTileFigure(tile('hexNut'))[0].split(' ').filter((token) => token === 'L')).toHaveLength(5);
    expect(partTileFigure(tile('deepGrooveBallBearing'))).toHaveLength(10);
    expect(partTileFigure(tile('steel:roundBar'))).toHaveLength(1);
    expect(partTileFigure(tile('steel:steelPipe:SGP'))).toHaveLength(2);
    expect(partTileFigure(tile('steel:equalAngle'))).toHaveLength(1);
  });

  it('同じ札は 1 回だけ作って同じ物を返す', () => {
    expect(partTileFigure(tile('hexBolt'))).toBe(partTileFigure(tile('hexBolt')));
  });
});

describe('札を押した時の飛び先', () => {
  it('今の選択の札はそのまま欄の段へ、ほかの分類の札は分類を替え、族の札は族の分類へ', () => {
    expect(isCurrentTile(tile('hexBolt'), selection())).toBe(true);
    expect(tileAction(tile('hexBolt'), selection())).toEqual({ kind: 'fields' });
    expect(tileAction(tile('hexNut'), selection())).toEqual({ kind: 'category', value: 'hexNut' });
    expect(tileAction(tile('aluminumFrame'), selection())).toEqual({ kind: 'category', value: 'aluminumFrame' });
    expect(tileAction(tile('aluminumFrame'), selection({ category: 'aluminumFrame' }))).toEqual({ kind: 'fields' });
  });

  it('鋼材の札は、今の鋼種がその断面に在れば引き継ぎ、無ければ断面の最初の鋼種の最初の呼びへ選び直す(長さは分類の決まりのまま)', () => {
    expect(tileAction(tile('steel:equalAngle'), selection())).toEqual({ kind: 'jump', target: { kind: 'steel', material: 'SS400',
      shape: 'equalAngle', choiceKey: structuralPartChoices('SS400', 'equalAngle')[0].key, lengthSource: null } });
    expect(tileAction(tile('steel:steelPipe:SGP'), selection())).toEqual({ kind: 'jump', target: { kind: 'steel', material: 'SGP',
      shape: 'steelPipe', choiceKey: structuralPartChoices('SGP', 'steelPipe')[0].key, lengthSource: null } });
  });

  it('鋼材の今の札は断面と鋼種の両方で決まり、鋼種未指定の従来の行に当たる札は無い', () => {
    const steel = selection({ category: 'structuralSection', steelMaterial: 'SS400', steelShape: 'flatBar' });
    expect(PART_TILES.filter((item) => isCurrentTile(item, steel)).map((item) => item.key)).toEqual(['steel:flatBar']);
    expect(tileAction(tile('steel:flatBar'), steel)).toEqual({ kind: 'fields' });
    const pipe = selection({ category: 'structuralSection', steelMaterial: 'STK400', steelShape: 'steelPipe' });
    expect(PART_TILES.filter((item) => isCurrentTile(item, pipe)).map((item) => item.key)).toEqual(['steel:steelPipe:STK400']);
    const legacy = selection({ category: 'structuralSection', steelMaterial: 'unspecified' });
    expect(PART_TILES.filter((item) => isCurrentTile(item, legacy))).toEqual([]);
  });
});
