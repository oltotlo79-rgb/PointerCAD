import type React from 'react';
import { expressionValueFromNumber } from '@pointercad/expression';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import {
  addComponent, createAssemblyDocument, createComponentFor, resolveAssembly,
  type AssemblyDocument, type Joint, type JointFrame,
} from '@pointercad/model';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  AssemblyPropertyPanel, assemblyMatePropertyState, assemblyPropertyKey,
} from './AssemblyPropertyPanel.js';
import { AssemblyMotionControls, exportAssemblyMotionFrames } from './AssemblyMotionControls.js';
import { t } from '../i18n/t.js';
import { StatusBar } from '../shell/StatusBar.js';
import { displayedAssemblyPlacements } from './dragComponentActions.js';
import { jointValueKey } from './jointSlider.js';

const FRAME: JointFrame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

function publishJoint(minimum?: number, kind: Joint['kind'] = 'revolute', maximum?: number): void {
  let document = createAssemblyDocument('motion');
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'a' }, { partName: 'A' }));
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'b' }, { partName: 'B' }));
  const a = document.components[0].id, b = document.components[1].id;
  document = { ...document, joints: [{ id: 'joint-1', name: 'joint1', kind,
    a: { kind: 'origin', componentId: a, element: 'z' },
    b: { kind: 'origin', componentId: b, element: 'z' },
    minValue: minimum === undefined ? null : expressionValueFromNumber(minimum),
    maxValue: maximum === undefined ? null : expressionValueFromNumber(maximum), suppressed: false }] };
  useAppStore.getState().openAssembly(document);
  useAppStore.setState({ selection: ['joint-1'], assemblyView: { sourceDocument: document,
    resolved: resolveAssembly(document), bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames: new Map([['joint-1', { a: FRAME, b: FRAME }]]) } });
}

function markup(component: () => React.JSX.Element | null): string {
  return renderCurrentStore(component);
}
function statusText(): string {
  return markup(StatusBar).replace(/<[^>]*>/gu, '');
}

beforeEach(resetTestStore);

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5foAAAAASUVORK5CYII=';

/**
 * 2 枚目を写した直後に change を起こして書き出し、保存せず、窓の欄への知らせ(onPanelFailure)を呼ばず、
 * ファイルの欄に文書が変わった知らせを出して、3 枚目を写さずに止まった事を照らす。
 */
async function expectExportStoppedAfterSecondCapture(document: AssemblyDocument, change: () => void): Promise<void> {
  const setAssemblyMotionTime = useAppStore.getState().setAssemblyMotionTime;
  const save = vi.fn<(fileName: string, kind: string, bytes: Uint8Array) => Promise<boolean>>(() => Promise.resolve(true));
  const panelFailure = vi.fn();
  let captures = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
  try {
    useAppStore.setState({ setAssemblyMotionTime: () => true, fileMessage: null,
      fileGateway: { ...useAppStore.getState().fileGateway, saveFileAs: save },
      capturePrintFrame: () => {
        captures += 1;
        if (captures === 2) change();
        return PNG;
      } });
    await exportAssemblyMotionFrames(document, panelFailure);
    expect(useAppStore.getState().fileMessage).toEqual({ key: 'assembly.motion.exportDocumentChanged', failed: true });
    expect(panelFailure).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(captures).toBe(2);
  } finally {
    useAppStore.setState({ setAssemblyMotionTime });
    vi.unstubAllGlobals();
  }
}

describe('動きの連番PNGの書き出しの途中で文書が替わった時', () => {
  it('表示中の文書が別の文書に替わると、保存せず、窓の欄には出さず、ファイルの欄に文書が変わった知らせを出す', async () => {
    publishJoint();
    const { assembly: document, activeDocumentId } = useAppStore.getState();
    if (document === null) throw new Error('assembly');
    await expectExportStoppedAfterSecondCapture(document, () => {
      useAppStore.setState({ activeDocumentId: 'switched-document' });
    });
    expect(useAppStore.getState().activeDocumentId).not.toBe(activeDocumentId);
    expect(t('assembly.motion.exportDocumentChanged')).toBe('書き出しの途中で文書が変わったため、連番PNGの書き出しを中止しました。保存はしていません。');
  });

  it('同じ文書のまま組立が別の物に替わった時も、同じく止めてファイルの欄に知らせる', async () => {
    publishJoint();
    const { assembly: document, activeDocumentId } = useAppStore.getState();
    if (document === null) throw new Error('assembly');
    await expectExportStoppedAfterSecondCapture(document, () => {
      useAppStore.setState({ assembly: { ...document, name: 'motion-edited' } });
    });
    expect(useAppStore.getState().activeDocumentId).toBe(activeDocumentId);
    expect(useAppStore.getState().assembly).not.toBe(document);
  });
});

