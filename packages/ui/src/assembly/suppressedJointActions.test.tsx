import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, appendSolid, createAssemblyDocument, createComponentFor, createEmptyPartDocument, createSubShapeReference,
  embedPart, emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, findComponent, partKeyOf, resolveAssembly, setComponentSuppressed,
  threadMinorDiameter, weldSegmentsOf,
  type AssemblyDocument, type HoleFeature, type MateTarget, type OriginBinding, type PartDocument, type PartLibrary,
  type SolidBody, type SolidFaceEntry, type SubShapeRef, type ThreadHoleFeature,
} from '@pointercad/model';
import React, { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { chooseAssemblyBuild } from '../shell/menus/assemblyToolActions.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { boltedJointSuppressedIds, filletWeldSuppressedIds, jointPreviewRefreshDue } from '../store/unsuppressJointActions.js';
import { useAppStore } from '../store/useAppStore.js';
import { BoltedJointPopover } from './BoltedJointPopover.js';
import { FilletWeldPopover } from './FilletWeldPopover.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { SuppressedJointActions } from './SuppressedJointActions.js';
import { placement } from './weldPlacement.testSupport.js';

/*
 * W-06: a weld or a bolted joint refused because a chosen part is suppressed offers 「抑制を外して続ける」. Pressing it
 * unsuppresses that part as one Undo step and keeps the same draft (fields and picks), so the user continues without
 * picking again; once the recompute publishes the unsuppressed document, the window previews again.
 * The weld fixture is the embedded tee of filletWeldStore.test.ts (stand plate face/edge at y 8, base plate top at z 10,
 * continuous 100 mm). The bolt fixture is the private copy in boltedJointEditStore.test.ts (plate A 28 mm with a 9 mm
 * through hole, plate B M8 blind tapped; engagement 12 and bottom clearance 2 give M8 x 40).
 */

beforeEach(() => {
  resetTestStore();
  // 窓の木を今の店の値で描く(FilletWeldPopover.test.tsx と同じ置き換え)。
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

interface ActionButton {
  readonly onClick: () => void;
  readonly children: string;
  readonly 'data-testid': string;
  readonly 'data-component-id': string;
}

/** 窓の中の「抑制を外して続ける」の釦(描いた木の props。押すのは釦そのものの onClick)。 */
function actionButtons(joint: 'filletWeld' | 'boltedJoint'): readonly ActionButton[] {
  const captured: { tree?: React.JSX.Element | null } = {};
  function Probe(): null {
    captured.tree = SuppressedJointActions({ joint });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  const tree = captured.tree;
  if (tree === undefined) throw new Error('SuppressedJointActions was not rendered');
  if (!isValidElement<{ readonly children: readonly React.ReactNode[] }>(tree)) return [];
  return tree.props.children.flatMap((child) => (isValidElement<ActionButton>(child) ? [child.props] : []));
}

function nameOf(document: AssemblyDocument | null, componentId: string): string {
  return (document === null ? undefined : findComponent(document, componentId))?.name ?? '';
}

async function embeddedTee() {
  const standing = await embedPart(EMPTY_PART_LIBRARY, { ...createEmptyPartDocument(), name: '立板' }, '立板.pcad', '');
  const base = await embedPart(standing.library, { ...createEmptyPartDocument(), name: '底板' }, '底板.pcad', '');
  let document = createAssemblyDocument('溶接');
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: standing.partRef }, { placement: placement([0, 26, 10]) }));
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: base.partRef }, { placement: placement([0, 0, 0]) }));
  const bodies = new Map<string, readonly SolidBody[]>([
    [standing.partRef, [planeBody([[0, 8, 0], [100, 8, 0], [100, 8, 50], [0, 8, 50]], [0, 1, 0])]],
    [base.partRef, [planeBody([[0, 0, 10], [100, 0, 10], [100, 60, 10], [0, 60, 10]], [0, 0, 1])]],
  ]);
  return { document, library: base.library, bodies, partKeys: new Map([['component-1', standing.partRef], ['component-2', base.partRef]]) };
}

type EmbeddedTee = Awaited<ReturnType<typeof embeddedTee>>;

/** 形の計算が終わり、いまの文書の形を表示が持った状態。 */
function publishTee(fixture: EmbeddedTee): void {
  const document = useAppStore.getState().assembly;
  if (document === null) throw new Error('no assembly');
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document,
    resolved: { parts: new Map(), placements: new Map(), partKeys: fixture.partKeys, errors: [] },
    bodies: fixture.bodies, appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
}

