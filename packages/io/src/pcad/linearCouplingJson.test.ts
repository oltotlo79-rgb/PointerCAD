import { expressionValueFromNumber as num } from '@pointercad/expression';
import {
  ASSEMBLY_FEATURE_SCHEMA,
  createAssemblyDocument,
  type AssemblyComponent,
  type AssemblyDocument,
  type Joint,
  type MechanismCoupling,
  type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const SAVED_AT = '2026-12-13T00:00:00.000Z';

function faceRef(bodyFeatureId: string, index: number): SubShapeRef {
  return { bodyFeatureId, index,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200, position: [0, 0, 10], axis: [0, 0, 1], radius: null } };
}

function component(id: string, partRef: string, fixed: boolean): AssemblyComponent {
  return { id, name: `${partRef}:1`, source: { kind: 'part', partRef },
    placement: { position: [num(0), num(0), num(0)], rotation: [0, 0, 0, 1] }, fixed, visible: true, suppressed: false };
}

function joint(id: string, kind: Joint['kind'], low: number, high: number): Joint {
  return { id, name: id, kind, a: { kind: 'subShape', componentId: 'component-1', ref: faceRef('extrude-1', 4) },
    b: { kind: 'origin', componentId: 'component-2', element: 'z' }, minValue: num(low), maxValue: num(high), suppressed: false };
}

/** 部品 2 つと、回転 ja・2 本目のジョイント jb の組立。連動は引数のまま入れる。 */
function assemblyWith(secondKind: Joint['kind'], couplings?: readonly MechanismCoupling[]): AssemblyDocument {
  const base = createAssemblyDocument('組立1');
  return {
    ...base,
    components: [component('component-1', 'part-1', true), component('component-2', 'part-2', false)],
    joints: [joint('ja', 'revolute', 0, 360), joint('jb', secondKind, 0, 100)],
    ...(couplings === undefined ? {} : { mechanismCouplings: couplings }),
  };
}

function linear(kind: 'rackPinion' | 'leadScrew', dimension: number, direction: 1 | -1, offset: number): MechanismCoupling {
  // 欄の並びは、製品が連動を作る所(AssemblyPropertyPanel.tsx の common → kind → 寸法 → 向き)と読む所(readMechanismCoupling)
  // と同じ。書く所(serializeMechanismCoupling)は、渡した欄の並びによらず、欄ごとに決まった並びで書く。
  return { id: `${kind}-1`, jointAId: 'ja', jointBId: 'jb', referenceAngleA: 0, suppressed: false, kind,
    pitchOrRadiusMm: num(dimension), offsetMm: num(offset), direction };
}

/** 封筒（.pcada の document.json の外側）に書かれた版。 */
function envelopeSchema(text: string): unknown {
  const envelope: unknown = JSON.parse(text);
  return typeof envelope === 'object' && envelope !== null && 'schema' in envelope ? envelope.schema : undefined;
}

function reopen(text: string): AssemblyDocument {
  const result = readAssemblyDocument(text);
  if (!result.ok) throw new Error(`読み込みに失敗しました: ${result.error.code} / ${result.error.message}`);
  return result.document;
}

describe('直動の連動（ラックとピニオン・送りねじ。FR-1174、T-04）の保存と開き直し', () => {
  type Case = [string, MechanismCoupling];
  const cases: Case[] = [
    ['ラックとピニオン', linear('rackPinion', 20, 1, 1.5)],
    ['送りねじ（逆向き）', linear('leadScrew', 8, -1, 0)],
  ];
  it.each(cases)('%s: 書く → 読むで同じ連動に戻り、封筒は新しい版を名乗る', (_label, coupling) => {
    const document = assemblyWith('slider', [coupling]);
    const text = writeAssemblyDocument(document, { savedAt: SAVED_AT });
    expect(envelopeSchema(text)).toBe(ASSEMBLY_FEATURE_SCHEMA);
    const restored = reopen(text);
    expect(restored.mechanismCouplings).toEqual([coupling]);
    expect(restored.schemaVersion).toBe(ASSEMBLY_FEATURE_SCHEMA);
    // 開き直した文書をもう一度書くと、同じ文字列になる（同じ文書からは同じ文字列）。
    expect(writeAssemblyDocument(restored, { savedAt: SAVED_AT })).toBe(text);
  });

  it('直動の連動が無い組立（連動なし・歯車の連動だけ）は、新しい版を名乗らない', () => {
    const plain = assemblyWith('slider');
    const gearOnly = assemblyWith('revolute', [{ id: 'gear-1', kind: 'gear', jointAId: 'ja', jointBId: 'jb', ratio: num(-2),
      phaseDeg: num(0), referenceAngleA: 0, suppressed: false }]);
    for (const document of [plain, gearOnly]) {
      const text = writeAssemblyDocument(document, { savedAt: SAVED_AT });
      expect(envelopeSchema(text)).toBe(document.schemaVersion);
      expect(envelopeSchema(text)).not.toBe(ASSEMBLY_FEATURE_SCHEMA);
      expect(reopen(text).mechanismCouplings).toEqual(document.mechanismCouplings);
    }
  });
});
