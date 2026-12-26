/**
 * 組立の中で部品を直す間に、3D で部分組立の中の部品の面を押して、作図面・穴の中心・輪郭を写す(X-20)。帯の釦と同じ命令
 * (setPartEditContextPick)で待ち、実際の入力の聞き手へ押下を送る。同じ板を A(原点)と B(0, 100, 50)に置き、B だけを押す。
 * 面の輪郭の投影は検査の中の偽物で、渡された作図面(板の座標)の上に 10 角の外形と、中心 (4, 5)・半径 2 の穴を返す。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createEmptyPartDocument, embedPart,
  emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, resolveAssembly, resolveSketch,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type CoordinateInput, type JointOccurrenceInputs, type PartDocument,
  type PrimitiveFeature, type ResolvedCurve, type SolidBody, type Vec3,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssemblyFaceProjection } from '../store/assemblySlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { attachAssemblyInteraction } from '../viewport/attachAssemblyInteraction.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { planeBody } from './filletWeldBodies.testSupport.js';

/** 上面 z=3 の平らな面 1 枚。輪郭の写しは面の出どころを求めるので、箱の上面の出どころを付ける。 */
const SHAPE = planeBody([[0, 0, 3], [10, 0, 3], [10, 10, 3], [0, 10, 3]], [0, 0, 1]);
const BODY: SolidBody = { ...SHAPE, faces: SHAPE.faces.map((face) => ({ ...face,
  planarBasis: { origin: [0, 0, 3], xAxis: [1, 0, 0], yAxis: [0, 1, 0], normal: [0, 0, 1] } })),
origins: { version: 1, state: 'tracked', bindings: [{ state: 'unique', current: { kind: 'face', index: 0 },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: SHAPE.featureId, role: 'top' } } }] } };

const project: AssemblyFaceProjection = (_partKey, _body, _face, plane) => {
  const z = plane.origin[2];
  const corners: readonly Vec3[] = [[0, 0, z], [10, 0, z], [10, 10, z], [0, 10, z]];
  const hole: ResolvedCurve = { kind: 'arc', featureId: 'hole', center: [4, 5, z], normal: [0, 0, 1], xAxis: [1, 0, 0], radius: 2,
    startAngle: 0, endAngle: 2 * Math.PI };
  return Promise.resolve({ featureId: 'projection', holes: [[hole]], curves: corners.map((from, index): ResolvedCurve =>
    ({ kind: 'segment', featureId: `edge-${String(index)}`, from, to: corners[(index + 1) % corners.length] ?? from })) });
};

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

/** 根の腕 arm(5, 0, 0)を直し始めた状態にし、作図面 xy の空のスケッチが解けた所まで進める。 */
async function editArm(): Promise<{ readonly armRef: string; readonly plateRef: string; readonly press: () => void }> {
  const options = { importedAt: '2026-12-22T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() };
  const arm = await embedPart(EMPTY_PART_LIBRARY, boxPart('腕'), 'arm.pcad', './arm.pcad', options);
  const plate = await embedPart(arm.library, boxPart('板'), 'plate.pcad', './plate.pcad', options);
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [component('plate', { kind: 'part', partRef: plate.partRef })] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  const document: AssemblyDocument = { ...createAssemblyDocument('根'),
    components: [component('arm', { kind: 'part', partRef: arm.partRef }, 5), component('A', owner), component('B', owner, 0, 100, 50)] };
  const subAssemblies = new Map([['unit', unit]]);
  useAppStore.getState().openAssembly(document, { ...plate.library, assemblies: subAssemblies });
  const library = useAppStore.getState().assemblyLibrary;
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, requestedGeneration: 1, completedGeneration: 1, lastOutcome: 'success', recomputeCancelled: false,
    assemblyView: { sourceDocument: document, source, resolved: resolveAssembly(document, { library, subAssemblies }), projectContextFace: project,
      bodies: new Map([[arm.partRef, [BODY]], [plate.partRef, [BODY]]]), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
  expect(useAppStore.getState().beginAssemblyPartEdit('arm')).toBe(true);
  const { document: part, activeDocumentId } = useAppStore.getState();
  useAppStore.setState({ isComputing: false, requestedGeneration: 2, completedGeneration: 2, resolvedPartSketches: { document: part,
    activeDocumentId, generation: 2, sketches: part.sketches.map((sketch) => ({ sketchId: sketch.id, resolved: resolveSketch(sketch) })) } });
  const hit: AssemblyMateFaceHit = { componentId: 'B/plate', occurrencePath: ['B', 'plate'], partKey: plate.partRef,
    bodyFeatureId: BODY.featureId, faceIndex: 0 };
  const press = (): void => {
    const canvas = Object.assign(new EventTarget(), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }),
      ownerDocument: { defaultView: null } });
    const interaction = attachAssemblyInteraction(canvas, { pickAssemblyFace: vi.fn(() => hit), pickComponent: vi.fn(() => null),
      worldToScreen: (point: Vec3): readonly [number, number] => [point[0], point[1]] });
    try {
      canvas.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }),
        { button: 0, buttons: 1, altKey: false, clientX: 5, clientY: 5 }));
    } finally { interaction.detach(); }
  };
  return { armRef: arm.partRef, plateRef: plate.partRef, press };
}

