/**
 * 形の表し方の欄の保存の版(X-15 の X-15a。2026-12-19 の利用者の回答「使ったファイルだけ新形式」)。
 * 欄を保存する規格部品が在る組立だけを版 30(DRIVE_RECORDS_SCHEMA)以降で書き、無い組立は今の版のまま、同じバイトで書く。
 * 欄を持つ族は、今はボールねじ(既定は実際の形、省いた形を選んだ時だけ欄を保存する)。
 */
import {
  addComponent, createAssemblyDocument, createCatalogItemSource, createComponentFor, DRIVE_RECORDS_SCHEMA, PRODUCT_CATALOG_REGISTRY,
  type AssemblyDocument, type StandardPartSource,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { isRecord } from './guards.js';

const SAVE_OPTIONS = { savedAt: '2026-12-19T00:00:00.000Z' };
const FAMILY_ID = 'ball-screw-specified';

async function ballScrew(values: Readonly<Record<string, string>>): Promise<StandardPartSource> {
  await PRODUCT_CATALOG_REGISTRY.ensure([FAMILY_ID]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(FAMILY_ID);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error('ボールねじの族がない');
  return createCatalogItemSource(family, row, values);
}

function assemblyOf(sources: readonly StandardPartSource[], schemaVersion?: number): AssemblyDocument {
  let document = createAssemblyDocument('形の表し方');
  if (schemaVersion !== undefined) document = { ...document, schemaVersion };
  for (const source of sources) document = addComponent(document, createComponentFor(document, source));
  return document;
}

function writtenSchema(text: string): number {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || typeof parsed.schema !== 'number') throw new Error('保存の版が無い');
  return parsed.schema;
}

describe('形の表し方の欄と保存の版', () => {
  it('欄を保存しない組立(実際の形の既定)は、文書の版のまま書く', async () => {
    const modeled = await ballScrew({});
    expect(modeled.options.representation).toBeUndefined();
    const document = assemblyOf([modeled]);
    expect(document.schemaVersion).toBeLessThan(DRIVE_RECORDS_SCHEMA);
    expect(writtenSchema(writeAssemblyDocument(document, SAVE_OPTIONS))).toBe(document.schemaVersion);
  });

  it('欄を保存する部品が在る組立は版 30 で書き、読み直すと欄と版が残る', async () => {
    const simplified = await ballScrew({ representation: 'simplified' });
    expect(simplified.options.representation).toBe('simplified');
    const text = writeAssemblyDocument(assemblyOf([await ballScrew({}), simplified]), SAVE_OPTIONS);
    expect(writtenSchema(text)).toBe(DRIVE_RECORDS_SCHEMA);
    const reopened = readAssemblyDocument(text);
    if (!reopened.ok) throw new Error('版 30 の組立を読めない');
    expect(reopened.document.schemaVersion).toBe(DRIVE_RECORDS_SCHEMA);
    expect(reopened.document.components.map(({ source }) => source.kind === 'standardPart' ? source.options.representation : null))
      .toEqual([undefined, 'simplified']);
  });

  it('欄を消しても、版 30 で開いた文書は 30 のまま書く(ほかの機能の版を下げない作りと同じ)', async () => {
    const document = assemblyOf([await ballScrew({})], DRIVE_RECORDS_SCHEMA);
    expect(writtenSchema(writeAssemblyDocument(document, SAVE_OPTIONS))).toBe(DRIVE_RECORDS_SCHEMA);
  });
});
