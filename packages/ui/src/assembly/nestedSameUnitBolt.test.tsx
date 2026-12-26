/**
 * 同じ部分組立の中の 2 部品を、3D で 4 面を押して締結する(X-20)。部分組立 unit(通し穴の板 plate と、向かい合わせの板 cover)を A と B に
 * 置き、A の中だけを締結すると、A が使う定義の写しだけにボルトとナットが入り、保存と読み戻しで残る。光線の当たりだけを固定にし、
 * 押下の聞き手・下書き・予告・締結の窓の確定・履歴は本物を通す(nestedBoltedJointPointer.test.tsx と同じ考え)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, appendFeature, appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createEmptyPartDocument,
  createPointFeature, DEFAULT_COMPONENT_PLACEMENT, embedPart, EMPTY_PART_LIBRARY, replaceSketch, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type HoleFaceOrigin, type HoleFeature, type Placement,
  type PrimitiveFeature, type SolidBody, type SubShapeRef,
} from '@pointercad/model';
import React, { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { attachAssemblyInteraction } from '../viewport/attachAssemblyInteraction.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { jointOccurrenceInputsOf } from '../viewport/pickJointOccurrence.js';
import { BoltedJointPopover } from './BoltedJointPopover.js';

interface ControlProps {
  readonly children?: React.ReactNode;
  readonly onSubmit?: (event: { readonly preventDefault: () => void }) => void;
}

/** 本物の締結の窓を描き、送信の処理を取り出して呼ぶ。 */
function submitPopover(): void {
  let submit: ControlProps['onSubmit'];
  function collect(node: React.ReactNode): void {
    if (!isValidElement<ControlProps>(node)) return;
    if (node.props.onSubmit !== undefined) submit = node.props.onSubmit;
    React.Children.forEach(node.props.children, collect);
  }
  function Probe(): React.JSX.Element | null {
    const tree = BoltedJointPopover();
    collect(tree);
    return tree;
  }
  renderToStaticMarkup(<Probe />);
  if (submit === undefined) throw new Error('締結の窓が必要');
  submit({ preventDefault: vi.fn() });
}

const value = expressionValueFromNumber;
const FLIPPED: Placement = { position: [value(0), value(20), value(0)], rotation: [1, 0, 0, 0] };
const APART: Placement = { position: [value(0), value(0), value(100)], rotation: [0, 0, 0, 1] };

/** 厚さ 10 の板の通し穴 9。面 1 は穴の壁、面 2 は上の合わせ面。 */
async function openFixture() {
  let part = createEmptyPartDocument();
  const sketch = part.sketches[0];
  if (sketch === undefined) throw new Error('スケッチが必要');
  const point = createPointFeature(sketch, absoluteCoordinate(20, 10, 0));
  part = replaceSketch(part, appendFeature(sketch, point));
  const base: PrimitiveFeature = { id: 'base-1', name: '板', kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, -10) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: value(40), sizeY: value(20), sizeZ: value(10) } };
  const entry: SubShapeRef = { bodyFeatureId: base.id, index: 0,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 800, position: [20, 10, 0], axis: [0, 0, 1], radius: null } };
  const hole: HoleFeature = { id: 'hole-1', name: '通し穴', kind: 'hole', suppressed: false,
    targetFeatureId: base.id, face: entry, centers: [{ sketchId: sketch.id, pointFeatureId: point.id }],
    diameter: value(9), depth: { kind: 'through' }, tiltAngle: value(0), tiltAzimuth: value(0) };
  part = appendSolid(appendSolid(part, base), hole);
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'plate.pcad', 'plate.pcad');
  const component = (id: string, source: ComponentSource, placement: Placement): AssemblyComponent =>
    ({ id, name: id, placement, source, fixed: false, visible: true, suppressed: false });
  const plate: ComponentSource = { kind: 'part', partRef: embedded.partRef };
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'),
    components: [component('plate', plate, DEFAULT_COMPONENT_PLACEMENT), component('cover', plate, FLIPPED)] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  useAppStore.getState().openAssembly({ ...createAssemblyDocument('root'),
    components: [component('A', owner, DEFAULT_COMPONENT_PLACEMENT), component('B', owner, APART)] },
  { ...embedded.library, assemblies: new Map([['unit', unit]]) });
  const { assembly: opened, assemblyLibrary: library } = useAppStore.getState();
  if (opened === null) throw new Error('組立が必要');
  const wall: HoleFaceOrigin = { kind: 'hole-face', featureId: hole.id,
    center: { sketchId: sketch.id, producer: { kind: 'point', featureId: point.id } },
    placement: { kind: 'original' }, stage: 'bore', role: 'wall' };
  const body: SolidBody = { featureId: hole.id, bodyKind: 'solid', isValid: true, volume: 8000 - 202.5 * Math.PI,
    faces: [
      { index: 0, surfaceKind: 'plane', area: 800, centroid: [20, 10, -10], axis: [0, 0, -1], radius: null,
        triangleOffset: 0, triangleCount: 0 },
      { index: 1, surfaceKind: 'cylinder', area: 90 * Math.PI, centroid: [20, 10, -5], axis: [0, 0, 1],
        axisOrigin: [20, 10, -5], cylinderSpan: [-5, 5], cylinderExterior: false, radius: 4.5,
        triangleOffset: 0, triangleCount: 0 },
      { index: 2, surfaceKind: 'plane', area: 800, centroid: [20, 10, 0], axis: [0, 0, 1], radius: null,
        triangleOffset: 0, triangleCount: 0 },
    ], edges: [], vertices: [], threadMarks: [],
    mesh: { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0),
      edgePositions: new Float32Array(0), triangleCount: 0 },
    origins: { version: 1, state: 'tracked', bindings: [
      { state: 'unique', current: { kind: 'face', index: 1 }, origin: { version: 1, shapeKind: 'face', identity: wall } },
      { state: 'unique', current: { kind: 'face', index: 2 }, origin: { version: 1, shapeKind: 'face',
        identity: { kind: 'box-face', featureId: base.id, role: 'top' } } },
    ] } };
  const source = jointOccurrenceInputsOf(opened, library);
  const resolved = resolveAssembly(opened, { library, subAssemblies: source.subAssemblies });
  expect(resolved.errors).toEqual([]);
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: opened, source, resolved,
    bodies: new Map([[embedded.partRef, [body]]]), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
  const hit = (leaf: 'plate' | 'cover', faceIndex: number): AssemblyMateFaceHit => ({ componentId: `A/${leaf}`, occurrencePath: ['A', leaf],
    partKey: embedded.partRef, bodyFeatureId: body.featureId, faceIndex });
  return { opened, unit, hit };
}

