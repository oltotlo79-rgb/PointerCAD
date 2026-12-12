/**
 * P-04: 規格部品の窓から旧来の分類(六角ボルト・六角穴付きボルト・なべ小ねじ・平座金・ばね座金)を外しても、v1.0.4 で保存した
 * 旧来の部品は今までどおり開ける事。部品は v1.0.4 の窓と同じ道(`commitStandardPartChoice` の出どころと名前を
 * `createComponentFor` の partName へ)で作り、附属書 JA と細目の旧来だけの組も含める。下の 6 つの組は長さを 30 にしてあり、
 * どれも io の catalogItemPersistence.test.ts の凍結の表(旧来の全行の出どころの SHA-256。2026-11-14 の main で作成)の鍵
 * (例 hexBolt|M10|annexJA/fine/30)に在るので、書いた出どころのバイトが v1.0.4 と同じ事はその表が見張る。
 * この検査は窓の分類の並びを読まない。
 */
import {
  addComponent, buildStandardPartFromSource, createAssemblyDocument, createComponentFor, type AssemblyDocument,
  type FastenerDimensionSeries, type StandardPartSource, type ThreadSeries,
} from '@pointercad/model';
import { readAssemblyDocument, readPcadaFile, writeAssemblyDocument, writePcadaFile } from '@pointercad/io';
import { describe, expect, it } from 'vitest';

import { commitStandardPartChoice, STANDARD_PART_CATEGORIES, standardPartChoices, type StandardPartCategory } from './standardPartPicker.js';

const SAVE_OPTIONS = { savedAt: '2026-12-01T00:00:00.000Z' };

interface LegacyCase {
  readonly category: StandardPartCategory;
  readonly size: string;
  readonly length: string;
  readonly dimensionSeries: FastenerDimensionSeries;
  readonly threadSeries: ThreadSeries;
  /** 開いた部品の形の名前(model の buildStandardPart.ts:202・275・326・227・243 の名前の付け方から手で書いた物)。 */
  readonly name: string;
}

/** v1.0.4 の窓で選べた組。長さを持たない座金は長さを空にする(窓も長さを読まない)。 */
const CASES: readonly LegacyCase[] = [
  { category: 'hexBolt', size: 'M10', length: '30', dimensionSeries: 'annexJA', threadSeries: 'fine', name: '六角ボルト M10×30' },
  { category: 'hexBolt', size: 'M8', length: '30', dimensionSeries: 'main', threadSeries: 'coarse', name: '六角ボルト M8×30' },
  { category: 'socketHeadCapScrew', size: 'M8', length: '30', dimensionSeries: 'main', threadSeries: 'fine', name: '六角穴付きボルト M8×30' },
  { category: 'panHeadScrew', size: 'M5', length: '30', dimensionSeries: 'main', threadSeries: 'coarse', name: '十字穴付きなべ小ねじ M5×30' },
  { category: 'plainWasher', size: 'M8', length: '', dimensionSeries: 'main', threadSeries: 'coarse', name: '平座金 M8' },
  { category: 'springWasher', size: 'M8', length: '', dimensionSeries: 'main', threadSeries: 'coarse', name: 'ばね座金 M8' },
];

/** 窓が置く時と同じ道で作った出どころと部品の名前(窓の placePickedPart は commit の名前を partName に渡す)。 */
function legacyPick(item: LegacyCase): { readonly source: StandardPartSource; readonly name: string } {
  const choice = standardPartChoices(item.category, item.dimensionSeries).find((candidate) => candidate.size === item.size);
  if (choice === undefined) throw new Error(`${item.category} の ${item.size} の行が無い`);
  const committed = commitStandardPartChoice(item.category, choice.key, item.length, item.dimensionSeries, item.threadSeries);
  if (!committed.ok) throw new Error(`${item.category} の ${item.size} を置けない: ${committed.reason}`);
  return { source: committed.value.source, name: committed.value.name };
}

function legacyAssembly(): { readonly document: AssemblyDocument; readonly sources: readonly StandardPartSource[] } {
  const picks = CASES.map((item) => legacyPick(item));
  let document = createAssemblyDocument('旧来の規格部品');
  for (const pick of picks) document = addComponent(document, createComponentFor(document, pick.source, { partName: pick.name }));
  return { document, sources: picks.map((pick) => pick.source) };
}

/** 開いた文書の部品が、置いた時と同じ出どころで、旧来の分類のまま形を作れる事。 */
function expectLegacyParts(reopened: AssemblyDocument, sources: readonly StandardPartSource[]): void {
  expect(reopened.components.map((component) => component.source)).toEqual(sources);
  reopened.components.forEach((component, index) => {
    const source = component.source;
    if (source.kind !== 'standardPart') throw new Error('旧来の規格部品ではない');
    expect(STANDARD_PART_CATEGORIES).toContain(source.catalog);
    expect(buildStandardPartFromSource(source)?.name, source.catalog).toBe(CASES[index]?.name);
  });
}

describe('v1.0.4 で保存した旧来の規格部品を開き直す', () => {
  it('附属書 JA・細目を含む 5 分類の部品は、置いた時の指定のまま JSON で開き直せ、書き直すと同じ文字になる', () => {
    const { document, sources } = legacyAssembly();
    expect(sources.map((source) => [source.catalog, source.options.dimensionSeries, source.options.threadSeries])).toEqual([
      ['hexBolt', 'annexJA', 'fine'], ['hexBolt', 'main', 'coarse'], ['socketHeadCapScrew', undefined, 'fine'],
      ['panHeadScrew', undefined, 'coarse'], ['plainWasher', undefined, undefined], ['springWasher', undefined, undefined],
    ]);
    const text = writeAssemblyDocument(document, SAVE_OPTIONS);
    const read = readAssemblyDocument(text);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    expect(read.document).toEqual(document);
    expectLegacyParts(read.document, sources);
    expect(writeAssemblyDocument(read.document, SAVE_OPTIONS)).toBe(text);
  });

  it('同じ部品は ZIP の形(.pcada)でも開き直せ、書き直すと同じバイトになる', async () => {
    const { document, sources } = legacyAssembly();
    const bytes = await writePcadaFile(document, SAVE_OPTIONS);
    const read = await readPcadaFile(bytes);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    expect(read.document).toEqual(document);
    expectLegacyParts(read.document, sources);
    expect(await writePcadaFile(read.document, SAVE_OPTIONS)).toEqual(bytes);
  });
});
