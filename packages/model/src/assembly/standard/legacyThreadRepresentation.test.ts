/*
 * 旧い形式のねじの 4 種(六角ボルト・六角ナット・六角穴付きボルト・なべ小ねじ)の形の表し方の欄(X-15e)。
 * 期待は関係だけ(欄の有無・欄の並び・版が変わらない・省いた形は欄の無い元と同じ形)で、形を測った数値を持たない。
 */
import { describe, expect, it } from 'vitest';

import { syncAccessorySets } from '../accessories/accessorySync.js';
import { applyBoltAccessorySet, defaultBoltGrip, planBoltAccessories } from '../accessories/boltAccessorySet.js';
import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { hasRepresentationSource } from '../catalog/lengthOption.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import {
  componentRepresentation, keptFastenerRepresentation, representationChanges, withKeptFastenerRepresentations,
} from '../representationChange.js';
import type { StandardPartSource } from '../resolveAssembly.js';
import type { AssemblyDocument, StandardCatalogId } from '../types.js';
import { buildStandardPartFromSource, createStandardPartSource } from './buildStandardPart.js';

// 呼びと長さは各種の表に在る行(standardPartPicker.test.ts・boltAccessorySet.test.ts が使う M8 と同じ)。
const BASE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  hexBolt: { length: '30', dimensionSeries: 'annexJA', threadSeries: 'coarse' },
  hexNut: { dimensionSeries: 'annexJA', threadSeries: 'coarse' },
  socketHeadCapScrew: { length: '30', threadSeries: 'coarse' },
  panHeadScrew: { length: '30', threadSeries: 'coarse' },
};
const THREADED: readonly StandardCatalogId[] = ['hexBolt', 'hexNut', 'socketHeadCapScrew', 'panHeadScrew'];
const SIZE = 'M8';

function source(catalog: StandardCatalogId, extra: Readonly<Record<string, string>> = {}): StandardPartSource {
  return createStandardPartSource(catalog, SIZE, { ...BASE[catalog], ...extra });
}

function documentWith(parts: readonly StandardPartSource[]): AssemblyDocument {
  return parts.reduce((document, part) => addComponent(document, createComponentFor(document, part, { partName: part.catalog })),
    createAssemblyDocument('組立1'));
}

