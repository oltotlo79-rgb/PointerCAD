/**
 * 旧い形式のねじの 4 種(六角ボルトなど)の形の表し方の欄の保存(X-15e。2026-12-19 の利用者の回答「使ったファイルだけ新形式」
 * 「省いた形のまま開く」)。実際の形の部品が在る組立だけを版 30(DRIVE_RECORDS_SCHEMA)で書き、欄の無い組立は今の版と同じバイトで
 * 書く。欄の無い前の保存は省いた形のまま読む(欄を足さない)。
 */
import {
  addComponent, createAssemblyDocument, createComponentFor, createStandardPartSource, DRIVE_RECORDS_SCHEMA,
  type AssemblyDocument, type StandardPartSource,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const SAVE_OPTIONS = { savedAt: '2026-12-19T00:00:00.000Z' };
const BOLT = { length: '30', dimensionSeries: 'annexJA', threadSeries: 'coarse' };

function bolt(extra: Readonly<Record<string, string>> = {}): StandardPartSource {
  return createStandardPartSource('hexBolt', 'M8', { ...BOLT, ...extra });
}

function assemblyOf(sources: readonly StandardPartSource[]): AssemblyDocument {
  let document = createAssemblyDocument('ねじの表し方');
  for (const source of sources) document = addComponent(document, createComponentFor(document, source));
  return document;
}

function parsed(text: string): unknown {
  const value: unknown = JSON.parse(text);
  return value;
}

function reopenedRepresentations(text: string): readonly (string | null | undefined)[] {
  const reopened = readAssemblyDocument(text);
  if (!reopened.ok) throw new Error('組立を読めない');
  return reopened.document.components.map(({ source }) => source.kind === 'standardPart' ? source.options.representation : null);
}

describe('旧い形式のねじの形の表し方と保存の版', () => {
  it('省いた形だけの組立は、欄を足す前と同じ文字で書き、読み直しても欄が無い', () => {
    const document = assemblyOf([bolt(), bolt({ representation: 'simplified' })]);
    expect(document.components.map(({ source }) => source)).toEqual([bolt(), bolt()]);
    const text = writeAssemblyDocument(document, SAVE_OPTIONS);
    expect(text).not.toContain('"representation"');
    expect(parsed(text)).toMatchObject({ schema: document.schemaVersion });
    expect(reopenedRepresentations(text)).toEqual([undefined, undefined]);
  });

  it('実際の形の部品が在る組立は版 30 で書き、読み直すと欄が残る', () => {
    const text = writeAssemblyDocument(assemblyOf([bolt(), bolt({ representation: 'modeled' })]), SAVE_OPTIONS);
    expect(parsed(text)).toMatchObject({ schema: DRIVE_RECORDS_SCHEMA });
    expect(reopenedRepresentations(text)).toEqual([undefined, 'modeled']);
  });
});