function teePick(componentId: string, fingerprint: SubShapeRef['fingerprint']): MateTarget {
  return { kind: 'subShape', componentId, ref: { bodyFeatureId: 'extrude-1', index: 0, fingerprint } };
}

function weldCodes(): readonly string[] | null {
  const preview = useAppStore.getState().assemblyFilletWeldPreview;
  return preview?.kind === 'plan' && !preview.result.ok ? preview.result.rejections.map((rejection) => rejection.code) : null;
}

describe('W-06 溶接: 抑制した部品の断りから「抑制を外して続ける」', () => {
  it('押すと抑制が外れ(元に戻す 1 回)、直している溶接の欄はそのままで、形の計算の後に予告し直して確定できる', async () => {
    const fixture = await embeddedTee();
    useAppStore.getState().openAssembly(fixture.document, fixture.library);
    publishTee(fixture);
    chooseAssemblyBuild('filletWeld');
    for (const target of [
      teePick('component-1', { kind: 'face', surfaceKind: 'plane', area: 1, position: [50, 8, 25], axis: [0, 1, 0], radius: null }),
      teePick('component-1', { kind: 'edge', curveKind: 'line', length: 100, position: [50, 8, 0], axis: [1, 0, 0], radius: null }),
      teePick('component-2', { kind: 'face', surfaceKind: 'plane', area: 1, position: [50, 30, 10], axis: [0, 0, 1], radius: null }),
    ]) expect(useAppStore.getState().pickFilletWeldTarget(target)).toBe(true);
    useAppStore.getState().updateFilletWeldDraft({ legOnSecondSource: '6', legOnFirstSource: '6', materialId: 'steel' });
    expect(useAppStore.getState().commitFilletWeld()).toBe(true);
    const welded = useAppStore.getState().assembly;
    if (welded === null) throw new Error('weld was not committed');
    // 立板を抑制した後、ビードを選んで溶接を直そうとすると、抑制した部品の断りになる。
    useAppStore.getState().applyAssembly(setComponentSuppressed(welded, 'component-1', true));
    const suppressed = useAppStore.getState().assembly;
    publishTee(fixture);
    const bead = weldSegmentsOf(welded).get('weld-1')?.[0]?.id;
    if (bead === undefined) throw new Error('no bead');
    useAppStore.getState().setSelection([bead]);
    chooseAssemblyBuild('filletWeld');
    useAppStore.getState().updateFilletWeldDraft({ legOnSecondSource: '5', legOnFirstSource: '5' });
    const draft = useAppStore.getState().assemblyFilletWeldDraft;
    expect(draft).toMatchObject({ weldId: 'weld-1', legOnSecondSource: '5', materialId: 'steel' });
    expect(weldCodes()).toContain('componentSuppressed');
    expect(filletWeldSuppressedIds(suppressed, useAppStore.getState().assemblyFilletWeldPreview)).toEqual(['component-1']);
    expect(renderToStaticMarkup(<FilletWeldPopover />)).toContain('data-testid="fillet-weld-unsuppress"');
    const [button, extra] = actionButtons('filletWeld');
    expect(extra).toBeUndefined();
    expect(button?.children).toBe(t('assembly.joint.unsuppress.action').replace('{name}', nameOf(suppressed, 'component-1')));
    expect(button?.['data-component-id']).toBe('component-1');
    // 予告が抑制で断っていない部品と、形の計算の途中は、外さない(文書も履歴も打ちかけも変えない)。
    const undo = useAppStore.getState().assemblyUndoStack;
    expect(useAppStore.getState().unsuppressJointComponent('component-2')).toBe(false);
    useAppStore.setState({ isComputing: true });
    expect(useAppStore.getState().unsuppressJointComponent('component-1')).toBe(false);
    useAppStore.setState({ isComputing: false });
    expect([useAppStore.getState().assembly, useAppStore.getState().assemblyUndoStack, useAppStore.getState().assemblyFilletWeldDraft])
      .toEqual([suppressed, undo, draft]);

    button?.onClick();
    const unsuppressed = useAppStore.getState().assembly;
    expect(unsuppressed).not.toBe(suppressed);
    expect(unsuppressed?.components.map((component) => component.suppressed)).toEqual(suppressed?.components.map(() => false));
    // 打ちかけはそのまま(欄・直す溶接)。表示が古い間は予告せず、計算の後で予告し直す。
    expect(useAppStore.getState().assemblyFilletWeldDraft).toEqual(draft);
    expect(useAppStore.getState().assemblyFilletWeldPreview).toEqual({ kind: 'issue', issue: { kind: 'stale' } });
    expect(jointPreviewRefreshDue(useAppStore.getState(), 'filletWeld')).toBe(false);
    expect(actionButtons('filletWeld')).toEqual([]);
    publishTee(fixture);
    expect(jointPreviewRefreshDue(useAppStore.getState(), 'filletWeld')).toBe(true);
    useAppStore.getState().refreshJointPreview('filletWeld');
    const replanned = useAppStore.getState().assemblyFilletWeldPreview;
    expect(replanned?.kind === 'plan' && replanned.result.ok ? replanned.result.plan.legOnSecond : replanned).toBe(5);
    expect(useAppStore.getState().commitFilletWeld()).toBe(true);
    // 元に戻す: 確定、抑制を外した事、の順に 1 回ずつ。
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(unsuppressed);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(suppressed);
  });

});

