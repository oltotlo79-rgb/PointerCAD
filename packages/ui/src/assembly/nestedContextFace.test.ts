/**
 * 組立の中で部品を直す間に、部分組立の中の部品の面を作図面の下敷きに写す(X-20)。押した配置の世界の位置から、直す部品の座標へ移す。
 * ここの面には出どころが無いので結ばない。面を写すだけにし、付いて動かない事を知らせる。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createEmptyPartDocument, embedPart, emptyEmbeddedPartAttachments,
  EMPTY_PART_LIBRARY, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type JointOccurrenceInputs, type PartDocument, type PrimitiveFeature,
  type SolidBody,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { pickedContextFace } from './assemblyContextGeometry.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { copyPickedAssemblyPlane } from './partEditPlaneCopy.js';

/** 上面 z=3 の平らな面 1 枚。面の原点は部品の (0, 0, 3)。 */
const SHAPE = planeBody([[0, 0, 3], [10, 0, 3], [10, 10, 3], [0, 10, 3]], [0, 0, 1]);
const BODY: SolidBody = { ...SHAPE, faces: SHAPE.faces.map((face) => ({ ...face,
  planarBasis: { origin: [0, 0, 3], xAxis: [1, 0, 0], yAxis: [0, 1, 0], normal: [0, 0, 1] } })) };

function boxPart(name: string): PartDocument {
  const size = expressionValueFromNumber(10);
  const box: PrimitiveFeature = { id: 'extrude-1', name, kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  return appendSolid({ ...createEmptyPartDocument(), name }, box);
}
function component(id: string, source: ComponentSource, x = 0, y = 0, z = 0): AssemblyComponent {
  return { id, name: id, source, fixed: false, visible: true, suppressed: false,
    placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)], rotation: [0, 0, 0, 1] } };
}

/** 根の腕 arm(5, 0, 0)と、板 plate を持つ部分組立 unit を B(0, 100, 50)に置く(twice なら原点の A にも)。 */
async function open(twice: boolean) {
  const options = { importedAt: '2026-12-22T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() };
  const arm = await embedPart(EMPTY_PART_LIBRARY, boxPart('腕'), 'arm.pcad', './arm.pcad', options);
  const plate = await embedPart(arm.library, boxPart('板'), 'plate.pcad', './plate.pcad', options);
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [component('plate', { kind: 'part', partRef: plate.partRef })] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  const document: AssemblyDocument = { ...createAssemblyDocument('根'), components: [component('arm', { kind: 'part', partRef: arm.partRef }, 5),
    ...(twice ? [component('A', owner)] : []), component('B', owner, 0, 100, 50)] };
  const subAssemblies = new Map([['unit', unit]]);
  useAppStore.getState().openAssembly(document, { ...plate.library, assemblies: subAssemblies });
  const library = useAppStore.getState().assemblyLibrary;
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, requestedGeneration: 1, completedGeneration: 1, lastOutcome: 'success', recomputeCancelled: false,
    assemblyView: { sourceDocument: document, source, resolved: resolveAssembly(document, { library, subAssemblies }),
      bodies: new Map([[arm.partRef, [BODY]], [plate.partRef, [BODY]]]), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
  const nestedHit = (id: string): AssemblyMateFaceHit => ({ componentId: `${id}/plate`, occurrencePath: [id, 'plate'], partKey: plate.partRef,
    bodyFeatureId: 'extrude-1', faceIndex: 0 });
  const armHit: AssemblyMateFaceHit = { componentId: 'arm', partKey: arm.partRef, bodyFeatureId: 'extrude-1', faceIndex: 0 };
  return { nestedHit, armHit };
}

/** 直している部品の、写した作図面を決める 3 つの点。 */
function copiedPoints(): readonly (readonly number[])[] {
  return useAppStore.getState().document.references.flatMap((feature) => feature.kind === 'referencePoint'
    && feature.definition.kind === 'coordinate' && feature.definition.at.mode === 'absolute'
    ? [[feature.definition.at.x.value, feature.definition.at.y.value, feature.definition.at.z.value]] : []);
}

function expectPoints(actual: readonly (readonly number[] | undefined)[], expected: readonly (readonly number[])[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((point, index) => { point.forEach((value, axis) => { expect(actual[index]?.[axis]).toBeCloseTo(value, 9); }); });
}

async function copyPlane(hit: AssemblyMateFaceHit): Promise<void> {
  useAppStore.getState().setPartEditContextPick('plane');
  copyPickedAssemblyPlane(hit);
  await vi.waitFor(() => { expect(useAppStore.getState().partEdit?.contextPick).toBeNull(); });
}

beforeEach(resetTestStore);

describe('部分組立の中の部品の面を下敷きに写す', () => {
  it('同じ部品を 2 か所に置いていても、押した配置の面を直す部品の座標で写し、結びは残さずに知らせる', async () => {
    const f = await open(true);
    expect(useAppStore.getState().beginAssemblyPartEdit('arm')).toBe(true);
    expectPoints(['A', 'B'].map((id) => pickedContextFace(useAppStore.getState(), ['arm'], f.nestedHit(id))?.pose.position),
      [[-5, 0, 0], [-5, 100, 50]]);
    await copyPlane(f.nestedHit('B'));
    expectPoints(copiedPoints(), [[-5, 100, 53], [-4, 100, 53], [-5, 101, 53]]);
    const state = useAppStore.getState();
    expect(state.document.references.find(({ id }) => id === state.workPlaneId)).toBeDefined();
    expect(state.assembly?.contextReferences ?? []).toEqual([]);
    expect(state.fileMessage).toEqual({ key: 'assembly.partEdit.planeCopiedOnce', failed: false });
  });

  it('部分組立の中の部品を直す時も、根の部品の面を写せる', async () => {
    const f = await open(false);
    expect(useAppStore.getState().beginAssemblyPartEdit('B/plate', ['B', 'plate'])).toBe(true);
    await copyPlane(f.armHit);
    expectPoints(copiedPoints(), [[5, -100, -47], [6, -100, -47], [5, -99, -47]]);
    expect(useAppStore.getState().assembly?.contextReferences ?? []).toEqual([]);
  });

  it('道の先の部品が無い・形の鍵が違う当たりは写さない', async () => {
    const f = await open(false);
    expect(useAppStore.getState().beginAssemblyPartEdit('arm')).toBe(true);
    for (const hit of [f.nestedHit('A'), { ...f.nestedHit('B'), partKey: 'other' }, { ...f.nestedHit('B'), occurrencePath: ['arm'] as const }]) {
      expect(pickedContextFace(useAppStore.getState(), ['arm'], hit)).toBeNull();
    }
  });
});
