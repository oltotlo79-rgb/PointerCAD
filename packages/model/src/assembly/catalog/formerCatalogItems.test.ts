/**
 * 呼びを一般の言い方に直した鋼材の族(デッキ・片開先平鋼・鋼板)の、前の行の鍵・選択値・呼びの読み替え。
 * 前の字は製品の表(formerCatalogItems.ts)だけに置くので、ここでは文字の番号から作る(前の保存の写しを作るためだけに使う)。
 * 今の値の期待は、製品の表を読まずに字で書く。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { buildBom } from '../bom.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import type { StandardPartSource } from '../resolveAssembly.js';
import { currentCatalogItemKey, currentCatalogItemName, currentCatalogItemSource } from './formerCatalogItems.js';
import { PRODUCT_CATALOG_REGISTRY } from './registry.js';
import { buildCatalogItemPart, catalogItemRejection, catalogItemRow, catalogItemSourceFromOptions } from './source.js';

const DECK = 'x14-deck-sections';
const BEVEL = 'steel-stock-single-bevel-bars';
const PLATE = 'steel-rectangular-plate-stock';
const DECK_25 = String.fromCharCode(75, 80);
const DECK_50_614 = String.fromCharCode(86, 68, 80);
const DECK_50_600 = String.fromCharCode(81, 76, 68, 80);
const BEVEL_HEAD = String.fromCharCode(107, 98, 54);
const PICKLED = String.fromCharCode(83, 80, 72, 67, 45, 80);
const ZERO_SPANGLE = String.fromCharCode(12476, 12525, 12473, 12497, 12531);
const HIGH_TENSILE = String.fromCharCode(53, 52, 48);

interface SavedPart {
  readonly item: string;
  readonly size: string;
  readonly values: Readonly<Record<string, string>>;
  readonly name: string;
}
interface FormerCase { readonly family: string; readonly former: SavedPart; readonly current: SavedPart }

function deckCase(former: string, formerVariant: string, profile: string, variant: string, callout: string, finish: string): FormerCase {
  const formerSize = `${former} / ${callout} / ${finish}`;
  const size = `デッキプレート ${variant} / ${callout} / ${finish}`;
  return { family: DECK,
    former: { item: `deck-${former}-${finish}`, size: formerSize, values: { length: '500*2', profileSelection: formerVariant },
      name: `${formerSize} ${formerVariant} 長さ500*2` },
    current: { item: `deck-${profile}-${finish}`, size, values: { length: '500*2', profileSelection: variant }, name: `${size} 長さ500*2` } };
}

function plateCase(item: string, formerSize: string, size: string): FormerCase {
  return { family: PLATE, former: { item, size: formerSize, values: {}, name: formerSize }, current: { item, size, values: {}, name: size } };
}

const BEVEL_VALUES = { length: '12*5', bevelRun: '4', bevelLand: '3' };
const CASES: readonly FormerCase[] = [
  ...['黒', 'カラー', 'メッキ'].map((finish) =>
    deckCase(DECK_25, `${DECK_25} 650x25`, '25x650', '山高25・働き幅650', '1.2×650×25', finish)),
  ...['カラー', 'メッキ'].map((finish) =>
    deckCase(DECK_50_614, `${DECK_50_614} 614x50`, '50x614', '山高50・働き幅614', '1.2×614×50', finish)),
  ...['カラー', 'メッキ'].map((finish) =>
    deckCase(DECK_50_600, `${DECK_50_600} 600x50`, '50x600', '山高50・働き幅600', '1.2×600×50', finish)),
  ...['SS400', 'SN490B'].map((grade): FormerCase => {
    const size = '片開先平鋼 / 9×25';
    const name = `${size} / ${grade} / 長さ 12*5 mm`;
    return { family: BEVEL, former: { item: `${BEVEL_HEAD}-${grade}-9x25`, size, values: BEVEL_VALUES, name },
      current: { item: `single-bevel-${grade}-9x25`, size, values: BEVEL_VALUES, name } };
  }),
  plateCase('sheet-cba4b6c658d35a13cd', `酸洗鋼板 ${PICKLED} / 酸洗 / 1.6×914×1829 mm`, '酸洗鋼板 SPHC / 酸洗 / 1.6×914×1829 mm'),
  plateCase('sheet-8f094daf8bfbad44cd', `亜鉛めっき鋼板 / ${ZERO_SPANGLE} Z27 / 0.8×1219×2438 mm`,
    '亜鉛めっき鋼板 / ゼロスパングル Z27 / 0.8×1219×2438 mm'),
  plateCase('sheet-9dbba94dc029b9984e', `高張力鋼板 ${HIGH_TENSILE} / 3.2×1219×2438 mm`,
    '高張力鋼板 引張強さ540級（鋼種未公表） / 3.2×1219×2438 mm'),
];

function sourceOf(family: string, part: SavedPart): StandardPartSource {
  const loaded = PRODUCT_CATALOG_REGISTRY.loaded(family);
  if (loaded === undefined) throw new Error(`family not loaded: ${family}`);
  return { kind: 'standardPart', catalog: 'catalogItem', size: part.size, options: { family, item: part.item, ...part.values },
    catalogRevision: loaded.catalogRevision, generatorRevision: loaded.generatorRevision };
}

describe('前の行の鍵・選択値・呼びで保存した鋼材', () => {
  beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure([DECK, BEVEL, PLATE]); });

  it.each(CASES)('$current.item は前の値の保存から、今の値の同じ保存の形・同じ行・同じ形になる', ({ family, former, current }) => {
    const saved = sourceOf(family, former);
    const now = sourceOf(family, current);
    expect(saved).not.toEqual(now);
    expect(currentCatalogItemSource(saved)).toEqual(now);
    expect(currentCatalogItemKey(family, former.item)).toBe(current.item);
    expect(catalogItemRejection(now)).toBeNull();
    expect(catalogItemRejection(saved)).toBeNull();
    expect(catalogItemRow(saved)?.key).toBe(current.item);
    expect(catalogItemRow(saved)).toBe(catalogItemRow(now));
    expect(catalogItemSourceFromOptions(former.size, saved.options)).toEqual(now);
    expect(buildCatalogItemPart(now)?.name).toBe(current.name);
    expect(buildCatalogItemPart(saved)).toEqual(buildCatalogItemPart(now));
  });

  it.each(CASES)('$current.item の前の値の部品と今の値の部品は、部品表で今の名前の 1 行になる', ({ family, former, current }) => {
    let document = createAssemblyDocument('前と今の鋼材');
    for (const part of [former, current]) {
      document = addComponent(document, createComponentFor(document, sourceOf(family, part), { partName: part.name }));
    }
    const rows = buildBom(document, { partKeys: new Map(), bodies: new Map() });
    expect(rows.map(({ name, quantity }) => ({ name, quantity }))).toEqual([{ name: current.name, quantity: 2 }]);
  });

  it('今の値の部品は同じ物をそのまま返し、部品の名前も、利用者が付けた名前も変えない', () => {
    for (const { family, former, current } of CASES) {
      const now = sourceOf(family, current);
      expect(currentCatalogItemSource(now), current.item).toBe(now);
      expect(currentCatalogItemName(`${current.name}:1`, now), current.item).toBe(`${current.name}:1`);
      expect(currentCatalogItemName(`${former.name}:1`, now), current.item).toBe(`${current.name}:1`);
      expect(currentCatalogItemName('床の下地', sourceOf(family, former)), current.item).toBe('床の下地');
    }
  });

  it('行の鍵は 3 つの族の中で、デッキと鋼板の呼びも族の中で、1 つも重ならない(片開先平鋼の 2 行は鋼種だけが違う)', () => {
    for (const id of [DECK, BEVEL, PLATE]) {
      const rows = PRODUCT_CATALOG_REGISTRY.loaded(id)?.rows ?? [];
      expect(rows.length, id).toBeGreaterThan(0);
      expect(new Set(rows.map(({ key }) => key)).size, id).toBe(rows.length);
      if (id !== BEVEL) expect(new Set(rows.map(({ size }) => size)).size, id).toBe(rows.length);
    }
  });
});
