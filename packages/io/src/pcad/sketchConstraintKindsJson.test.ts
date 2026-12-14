import { expressionValueFromNumber as num } from '@pointercad/expression';
import {
  absoluteCoordinate,
  createEmptyPartDocument,
  replaceSketch,
  SKETCH_CONSTRAINT_KINDS,
  type ConstraintTarget,
  type PartDocument,
  type SketchConstraint,
  type SketchConstraintKind,
  type SketchDocument,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { parseDocument, serializeDocument } from './documentJson.js';
import { isRecord } from './guards.js';

const SAVED_AT = '2026-12-13T00:00:00.000Z';

/** FR-1175（T-01）で足した 6 種。保存の版は documentJson.test.ts の「T-01 の拘束 6 種の保存と開き直し」が見る。 */
type NewKind = 'collinear' | 'arcTangent' | 'horizontalPoints' | 'verticalPoints' | 'arcLength' | 'curvatureJoin';
type OldKind = Exclude<SketchConstraintKind, NewKind>;
const NEW_KINDS: readonly NewKind[] = ['collinear', 'arcTangent', 'horizontalPoints', 'verticalPoints', 'arcLength', 'curvatureJoin'];
const OLD_KINDS: readonly OldKind[] = [
  'coincident', 'midpoint', 'pointOnCurve', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'tangent', 'concentric',
  'equal', 'symmetric', 'fix', 'horizontalDistance', 'verticalDistance', 'distance', 'angle', 'radius', 'diameter',
];

const point = (pointId: string): ConstraintTarget => ({ kind: 'point', pointId });
const curve = (featureId: string): ConstraintTarget => ({ kind: 'curve', element: { featureId } });

// 古い種類ごとに 1 つ。Record なので、見本の書き漏れは型検査で落ちる。
const OLD: Readonly<Record<OldKind, SketchConstraint>> = {
  coincident: { id: 'coincident', name: '一致', kind: 'coincident', a: point('p'), b: point('q') },
  midpoint: { id: 'midpoint', name: '中点', kind: 'midpoint', a: point('p'), b: curve('l1') },
  pointOnCurve: { id: 'pointOnCurve', name: '線上', kind: 'pointOnCurve', a: point('p'), b: curve('c1') },
  horizontal: { id: 'horizontal', name: '水平', kind: 'horizontal', target: curve('l1') },
  vertical: { id: 'vertical', name: '垂直', kind: 'vertical', target: curve('l1') },
  parallel: { id: 'parallel', name: '平行', kind: 'parallel', a: curve('l1'), b: curve('l2') },
  perpendicular: { id: 'perpendicular', name: '直角', kind: 'perpendicular', a: curve('l1'), b: curve('l2') },
  tangent: { id: 'tangent', name: '接線', kind: 'tangent', line: curve('l1'), circle: curve('c1') },
  concentric: { id: 'concentric', name: '同心', kind: 'concentric', a: curve('c1'), b: curve('c2') },
  equal: { id: 'equal', name: '等しい', kind: 'equal', a: curve('l1'), b: curve('l2') },
  symmetric: { id: 'symmetric', name: '対称', kind: 'symmetric', a: point('p'), b: point('q'), axis: { featureId: 'l1' } },
  fix: { id: 'fix', name: '固定', kind: 'fix', target: point('r') },
  horizontalDistance: { id: 'horizontalDistance', name: '横の距離', kind: 'horizontalDistance', a: point('p'), b: point('q'),
    length: num(-4) },
  verticalDistance: { id: 'verticalDistance', name: '縦の距離', kind: 'verticalDistance', a: point('p'), b: point('q'),
    length: num(0) },
  distance: { id: 'distance', name: '距離', kind: 'distance', a: point('p'), b: point('q'), length: num(10) },
  angle: { id: 'angle', name: '角度', kind: 'angle', a: curve('l1'), b: curve('l2'), angle: num(30) },
  radius: { id: 'radius', name: '半径', kind: 'radius', target: curve('c1'), size: num(8) },
  diameter: { id: 'diameter', name: '直径', kind: 'diameter', target: curve('c1'), size: num(20) },
};

const FEATURES: SketchDocument['features'] = [
  { id: 'p', name: 'p', kind: 'point', planeId: 'xy', at: absoluteCoordinate(3, 4, 0) },
  { id: 'q', name: 'q', kind: 'point', planeId: 'xy', at: absoluteCoordinate(7, 1, 0) },
  { id: 'r', name: 'r', kind: 'point', planeId: 'xy', at: absoluteCoordinate(-5, -5, 0) },
  { id: 'l1', name: 'l1', kind: 'line', planeId: 'xy', from: absoluteCoordinate(0, 0, 0), to: absoluteCoordinate(6, 8, 0),
    construction: false },
  { id: 'l2', name: 'l2', kind: 'line', planeId: 'xy', from: absoluteCoordinate(1, 2, 0), to: absoluteCoordinate(9, 4, 0),
    construction: false },
  { id: 'c1', name: 'c1', kind: 'arc', planeId: 'xy', center: absoluteCoordinate(2, 3, 0), radius: num(5),
    startAngle: num(0), endAngle: num(360), construction: false },
  { id: 'c2', name: 'c2', kind: 'arc', planeId: 'xy', center: absoluteCoordinate(11, -4, 0), radius: num(7),
    startAngle: num(0), endAngle: num(360), construction: false },
];

function documentWith(constraints: readonly SketchConstraint[]): PartDocument {
  const base = createEmptyPartDocument();
  return replaceSketch(base, { ...base.sketches[0], features: FEATURES, constraints });
}

/** 封筒の版と、元の版の記録（新しい版を名乗った時だけ書かれる欄）。 */
function envelopeOf(text: string): { readonly schema: unknown; readonly prior: unknown } {
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error('封筒のはず');
  const document = raw['document'];
  if (!isRecord(document)) throw new Error('文書のはず');
  return { schema: raw['schema'], prior: document['priorExtrudeSchemaVersion'] };
}

function reopened(text: string): PartDocument {
  const parsed = parseDocument(text);
  if (!parsed.ok) throw new Error('読み込みに失敗しました');
  return parsed.document;
}

describe('古い拘束 18 種を表から回して書いて読む（網羅表 SKETCH_CONSTRAINT_KINDS）', () => {
  it('古い 18 種と T-01 の 6 種を並べると網羅表になり、見本の表の鍵は古い 18 種と同じ', () => {
    expect([...OLD_KINDS, ...NEW_KINDS]).toEqual([...SKETCH_CONSTRAINT_KINDS]);
    expect(Object.keys(OLD).sort()).toEqual([...OLD_KINDS].sort());
    for (const kind of OLD_KINDS) expect(OLD[kind].kind).toBe(kind);
  });

  it.each([...OLD_KINDS])('%s を 1 つだけ持つ部品: 書く → 読むで同じ拘束に戻り、封筒は文書の版のまま', (kind) => {
    const document = documentWith([OLD[kind]]);
    const text = serializeDocument(document, { savedAt: SAVED_AT });
    expect(envelopeOf(text)).toEqual({ schema: document.schemaVersion, prior: undefined });
    const restored = reopened(text);
    expect(restored.sketches[0].constraints).toEqual([OLD[kind]]);
    expect(serializeDocument(restored, { savedAt: SAVED_AT })).toBe(text);
  });

  it('18 種を 1 つの作図に入れても、並びのまま戻る', () => {
    const constraints = OLD_KINDS.map(kind => OLD[kind]);
    const text = serializeDocument(documentWith(constraints), { savedAt: SAVED_AT });
    expect(reopened(text).sketches[0].constraints).toEqual(constraints);
  });
});
