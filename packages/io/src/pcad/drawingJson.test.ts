import { describe, expect, it } from 'vitest';

import {
  createDrawingDocument,
  DRAWING_FEATURE_SCHEMA,
  WORKER_POSES_SCHEMA,
  withDrawingFeatureSchema,
  type DrawingDocument,
  type DrawingSource,
  type DimensionTarget,
} from '@pointercad/model';

import { isRecord, isUnknownArray } from './guards.js';
import { parseDrawing, parseDrawingWithDiagnostic, serializeDrawing } from './drawingJson.js';
import {
  PCAD_APP_NAME,
  PCAD_DRAWING_KIND,
  PCAD_DRAWING_TEMPLATE_KIND,
  PCAD_SCHEMA_VERSION,
} from './schema.js';

const SAVED_AT = '2026-09-09T00:00:00.000Z';
const source: DrawingSource = {
  sourceRef: 'source-1',
  sourceKind: 'part',
  fileName: 'part.pcad',
  path: './part.pcad',
  contentHash: 'abc123',
  importedAt: SAVED_AT,
};

function populatedDrawing(): DrawingDocument {
  const base = createDrawingDocument('部品図', source);
  return {
    ...base,
    views: [{
      id: 'view-1', name: '正面図', kind: 'front', position: [100, 100], scale: null,
      direction: [0, -1, 0], xDir: [1, 0, 0], showHidden: true, showCenterLines: true,
      layerId: 'layer-1', style: null,
    }],
    dimensions: [{
      id: 'dim-1', kind: 'length', measurement: 'horizontal',
      targets: [
        { kind: 'point', viewId: 'view-1', paperPoint: [10, 20], modelPoint: [0, 0, 0] },
        { kind: 'point', viewId: 'view-1', paperPoint: [30, 20], modelPoint: [20, 0, 0] },
      ],
      placement: { commonNormalCoordinate: 30, textPosition: null },
      reference: false, origin: 'manual', layerId: 'layer-4',
    }],
    annotations: [{
      id: 'note-1', kind: 'note', text: '注記', position: [20, 30], height: 3.5,
      layerId: 'layer-5',
    }],
    tables: [{
      id: 'table-1', kind: 'revision', position: [300, 20], columns: ['版', '内容'],
      rows: [['A', '初版']], options: { showHeader: true }, layerId: 'layer-7',
    }],
    balloons: [{
      id: 'balloon-1', itemNumber: 1, componentIds: ['component-1'], position: [200, 100],
      leader: [[190, 90], [200, 100]], layerId: 'layer-5',
    }],
    parameters: [{
      name: '縮尺値', value: { source: '1', value: 1, display: '1' }, unit: 'none', description: '',
    }],
  };
}

