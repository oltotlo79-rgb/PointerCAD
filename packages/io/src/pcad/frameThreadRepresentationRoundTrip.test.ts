/**
 * フレームの部品のねじ山の 5 族(X-15f)の形の表し方の欄と保存。欄の無い時は省いた形として開く(2026-12-19 の利用者の回答「省いた形のまま
 * 開く」)ので、省いた形の部品は欄を書かず、今の版・今のバイトのまま書く。実際の形を選んだ部品が在る組立だけを版 30
 * (DRIVE_RECORDS_SCHEMA)で書く(同じ日の回答「使ったファイルだけ新形式」)。書き方は screwRepresentationRoundTrip.test.ts と同じ。
 */
import {
  addComponent, createAssemblyDocument, createCatalogItemSource, createComponentFor, DRIVE_RECORDS_SCHEMA, planRepresentationChange,
  PRODUCT_CATALOG_REGISTRY, representationChanges, type AssemblyDocument, type StandardPartSource,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { isRecord } from './guards.js';

const SAVE_OPTIONS = { savedAt: '2026-12-19T00:00:00.000Z' };

/** 5 族の代表(欄は形の表し方だけ)。 */
const PARTS = [
  { family: 't-slot-nut', item: 's8-m6-pre-steel' },
  { family: 't-slot-adjuster', item: 'm8-d20-l15-nylon' },
  { family: 't-slot-joint-bar', item: 's6-120x10x4.1-m5x4-steel' },
  { family: 't-slot-stud', item: 's8-16.3x7.8-m5-l15.5-steel' },
  { family: 't-slot-knurled-nut', item: 's8-d12-h9-m5-brass' },
  // 2026-12-19 22:39 の利用者の回答「2族にも足す」で欄を持ったカムフォロア(表の族なので欄は形の表し方だけ)。
  { family: 'cam-follower-stud-metric', item: 'D16' },
] as const;

async function catalogSource(familyId: string, item: string): Promise<StandardPartSource> {
  await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows.find(({ key }) => key === item);
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${familyId} ${item}`);
  return createCatalogItemSource(family, row, {});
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

describe('フレームの部品のねじ山の形の表し方と保存の版(X-15f)', () => {
  it.each(PARTS)('$family $item: 欄なしは文書の版のまま、実際の形は版 30 で書いて欄が残り、省いた形へ戻すと前と同じバイト',
    async ({ family, item }) => {
      const simplified = await catalogSource(family, item);
      expect(simplified.options).toEqual({ family, item });
      let document = createAssemblyDocument('フレームのねじの表し方');
      document = addComponent(document, createComponentFor(document, simplified));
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
