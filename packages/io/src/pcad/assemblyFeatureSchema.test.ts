/**
 * 組立の保存の版。直角・対称・幅の中央の合致と、固定の軸のジョイント(文書の軸)を使った組立だけが
 * ASSEMBLY_FEATURE_SCHEMA で書かれ(assemblyJson.ts:530-534・workerPoseDocument.ts:13・:20)、読み直せる。
 */
import {
  addComponent, ASSEMBLY_FEATURE_SCHEMA, createAssemblyDocument, createComponentFor,
  type AssemblyDocument, type Joint, type Mate, type MateTarget, type OriginElement,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const OPTIONS = { savedAt: '2026-12-13T00:00:00.000Z' };
const origin = (componentId: string, element: OriginElement): MateTarget => ({ kind: 'origin', componentId, element });

function twoParts(): AssemblyDocument {
  let document = createAssemblyDocument('組立');
  for (let index = 0; index < 2; index += 1) {
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'part-1' }, { partName: '板' }));
  }
  return document;
}

function mate(kind: Mate['kind'], extra: Partial<Mate> = {}): Mate {
  return { id: 'mate-1', name: '合致1', kind, a: origin('component-1', 'xy'), b: origin('component-2', 'xy'),
    flipped: false, suppressed: false, ...extra };
}

const BASE = twoParts();
const DATUM_JOINT: Joint = { id: 'joint-1', name: '歯車', kind: 'revolute', a: origin('component-2', 'z'),
  b: origin('joint-datum-1', 'z'), fixedDatumId: 'joint-datum-1', minValue: null, maxValue: null, suppressed: false };
const CASES: readonly { readonly name: string; readonly document: AssemblyDocument }[] = [
  { name: '直角', document: { ...BASE, mates: [mate('perpendicular', { a: origin('component-1', 'z'), b: origin('component-2', 'x') })] } },
  { name: '対称', document: { ...BASE, mates: [mate('symmetric', { oppositeB: origin('component-2', 'xz') })] } },
  { name: '幅の中央', document: { ...BASE,
    mates: [mate('width', { oppositeA: origin('component-1', 'xz'), oppositeB: origin('component-2', 'xz') })] } },
  { name: '固定の軸のジョイント', document: { ...BASE, joints: [DATUM_JOINT],
    jointDatums: [{ id: 'joint-datum-1', origin: [10, 0, 0], axis: [0, 0, 1], tangent: [1, 0, 0] }] } },
];

describe('組立の保存の版(直角・対称・幅の中央・固定の軸)', () => {
  it('使わない組立は新しい版を名乗らない', () => {
    expect(JSON.parse(writeAssemblyDocument(BASE, OPTIONS))).not.toMatchObject({ document: { schemaVersion: ASSEMBLY_FEATURE_SCHEMA } });
  });

  it.each(CASES)('$name を使うと新しい版で書かれ、読み直すと同じ中身で、書き直しても同じ文字になる', ({ document }) => {
    const text = writeAssemblyDocument(document, OPTIONS);
    expect(JSON.parse(text)).toMatchObject({ document: { schemaVersion: ASSEMBLY_FEATURE_SCHEMA } });
    const parsed = readAssemblyDocument(text);
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(parsed.document).toMatchObject({ mates: document.mates, joints: document.joints });
    expect(writeAssemblyDocument(parsed.document, OPTIONS)).toBe(text);
  });
});