describe('図面 document.json', () => {
  it('寸法と注記の面参照に保存された意味起点を往復する', () => {
    const base = populatedDrawing();
    const target: Extract<DimensionTarget, { kind: 'subShape' }> = {
      kind: 'subShape', viewId: 'view-1', sourceRef: 'source-1', componentId: 'component-1',
      ref: { bodyFeatureId: 'box-1', index: 5,
        fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200,
          position: [0, 0, 20], axis: [0, 0, 1], radius: null },
        origin: { version: 1, shapeKind: 'face',
          identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } },
    };
    const document: DrawingDocument = { ...base,
      dimensions: [{ ...base.dimensions[0], targets: [target, base.dimensions[0].targets[1]] }],
      annotations: [{ ...base.annotations[0], kind: 'leaderNote', target: target.ref, sourceTarget: target }],
      balloons: [{ ...base.balloons[0], sourceTarget: target }],
    };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT })))
      .toEqual({ ok: true, document, savedAt: SAVED_AT, kind: 'drawing' });
  });
  it('用紙と表題欄の数式を数値とともに往復し、未知の拡張欄も保つ', () => {
    const base = populatedDrawing();
    const sheet = { ...base.sheet, scale: 0.5, scaleExpression: '1/2', textHeight: 3.5, textHeightExpression: '7/2',
      scaleOptions: [0.5, 1, 2], scaleOptionExpressions: ['1/2', '1', 'root(8, 3)'], futureSetting: { enabled: true },
      titleBlockFields: [{ key: 'title', label: '図名', widthWeight: 2, widthExpression: '1+1', futureField: { position: 1 } }] };
    const document = { ...base, sheet };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT }))).toEqual({ ok: true, document, savedAt: SAVED_AT, kind: 'drawing' });
  });
  it.each([
    { scaleExpression: 123 }, { scaleExpression: '' }, { scaleExpression: '1/0' }, { scaleExpression: '1/2' },
    { scaleExpression: '1mm' }, { textHeightExpression: {} }, { textHeightExpression: '7/2' },
    { textHeight: 3.5, textHeightExpression: '0' },
    { scaleOptionExpressions: ['1'] }, { scaleOptions: [1, 2], scaleOptionExpressions: ['1'] },
    { scaleOptions: [1], scaleOptionExpressions: [null] }, { scaleOptions: [1], scaleOptionExpressions: ['2'] },
    { titleBlockFields: [{ key: 'title', label: '図名', widthWeight: 2, widthExpression: ['1+1'] }] },
    { titleBlockFields: [{ key: 'title', label: '図名', widthWeight: 2, widthExpression: '1+2' }] },
    { titleBlockFields: [{ key: 'title', label: '図名', widthExpression: '1+1' }] },
  ])('用紙の不正な原式や値との食い違いを読込時に拒む: %j', (change) => {
    const document = populatedDrawing();
    const raw: unknown = JSON.parse(serializeDrawing(document, { savedAt: SAVED_AT }));
    if (!isRecord(raw) || !isRecord(raw['document'])) throw new Error('missing document');
    raw['document']['sheet'] = { ...document.sheet, ...change };
    expect(parseDrawing(JSON.stringify(raw)).ok).toBe(false);
  });
  it('累進の基準と全点の参照を保存し、実測値・投影線は保存しない', () => {
    const base = populatedDrawing();
    const document = { ...base, dimensions: [{ ...base.dimensions[0], series: { kind: 'progressive' as const, baseIndex: 1 } }] };
    const text = serializeDrawing(document, { savedAt: SAVED_AT });
    expect(parseDrawing(text)).toMatchObject({ ok: true, document });
    expect(text).not.toContain('"ticks"'); expect(text).not.toContain('"progressive":');
  });
  it.each([-1, 0.5, 2])('累進の基準index%sが選択点に対応しなければ読込を断る', (baseIndex) => {
    const base = populatedDrawing();
    const text = serializeDrawing({ ...base, dimensions: [{ ...base.dimensions[0], series: { kind: 'progressive', baseIndex } }] }, { savedAt: SAVED_AT });
    expect(parseDrawing(text).ok).toBe(false);
  });
  it('版9・drawing・アプリ名を決まった順序で書く', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT });
    expect(text.indexOf('"schema"')).toBeLessThan(text.indexOf('"kind"'));
    expect(text).toContain(`"schema": ${String(PCAD_SCHEMA_VERSION)}`);
    expect(text).toContain(`"kind": "${PCAD_DRAWING_KIND}"`);
    expect(text).toContain(`"app": "${PCAD_APP_NAME}"`);
  });

  it('全欄を往復する', () => {
    const document = populatedDrawing();
    const result = parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT }));
    expect(result).toEqual({ ok: true, document, savedAt: SAVED_AT, kind: 'drawing' });
  });
  it('はめあい記号を保存し、寸法依存の上下偏差は保存しない', () => {
    const base = populatedDrawing(), document = { ...base, dimensions: [{ ...base.dimensions[0], fit: { symbol: 'H7', showDeviation: true } }] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT }))).toMatchObject({ ok: true, document });
    expect(serializeDrawing(document, { savedAt: SAVED_AT })).not.toContain('"upper"');
  });
  it('表面性状の式・面への保存参照とねじ注記のフィーチャー参照を往復する', () => {
    const base = populatedDrawing();
    const document: DrawingDocument = { ...base, annotations: [
      { ...base.annotations[0], kind: 'surfaceFinish', sourceTarget: base.dimensions[0].targets[0],
        surfaceFinish: { process: 'removal', parameter: 'Ra', value: { source: '3.2', value: 3.2, display: '3.2' } } },
      { ...base.annotations[0], id: 'note-2', kind: 'leaderNote', sourceTarget: base.dimensions[0].targets[0], machiningFeatureId: 'thread-1' },
    ] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT }))).toMatchObject({ ok: true, document });
  });
  it('はめあいと手動公差を同時に持つファイルを断る', () => {
    const base = populatedDrawing(), document = { ...base, dimensions: [{ ...base.dimensions[0], fit: { symbol: 'H7', showDeviation: true },
      tolerance: { kind: 'symmetric' as const, value: 0.1 } }] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT })).ok).toBe(false);
  });

  it('公差の式と数値の混在を保存して読み直す', () => {
    const base = populatedDrawing();
    const document: DrawingDocument = { ...base, dimensions: [
      { ...base.dimensions[0], tolerance: { kind: 'deviation',
        upper: { source: '板厚/20', value: 0.15, display: '0.15' }, lower: 0 } },
      { ...base.dimensions[0], id: 'dim-2', tolerance: { kind: 'symmetric',
        value: { source: '0.1', value: 0.1, display: '0.1' } } },
    ] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT })))
      .toEqual({ ok: true, document, savedAt: SAVED_AT, kind: 'drawing' });
  });

  it('公差の式の未知欄を保存・読込の両方で除き、不完全な式は断る', () => {
    const base = populatedDrawing();
    const expression = { source: 'x', value: 0.1, display: '0.1', derivedWidth: 999 };
    const document: DrawingDocument = { ...base, dimensions: [
      { ...base.dimensions[0], tolerance: { kind: 'symmetric', value: expression } },
    ] };
    const serialized = serializeDrawing(document, { savedAt: SAVED_AT });
    expect(serialized).not.toContain('derivedWidth');
    const envelope: unknown = JSON.parse(serialized);
    if (!isRecord(envelope) || !isRecord(envelope['document']) || !isUnknownArray(envelope['document']['dimensions'])) throw new Error('図面JSONが違う');
    const dimension = envelope['document']['dimensions'][0];
    if (!isRecord(dimension) || !isRecord(dimension['tolerance'])) throw new Error('公差がない');
    dimension['tolerance']['value'] = expression;
    const parsed = parseDrawing(JSON.stringify(envelope));
    expect(parsed.ok).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain('derivedWidth');
    dimension['tolerance']['value'] = { source: 'x', value: 0.1 };
    expect(parseDrawing(JSON.stringify(envelope)).ok).toBe(false);
  });

  it('従来の数値公差を式へ書き換えず往復する', () => {
    const base = populatedDrawing();
    const document: DrawingDocument = { ...base, dimensions: [
      { ...base.dimensions[0], tolerance: { kind: 'symmetric', value: 0.1 } },
      { ...base.dimensions[0], id: 'dim-2', tolerance: { kind: 'deviation', upper: 0, lower: -0.05 } },
    ] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT })))
      .toEqual({ ok: true, document, savedAt: SAVED_AT, kind: 'drawing' });
  });

  it('消した中心線の元形状IDを保存し、旧版の省略も受け入れる', () => {
    const base = populatedDrawing();
    const document = { ...base, views: base.views.map((view) => ({ ...view, hiddenCenterMarkIds: ['["view-1","edge-1"]'] })) };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT })))
      .toEqual({ ok: true, document, savedAt: SAVED_AT, kind: 'drawing' });
    expect(parseDrawing(serializeDrawing(base, { savedAt: SAVED_AT })).ok).toBe(true);
    const invalid: unknown = JSON.parse(serializeDrawing(document, { savedAt: SAVED_AT }));
    if (!isRecord(invalid) || !isRecord(invalid['document']) || !isUnknownArray(invalid['document']['views'])) throw new Error('図面JSONが違う');
    const first = invalid['document']['views'][0];
    if (!isRecord(first)) throw new Error('図がない');
    first['hiddenCenterMarkIds'] = [5];
    expect(parseDrawing(JSON.stringify(invalid)).ok).toBe(false);
  });

  it('保存時刻が同じなら文字列が完全に一致する', () => {
    const document = populatedDrawing();
    expect(serializeDrawing(document, { savedAt: SAVED_AT }))
      .toBe(serializeDrawing(document, { savedAt: SAVED_AT }));
  });

  it('drawingTemplate も図面の読み手が受け入れる', () => {
    const text = serializeDrawing(populatedDrawing(), {
      savedAt: SAVED_AT,
      kind: PCAD_DRAWING_TEMPLATE_KIND,
    });
    const result = parseDrawing(text);
    expect(result.ok && result.kind).toBe('drawingTemplate');
  });

  it('part は図面として読まず理由の符号を返す', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT })
      .replace('"kind": "drawing"', '"kind": "part"');
    const result = parseDrawing(text);
    expect(result).toEqual({
      ok: false,
      error: { code: 'unsupportedKind', message: 'wrongDrawingKind', reason: 'wrongDrawingKind', parameters: {} },
    });
  });

  it('壊れたJSONを投げずに断る', () => {
    expect(parseDrawing('{')).toMatchObject({ ok: false, error: { code: 'invalidJson' } });
  });

  it('未来版を投げずに断る', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT })
      .replace(`"schema": ${String(PCAD_SCHEMA_VERSION)}`, `"schema": ${String(DRAWING_FEATURE_SCHEMA + 1)}`);
    expect(parseDrawing(text)).toMatchObject({
      ok: false, error: { code: 'unsupportedNewVersion' },
    });
  });

  it('封筒と文書の版が違えば断る', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT })
      .replace(`"schemaVersion": ${String(PCAD_SCHEMA_VERSION)}`, '"schemaVersion": 8');
    expect(parseDrawing(text)).toMatchObject({ ok: false, error: { code: 'versionMismatch' } });
  });

  it('版8の図面は現行版へ移行して開く', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT })
      .replace(`"schema": ${String(PCAD_SCHEMA_VERSION)}`, '"schema": 8')
      .replace(`"schemaVersion": ${String(PCAD_SCHEMA_VERSION)}`, '"schemaVersion": 8');
    const result = parseDrawing(text);
    expect(result.ok && result.document.schemaVersion).toBe(PCAD_SCHEMA_VERSION);
  });

  it('必要な配列が欠けた図面を断る', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT })
      .replace('    "parameters": [', '    "unknownParameters": [');
    expect(parseDrawing(text)).toMatchObject({ ok: false, error: { code: 'invalidField' } });
    const valid = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT }).trimEnd();
    const malformed = valid.slice(0, -1) + ', "overflow": 1e999}';
    const error = { code: 'invalidField', message: 'drawingReadNonFinite', reason: 'drawingReadNonFinite', parameters: {} };
    expect(parseDrawing(malformed)).toEqual({ ok: false, error });
    expect(parseDrawingWithDiagnostic(malformed)).toEqual({ ok: false, error: { ...error, diagnostic: 'drawingReadNonFinite' } });
  });

  it('未知の欄を読み直し・保存時にも保持する(P8-64)', () => {
    const text = serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT });
    const parsed: unknown = JSON.parse(text);
    expect(isRecord(parsed) && isRecord(parsed['document'])).toBe(true);
    if (!isRecord(parsed) || !isRecord(parsed['document'])) return;
    parsed['document']['futureField'] = 123;
    const result = parseDrawing(JSON.stringify(parsed));
    expect(result.ok && result.document).toMatchObject({ futureField: 123 });
    if (result.ok) expect(serializeDrawing(result.document, { savedAt: SAVED_AT })).toContain('"futureField": 123');
  });

  it('投影線と計算済み寸法値を保存しない', () => {
    const raw: unknown = JSON.parse(serializeDrawing(populatedDrawing(), { savedAt: SAVED_AT }));
    expect(isRecord(raw) && isRecord(raw['document'])).toBe(true);
    if (!isRecord(raw) || !isRecord(raw['document'])) return;
    const views = raw['document']['views'];
    const dimensions = raw['document']['dimensions'];
    expect(isUnknownArray(views) && isRecord(views[0])).toBe(true);
    expect(isUnknownArray(dimensions) && isRecord(dimensions[0])).toBe(true);
    if (!isUnknownArray(views) || !isRecord(views[0])
      || !isUnknownArray(dimensions) || !isRecord(dimensions[0])) return;
    views[0]['projectedLines'] = [1, 2];
    dimensions[0]['value'] = 20;
    const parsed = parseDrawing(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const text = serializeDrawing(parsed.document, { savedAt: SAVED_AT });
    expect(text).not.toContain('projectedLines');
    expect(text).not.toContain('"value": 20');
  });
});