const value = expressionValueFromNumber;
const DRILL = threadMinorDiameter(8, 1.25);

function wall(featureId: string, index: number): OriginBinding {
  return { state: 'unique', current: { kind: 'face', index }, origin: { version: 1, shapeKind: 'face', identity: {
    kind: 'hole-face', featureId, center: { sketchId: 'centers', producer: { kind: 'point', featureId: `${featureId}-center` } },
    placement: { kind: 'original' }, stage: 'bore', role: 'wall',
  } } };
}

function cylinder(x: number, z: number, radius: number, length: number): SolidFaceEntry {
  return { index: 1, surfaceKind: 'cylinder', area: 2 * Math.PI * radius * length, centroid: [x, 0, z],
    axis: [0, 0, 1], axisOrigin: [x, 0, z], cylinderSpan: [-length / 2, length / 2], cylinderExterior: false,
    radius, triangleOffset: 0, triangleCount: 0 };
}

function plate(featureId: string, hole: SolidFaceEntry, binding: OriginBinding): SolidBody {
  return { featureId, bodyKind: 'solid', volume: 1000, isValid: true, faces: [hole, {
    index: 2, surfaceKind: 'plane', area: 1000, centroid: [0, 0, 0], axis: [0, 0, 1], radius: null,
    triangleOffset: 0, triangleCount: 0,
  }], edges: [], vertices: [], threadMarks: [], mesh: { positions: new Float32Array(0), normals: new Float32Array(0),
    indices: new Uint32Array(0), edgePositions: new Float32Array(0), triangleCount: 0 },
  origins: { version: 1, state: 'tracked', bindings: [binding, { state: 'unique', current: { kind: 'face', index: 2 },
    origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'plate', role: 'top' } } }] } };
}

function reference(current: SolidBody, index: number): SubShapeRef {
  const found = createSubShapeReference(current, 'face', index);
  if (found === null) throw new Error(`Missing test face ${index}`);
  return found;
}

