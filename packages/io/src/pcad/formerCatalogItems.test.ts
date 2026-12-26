/**
 * 前の行の鍵・選択値・呼びで保存したデッキと片開先平鋼・鋼板の組立を開くと今の値になり、書き直すと今の値だけの同じ文になる。
 * 前の字は製品の表(model の formerCatalogItems.ts)だけに置くので、ここでは文字の番号から作る(前のファイルの写しを作るためだけに使う)。
 */
import { strToU8, unzipSync, zipSync } from 'fflate';
import {
  addComponent, buildBom, buildStandardPartFromSource, createAssemblyDocument, createComponentFor, partKeyOf, PRODUCT_CATALOG_REGISTRY,
  resolveAssembly, type AssemblyDocument, type ComponentSource,
} from '@pointercad/model';
import { withBeamAnalysisInputs } from '@pointercad/model/beam-analysis';
import { savedBoltFixture } from '@pointercad/model/testing/analysis-fixtures';
import { beforeAll, describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { canonicalSteelPartKey } from './codecs/componentSource.js';
import { readPcadaFile, writePcadaFile } from './pcadFile.js';

type StandardSource = Extract<ComponentSource, { kind: 'standardPart' }>;

const SAVE_OPTIONS = { savedAt: '2026-12-22T00:00:00.000Z' };
const DECK = String.fromCharCode(81, 76, 68, 80);
const BEVEL_HEAD = String.fromCharCode(107, 98, 54);
const PICKLED = String.fromCharCode(83, 80, 72, 67, 45, 80);
const FAMILIES = ['x14-deck-sections', 'steel-stock-single-bevel-bars', 'steel-rectangular-plate-stock'];

const DECK_SIZE = 'デッキプレート 山高50・働き幅600 / 1.2×600×50 / メッキ';
const DECK_NAME = `${DECK_SIZE} 長さ500*2`;
const BEVEL_SIZE = '片開先平鋼 / 9×25';
const BEVEL_NAME = `${BEVEL_SIZE} / SS400 / 長さ 12*5 mm`;
const PLATE_SIZE = '酸洗鋼板 SPHC / 酸洗 / 1.6×914×1829 mm';

/** 今の字 → 前の字。長い字から先に替える(名前の中の呼びと選択値を、1 つずつ替えるため)。 */
const FORMER_TEXT: readonly (readonly [string, string])[] = [
  [DECK_NAME, `${DECK} / 1.2×600×50 / メッキ ${DECK} 600x50 長さ500*2`],
  [DECK_SIZE, `${DECK} / 1.2×600×50 / メッキ`],
  ['"山高50・働き幅600"', `"${DECK} 600x50"`],
  ['deck-50x600-メッキ', `deck-${DECK}-メッキ`],
  ['single-bevel-SS400-9x25', `${BEVEL_HEAD}-SS400-9x25`],
  ['酸洗鋼板 SPHC / ', `酸洗鋼板 ${PICKLED} / `],
];

function formerText(text: string): string {
  return FORMER_TEXT.reduce((result, [current, former]) => result.split(current).join(former), text);
}

function sourceOf(family: string, item: string, size: string, values: Readonly<Record<string, string>>): StandardSource {
  const loaded = PRODUCT_CATALOG_REGISTRY.loaded(family);
  if (loaded === undefined) throw new Error(`family not loaded: ${family}`);
  return { kind: 'standardPart', catalog: 'catalogItem', size, options: { family, item, ...values },
    catalogRevision: loaded.catalogRevision, generatorRevision: loaded.generatorRevision };
}

const deckSource = () => sourceOf('x14-deck-sections', 'deck-50x600-メッキ', DECK_SIZE,
  { length: '500*2', profileSelection: '山高50・働き幅600' });

/** 製品の画面から置いた時と同じ名前の 3 部品と、利用者が名前を付けたデッキ 1 つ。 */
function currentDocument(): AssemblyDocument {
  let document = createAssemblyDocument('前の呼びの鋼材');
  for (const [source, partName] of [
    [deckSource(), DECK_NAME],
    [sourceOf('steel-stock-single-bevel-bars', 'single-bevel-SS400-9x25', BEVEL_SIZE, { length: '12*5', bevelRun: '4', bevelLand: '3' }), BEVEL_NAME],
    [sourceOf('steel-rectangular-plate-stock', 'sheet-cba4b6c658d35a13cd', PLATE_SIZE, {}), PLATE_SIZE],
  ] as const) document = addComponent(document, createComponentFor(document, source, { partName }));
  return addComponent(document, createComponentFor(document, deckSource(), { name: '床の下地' }));
}

describe('前の行の鍵・選択値・呼びで保存した鋼材の組立', () => {
  beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure(FAMILIES); });

  it('JSON を開くと今の値の文書と同じになり、組めて、書き直すと今の値だけの同じ文になる', () => {
    const document = currentDocument();
    const currentText = writeAssemblyDocument(document, SAVE_OPTIONS);
    const legacyText = formerText(currentText);
    for (const [current, former] of FORMER_TEXT) {
      expect(currentText, current).toContain(current);
      expect(legacyText, former).toContain(former);
      expect(legacyText, current).not.toContain(current);
    }
    const read = readAssemblyDocument(legacyText);
    if (!read.ok) throw new Error('read refused');
    expect(read.document).toEqual(document);
    const resolved = resolveAssembly(read.document, { standardPart: buildStandardPartFromSource });
    expect(resolved.errors).toEqual([]);
    expect(writeAssemblyDocument(read.document, SAVE_OPTIONS)).toBe(currentText);
  });

  it('組立のファイル(ZIP)の中の文書が前の値でも、開くと今の値の文書と同じになり、書き直すと同じバイトになる', async () => {
    const document = currentDocument();
    const bytes = await writePcadaFile(document, SAVE_OPTIONS);
    const entries = unzipSync(bytes);
    const texts = Object.entries(entries).map(([name, data]) => [name, new TextDecoder().decode(data)] as const)
      .filter(([, text]) => text.includes(DECK_SIZE));
    expect(texts).toHaveLength(1);
    const legacy = zipSync({ ...entries, ...Object.fromEntries(texts.map(([name, text]) => [name, strToU8(formerText(text))])) });
    expect(legacy).not.toEqual(zipSync(entries));
    const read = await readPcadaFile(legacy);
    if (!read.ok) throw new Error('read refused');
    expect(read.document).toEqual(document);
    expect(await writePcadaFile(read.document, SAVE_OPTIONS)).toEqual(bytes);
  });

  it('前の値の部品をメモリーに持つ文書も、書く時は今の値だけになる', () => {
    const document = currentDocument();
    const former = { ...document, components: JSON.parse(formerText(JSON.stringify(document.components))) as AssemblyDocument['components'] };
    expect(former).not.toEqual(document);
    expect(writeAssemblyDocument(former, SAVE_OPTIONS)).toBe(writeAssemblyDocument(document, SAVE_OPTIONS));
  });

  it('開いた前の部品と、新しく置いた同じ部品は、部品表で今の名前の 1 行になる', () => {
    const read = readAssemblyDocument(formerText(writeAssemblyDocument(currentDocument(), SAVE_OPTIONS)));
    if (!read.ok) throw new Error('read refused');
    const document = addComponent(read.document, createComponentFor(read.document, deckSource(), { partName: DECK_NAME }));
    const rows = buildBom(document, { partKeys: new Map(), bodies: new Map() });
    expect(rows.map(({ name, quantity }) => ({ name, quantity }))).toEqual([
      { name: DECK_NAME, quantity: 3 }, { name: BEVEL_NAME, quantity: 1 }, { name: PLATE_SIZE, quantity: 1 },
    ]);
  });

  it('梁の解析の入力が持つ前の部品の鍵は、開くと部品の今の鍵になり、書き直すと今の鍵だけになる', () => {
    const fixture = savedBoltFixture();
    const currentKey = partKeyOf(deckSource());
    const formerKey = partKeyOf(JSON.parse(formerText(JSON.stringify(deckSource()))) as StandardSource);
    expect(formerKey).not.toBe(currentKey);
    expect(canonicalSteelPartKey(formerKey)).toBe(currentKey);
    expect(canonicalSteelPartKey(currentKey)).toBe(currentKey);
    const document = withBeamAnalysisInputs(fixture.document, { schema: 'pointercad-beam-inputs/1',
      analyses: [{ kind: 'native-bolt-preload', definition: fixture.saved }] });
    const flatKeys = [...new Set(document.components.map(({ source }) => partKeyOf(source)).filter((key) => key.startsWith('flatBar@')))];
    expect(flatKeys.length).toBeGreaterThan(0);
    const text = writeAssemblyDocument(document, SAVE_OPTIONS);
    const withKey = (key: string) => flatKeys.reduce((result, flat) => result.split(JSON.stringify(flat)).join(JSON.stringify(key)), text);
    expect(withKey(formerKey)).toContain(JSON.stringify(formerKey));
    const read = readAssemblyDocument(withKey(formerKey));
    if (!read.ok) throw new Error('read refused');
    expect(writeAssemblyDocument(read.document, SAVE_OPTIONS)).toBe(withKey(currentKey));
  });

  it('円周の溶接のビードが持つ前の親の鍵は、開くと今の値の鍵になる', () => {
    const keyOf = ({ size, options, catalogRevision, generatorRevision }: StandardSource) => `standard:catalogItem:${size}:${catalogRevision}:`
      + `${generatorRevision}:${JSON.stringify(Object.keys(options).sort().map((name) => [name, options[name]]))}`;
    const bead = (sourceKey: string): StandardSource => ({ kind: 'standardPart', catalog: 'filletWeld', size: '3x4',
      options: { weldCircular: JSON.stringify({ parents: [{ sourceKey }, { sourceKey: 'part:p@4' }] }) },
      catalogRevision: 'weld-1', generatorRevision: 'fillet-weld-5' });
    const currentKey = keyOf(deckSource());
    const formerKey = keyOf(JSON.parse(formerText(JSON.stringify(deckSource()))) as StandardSource);
    expect(formerKey).not.toBe(currentKey);
    expect(canonicalSteelPartKey(partKeyOf(bead(formerKey)))).toBe(partKeyOf(bead(currentKey)));
    // 形の決まらない鍵は、同じ文字列のまま返す。
    for (const key of [formerKey.slice(0, -1), 'standard:catalogItem:', `standard:catalogItem:${DECK}:[["family","x14-deck-sections"]]`]) {
      expect(canonicalSteelPartKey(partKeyOf(bead(key))), key).toBe(partKeyOf(bead(key)));
    }
  });
});
