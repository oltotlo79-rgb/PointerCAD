/**
 * S-04 の「分解の段の終わりの位置で図を描く」を、図面の元を組む所の分解の口（prepareAssemblyDrawingSource.ts:85-108 の
 * explosionForStep）そのもので見る。小さな組立（同じ箱の部品 2 つ）と分解の段 2 つから、段ごとの終わりの配置と図の中心を、
 * 手で出した値と比べる。
 * 形状計算は ui から読めない（ui の package.json に kernel が無い）ので、計算部の出口だけを、図面の単体
 * attachDrawing.test.ts:31-58 と同じ形の手作りの箱で渡す。部品の解決（recomputePart）、組立の解き、分解の配置、
 * 部品ごとの配置の展開、図の中心の計算は本物を通す。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, createEmptyPartDocument, DEFAULT_COMPONENT_PLACEMENT, embedPart, EMPTY_PART_LIBRARY,
  emptyEmbeddedPartAttachments, recomputePart, type AssemblyDocument, type AssemblyKernelBridge, type PartDocument,
  type SolidBody,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { prepareAssemblyDrawingSource } from './prepareAssemblyDrawingSource.js';

const part: PartDocument = { ...createEmptyPartDocument(), solids: [{ id: 'imported-1', name: 'STEP',
  kind: 'importedSolid', suppressed: false, shapeRef: 'shape-1', bodyKind: 'solid',
  source: { format: 'step', fileName: 'source.step', unit: 'mm', byteLength: 1 } }] };

// 部品の箱は、どの軸も 0〜10（図の中心は頂点の座標の最小と最大だけを読む。model の drawing/sourceCenter.ts:6-17）。
const box: SolidBody = { featureId: 'imported-1', mesh: { positions: new Float32Array([0, 0, 0, 10, 10, 10]),
  normals: new Float32Array(), indices: new Uint32Array(), edgePositions: new Float32Array(), triangleCount: 0 },
  volume: 1000, isValid: true, bodyKind: 'solid', faces: [], edges: [], vertices: [], threadMarks: [] };

/** 計算部の出口だけの代わり。作った段の鍵を覚え、形の有無はその鍵で答える。 */
function engine(): AssemblyKernelBridge {
  const keys = new Set<string>();
  return {
    recomputeSolids: (steps) => {
      for (const step of steps) keys.add(step.key);
      return Promise.resolve({ bodies: [box], failures: [], cacheHits: 0, cancelled: false });
    },
    checkShapeAvailability: (partId, requested) => Promise.resolve({ partId, missingKeys: requested.filter((key) => !keys.has(key)) }),
    releasePart: () => Promise.resolve(),
    tessellateSketchFaces: () => Promise.resolve({ mesh: { faces: [] }, failures: [] }),
    offsetSketchCurves: () => Promise.resolve({ results: [], failures: [] }),
    projectSketchCurves: () => Promise.resolve({ results: [], failures: [] }),
    sectionSketchCurves: () => Promise.resolve({ results: [], failures: [] }),
    measure: () => Promise.resolve({ kind: 'failed', message: 'unused' }),
    exportShapes: () => Promise.resolve({ kind: 'failed', message: 'unused' }),
    importShape: () => Promise.resolve({ kind: 'failed', message: 'unused' }),
    inspectPrintability: () => Promise.resolve({ kind: 'failed', message: 'unused' }),
    dispose: () => undefined,
  };
}

/** 箱 2 つ（(0,0,0) と (0,20,0)）と、分解の段 2 つ（step-1: 0〜0.5 で 1 つ目を x へ 30、step-2: 0.5〜1 で 2 つ目を z へ 20）。 */
async function explodedAssembly() {
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'part.pcad', '', {
    attachments: { ...emptyEmbeddedPartAttachments(), shapes: new Map([['shape-1', Uint8Array.of(1)]]) },
  });
  const document: AssemblyDocument = { ...createAssemblyDocument('分解の組立'), components: [0, 20].map((y, index) => ({
    id: `component-${index + 1}`, name: `箱:${index + 1}`, source: { kind: 'part', partRef: embedded.partRef },
    placement: { ...DEFAULT_COMPONENT_PLACEMENT, position: [expressionValueFromNumber(0), expressionValueFromNumber(y), expressionValueFromNumber(0)] },
    fixed: index === 0, visible: true, suppressed: false,
  })), presentation: [
    { id: 'step-1', name: '分解1', start: 0, end: 0.5, body: { kind: 'explode', componentIds: ['component-1'],
      direction: { kind: 'world', axis: 'x' }, distance: expressionValueFromNumber(30) } },
    { id: 'step-2', name: '分解2', start: 0.5, end: 1, body: { kind: 'explode', componentIds: ['component-2'],
      direction: { kind: 'world', axis: 'z' }, distance: expressionValueFromNumber(20) } },
  ] };
  return { sourceKind: 'assembly' as const, document, library: embedded.library };
}

