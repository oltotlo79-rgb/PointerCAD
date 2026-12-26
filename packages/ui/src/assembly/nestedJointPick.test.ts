/**
 * ジョイントの相手に、部分組立の中の部品の面・辺・頂点を 3D の画面から選ぶ(組立の版 36)。選んだ相手は、確定・表示の名・保存・開き直しまで同じ道を持つ。
 *
 * 同じ部分組立(板 1 枚)を「左の組」(原点)と「右の組」(0, 100, 50)に置く。板は 1 辺 10 の正方形(z=0、法線 +z)で、画面の座標は世界の x・y をそのまま使う。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  addComponent, appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument, createPrimitiveFeature,
  embedPart, EMPTY_PART_LIBRARY, mateTargetForOccurrence, resolveAssembly, type MateTarget, type SolidBody, type SubShapeRef,
} from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { attachAssemblyInteraction } from '../viewport/attachAssemblyInteraction.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { AssemblyPropertyPanel } from './AssemblyPropertyPanel.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { commitJointDraft, startJoint } from './mateActions.js';
import { MatePopover } from './MatePopover.js';

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const LEFT = 'A', RIGHT = 'B', LEAF = 'plate';
const SHAPE = planeBody([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], [0, 0, 1]);
// planeBody は線分の配列と頂点を持たないので、当たり判定に使う 4 直線と、角 1 つを渡す。
const PLATE: SolidBody = { ...SHAPE, vertices: [{ index: 0, position: [10, 10, 0] }],
  edges: SHAPE.edges.map((edge, index) => ({ ...edge, segmentOffset: index, segmentCount: 1 })),
  mesh: { ...SHAPE.mesh, edgePositions: new Float32Array(SHAPE.edges.flatMap((edge) => [...edge.start, ...edge.end])) } };

const nested = (id: string, fingerprint: SubShapeRef['fingerprint']): MateTarget =>
  mateTargetForOccurrence([id, LEAF], { bodyFeatureId: 'extrude-1', index: 0, fingerprint });
const FACE: SubShapeRef['fingerprint'] = { kind: 'face', surfaceKind: 'plane', area: 1, position: [5, 5, 0], axis: [0, 0, 1], radius: null };
const EDGE: SubShapeRef['fingerprint'] = { kind: 'edge', curveKind: 'line', length: 10, position: [5, 0, 0], axis: [1, 0, 0], radius: null };
const CORNER: SubShapeRef['fingerprint'] = { kind: 'vertex', position: [10, 10, 0] };

/** 今の文書を解いた表示を出す。 */
function publishView(partKey: string): void {
  const { assembly, assemblyLibrary: library } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  const resolved = resolveAssembly(assembly, { library, subAssemblies: library.assemblies });
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: assembly, resolved, bodies: new Map([[partKey, [PLATE]]]),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
}

/** 組立を開いて表示を出し、板の部品の参照を返す。 */
async function openUnits(): Promise<string> {
  const part = createEmptyPartDocument();
  const { library, partRef } = await embedPart(EMPTY_PART_LIBRARY, appendSolid(part, { ...createPrimitiveFeature(part, 'box'), id: 'extrude-1' }),
    'plate.pcad', 'plate.pcad', { importedAt: SAVED_AT });
  const empty = createAssemblyDocument('子');
  const unit = addComponent(empty, { ...createComponentFor(empty, { kind: 'part', partRef }, { name: '板' }), id: LEAF });
  let document = createAssemblyDocument('根');
  for (const [id, name, y, z] of [[LEFT, '左の組', 0, 0], [RIGHT, '右の組', 100, 50]] as const) {
    document = addComponent(document, { ...createComponentFor(document, { kind: 'subAssembly', assemblyRef: 'unit' }, { name,
      placement: { position: [expressionValueFromNumber(0), expressionValueFromNumber(y), expressionValueFromNumber(z)], rotation: [0, 0, 0, 1] } }), id });
  }
  useAppStore.getState().openAssembly(document, { ...library, assemblies: new Map([['unit', unit]]) });
  publishView(partRef);
  return partRef;
}

/** 実際の入力の聞き手へ押下を送る(three とブラウザは起こさない)。面の当たりは y<50 が左の組、それより上が右の組。 */
function press(partKey: string, points: readonly (readonly [number, number])[]): void {
  const hitAt = (y: number): AssemblyMateFaceHit => {
    const id = y < 50 ? LEFT : RIGHT;
    return { componentId: `${id}/${LEAF}`, partKey, bodyFeatureId: 'extrude-1', faceIndex: 0, occurrencePath: [id, LEAF] };
  };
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

describe('ジョイントの相手に、部分組立の中の部品を 3D の画面で選ぶ', () => {
  it('2 つの組の板の面を押すと、中の道つきの相手になり、名を「外 / 中」で出し、版 36 で保存して開き直しても同じ相手を持つ', async () => {
    const partKey = await openUnits();
    startJoint('revolute');
    press(partKey, [[5, 5], [5, 105]]);
    const targets = [nested(LEFT, FACE), nested(RIGHT, FACE)];
    expect(draftTargets()).toEqual(targets);
    const popover = renderCurrentStore(MatePopover);
    expect(popover).toContain(`左の組 / 板 / ${t('selection.kind.face')}`);
    expect(popover).toContain(`右の組 / 板 / ${t('selection.kind.face')}`);
    expect(commitJointDraft()).toBe(true);
    const { assembly, assemblyLibrary } = useAppStore.getState();
    if (assembly === null) throw new Error('組立が必要');
    expect(assembly.joints.map(({ kind, a, b }) => ({ kind, targets: [a, b] }))).toEqual([{ kind: 'revolute', targets }]);
    publishView(partKey);
    expect(renderCurrentStore(AssemblyPropertyPanel)).toContain('<dd>左の組 / 板<br/>右の組 / 板</dd>');
    const file = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary), { savedAt: SAVED_AT }), 'assembly');
    if (!file.ok || file.bundle.kind !== 'assembly') throw new Error('開き直した組立が必要');
    expect(file.bundle.document.schemaVersion).toBe(36);
    expect(file.bundle.document.joints).toEqual(assembly.joints);
  });

  it('辺と、球のジョイントの頂点も、押した所に近い配置の物をその道で選ぶ', async () => {
    const partKey = await openUnits();
    useAppStore.setState({ selectionKind: 'edge' });
    startJoint('slider');
    press(partKey, [[5, 0], [5, 100]]);
    expect(draftTargets()).toEqual([nested(LEFT, EDGE), nested(RIGHT, EDGE)]);
    await openUnits();
    useAppStore.setState({ selectionKind: 'vertex' });
    startJoint('ball');
    press(partKey, [[10, 10], [10, 110]]);
    expect(draftTargets()).toEqual([nested(LEFT, CORNER), nested(RIGHT, CORNER)]);
    expect(commitJointDraft()).toBe(true);
    expect(useAppStore.getState().assembly?.joints.map(({ kind }) => kind)).toEqual(['ball']);
  });

  it('同じ組をもう一度押しても 2 つ目の相手にせず、理由を出す', async () => {
    const partKey = await openUnits();
    startJoint('revolute');
    press(partKey, [[5, 5], [6, 6]]);
    expect(draftTargets()).toEqual([nested(LEFT, FACE)]);
    expect(useAppStore.getState().assemblyMateDraft?.issue).toBe(t('assembly.mate.differentComponents'));
  });
});