describe('文字注記の引出線を保存する(P8-52)', () => {
  it.each(['arrow', 'dot'] as const)('複数行・紙上の先端・%sをそのまま往復する', (leaderEnd) => {
    const base = populatedDrawing();
    const document: DrawingDocument = { ...base, annotations: [{ ...base.annotations[0], kind: 'leaderNote',
      text: '加工面を清掃\n8 日 φ', leader: [[60, 70]], leaderEnd }] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT }))).toMatchObject({ ok: true, document });
  });
  it('未知の先端形状を通常の矢印として読まない', () => {
    const base = populatedDrawing();
    const document: DrawingDocument = { ...base, annotations: [{ ...base.annotations[0], kind: 'leaderNote', leader: [[60, 70]], leaderEnd: 'dot' }] };
    const invalid = serializeDrawing(document, { savedAt: SAVED_AT }).replace('"leaderEnd": "dot"', '"leaderEnd": "triangle"');
    expect(parseDrawing(invalid).ok).toBe(false);
  });
  it('引出線以外の注記へ先端属性を混ぜない', () => {
    const base = populatedDrawing();
    const document: DrawingDocument = { ...base, annotations: [{ ...base.annotations[0], leaderEnd: 'dot' }] };
    expect(parseDrawing(serializeDrawing(document, { savedAt: SAVED_AT })).ok).toBe(false);
  });
});