async function prepared() {
  const source = await explodedAssembly();
  const bridge = engine();
  const { result } = await prepareAssemblyDrawingSource(source, 'source-1', 'drawing-1', bridge,
    (document, options) => recomputePart(document, bridge, options), () => false, () => undefined);
  const explosionForStep = result.explosionForStep;
  if (explosionForStep === undefined) throw new Error('分解の段の口がありません');
  return { source, result, explosionForStep };
}

type Placed = readonly { readonly occurrenceId: string; readonly placement: { readonly position: readonly number[] } }[];

/** 部品ごとの置き場所（手で出した座標と、桁落ちの無い 12 桁で比べる）。 */
function expectPositions(instances: Placed, expected: readonly (readonly [string, number, number, number])[]): void {
  expect(instances.map((instance) => instance.occurrenceId)).toEqual(expected.map(([id]) => id));
  instances.forEach((instance, index) => {
    const [, x, y, z] = expected[index];
    expect(instance.placement.position[0]).toBeCloseTo(x, 12);
    expect(instance.placement.position[1]).toBeCloseTo(y, 12);
    expect(instance.placement.position[2]).toBeCloseTo(z, 12);
  });
}

/** 分解しない図の部品ごとの置き場所（型では省ける欄なので、無ければ落とす）。 */
function baseInstances(result: { readonly instances?: Placed }): Placed {
  if (result.instances === undefined) throw new Error('分解しない図の部品の置き場所がありません');
  return result.instances;
}

describe('分解の段の終わりの位置（S-04、prepareAssemblyDrawingSource.ts:85-108）', () => {
  it('分解しない図: 箱は置いたまま (0,0,0)・(0,20,0) で、中心は ((0+10)/2, (0+30)/2, (0+10)/2) = (5,15,5)', async () => {
    const { result } = await prepared();
    expectPositions(baseInstances(result), [['component-1', 0, 0, 0], ['component-2', 0, 20, 0]]);
    expect(result.center).toEqual([5, 15, 5]);
  });

  it('step-1 の終わり（t = 0.5）: 1 つ目だけ x へ 30 離れ、2 つ目の段はまだ始まらない。中心は (20,15,5)', async () => {
    const { result, explosionForStep } = await prepared();
    const frame = explosionForStep('step-1');
    if (frame === null) throw new Error('step-1 の図を組めません');
    expectPositions(frame.instances, [['component-1', 30, 0, 0], ['component-2', 0, 20, 0]]);
    expect(frame.dimensionInstances.map((instance) => instance.bodyId)).toEqual(result.bodyIds.concat(result.bodyIds));
    expect(frame.center).toEqual([20, 15, 5]);
  });

  it('step-2 の終わり（t = 1）: 前の段の 30 を保ったまま、2 つ目が z へ 20 離れる。中心は (20,15,15)', async () => {
    const { explosionForStep } = await prepared();
    const frame = explosionForStep('step-2');
    if (frame === null) throw new Error('step-2 の図を組めません');
    expectPositions(frame.instances, [['component-1', 30, 0, 0], ['component-2', 0, 20, 20]]);
    expect(frame.center).toEqual([20, 15, 15]);
  });

  it('同じ段は 2 度目に組み直さず同じ物を返し、分解しない図と元の組立の配置は変えない。無い段は null', async () => {
    const { source, result, explosionForStep } = await prepared();
    const first = explosionForStep('step-1');
    expect(first).not.toBeNull();
    expect(explosionForStep('step-1')).toBe(first);
    expect(explosionForStep('step-9')).toBeNull();
    expectPositions(baseInstances(result), [['component-1', 0, 0, 0], ['component-2', 0, 20, 0]]);
    expect(source.document.components.map((component) => component.placement.position[0].value)).toEqual([0, 0]);
  });
});