/** 4 面を順に押す。 */
function press(hits: readonly AssemblyMateFaceHit[]): void {
  let current: AssemblyMateFaceHit | null = null;
  const canvas = Object.assign(new EventTarget(), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const interaction = attachAssemblyInteraction(canvas, { pickAssemblyFace: vi.fn(() => current), pickComponent: vi.fn(() => null),
    worldToScreen: (point: readonly [number, number, number]): readonly [number, number] => [point[0], point[1] + point[2]] });
  try {
    for (const hit of hits) {
      current = hit;
      canvas.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }),
        { button: 0, buttons: 1, altKey: false, clientX: 50, clientY: 44, pointerId: 1, shiftKey: false }));
    }
  } finally { interaction.detach(); }
}

/** 置き場 `root` が使う部分組立の定義の名。 */
function refOf(root: 'A' | 'B'): string {
  const source = useAppStore.getState().assembly?.components.find(({ id }) => id === root)?.source;
  if (source?.kind !== 'subAssembly') throw new Error('部分組立が必要');
  return source.assemblyRef;
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('同じ部分組立の中の 2 部品の締結', () => {
  it('2 か所に置いた部分組立の A の中だけを締結し、B と根は変えず、保存と読み戻しで残る', async () => {
    const f = await openFixture();
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ dimensionSeries: 'annexJA', nominal: 'M8',
      engagementSource: '12', bottomClearanceSource: '2', protrusionSource: '2' });
    press([f.hit('plate', 1), f.hit('plate', 2), f.hit('cover', 1), f.hit('cover', 2)]);
    expect(useAppStore.getState().assemblyNestedBoltDraft?.picks.map(({ path }) => path)).toEqual(
      [['A', 'plate'], ['A', 'plate'], ['A', 'cover'], ['A', 'cover']]);
    const ready = useAppStore.getState().assemblyNestedBoltPreview;
    if (ready?.kind !== 'plan' || !ready.result.ok) throw new Error(JSON.stringify(ready));
    expect([ready.result.plan.nominal, ready.result.plan.boltLength]).toEqual(['M8', 30]);
    submitPopover();
    const { assembly, assemblyLibrary, assemblyUndoStack } = useAppStore.getState();
    expect(assembly?.components.map(({ id }) => id)).toEqual(['A', 'B']);
    expect(refOf('B')).toBe('unit');
    expect(assemblyLibrary.assemblies?.get('unit')).toBe(f.unit);
    expect(refOf('A')).not.toBe('unit');
    const changed = assemblyLibrary.assemblies?.get(refOf('A'));
    const added = changed?.components.slice(2) ?? [];
    expect(added.map(({ placement }) => placement.position.map((entry) => entry.value))).toEqual([[20, 10, -10], [20, 10, 10]]);
    expect(changed?.boltedJoints?.map(({ componentIds }) => componentIds)).toEqual([added.map(({ id }) => id)]);
    expect(assemblyUndoStack?.past).toHaveLength(1);
    if (assembly === null) throw new Error('組立が必要');
    const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary)), 'assembly');
    if (!restored.ok || restored.bundle.kind !== 'assembly') throw new Error('読み戻せない');
    const saved = restored.bundle.embeddedAssemblies.get(refOf('A'))?.document;
    expect(saved?.components.map(({ id }) => id)).toEqual(changed?.components.map(({ id }) => id));
    expect(saved?.boltedJoints).toEqual(changed?.boltedJoints);
    expect(restored.bundle.embeddedAssemblies.get('unit')?.document.components).toHaveLength(2);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(f.opened);
  });
});