function at(value: CoordinateInput): readonly number[] {
  if (value.mode !== 'absolute') throw new Error('絶対座標が必要');
  return [value.x.value, value.y.value, value.z.value];
}
function expectPoints(actual: readonly (readonly number[])[], expected: readonly Vec3[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((point, index) => { point.forEach((value, axis) => { expect(actual[index]?.[axis]).toBeCloseTo(value, 9); }); });
}

/** 保存して開き直した組立の中の、腕の部品。 */
async function savedArm(armRef: string): Promise<PartDocument> {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary)), 'assembly');
  const arm = restored.ok && restored.bundle.kind === 'assembly' ? restored.bundle.embeddedDocuments.get(armRef)?.document : undefined;
  if (arm === undefined) throw new Error('読み戻した腕が必要');
  return arm;
}

/** 待ちを始めて右の組の面を押し、写し終わるまで待つ。 */
async function pick(kind: 'plane' | 'holeCenters' | 'outline', press: () => void): Promise<void> {
  useAppStore.getState().setPartEditContextPick(kind);
  expect(useAppStore.getState().partEdit?.contextPick).toEqual({ kind });
  press();
  await vi.waitFor(() => { expect(useAppStore.getState().partEdit?.contextPick).toBeNull(); });
}

beforeEach(resetTestStore);

describe('部分組立の中の部品の面を 3D で押して写す', () => {
  it('作図面: 押した配置の面を直す部品の座標で写し、その配置への道を持つ結び付けを作り、保存と読み戻しで残る', async () => {
    const { armRef, plateRef, press } = await editArm();
    await pick('plane', press);
    const { document, workPlaneId, assembly } = useAppStore.getState();
    expect(document.references.some(({ id }) => id === workPlaneId)).toBe(true);
    expectPoints(document.references.flatMap((feature) => feature.kind === 'referencePoint' && feature.definition.kind === 'coordinate'
      ? [at(feature.definition.at)] : []), [[-5, 100, 53], [-4, 100, 53], [-5, 101, 53]]);
    expect(assembly?.contextReferences).toHaveLength(1);
    expect(assembly?.contextReferences).toMatchObject([{ targetComponentId: 'arm', targetReferenceId: workPlaneId,
      sourceComponentId: 'B', sourcePath: ['plate'], source: { bodyFeatureId: BODY.featureId, index: 0 },
      plane: { targetPartRef: armRef, sourcePartRef: plateRef } }]);
    expect(assembly?.contextReferences?.[0]?.targetPath).toBeUndefined();
    expect((await savedArm(armRef)).references).toEqual(document.references);
  });

  it('穴の中心: 押した配置の穴の中心だけを、今の作図面へ点として写す', async () => {
    const { armRef, press } = await editArm();
    await pick('holeCenters', press);
    const { sketch } = useAppStore.getState();
    expect(sketch.features.map(({ kind }) => kind)).toEqual(['point']);
    expectPoints(sketch.features.flatMap((feature) => feature.kind === 'point' ? [at(feature.at)] : []), [[-1, 105, 0]]);
    expect((await savedArm(armRef)).sketches).toEqual(useAppStore.getState().document.sketches);
  });

  it('輪郭: 押した配置の外形と穴を、今の作図面へ穴つきの面として写す', async () => {
    const { armRef, press } = await editArm();
    await pick('outline', press);
    const { sketch, assemblyUndoStack } = useAppStore.getState();
    expect(sketch.features.map(({ kind }) => kind)).toEqual(['line', 'line', 'line', 'line', 'arc', 'face']);
    expectPoints(sketch.features.flatMap((feature) => feature.kind === 'line' ? [at(feature.from)] : []),
      [[-5, 100, 0], [5, 100, 0], [5, 110, 0], [-5, 110, 0]]);
    expectPoints(sketch.features.flatMap((feature) => feature.kind === 'arc' ? [at(feature.center)] : []), [[-1, 105, 0]]);
    const face = sketch.features.find((feature) => feature.kind === 'face');
    expect(face?.kind === 'face' ? face.holes : undefined).toHaveLength(1);
    expect(assemblyUndoStack?.past).toHaveLength(1);
    expect((await savedArm(armRef)).sketches).toEqual(useAppStore.getState().document.sketches);
  });
});