describe('steel stock drawing schema ownership', () => {
  it('preserves the dynamic steel mode but never saves derived stock quantities', () => {
    const base = createDrawingDocument('stock', { ...source, sourceKind: 'assembly' });
    const document = { ...base, tables: [{ id: 'stock-1', kind: 'bom' as const, position: [20, 250] as const,
      columns: ['number', 'name'], options: { stockList: true }, layerId: base.layers[0].id }] };
    const bytes = serializeDrawing(document, { savedAt: SAVED_AT });
    const reopened = parseDrawing(bytes);
    expect(reopened.ok).toBe(true);
    if (reopened.ok) expect(reopened.document.tables).toEqual(document.tables);
    expect(() => serializeDrawing({ ...document, schemaVersion: 18 })).toThrow('schema19');
    const raw: unknown = JSON.parse(bytes);
    if (!isRecord(raw) || !isRecord(raw['document']) || !isUnknownArray(raw['document']['tables'])
      || !isRecord(raw['document']['tables'][0]) || !isRecord(raw['document']['tables'][0]['options'])) throw new Error('Missing table fixture');
    raw['schema'] = 18; raw['document']['schemaVersion'] = 18;
    expect(parseDrawing(JSON.stringify(raw)).ok).toBe(false);
    raw['schema'] = 19; raw['document']['schemaVersion'] = 19; raw['document']['tables'][0]['options']['stockList'] = 'true';
    expect(parseDrawing(JSON.stringify(raw)).ok).toBe(false);
  });
});

