import { expressionValueFromNumber } from '../../packages/expression/src/index.js';
import { readDrawingBundle, writeDrawingBundle, writePcadFile } from '../../packages/io/src/index.js';
import { appendSolid, createEmptyPartDocument, createPrimitiveFeature, DEFAULT_WORK_PLANE_ID, DRAWING_FEATURE_SCHEMA,
  DRAWING_SCHEMA_VERSION, withDrawingFeatureSchema, type HoleFeature, type PartDocument } from '../../packages/model/src/index.js';

/** 履歴だけを保存する。試験中に本物のOCCTが箱とφ4の貫通穴を再計算する。 */
export function offsetHolePartFile(): Uint8Array {
  const empty = { ...createEmptyPartDocument(), name: '偏心穴つき箱' };
  const sketch = empty.sketches[0]; if (sketch === undefined) throw new Error('初期スケッチがありません');
  const number = expressionValueFromNumber;
  const withPoint: PartDocument = { ...empty, sketches: [{ ...sketch, features: [{
    id: 'point-1', kind: 'point', name: '穴の中心', planeId: DEFAULT_WORK_PLANE_ID,
    at: { mode: 'absolute', x: number(3), y: number(4), z: number(0) },
  }] }] };
  const box = createPrimitiveFeature(withPoint, 'box');
  const part = appendSolid(withPoint, box);
  const hole: HoleFeature = { id: 'hole-1', kind: 'hole', name: '貫通穴', suppressed: false,
    targetFeatureId: box.id, face: { bodyFeatureId: box.id, index: 5, fingerprint: {
      kind: 'face', surfaceKind: 'plane', area: 400, position: [0, 0, 10], axis: [0, 0, 1], radius: null,
    } }, centers: [{ sketchId: sketch.id, pointFeatureId: 'point-1' }],
    diameter: number(4), depth: { kind: 'through' }, tiltAngle: number(0), tiltAzimuth: number(0) };
  return writePcadFile(appendSolid(part, hole), { savedAt: '2026-09-10T00:00:00.000Z' });
}

/** 長さというパラメータをX寸法に使う箱。形状・値の注入は行わない。 */
export function configurableBoxPartFile(): Uint8Array {
  const number = expressionValueFromNumber;
  const empty: PartDocument = { ...createEmptyPartDocument(), name: '構成の箱',
    parameters: [{ name: '長さ', value: number(20), unit: 'mm', description: '' }],
    configurations: [{ id: 'configuration-1', name: '既定', values: { 長さ: '20' } }],
    activeConfigurationId: 'configuration-1' };
  const primitive = createPrimitiveFeature(empty, 'box');
  if (primitive.shape.kind !== 'box') throw new Error('箱ではありません');
  const box = { ...primitive, shape: { ...primitive.shape, sizeX: { ...number(20), source: '長さ' } } };
  return writePcadFile(appendSolid(empty, box), { savedAt: '2026-09-10T00:00:00.000Z' });
}

/** 0/20/50/90mmに実頂点がある2つの箱。投影と選択は本物のOCCTで行う。 */
export function dimensionSeriesPartFile(): Uint8Array {
  const number = expressionValueFromNumber;
  let document = { ...createEmptyPartDocument(), name: '寸法列の基準部品' };
  for (const [center, width] of [[10, 20], [70, 40]]) {
    const primitive = createPrimitiveFeature(document, 'box', { kind: 'coordinate', value: {
      mode: 'absolute', x: number(center), y: number(0), z: number(0),
    } });
    if (primitive.shape.kind !== 'box') throw new Error('箱ではありません');
    document = appendSolid(document, { ...primitive, shape: { ...primitive.shape, sizeX: number(width) } });
  }
  return writePcadFile(document, { savedAt: '2026-09-10T00:00:00.000Z' });
}

/**
 * 保存した図面の加工の注記を、参照元に保存した部品の実フィーチャーと並べて読む。noteKind は型の印(machiningNoteKind)、
 * featureKind・entry は由来の id(machiningFeatureId)が指すフィーチャーの種類と穴の入口。featureSchema は版32かどうか。
 * texts は加工の注記(由来の id を持つ注記)ごとの保存した text で、注記の並びのまま。
 */
export async function savedMachiningNotes(bytes: Uint8Array): Promise<{
  readonly featureSchema: boolean; readonly schemaVersion: number; readonly priorSchemaVersion: number | null;
  readonly notes: readonly { readonly id: string; readonly noteKind: string | null; readonly featureKind: string | null; readonly entry: string | null }[];
  readonly texts: readonly string[];
}> {
  const read = await readDrawingBundle(bytes);
  if (!read.ok) throw new Error(`図面を読めません: ${read.error.message}`);
  const { document, source } = read;
  if (source.sourceKind !== 'part') throw new Error('図面の参照元が部品ではありません');
  const notes = document.annotations.flatMap((annotation) => {
    if (annotation.machiningFeatureId === undefined) return [];
    const feature = source.document.solids.find((item) => item.id === annotation.machiningFeatureId);
    return [{ id: annotation.id, noteKind: annotation.machiningNoteKind ?? null, featureKind: feature?.kind ?? null,
      entry: feature?.kind === 'hole' ? feature.entry?.kind ?? 'plain' : null }];
  });
  return { featureSchema: document.schemaVersion === DRAWING_FEATURE_SCHEMA, schemaVersion: document.schemaVersion,
    priorSchemaVersion: document.priorDrawingSchemaVersion ?? null, notes,
    texts: document.annotations.flatMap((annotation) => annotation.machiningFeatureId === undefined ? [] : [annotation.text]) };
}

/**
 * 同じ図面から型の印(machiningNoteKind)だけを外し、印が入る前の版(withDrawingFeatureSchema が戻す版)で書き直す。
 * 由来の id・参照元・位置・文字の高さはそのまま。由来を持つのに印の無い注記が元から在れば、作り方が違うので止める。
 */
export async function legacyMachiningNoteDrawing(bytes: Uint8Array): Promise<Uint8Array> {
  const read = await readDrawingBundle(bytes);
  if (!read.ok) throw new Error(`図面を読めません: ${read.error.message}`);
  const annotations = read.document.annotations.map(({ machiningNoteKind, ...annotation }) => {
    if (annotation.machiningFeatureId !== undefined && machiningNoteKind === undefined) throw new Error(`${annotation.id} に型の印がありません`);
    return annotation;
  });
  const legacy = withDrawingFeatureSchema({ ...read.document, annotations }, DRAWING_SCHEMA_VERSION);
  if (legacy.schemaVersion === DRAWING_FEATURE_SCHEMA) throw new Error('型の印を外しても版32のままです');
  return writeDrawingBundle(legacy, { source: read.source, savedAt: '2026-11-01T00:00:00.000Z' });
}
