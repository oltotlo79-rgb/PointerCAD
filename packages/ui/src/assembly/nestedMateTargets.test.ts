import {
  addComponent, createAssemblyDocument, createComponentFor, createEmptyPartDocument, EMPTY_PART_LIBRARY, mateTargetForOccurrence,
  resolveAssembly, resolvePart, setVisible,
  type AssemblyDocument, type JointOccurrencePath, type MateTarget, type PartDocument, type RigidPlacement, type SolidBody, type SubShapeRef,
} from '@pointercad/model';
import { expressionValueFromNumber } from '@pointercad/expression';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { attachAssemblyInteraction } from '../viewport/attachAssemblyInteraction.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { changeDimensionKind, commitDimensionDraft, startAssemblyDimension } from './assemblyDimensionActions.js';
import { assemblyDimensionValues } from './assemblyDimensionCommands.js';
import { AssemblyPropertyPanel } from './AssemblyPropertyPanel.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { commitMateDraft, startJoint, startMate } from './mateActions.js';
import { appendMateTarget, assemblyTargetId, commitJoint, createMateDraft, parseAssemblyTargetId } from './mateCommands.js';
import { MatePopover } from './MatePopover.js';
import { assemblyOccurrenceAt, mateTargetComponentName } from './mateTargetOccurrence.js';

/*
 * X-07: 合致と組立の寸法の相手に、部分組立の中の部品の面・辺を選ぶ。同じ部分組立(板 1 枚)を「左の組」(原点)と
 * 「右の組」(0, 100, 50)に置く。板は 1 辺 10 の正方形(z=0、法線 +z)で、画面の座標は世界の x・y をそのまま使う。
 */
const LEFT = 'A,1', RIGHT = 'B', LEAF = 'plate';
const PLATE_SHAPE = planeBody([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], [0, 0, 1]);
// planeBody は線分の配列を持たないので、辺の当たり判定に使う同じ 4 直線を渡す(pickJointOccurrence.test.ts と同じ作り)。
const PLATE: SolidBody = { ...PLATE_SHAPE,
  edges: PLATE_SHAPE.edges.map((edge, index) => ({ ...edge, segmentOffset: index, segmentCount: 1 })),
  mesh: { ...PLATE_SHAPE.mesh, edgePositions: new Float32Array(PLATE_SHAPE.edges.flatMap((edge) => [...edge.start, ...edge.end])) } };
const PART: PartDocument = { ...createEmptyPartDocument(), solids: [{ id: 'extrude-1', name: '板', kind: 'importedSolid',
  suppressed: false, shapeRef: 'plate-shape', bodyKind: 'solid', source: { format: 'step', fileName: 'plate.step', unit: 'mm', byteLength: 1 } }] };

const faceRef = (index: number): SubShapeRef => ({ bodyFeatureId: 'extrude-1', index, fingerprint: {
  kind: 'face', surfaceKind: 'plane', area: 1, position: [5, 5, 0], axis: [0, 0, 1], radius: null } });
const nested = (id: string, index = 0): MateTarget => mateTargetForOccurrence([id, LEAF], faceRef(index));

function unitsDocument(): AssemblyDocument {
  let document = createAssemblyDocument('根');
  for (const [id, name, y, z] of [[LEFT, '左の組', 0, 0], [RIGHT, '右の組', 100, 50]] as const) {
    document = addComponent(document, { ...createComponentFor(document, { kind: 'subAssembly', assemblyRef: 'unit' }, { name,
      placement: { position: [expressionValueFromNumber(0), expressionValueFromNumber(y), expressionValueFromNumber(z)], rotation: [0, 0, 0, 1] } }), id });
  }
  return document;
}

function publishView(): void {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  const resolved = resolveAssembly(assembly, { library: assemblyLibrary, subAssemblies: assemblyLibrary.assemblies,
    resolvedParts: new Map([['plate-part', resolvePart(PART, { importedShapes: new Map([['plate-shape', Uint8Array.of(1)]]) })]]) });
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: assembly, resolved, bodies: new Map([['plate-part', [PLATE]]]),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
}

function openUnits(document: AssemblyDocument = unitsDocument()): AssemblyDocument {
  const empty = createAssemblyDocument('子');
  const unit = addComponent(empty, { ...createComponentFor(empty, { kind: 'part', partRef: 'plate-part' }, { name: '板' }), id: LEAF });
  useAppStore.getState().openAssembly(document, { ...EMPTY_PART_LIBRARY, parts: new Map([['plate-part', PART]]), assemblies: new Map([['unit', unit]]) });
  publishView();
  return document;
}