describe('P7-22 joint sliders in both existing UI regions', () => {
  it('renders the selected joint slider in the viewport controls', () => {
    publishJoint();
    const html = markup(AssemblyMotionControls);
    expect(html).toContain('id="viewport-joint-1-angle"');
    expect(html).toContain('type="range"');
  });
  it('現在の配置が範囲外なら過去に駆動した欄の値と区別して知らせる', () => {
    publishJoint(30);
    const document = useAppStore.getState().assembly;
    useAppStore.setState({ assemblyMotionJointValues: new Map([[['joint-1', 'angle'].join(String.fromCharCode(0)), 42]]) });
    const warning = '可動範囲の外です(30°〜+∞、いま 0°)。';
    expect(markup(AssemblyMotionControls)).not.toContain(warning);
    expect(markup(AssemblyPropertyPanel)).not.toContain(warning);
    expect(statusText().split(warning)).toHaveLength(2);
    expect(useAppStore.getState().assembly).toBe(document);
  });
  it('uses the published drive position and reports an intentional endpoint once', () => {
    publishJoint(30);
    expect(useAppStore.getState().driveAssemblyJoint('joint-1', 'angle', 10)).toBe(true);
    const state = useAppStore.getState();
    expect(displayedAssemblyPlacements(state)).toBe(state.assemblyMotionPlacements);
    const warning = '可動範囲の端です(30°〜+∞)。';
    expect(markup(AssemblyPropertyPanel)).not.toContain(warning);
    expect(statusText().split(warning)).toHaveLength(2);
    expect(statusText()).not.toContain('可動範囲の外です');
  });
  it('omits range measurements for fallback poses and recovers the unfixed assembly notice', () => {
    publishJoint(30);
    const { assembly, assemblyView } = useAppStore.getState();
    if (assembly === null || assemblyView === null) throw new Error('assembly');
    const moving = assembly.components[1].id;
    useAppStore.setState({ assemblyView: { ...assemblyView, placementFallbackIds: new Set([moving]) } });
    expect(markup(StatusBar)).not.toContain('可動範囲の外です');
    const floating = { ...assembly, components: assembly.components.map((component) => ({ ...component, fixed: false })) };
    useAppStore.getState().applyAssembly(floating);
    expect(statusText().split(t('assemblyError.noFixedComponent'))).toHaveLength(2);
    useAppStore.getState().applyAssembly(assembly);
    expect(markup(StatusBar)).not.toContain(t('assemblyError.noFixedComponent'));
    expect(useAppStore.getState().assembly?.components[0].fixed).toBe(true);
  });
  it('measures the displayed cylinder translation independently of another joint’s angle notice', () => {
    publishJoint(undefined, 'cylindrical', 10);
    const { assembly, assemblyView } = useAppStore.getState();
    if (assembly === null || assemblyView === null) throw new Error('assembly');
    const moving = assembly.components[1].id;
    const pose = new Map(assemblyView.resolved.placements);
    // Translation is the projection of origin A minus origin B onto the joint axis.
    pose.set(moving, { position: [0, 0, -20], rotation: [0, 0, 0, 1] });
    useAppStore.setState({ assemblyMotionPlacements: pose, assemblyMotionSourceDocument: assembly,
      assemblyMotionNotice: { kind: 'rangeEnd', jointId: 'old-joint', coordinate: 'angle',
        document: assembly, placements: pose, min: 0, max: 10, value: 10 } });
    expect(statusText().split('可動範囲の外です(−∞〜10mm、いま 20mm)。')).toHaveLength(2);
    expect(statusText()).not.toContain('可動範囲の端です');
    useAppStore.setState({ assemblyMotionPlacements: null, assemblyMotionSourceDocument: null });
    expect(statusText()).not.toContain('可動範囲の外です');
  });
  it('displays a presentation angle on the branch accepted by its solver', () => {
    publishJoint(350, 'revolute', 430);
    const { assembly, assemblyView } = useAppStore.getState();
    if (assembly === null || assemblyView === null) throw new Error('assembly');
    const document: AssemblyDocument = { ...assembly, presentation: [{ id: 'step-1', name: 'Rotation', start: 0, end: 1,
      body: { kind: 'joint', jointId: 'joint-1', coordinate: 'angle', from: expressionValueFromNumber(360),
        to: expressionValueFromNumber(400), referenceAngle: 360 } }] };
    useAppStore.getState().applyAssembly(document);
    useAppStore.setState({ assemblyView: { ...assemblyView, sourceDocument: document }, selection: ['joint-1'],
      assemblyMotionJointValues: new Map([['joint-1' + String.fromCharCode(0) + 'angle', 40]]) });
    expect(useAppStore.getState().setAssemblyMotionTime(1)).toBe(true);
    expect(useAppStore.getState().assemblyPresentationPose?.jointValues.get(['joint-1', 'angle'].join(String.fromCharCode(0)))).toBeCloseTo(400, 5);
    expect(markup(AssemblyMotionControls)).toContain('value="400"');
    expect(markup(AssemblyPropertyPanel)).toContain('value="400"');
    expect(statusText()).not.toContain('可動範囲の外です');
  });
  it.each(['drive', 'presentation'] as const)('measures both coupled angles at the final %s pose', (entry) => {
    publishJoint(undefined, 'revolute', 180);
    const { assembly, assemblyView } = useAppStore.getState();
    if (assembly === null || assemblyView === null) throw new Error('assembly');
    const extended = addComponent(assembly, createComponentFor(assembly, { kind: 'part', partRef: 'c' }, { partName: 'C' }));
    const first = extended.joints[0], value = expressionValueFromNumber;
    const second: Joint = { ...first, id: 'joint-2', name: 'joint2', maxValue: null,
      b: { kind: 'origin', componentId: extended.components[2].id, element: 'z' } };
    const document: AssemblyDocument = { ...extended, joints: [first, second], mechanismCouplings: [{
      id: 'gears', kind: 'gear', jointAId: second.id, jointBId: first.id, ratio: value(2), phaseDeg: value(0),
      referenceAngleA: 0, suppressed: false,
    }], presentation: [first, second].map((joint, index) => ({
      id: 'step-' + index, name: joint.name, start: 0, end: 1,
      body: { kind: 'joint', jointId: joint.id, coordinate: 'angle', from: value(0), to: value(index === 0 ? 20 : 130) },
    })) };
    useAppStore.getState().openAssembly(document);
    useAppStore.setState({ assemblyView: { ...assemblyView, sourceDocument: document, resolved: resolveAssembly(document),
      jointFrames: new Map(document.joints.map(joint => [joint.id, { a: FRAME, b: FRAME }])) }, selection: [first.id] });
    if (entry === 'drive') {
      expect(useAppStore.getState().driveAssemblyJoint(first.id, 'angle', 20)).toBe(true);
      expect(useAppStore.getState().driveAssemblyJoint(second.id, 'angle', 130)).toBe(true);
    } else {
      expect(useAppStore.getState().setAssemblyMotionTime(1)).toBe(true);
    }
    const current = useAppStore.getState();
    expect(current.assemblyMotionJointValues.get(jointValueKey(first.id, 'angle'))).toBeCloseTo(260, 5);
    expect(current.assemblyMotionJointValues.get(jointValueKey(second.id, 'angle'))).toBeCloseTo(130, 5);
    expect(statusText().split('joint1 可動範囲の外です(−∞〜180°、いま 260°)。')).toHaveLength(2);
    expect(markup(AssemblyMotionControls)).toContain('value="260"');
    expect(markup(AssemblyPropertyPanel)).toContain('value="260"');
    expect(current.assembly).toBe(document);
  });
  it('renders the same joint coordinate in the property panel with a distinct DOM id', () => {
    publishJoint();
    const html = markup(AssemblyPropertyPanel);
    expect(html).toContain('id="property-joint-1-angle"');
    expect(html).not.toContain('id="viewport-joint-1-angle"');
  });
  it('prefixes every sibling property section key', () => {
    const kinds: readonly ('component' | 'mate' | 'joint' | 'step')[] = ['component', 'mate', 'joint', 'step'];
    expect(kinds.map((kind) => assemblyPropertyKey(kind, 'same')))
      .toEqual(['component:same', 'mate:same', 'joint:same', 'step:same']);
  });

  it('keeps proven, suspected, unresolved, and resolved mate states distinct', () => {
    const diagnosis = {
      provenConflictMateIds: ['proven'],
      suspectedConflictMateIds: ['suspected'],
      unresolvedMateIds: ['unresolved'],
    };
    expect(assemblyMatePropertyState('proven', false, diagnosis)).toBe('assembly.property.conflicting');
    expect(assemblyMatePropertyState('suspected', false, diagnosis)).toBe('assembly.mate.suspected');
    expect(assemblyMatePropertyState('unresolved', false, diagnosis)).toBe('assembly.property.unresolved');
    expect(assemblyMatePropertyState('resolved', false, diagnosis)).toBe('assembly.property.resolved');
    expect(assemblyMatePropertyState('suspected', true, diagnosis)).toBe('assembly.property.unresolved');
  });
});

describe('task113 pending cooperative joint drive in the motion controls', () => {
  function pendingOn(jointId: string): void {
    const state = useAppStore.getState();
    if (state.assembly === null) throw new Error('fixture has no assembly');
    useAppStore.setState({ assemblyJointDrive: { generation: 1, documentId: state.activeDocumentId,
      document: state.assembly, jointId, coordinate: 'angle', value: 42 } });
  }
  it('shows the requested value, the coordinate being solved and a cancel button for the pending joint', () => {
    publishJoint();
    pendingOn('joint-1');
    const html = markup(AssemblyMotionControls);
    expect(html).toContain('value="42"');
    expect(html).toContain(t('assembly.motion.cancel'));
    expect(html).toContain(t('assembly.motion.pending').replace('{coordinate}', t('assembly.motion.angle')));
    expect(html).not.toContain(t('assembly.motion.failed'));
  });
  it('does not show another joint as pending', () => {
    publishJoint();
    pendingOn('joint-other');
    const html = markup(AssemblyMotionControls);
    expect(html).not.toContain(t('assembly.motion.cancel'));
    expect(html).not.toContain('value="42"');
  });
});
