import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import {
  addComponent, createAssemblyDocument, createComponentFor, resolveAssembly,
  type AssemblyDocument, type JointFrame,
} from '@pointercad/model';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  AssemblyPropertyPanel, assemblyMatePropertyState, assemblyPropertyKey,
} from './AssemblyPropertyPanel.js';
import { AssemblyMotionControls, exportAssemblyMotionFrames } from './AssemblyMotionControls.js';
import { t } from '../i18n/t.js';

const FRAME: JointFrame = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

function publishJoint(): void {
  let document = createAssemblyDocument('motion');
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'a' }, { partName: 'A' }));
  document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'b' }, { partName: 'B' }));
  const a = document.components[0].id, b = document.components[1].id;
  document = { ...document, joints: [{ id: 'joint-1', name: 'joint1', kind: 'revolute',
    a: { kind: 'origin', componentId: a, element: 'z' },
    b: { kind: 'origin', componentId: b, element: 'z' },
    minValue: null, maxValue: null, suppressed: false }] };
  useAppStore.getState().openAssembly(document);
  useAppStore.setState({ selection: ['joint-1'], assemblyView: { sourceDocument: document,
    resolved: resolveAssembly(document), bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames: new Map([['joint-1', { a: FRAME, b: FRAME }]]) } });
}

function markup(component: () => React.JSX.Element | null): string {
  return renderCurrentStore(component);
}

beforeEach(resetTestStore);

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5foAAAAASUVORK5CYII=';

/**
 * 2 枚目を写した直後に change を起こして書き出し、保存せず、窓の欄への知らせ(onPanelFailure)を呼ばず、
 * ファイルの欄に文書が変わった知らせを出して、3 枚目を写さずに止まった事を照らす。
 */
async function expectExportStoppedAfterSecondCapture(document: AssemblyDocument, change: () => void): Promise<void> {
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