function boltedPlates() {
  const first = plate('final-a', cylinder(20, -14, 4.5, 28), wall('hole-left', 1));
  const second = plate('final-b', cylinder(0, 10, DRILL / 2, 20), wall('thread-b', 1));
  const hole: HoleFeature = { id: 'hole-left', name: 'hole-left', suppressed: false, kind: 'hole',
    targetFeatureId: 'plate', face: reference(first, 2), centers: [{ sketchId: 'centers', pointFeatureId: 'hole-left-center' }],
    diameter: value(9), depth: { kind: 'through' }, tiltAngle: value(0), tiltAzimuth: value(0) };
  const thread: ThreadHoleFeature = { id: 'thread-b', name: 'M8', suppressed: false, kind: 'threadHole',
    targetFeatureId: 'plate', face: reference(second, 2), centers: [{ sketchId: 'centers', pointFeatureId: 'thread-b-center' }],
    designation: 'M8', series: 'coarse', pitch: value(1.25), drillDiameter: value(DRILL), depth: { kind: 'blind', depth: value(20) },
    threadLength: value(16), representation: 'simplified', tiltAngle: value(0), tiltAzimuth: value(0) };
  const parts = new Map<string, PartDocument>([['plate-a', appendSolid(createEmptyPartDocument(), hole)],
    ['plate-b', appendSolid(createEmptyPartDocument(), thread)]]);
  const library: PartLibrary = { parts, attachments: new Map([...parts.keys()].map(ref => [ref, emptyEmbeddedPartAttachments()])),
    partFiles: [...parts.keys()].map(ref => ({ ref, fileName: `${ref}.pcad`, path: `${ref}.pcad`, contentHash: `revision-${ref}`,
      attachmentsDigest: 'empty', importedAt: '2026-10-01T00:00:00Z' })) };
  let document = createAssemblyDocument('締結');
  for (const partRef of parts.keys()) document = addComponent(document, createComponentFor(document, { kind: 'part', partRef }));
  const keyA = partKeyOf({ kind: 'part', partRef: 'plate-a' });
  const keyB = partKeyOf({ kind: 'part', partRef: 'plate-b' });
  const view: AssemblyView = { sourceDocument: document, resolved: { ...resolveAssembly(document),
    partKeys: new Map([['component-1', keyA], ['component-2', keyB]]) },
  bodies: new Map([[keyA, [first]], [keyB, [second]]]), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
  const pick = (componentId: string, current: SolidBody, index: number): MateTarget =>
    ({ kind: 'subShape', componentId, ref: reference(current, index) });
  const picks = [pick('component-1', first, 1), pick('component-1', first, 2), pick('component-2', second, 1), pick('component-2', second, 2)];
  return { document, library, view, picks };
}

/** 形の計算が終わり、いまの文書について板の形(変わらない)を表示が持った状態。 */
function republish(view: AssemblyView): void {
  const current = useAppStore.getState().assembly;
  if (current === null) throw new Error('assembly missing');
  useAppStore.setState({ assemblyView: { ...view, sourceDocument: current }, isComputing: false });
}

describe('W-06 締結: 抑制した部品の断りから「抑制を外して続ける」', () => {
  it('押すと抑制が外れ(元に戻す 1 回)、直している締結の欄はそのままで、形の計算の後に予告し直して確定できる', () => {
    const { document, library, view, picks } = boltedPlates();
    useAppStore.getState().openAssembly(document, library);
    republish(view);
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    for (const target of picks) expect(useAppStore.getState().pickBoltedJointFace(target)).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ engagementSource: '12', bottomClearanceSource: '2' });
    expect(useAppStore.getState().commitBoltedJoint()).toBe(true);
    const created = useAppStore.getState().assembly;
    if (created === null) throw new Error('commit failed');
    // 板 A を抑制した後、その締結を直そうとすると、抑制した部品の断りになる。
    useAppStore.getState().applyAssembly(setComponentSuppressed(created, 'component-1', true));
    const suppressed = useAppStore.getState().assembly;
    republish(view);
    useAppStore.getState().setSelection(['component-2']);
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ headWashers: ['plainWasher'], engagementSource: '10' });
    const draft = useAppStore.getState().assemblyBoltedJointDraft;
    expect(draft).toMatchObject({ editRecordId: created.boltedJoints?.[0]?.id, engagementSource: '10', headWashers: ['plainWasher'] });
    expect(boltedJointSuppressedIds(suppressed, useAppStore.getState().assemblyBoltedJointPreview)).toEqual(['component-1']);
    expect(renderToStaticMarkup(<BoltedJointPopover />)).toContain('data-testid="bolted-joint-unsuppress"');
    const [button] = actionButtons('boltedJoint');
    expect(button?.children).toBe(t('assembly.joint.unsuppress.action').replace('{name}', nameOf(suppressed, 'component-1')));

    button?.onClick();
    const unsuppressed = useAppStore.getState().assembly;
    expect(unsuppressed === null ? null : findComponent(unsuppressed, 'component-1')?.suppressed).toBe(false);
    expect(useAppStore.getState().assemblyBoltedJointDraft).toEqual(draft);
    expect(useAppStore.getState().assemblyBoltedJointPreview).toEqual({ kind: 'issue', issue: { kind: 'stale' } });
    republish(view);
    useAppStore.getState().refreshJointPreview('boltedJoint');
    // 座金 M8(厚さ 1.6)とかかり 10: 握り 29.6、M8 x 40(boltedJointEditStore.test.ts と同じ)。
    expect(useAppStore.getState().assemblyBoltedJointPreview).toMatchObject({ kind: 'plan',
      result: { ok: true, plan: { boltLength: 40, gripLength: 29.6 } } });
    expect(useAppStore.getState().commitBoltedJoint()).toBe(true);
    useAppStore.getState().undoAssembly();
    expect(useAppStore.getState().assembly).toBe(unsuppressed);
    useAppStore.getState().undoAssembly();
    expect(useAppStore.getState().assembly).toBe(suppressed);
  });
});
