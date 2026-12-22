/**
 * ねじ山を持つ族の形の表し方の欄と保存(ボルト・小ねじ X-15c、ナット X-15d)。ねじ山を持つ族は欄が無い時を省いた形として開く(2026-12-19 の利用者の回答
 * 「省いた形のまま開く」)ので、省いた形の部品は欄を書かず、今の版・今のバイトのまま書く。実際の形を選んだ部品が在る組立だけを
 * 版 30(DRIVE_RECORDS_SCHEMA)で書く(同じ日の回答「使ったファイルだけ新形式」)。
 */
import {
  addComponent, createAssemblyDocument, createCatalogItemSource, createComponentFor, DRIVE_RECORDS_SCHEMA, planRepresentationChange,
  PRODUCT_CATALOG_REGISTRY, representationChanges, type AssemblyDocument, type StandardPartSource,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { isRecord } from './guards.js';

const SAVE_OPTIONS = { savedAt: '2026-12-19T00:00:00.000Z' };

async function catalogSource(familyId: string, item: string, values: Readonly<Record<string, string>>): Promise<StandardPartSource> {
  await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows.find(({ key }) => key === item);
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${familyId} ${item}`);
  return createCatalogItemSource(family, row, values);
}

function hexBolt(values: Readonly<Record<string, string>>): Promise<StandardPartSource> {
  return catalogSource('hex-bolt-main', 'M6', { length: '20', ...values });
}

/** ナットの 5 族(X-15d)の代表。欄は形の表し方だけ。 */
const NUTS = [
  { family: 'hex-nut-style1-extended', item: 'S1-M22' },
  { family: 'hex-nut-style2', item: 'S2-M8' },
  { family: 'hex-nut-thin', item: 'T-M8' },
  { family: 'square-nut-jis-b1163', item: 'M6' },
  { family: 'flange-nut', item: 'M8' },
] as const;

function assemblyOf(sources: readonly StandardPartSource[]): AssemblyDocument {
  let document = createAssemblyDocument('ねじの表し方');
  for (const source of sources) document = addComponent(document, createComponentFor(document, source));
  return document;
}

function writtenSchema(text: string): number {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || typeof parsed.schema !== 'number') throw new Error('保存の版が無い');
  return parsed.schema;
}

/** 組立の全部の表し方を替えた文書(合致が無いので形は要らない)。 */
function switched(document: AssemblyDocument, representation: 'modeled' | 'simplified'): AssemblyDocument {
  const changes = representationChanges(document, null, representation);
  const plan = planRepresentationChange(document, changes, changes.map(() => ({ bodies: [] })));
  if (plan === null) throw new Error('替える部品が無い');
  return plan.after;
}

describe('ねじ山を持つ族の形の表し方と保存の版(X-15c)', () => {
  it('省いた形(欄なし)のボルトは欄を書かず、文書の版のまま書く', async () => {
    const simplified = await hexBolt({});
    expect(simplified.options.representation).toBeUndefined();
    const document = assemblyOf([simplified]);
    expect(document.schemaVersion).toBeLessThan(DRIVE_RECORDS_SCHEMA);
    expect(writtenSchema(writeAssemblyDocument(document, SAVE_OPTIONS))).toBe(document.schemaVersion);
  });

  it('実際の形を選んだボルトが在る組立は版 30 で書き、読み直すと欄と版が残る', async () => {
    const modeled = await hexBolt({ representation: 'modeled' });
    expect(modeled.options.representation).toBe('modeled');
    const text = writeAssemblyDocument(assemblyOf([await hexBolt({}), modeled]), SAVE_OPTIONS);
    expect(writtenSchema(text)).toBe(DRIVE_RECORDS_SCHEMA);
    const reopened = readAssemblyDocument(text);
    if (!reopened.ok) throw new Error('版 30 の組立を読めない');
    expect(reopened.document.components.map(({ source }) => source.kind === 'standardPart' ? source.options.representation : null))
      .toEqual([undefined, 'modeled']);
  });

  it('実際の形にしてから省いた形へ戻すと、欄を足す前と同じバイトで書く', async () => {
    const document = assemblyOf([await hexBolt({})]);
    const before = writeAssemblyDocument(document, SAVE_OPTIONS);
    const modeled = switched(document, 'modeled');
    expect(writtenSchema(writeAssemblyDocument(modeled, SAVE_OPTIONS))).toBe(DRIVE_RECORDS_SCHEMA);
    expect(writeAssemblyDocument(switched(modeled, 'simplified'), SAVE_OPTIONS)).toBe(before);
  });
});

describe('ナットの形の表し方と保存の版(X-15d)', () => {
  it.each(NUTS)('$family $item: 欄なしは文書の版のまま、実際の形は版 30 で書いて欄が残り、省いた形へ戻すと前と同じバイト',
    async ({ family, item }) => {
      const simplified = await catalogSource(family, item, {});
      expect(simplified.options).toEqual({ family, item });
      const document = assemblyOf([simplified]);
      const before = writeAssemblyDocument(document, SAVE_OPTIONS);
      expect(writtenSchema(before)).toBe(document.schemaVersion);
      const modeled = switched(document, 'modeled');
      const text = writeAssemblyDocument(modeled, SAVE_OPTIONS);
      expect(writtenSchema(text)).toBe(DRIVE_RECORDS_SCHEMA);
      const reopened = readAssemblyDocument(text);
      if (!reopened.ok) throw new Error('版 30 の組立を読めない');
      expect(reopened.document.components.map(({ source }) => source.kind === 'standardPart' ? source.options : null))
        .toEqual([{ family, item, representation: 'modeled' }]);
      expect(writeAssemblyDocument(switched(modeled, 'simplified'), SAVE_OPTIONS)).toBe(before);
    });
});