function solved() {
  const { assembly, assemblyView } = useAppStore.getState();
  if (assembly === null || assemblyView === null) throw new Error('組立の表示が必要');
  return { document: assembly, view: assemblyView };
}

const faceHit = (id: string): AssemblyMateFaceHit => ({ componentId: `${id}/${LEAF}`, partKey: 'plate-part', bodyFeatureId: 'extrude-1',
  faceIndex: 0, occurrencePath: [id, LEAF] });

/** 実際の入力の聞き手へ押下を送る(three とブラウザは起こさない)。面の当たりは y<50 が左の組、それより上が右の組。 */
function press(points: readonly (readonly [number, number])[], hitAt = (y: number) => faceHit(y < 50 ? LEFT : RIGHT)): void {
  const canvas = Object.assign(new EventTarget(), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }),
    ownerDocument: { defaultView: null } });
  const interaction = attachAssemblyInteraction(canvas, { pickAssemblyFace: vi.fn((_x: number, y: number) => hitAt(y)), pickComponent: vi.fn(() => null),
    worldToScreen: (point: readonly [number, number, number]): readonly [number, number] => [point[0], point[1]] });
  try {
    for (const [clientX, clientY] of points) {
      canvas.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }),
        { button: 0, buttons: 1, altKey: false, clientX, clientY }));
    }
  } finally { interaction.detach(); }
}

function draftTargets(): readonly MateTarget[] {
  return useAppStore.getState().assemblyMateDraft?.targets ?? [];
}

beforeEach(resetTestStore);

describe('部分組立の中の部品の面・辺を 3D の画面で選ぶ', () => {
  it('合致の下書きで 2 つの組の板の面を押すと、根からの道を持つ相手になり、名を「外 / 中」で出し、合致の文書に入る', () => {
    openUnits();
    startMate('coincident');
    press([[5, 5], [5, 105]]);
    expect(draftTargets()).toMatchObject([
      { kind: 'subShape', componentId: LEFT, path: [LEAF], ref: { bodyFeatureId: 'extrude-1', index: 0 } },
      { kind: 'subShape', componentId: RIGHT, path: [LEAF], ref: { bodyFeatureId: 'extrude-1', index: 0 } }]);
    const popover = renderCurrentStore(MatePopover);
    expect(popover).toContain(`左の組 / 板 / ${t('selection.kind.face')}`);
    expect(popover).toContain(`右の組 / 板 / ${t('selection.kind.face')}`);
    const targets = draftTargets();
    expect(commitMateDraft()).toMatchObject({ ok: true });
    const mate = solved().document.mates[0];
    expect([mate.a, mate.b]).toEqual(targets);
    publishView();
    expect(renderCurrentStore(AssemblyPropertyPanel)).toContain('<dd>左の組 / 板<br/>右の組 / 板</dd>');
  });

  it('辺は、押した所に近い配置の辺をその道で選ぶ', () => {
    openUnits();
    useAppStore.setState({ selectionKind: 'edge' });
    startMate('parallel');
    // 右の組の板の辺 0 は、世界で (0,100,50)→(10,100,50)。
    press([[5, 100]]);
    expect(draftTargets()).toMatchObject([{ componentId: RIGHT, path: [LEAF], ref: { index: 0, fingerprint: { kind: 'edge' } } }]);
  });

  it('組立の寸法の下書きでも選べて、z を 50 離した板どうしの面の間は 50 になる', () => {
    openUnits();
    startAssemblyDimension();
    changeDimensionKind('planeDistance');
    press([[5, 5], [5, 105]]);
    expect(draftTargets()).toMatchObject([{ componentId: LEFT, path: [LEAF] }, { componentId: RIGHT, path: [LEAF] }]);
    expect(commitDimensionDraft()).toBe(true);
    publishView();
    const { document, view } = solved();
    expect(document.assemblyDimensions).toMatchObject([{ a: { componentId: LEFT, path: [LEAF] }, b: { componentId: RIGHT, path: [LEAF] } }]);
    expect(assemblyDimensionValues(document, view).get('dimension-1')).toMatchObject({ ok: true, value: 50 });
  });

  it('下書きの無い時は中の部品を選ばず、ジョイントの下書きでは中の道つきの相手になる', () => {
    openUnits();
    useAppStore.setState({ selectionKind: 'face' });
    press([[5, 5]]);
    expect(useAppStore.getState().assemblyMateDraft).toBeNull();
    startJoint('revolute');
    press([[5, 5]]);
    expect(draftTargets()).toEqual([nested(LEFT)]);
  });

  it('当たりの道と表示の行が違う時・組を隠した時は選ばない', () => {
    openUnits();
    startMate('coincident');
    press([[5, 5]], () => ({ ...faceHit(RIGHT), occurrencePath: [LEFT, LEAF] }));
    expect(draftTargets()).toEqual([]);
    openUnits(setVisible(unitsDocument(), RIGHT, false));
    startMate('coincident');
    press([[5, 105]]);
    expect(draftTargets()).toEqual([]);
    useAppStore.setState({ selectionKind: 'edge' });
    press([[5, 100]]);
    expect(draftTargets()).toEqual([]);
  });
});

