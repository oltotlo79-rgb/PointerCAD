/**
 * S-04 の「分解のステップを選んで図を置ける」の保存と開き直し（drawingJson.ts の図の読み書き）。分解の段を持つ組立の図は
 * 新しい版（DRAWING_FEATURE_SCHEMA）を名乗り、書く → 読むで同じ図面に戻る。段を外すと元の図面に戻る。
 * 古い版の頭に段を持つ図・空の段・部品の図面の段は読まない（drawingJson.ts:483-484・:686・:589-595）。
 * 期待は、入れた図面と、元の版・版の定数から決まる。
 */
import { describe, expect, it } from 'vitest';

import { createDrawingDocument, DRAWING_FEATURE_SCHEMA, withDrawingFeatureSchema, type DrawingDocument,
  type DrawingSource } from '@pointercad/model';

import { isRecord, isUnknownArray } from './guards.js';
import { parseDrawing, serializeDrawing } from './drawingJson.js';

const SAVED_AT = '2026-12-13T00:00:00.000Z';
const source: DrawingSource = {
  sourceRef: 'source-1', sourceKind: 'assembly', fileName: 'unit.pcada', path: './unit.pcada', contentHash: 'abc123',
  importedAt: SAVED_AT,
};

function drawingWith(explodedStepId?: string): DrawingDocument {
  const base = createDrawingDocument('組立図', source);
  return { ...base, views: [{ id: 'view-1', name: '分解図', kind: 'front', position: [100, 100], scale: null,
    direction: [0, -1, 0], xDir: [1, 0, 0], showHidden: false, showCenterLines: true, layerId: 'layer-1',
    ...(explodedStepId === undefined ? {} : { explodedStepId }) }] };
}

/** The writer's JSON with one edit to the document and its first view. */
function edited(text: string, edit: (document: Record<string, unknown>, view: Record<string, unknown>) => void): string {
  const raw: unknown = JSON.parse(text);
  const document = isRecord(raw) ? raw['document'] : undefined;
  const views = isRecord(document) ? document['views'] : undefined;
  const view = isUnknownArray(views) ? views[0] : undefined;
  if (!isRecord(document) || !isRecord(view)) throw new Error('図面の JSON に図がありません');
  edit(document, view);
  return JSON.stringify(raw);
}

const base = drawingWith();
const exploded = withDrawingFeatureSchema(drawingWith('step-1'), base.schemaVersion);

describe('S-04 分解の段を持つ図の保存と開き直し', () => {
  it('分解の段を持つ組立の図は新しい版を名乗り、書いて読むと同じ図面に戻り、段を外すと元の図面に戻る', () => {
    expect(base.schemaVersion).not.toBe(DRAWING_FEATURE_SCHEMA);
    expect(exploded.schemaVersion).toBe(DRAWING_FEATURE_SCHEMA);
    expect(exploded.priorDrawingSchemaVersion).toBe(base.schemaVersion);
    const text = serializeDrawing(exploded, { savedAt: SAVED_AT });
    expect(parseDrawing(text)).toMatchObject({ ok: true, document: exploded, savedAt: SAVED_AT, kind: 'drawing' });
    expect(serializeDrawing(exploded, { savedAt: SAVED_AT })).toBe(text);
    expect(withDrawingFeatureSchema({ ...exploded, views: base.views }, base.schemaVersion)).toEqual(base);
  });

  it('古い版の頭のままの図面に、分解の段を持つ図を入れたファイルは読まない', () => {
    const legacy = serializeDrawing(base, { savedAt: SAVED_AT });
    expect(parseDrawing(legacy)).toMatchObject({ ok: true, document: base });
    expect(parseDrawing(edited(legacy, (_document, view) => { view['explodedStepId'] = 'step-1'; })).ok).toBe(false);
  });

  it.each([['空', ''], ['空白だけ', '   '], ['文字でない', 7]] as const)(
    '段の名前が %s（%j）の図は読まない', (_label, value) => {
      const text = serializeDrawing(exploded, { savedAt: SAVED_AT });
      expect(parseDrawing(edited(text, (_document, view) => { view['explodedStepId'] = value; })).ok).toBe(false);
    });

  it('部品の図面の図は分解の段を持てない（同じファイルの元を組立から部品に替えると読まない）', () => {
    const text = serializeDrawing(exploded, { savedAt: SAVED_AT });
    expect(parseDrawing(edited(text, (document) => {
      const saved = document['source'];
      if (isRecord(saved)) saved['sourceKind'] = 'part';
    })).ok).toBe(false);
  });
});