describe('旧い形式のねじの形の表し方の欄', () => {
  it.each(THREADED)('%s: 実際の形の時だけ欄を最後に書き、省いた形と指定なしは前と同じ元を作る', (catalog) => {
    const plain = source(catalog);
    expect(plain.options).toEqual(BASE[catalog]);
    expect(source(catalog, { representation: 'simplified' })).toEqual(plain);
    const modeled = source(catalog, { representation: 'modeled' });
    expect(modeled.options).toEqual({ ...BASE[catalog], representation: 'modeled' });
    expect(Object.keys(modeled.options).at(-1)).toBe('representation');
    expect([modeled.catalogRevision, modeled.generatorRevision]).toEqual([plain.catalogRevision, plain.generatorRevision]);
  });

  it.each(THREADED)('%s: 省いた形は欄の無い元と同じ部品の文書、実際の形は別の文書を作る', (catalog) => {
    const plain = buildStandardPartFromSource(source(catalog));
    const modeled = buildStandardPartFromSource(source(catalog, { representation: 'modeled' }));
    expect(plain).not.toBeNull();
    expect(modeled).not.toBeNull();
    expect(buildStandardPartFromSource(source(catalog, { representation: 'simplified' }))).toEqual(plain);
    expect(modeled).not.toEqual(plain);
  });

  it('座金とナットの組のナットはボルトの表し方に揃い、省いた形のボルトのナットは欄を持たない', () => {
    const springWasher = false;
    const nutOf = (bolt: StandardPartSource): StandardPartSource | undefined => {
      const grip = defaultBoltGrip(bolt, springWasher);
      if (!grip.ok) throw new Error(grip.reason);
      const planned = planBoltAccessories(bolt, grip.value, springWasher);
      return planned.ok ? planned.value.find(({ role }) => role === 'nut')?.source : undefined;
    };
    expect(nutOf(source('hexBolt'))?.options).toEqual(BASE.hexNut);
    expect(nutOf(source('hexBolt', { representation: 'modeled' }))?.options).toEqual({ ...BASE.hexNut, representation: 'modeled' });
  });

  it('欄を使った部品が在る文書だけが新しい形式の印になる', () => {
    expect(hasRepresentationSource(documentWith([source('hexBolt'), source('hexNut')]))).toBe(false);
    expect(hasRepresentationSource(documentWith([source('hexBolt'), source('hexNut', { representation: 'modeled' })]))).toBe(true);
  });

  it('部品ごと・全部の切り替えは欄だけを替え、版とほかの欄を変えない', () => {
    const plain = source('hexBolt');
    const document = documentWith([plain, source('plainWasher')]);
    const [bolt, washer] = document.components;
    if (bolt === undefined || washer === undefined) throw new Error('fixture');
    expect(componentRepresentation(bolt)).toBe('simplified');
    expect(componentRepresentation(washer)).toBeNull();
    expect(representationChanges(document, null, 'simplified')).toEqual([]);
    const changes = representationChanges(document, null, 'modeled');
    expect(changes.map(({ componentId }) => componentId)).toEqual([bolt.id]);
    expect(changes[0]?.source).toEqual({ ...plain, options: { ...plain.options, representation: 'modeled' } });
    const modeledDocument = { ...document, components: [{ ...bolt, source: changes[0]?.source ?? plain }] };
    expect(representationChanges(modeledDocument, [bolt.id], 'simplified').map((change) => change.source)).toEqual([plain]);
  });

  it('座金とナットの組の付け直しは、部品ごとに実際の形へ替えたナットを省いた形へ戻さない', () => {
    const empty = createAssemblyDocument('組立1');
    const host = createComponentFor(empty, source('hexBolt'), { partName: 'hexBolt' });
    const applied = applyBoltAccessorySet(addComponent(empty, host), host.id, { springWasher: false });
    if (!applied.ok) throw new Error(applied.reason);
    const document = applied.value.document;
    const nut = document.components.find((component) => component.source.kind === 'standardPart' && component.source.catalog === 'hexNut');
    const change = nut === undefined ? undefined : representationChanges(document, [nut.id], 'modeled')[0];
    if (nut === undefined || change === undefined) throw new Error('fixture');
    const switched: AssemblyDocument = { ...document,
      components: document.components.map((component) => (component.id === nut.id ? { ...component, source: change.source } : component)) };
    const synced = syncAccessorySets(switched);
    expect(synced.ok && synced.document).toBe(switched);
  });

  it('締結を作り直す時の表し方は、作り直す前の部品の今の表し方(1 つでも実際の形なら実際の形。表し方を持つ部品が無ければ無し)', () => {
    const document = documentWith([source('plainWasher'), source('hexBolt'), source('hexNut', { representation: 'modeled' })]);
    const [washer, bolt, nut] = document.components.map(({ id }) => id);
    if (washer === undefined || bolt === undefined || nut === undefined) throw new Error('fixture');
    expect(keptFastenerRepresentation(document, [washer, bolt, nut])).toBe('modeled');
    expect(keptFastenerRepresentation(document, [washer, bolt])).toBe('simplified');
    expect(keptFastenerRepresentation(document, [washer])).toBeUndefined();
  });

  it('入れ子の締結を直した後は、前に在った同じ役・同じ番の部品の表し方へ戻し、新しく出来た部品は置く時の設定のまま', () => {
    const ids = (document: AssemblyDocument): readonly string[] => document.components.map(({ id }) => id);
    const sources = (document: AssemblyDocument): readonly AssemblyDocument['components'][number]['source'][] =>
      document.components.map((component) => component.source);
    const modeled = { representation: 'modeled' };
    const plainParts = documentWith([source('plainWasher'), source('hexBolt'), source('hexNut')]);
    const modeledParts = documentWith([source('plainWasher'), source('hexBolt', modeled), source('hexNut', modeled)]);
    // 設定＝省いた形で作り直した・前の部品＝実際の形: 直した後も実際の形。
    expect(sources(withKeptFastenerRepresentations(modeledParts, ids(modeledParts), plainParts, ids(plainParts))))
      .toEqual(sources(modeledParts));
    // 設定＝実際の形で作り直した・前の部品＝省いた形: 直した後も省いた形(欄の無い前と同じ元)。
    expect(sources(withKeptFastenerRepresentations(plainParts, ids(plainParts), modeledParts, ids(modeledParts))))
      .toEqual(sources(plainParts));
    // 前にナットが無かった(役の数が違う)ナットは対を決められないので、新しい部品として設定のまま。ボルトは前の表し方。
    const boltOnly = documentWith([source('hexBolt', modeled)]);
    const kept = withKeptFastenerRepresentations(boltOnly, ids(boltOnly), plainParts, ids(plainParts));
    expect(kept.components.map((component) => componentRepresentation(component))).toEqual([null, 'modeled', 'simplified']);
  });
});