describe('中の部品を指す相手の印と決まり', () => {
  it('印は道の id を 1 段ずつ符号化し、読むと表示の行の id と要素に戻る', () => {
    const target = mateTargetForOccurrence(['組,A', 'a/b', LEAF], faceRef(0));
    expect(assemblyTargetId(target)).toBe(`assembly-target:${encodeURIComponent('組,A')}/a%2Fb/${LEAF}/${encodeURIComponent('extrude-1#face:0')}`);
    expect(parseAssemblyTargetId(assemblyTargetId(target))).toEqual({ componentId: `組,A/a/b/${LEAF}`, elementId: 'extrude-1#face:0' });
    expect(parseAssemblyTargetId('assembly-target:A//@x')).toBeNull();
  });

  it('対称の 3 つ目は、2 つ目と道の全体が同じ部品だけを受ける', () => {
    const draft = [mateTargetForOccurrence(['base'], faceRef(0)), nested(LEFT)].reduce<ReturnType<typeof createMateDraft> | null>(
      (current, target) => current === null ? null : appendMateTarget(current, target, 'plane'), createMateDraft('doc', 'symmetric'));
    if (draft === null) throw new Error('対称の下書きが必要');
    expect(appendMateTarget(draft, nested(LEFT, 1), 'plane')?.targets).toHaveLength(3);
    for (const path of [[LEFT, 'other'], [LEFT], [RIGHT, LEAF]] as const satisfies readonly JointOccurrencePath[]) {
      expect(appendMateTarget(draft, mateTargetForOccurrence(path, faceRef(1)), 'plane')).toBeNull();
    }
  });

  it('ジョイントは中の部品の相手を道のまま受け、渡した文書を変えない', () => {
    const document = openUnits();
    const draft = { ...createMateDraft('doc', 'coincident'), jointKind: 'revolute' as const,
      targets: [nested(LEFT), nested(RIGHT)], targetKinds: ['plane', 'plane'] as const };
    const joint = { id: 'joint-1', name: t('assembly.joint.defaultName').replace('{count}', '1'), kind: 'revolute',
      a: nested(LEFT), b: nested(RIGHT), minValue: null, maxValue: null, suppressed: false };
    expect(commitJoint(document, draft)).toEqual({ ok: true, document: { ...document, joints: [joint] }, joint });
    expect(document.joints).toEqual([]);
  });
});

describe('道の先の部品を読む', () => {
  it('解いた配置の物をそのまま返し、根の配置だけを替えた時は今の根へ合成する', () => {
    openUnits();
    const { document, view: { resolved } } = solved();
    const right = resolved.subAssemblies?.get(RIGHT);
    const found = assemblyOccurrenceAt(document, resolved, [RIGHT, LEAF]);
    expect(found).toMatchObject({ component: { name: '板' }, partKey: 'plate-part', visible: true, failed: false });
    expect(found?.placement).toBe(right?.resolved.placements.get(LEAF));
    expect(found?.placement?.position).toEqual([0, 100, 50]);
    const lifted: RigidPlacement = { position: [0, 0, 5], rotation: [0, 0, 0, 1] };
    const moved = { ...resolved, placements: new Map([...resolved.placements, [RIGHT, lifted] as const]) };
    expect(assemblyOccurrenceAt(document, moved, [RIGHT, LEAF])?.placement?.position).toEqual([0, 0, 5]);
  });

  it('無い部品は null、隠した組の中は見えない扱い、名を引けない階は id', () => {
    openUnits(setVisible(unitsDocument(), LEFT, false));
    const { document, view: { resolved } } = solved();
    expect(assemblyOccurrenceAt(document, resolved, [LEFT, LEAF])?.visible).toBe(false);
    expect(assemblyOccurrenceAt(document, resolved, [LEFT, 'gone'])).toBeNull();
    expect(assemblyOccurrenceAt(document, resolved, ['gone', LEAF])).toBeNull();
    expect(mateTargetComponentName(document, resolved, nested(LEFT))).toBe('左の組 / 板');
    expect(mateTargetComponentName(document, resolved, mateTargetForOccurrence([LEFT, 'gone'], faceRef(0)))).toBe('左の組 / gone');
  });
});