it('writes schema32 for a chord backed by a circular edge and returns to the older version on deletion', () => {
  const base = populatedDrawing();
  const target = { kind: 'subShape' as const, sourceRef: source.sourceRef, viewId: base.views[0].id,
    ref: { bodyFeatureId: 'body', index: 0, fingerprint: {
      kind: 'edge' as const, curveKind: 'circle' as const, position: [0, 0, 0] as const, length: 10,
      axis: [0, 0, 1] as const, radius: 2,
    } } };
  const chord = { ...base.dimensions[0], kind: 'chordLength' as const, measurement: 'trueDistance' as const, targets: [target] };
  const drawing = withDrawingFeatureSchema({ ...base, dimensions: [chord] }, base.schemaVersion);
  const data = serializeDrawing(drawing, { savedAt: SAVED_AT });
  expect(drawing.schemaVersion).toBe(DRAWING_FEATURE_SCHEMA);
  expect(parseDrawing(data)).toMatchObject({ ok: true, document: drawing });
  expect(parseDrawing(data.replace('"curveKind": "circle"', '"curveKind": "line"')).ok).toBe(false);
  expect(withDrawingFeatureSchema({ ...drawing, dimensions: [] }, base.schemaVersion).schemaVersion).toBe(base.schemaVersion);
});

