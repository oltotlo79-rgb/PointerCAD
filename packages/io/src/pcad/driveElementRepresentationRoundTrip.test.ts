/**
 * ギヤ・スプロケット・歯付きプーリー・圧縮ばね(X-15g)の形の表し方の欄と保存。これらの族は欄の既定が実際の形(欄より前の保存と同じ形)
 * なので、実際の形の部品は欄を書かず、今の版・今のバイトのまま書く。省いた形を選んだ部品が在る組立だけを版 30(DRIVE_RECORDS_SCHEMA)で
 * 書く(2026-12-19 の利用者の回答「使ったファイルだけ新形式」)。書き方は frameThreadRepresentationRoundTrip.test.ts と同じで、向きが逆。
 */
import {
  addComponent, createAssemblyDocument, createCatalogItemSource, createComponentFor, DRIVE_RECORDS_SCHEMA, planRepresentationChange,
  PRODUCT_CATALOG_REGISTRY, representationChanges, type AssemblyDocument, type StandardPartSource,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { isRecord } from './guards.js';

const SAVE_OPTIONS = { savedAt: '2026-12-19T00:00:00.000Z' };

/** 組 G の代表(族の 1 行目)。歯付きベルトは命令だけで置く族なので、追従と一緒に syncDrivesRepresentation.test.ts で見る。 */
const FAMILIES = ['spur-gear-specified', 'rack-gear-jis-normal', 'timing-pulley-trapezoidal', 'compression-spring'] as const;

async function catalogSource(familyId: string): Promise<StandardPartSource> {
  await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${familyId}`);
  // 形の表し方のほかの欄は初めの値(行ごとの初めの値を先に使う)。
  const values = Object.fromEntries(family.options.filter((spec) => spec.key !== 'representation')
    .map((spec) => [spec.key, spec.rowDefault?.(row) ?? spec.defaultValue]));
  return createCatalogItemSource(family, row, values);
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

describe('ギヤ・スプロケット・歯付きプーリー・ばねの形の表し方と保存の版(X-15g)', () => {
  it.each(FAMILIES)('%s: 欄なしは文書の版のまま、省いた形は版 30 で書いて欄が残り、実際の形へ戻すと前と同じバイト', async (familyId) => {
    const modeled = await catalogSource(familyId);
    expect(modeled.options).not.toHaveProperty('representation');
    let document = createAssemblyDocument('組 G の表し方');
    document = addComponent(document, createComponentFor(document, modeled));
    const before = writeAssemblyDocument(document, SAVE_OPTIONS);
    expect(writtenSchema(before)).toBe(document.schemaVersion);
    const simplified = switched(document, 'simplified');
    const text = writeAssemblyDocument(simplified, SAVE_OPTIONS);
    expect(writtenSchema(text)).toBe(DRIVE_RECORDS_SCHEMA);
    const reopened = readAssemblyDocument(text);
    if (!reopened.ok) throw new Error('版 30 の組立を読めない');
    expect(reopened.document.components.map(({ source }) => source.kind === 'standardPart' ? source.options : null))
      .toEqual([{ ...modeled.options, representation: 'simplified' }]);
    expect(writeAssemblyDocument(switched(simplified, 'modeled'), SAVE_OPTIONS)).toBe(before);
  });
});