it.each(['taper', 'slope', 'symmetricHalf', 'keyway', 'keywayDepth'] as const)(
  'keeps %s in the shared drawing schema and refuses the legacy header', (kind) => {
    const base = populatedDrawing(), viewId = base.views[0].id;
    const line = (index: number) => ({ kind: 'subShape' as const, sourceRef: source.sourceRef, viewId, ref: {
      bodyFeatureId: 'body', index, fingerprint: { kind: 'edge' as const, curveKind: 'line' as const,
        position: [0, 0, index] as const, length: 10, axis: null, radius: null },
    } });
    const point = (index: number) => ({ kind: 'point' as const, viewId, paperPoint: [index, 2] as const,
      modelPoint: [index, 0, 2] as const });
    const measurement = kind === 'taper' || kind === 'slope' ? 'angle' as const : 'trueDistance' as const;
    const targets = kind === 'symmetricHalf' ? [point(0), point(1)] : [line(0), line(1)];
    const input = withDrawingFeatureSchema({ ...base, dimensions: [{ ...base.dimensions[0], kind, measurement, targets }] },
      base.schemaVersion);
    const json = serializeDrawing(input, { savedAt: SAVED_AT });
    expect(parseDrawing(json)).toMatchObject({ ok: true, document: input });
    const legacyText = serializeDrawing(base, { savedAt: SAVED_AT });
    expect(parseDrawing(legacyText)).toMatchObject({ ok: true, document: base });
    const old: unknown = JSON.parse(legacyText);
    const upgraded: unknown = JSON.parse(json);
    if (!isRecord(old) || !isRecord(old['document']) || !isRecord(upgraded) || !isRecord(upgraded['document'])) {
      throw new Error('Expected drawing envelopes from the normal writer');
    }
    const legacyWithNewDimension = { ...old, document: { ...old['document'], dimensions: upgraded['document']['dimensions'] } };
    expect(parseDrawing(JSON.stringify(legacyWithNewDimension))).toMatchObject({
      ok: false, error: { code: 'invalidField', reason: 'drawingFeatureVersion' },
    });
  },
);

describe('図面の外ねじ参照の保存形式', () => {
  it('表し方付き参照の図面だけを版33で保存し、32の機能と元の版を往復する', () => {
    const base = populatedDrawing();
    const first = withDrawingFeatureSchema({ ...base, source: { ...base.source, sourceKind: 'assembly' },
      sheet: { ...base.sheet, projectionMethod: 'first' } }, base.schemaVersion);
    const anchor: DimensionTarget = { kind: 'subShape', sourceRef: first.source.sourceRef, viewId: first.views[0].id,
      componentId: 'nested/bolt', threadRepresentation: 'simplified',
      ref: { bodyFeatureId: 'bolt', index: 0,
        fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } };
    const marked = { ...first, balloons: [{ ...first.balloons[0], sourceTarget: anchor }] };
    const data = serializeDrawing(marked, { savedAt: SAVED_AT });
    expect(data).toContain('"schema": 33');
    expect(data).toContain('"drawingThreadBaseSchema": 32');
    const reopened = parseDrawing(data);
    expect(reopened).toMatchObject({ ok: true, document: marked });
    if (!reopened.ok) throw new Error('Roundtrip failed');
    const cleared = { ...reopened.document, balloons: first.balloons };
    expect(serializeDrawing(cleared, { savedAt: SAVED_AT })).toBe(serializeDrawing(first, { savedAt: SAVED_AT }));
    expect(parseDrawing(data.replace(/"threadRepresentation": "simplified"/, '"threadRepresentation": "other"')).ok).toBe(false);
  });
});

describe('schema32 drawing feature combinations', () => {
  const base = populatedDrawing();
  const standard = base.schemaVersion;
  for (const machiningNoteKind of ['hole', 'chamfer'] as const) {
    it('roundtrips a typed machining note and restores the prior version after deletion', () => {
      const target = { kind: 'subShape' as const, sourceRef: source.sourceRef, viewId: base.views[0].id,
        ref: { bodyFeatureId: 'feature', index: 0, fingerprint: { kind: 'face' as const, surfaceKind: 'plane' as const, area: 1, position: [0, 0, 0] as const, axis: [0, 0, 1] as const, radius: null } } };
      const annotations = [{ ...base.annotations[0], kind: 'leaderNote' as const,
        sourceTarget: target, machiningFeatureId: 'feature', machiningNoteKind }];
      const stale = { ...base, annotations };
      expect(() => serializeDrawing(stale)).toThrow();
      const typed = withDrawingFeatureSchema(stale, standard);
      expect(typed.schemaVersion).toBe(DRAWING_FEATURE_SCHEMA);
      const first = withDrawingFeatureSchema({ ...typed, sheet: { ...typed.sheet, projectionMethod: 'first' } }, standard);
      const data = serializeDrawing(first);
      const reopened = parseDrawing(data);
      expect(reopened).toMatchObject({ ok: true, document: first });
      const typedData = serializeDrawing(typed);
      expect(parseDrawing(typedData)).toMatchObject({ ok: true, document: typed });
      const assemblyOnlyVersion = WORKER_POSES_SCHEMA;
      expect(() => serializeDrawing({ ...typed, priorDrawingSchemaVersion: assemblyOnlyVersion })).toThrow();
      expect(parseDrawing(typedData.replace(/("priorDrawingSchemaVersion": )\d+/, (_match, key: string) => key + assemblyOnlyVersion)).ok).toBe(false);
      const downgraded = typedData.replace(/("(?:schema|schemaVersion)": )\d+/g, (_match, key: string) => `${key}${standard}`);
      expect(parseDrawing(downgraded).ok).toBe(false);
      expect(parseDrawing(typedData.replace(/,\s*"machiningNoteKind": "(?:hole|chamfer)"/, '')).ok).toBe(false);
      if (!reopened.ok) throw new Error('Roundtrip failed');
      const stillTyped = withDrawingFeatureSchema({ ...reopened.document, sheet: base.sheet }, standard);
      expect(stillTyped.schemaVersion).toBe(DRAWING_FEATURE_SCHEMA);
      const stillFirst = withDrawingFeatureSchema({ ...reopened.document, annotations: base.annotations }, standard);
      expect(stillFirst.schemaVersion).toBe(DRAWING_FEATURE_SCHEMA);
      const restored = withDrawingFeatureSchema({ ...stillTyped, annotations: base.annotations }, standard);
      expect(restored).toEqual(base);
    });
  }
});
