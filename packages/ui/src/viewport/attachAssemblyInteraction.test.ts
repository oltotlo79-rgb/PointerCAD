import { ASSEMBLY_ANGLE_RADIUS_SCHEMA, CATALOG_FAMILY_ID, addComponent, createAssemblyDocument, createComponentFor, createEmptyPartDocument, createStandardPartSource, embedPart, EMPTY_PART_LIBRARY,
  emptyEmbeddedPartAttachments, PRODUCT_CATALOG_REGISTRY, resolveAssembly, resolvePart, steelProductOptions, steelProducts, type PartBox, type PartDocument, type SolidBody, type SolidEdgeEntry } from '@pointercad/model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openWorkerPose } from '../assembly/workerPoseActions.js';
import { attachAssemblyInteraction, mateTargetFromFaceHit, pickAssemblyMateTarget } from './attachAssemblyInteraction.js';
import { assemblyTargetId } from '../assembly/mateCommands.js';
import { useAppStore } from '../store/useAppStore.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { validateShortcutAssignments } from '../commands/shortcutAssignments.js';
import { assemblyDimensionMarks, assemblyDimensionValues } from '../assembly/assemblyDimensionCommands.js';
import { changeDimensionKind } from '../assembly/assemblyDimensionActions.js';
import { t } from '../i18n/t.js';
import { executeCommand } from '../commands/commandRegistry.js';
import { commitMateDraft, editAssemblyMate, mateKindReadiness, startMate } from '../assembly/mateActions.js';
import { parseAssemblyTargetId } from '../assembly/mateCommands.js';
import { frameEdgeChoices } from '../assembly/frameEdgeChoices.js';
import { planeBody } from '../assembly/filletWeldBodies.testSupport.js';
import { createFilletWeldDraft } from '../assembly/filletWeldDraft.js';
import { createNestedWeldDraft } from '../assembly/nestedWeldDraft.js';
import { standardPlacedTarget } from '../assembly/catalogSearch.js';
import { estimatedPartBox } from '../assembly/placementEstimate.js';
import { commitStandardPartChoice, DEFAULT_STANDARD_PART_PICKER } from '../assembly/standardPartPicker.js';
import type { PlacementGhost } from './createPlacementGhostLayer.js';

function body(): SolidBody {
  return {
    featureId: 'box',
    mesh: { positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array(),
      edgePositions: new Float32Array(), triangleCount: 0 },
    volume: 1,
    isValid: true,
    faces: [{ index: 3, surfaceKind: 'plane', area: 4, centroid: [1, 2, 3], axis: [0, 0, 1], radius: null,
      triangleOffset: 0, triangleCount: 1 }],
    edges: [], vertices: [], threadMarks: [],
  };
}

describe('アセンブリ面pickから保存参照への変換', () => {
  it('currentの一意な面originをcomponentと組にして保存し、曖昧/重複bodyは拒否する', () => {
    const origin = { version: 1, shapeKind: 'face', identity: {
      kind: 'box-face', featureId: 'box', role: 'top' } } as const;
    const front = { version: 1, shapeKind: 'face', identity: {
      kind: 'box-face', featureId: 'box', role: 'front' } } as const;
    const source: SolidBody = { ...body(), origins: { version: 1, state: 'tracked', bindings: [
      { origin, state: 'unique', current: { kind: 'face', index: 3 } }] } };
    const hit = { componentId: 'component-2', bodyFeatureId: 'box', faceIndex: 3 };
    expect(mateTargetFromFaceHit(hit, [source])).toMatchObject({ kind: 'subShape', componentId: 'component-2',
      ref: { origin, index: 3 } });
    expect(mateTargetFromFaceHit(hit, [source, { ...source }])).toBeNull();
    expect(mateTargetFromFaceHit(hit, [{ ...source, isValid: false }])).toBeNull();
    expect(mateTargetFromFaceHit(hit, [{ ...source, origins: { version: 1, state: 'tracked', bindings: [
      { origin, state: 'merged', current: { kind: 'face', index: 3 }, coOrigins: [origin, front] }] } }])).toBeNull();
  });

  it('instance idと部品内指紋を組にする', () => {
    expect(mateTargetFromFaceHit({ componentId: 'component-2', bodyFeatureId: 'box', faceIndex: 3 }, [body()]))
      .toMatchObject({ kind: 'subShape', componentId: 'component-2', ref: { bodyFeatureId: 'box', index: 3,
        fingerprint: { surfaceKind: 'plane', position: [1, 2, 3] } } });
  });

  it.each([
    { componentId: 'component-1', bodyFeatureId: 'missing', faceIndex: 3 },
    { componentId: 'component-1', bodyFeatureId: 'box', faceIndex: 2 },
    { componentId: 'component-1', bodyFeatureId: 'box', faceIndex: -1 },
  ])('存在しないbody/faceは対象を捏造しない(%#)', (hit) => {
    expect(mateTargetFromFaceHit(hit, [body()])).toBeNull();
  });

  it('入力bodyを変更しない', () => {
    const source = body();
    const before = structuredClone(source.faces);
    mateTargetFromFaceHit({ componentId: 'component-1', bodyFeatureId: 'box', faceIndex: 3 }, [source]);
    expect(source.faces).toEqual(before);
  });
});

function dragInteractionFixture() {
  const f = interactionFixture();
  f.interaction.detach();
  useAppStore.setState({ selectionKind: 'body' });
  const callbacks = new Map<number, () => void>();
  let nextFrame = 0;
  const requestFrame = vi.fn((callback: () => void) => { nextFrame += 1; callbacks.set(nextFrame, callback); return nextFrame; });
  const cancelFrame = vi.fn((id: number) => { callbacks.delete(id); });
  const canvas = Object.assign(f.canvas, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(),
    getBoundingClientRect: () => ({ left: 40, top: 20 }) });
  const scene = { ...f.scene, screenToPlanePoint: vi.fn((x: number, y: number): readonly [number, number, number] | null => [x, y, 0]) };
  scene.pickComponent.mockReturnValue('component-2');
  const interaction = attachAssemblyInteraction(canvas, scene, { viewDirection: () => [0, 0, 1], requestFrame, cancelFrame });
  const send = (type: string, properties: object = {}) => f.send(type,
    { pointerId: 7, buttons: type === 'pointerup' ? 0 : 1, clientX: 43, clientY: 25, ...properties });
  const flush = () => { const ready = [...callbacks.values()]; callbacks.clear(); for (const callback of ready) callback(); };
  return { ...f, canvas, scene, interaction, send, flush, callbacks, requestFrame, cancelFrame };
}

describe('P7-18 pointer drag ownership and release', () => {
  it('CSS coordinates retain the grab offset and many moves produce one frame with no document write', () => {
    const f = dragInteractionFixture();
    try {
      f.send('pointerdown');
      const state = useAppStore.getState();
      expect(state.assemblyDrag?.grab).toEqual([3, 5, 0]);
      expect(f.canvas.setPointerCapture).toHaveBeenCalledWith(7);
      f.send('pointermove', { clientX: 50 }); f.send('pointermove', { clientX: 60 }); f.send('pointermove', { clientX: 70 });
      expect(f.callbacks.size).toBe(1); expect(f.requestFrame).toHaveBeenCalledTimes(1);
      f.flush();
      expect(useAppStore.getState().assembly).toBe(state.assembly);
      expect(useAppStore.getState().requestedGeneration).toBe(state.requestedGeneration);
      expect(useAppStore.getState().assemblyUndoStack).toBe(state.assemblyUndoStack);
      expect(useAppStore.getState().assemblyDragOverlay?.placements.get('component-2')?.position[0]).toBeCloseTo(27, 6);
    } finally { f.interaction.detach(); }
  });

  it('release uses its latest coordinates before a queued frame and duplicate release creates no second Undo', () => {
    const f = dragInteractionFixture();
    try {
      f.send('pointerdown'); f.send('pointermove', { clientX: 50 }); f.send('pointerup', { clientX: 73 });
      const document = useAppStore.getState().assembly;
      expect(document?.components[1].placement.position[0].value).toBeCloseTo(30, 6);
      expect(f.callbacks.size).toBe(0); expect(f.cancelFrame).toHaveBeenCalledTimes(1);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(1);
      f.send('pointerup', { clientX: 100 }); f.flush();
      expect(useAppStore.getState().assembly).toBe(document);
      expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    } finally { f.interaction.detach(); }
  });

  it.each(['Escape', 'pointercancel', 'lostpointercapture', 'detach', 'camera'] as const)('%s discards pending work and does not commit', (kind) => {
    const f = dragInteractionFixture();
    f.send('pointerdown'); f.send('pointermove', { clientX: 100 });
    const state = useAppStore.getState();
    if (kind === 'Escape') f.send('keydown', { key: 'Escape' });
    else if (kind === 'detach') f.interaction.detach();
    else if (kind === 'camera') f.interaction.cancelDrag();
    else f.send(kind);
    f.flush(); f.send('pointerup', { clientX: 120 });
    expect(useAppStore.getState().assembly).toBe(state.assembly);
    expect(useAppStore.getState().assemblyUndoStack).toBe(state.assemblyUndoStack);
    expect(useAppStore.getState().assemblyDrag).toBeNull();
    expect(useAppStore.getState().assemblyDragOverlay).toBeNull();
    expect(f.callbacks.size).toBe(0);
    f.interaction.detach();
  });

  it.each([{ pointerId: 8 }, { button: 1 }])('unrelated end %j cannot release the active pointer', (properties) => {
    const f = dragInteractionFixture();
    try {
      f.send('pointerdown'); const drag = useAppStore.getState().assemblyDrag;
      expect(drag).not.toBeNull(); f.send('pointerup', properties);
      expect(useAppStore.getState().assemblyDrag).toBe(drag);
      expect(f.canvas.releasePointerCapture).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });

  it.each(['ray', 'capture', 'release', 'schedule', 'cancelFrame'] as const)('%s fault leaves no committed document or queued frame', (fault) => {
    const f = dragInteractionFixture();
    try {
      const fail = () => { throw new Error(fault); };
      if (fault === 'capture') f.canvas.setPointerCapture.mockImplementation(fail);
      f.send('pointerdown');
      if (fault === 'ray') f.scene.screenToPlanePoint.mockReturnValue(null);
      if (fault === 'release') f.canvas.releasePointerCapture.mockImplementation(fail);
      if (fault === 'schedule') f.requestFrame.mockImplementation(fail);
      if (fault === 'cancelFrame') f.cancelFrame.mockImplementation((id) => { f.callbacks.delete(id); fail(); });
      f.send('pointermove', { clientX: 80 }); f.send('pointerup', { clientX: 90 }); f.flush();
      expect(useAppStore.getState().assembly).toBe(f.document);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.callbacks.size).toBe(0);
    } finally { f.interaction.detach(); }
  });

  it('a new mate command cancels drag, releases capture, and preserves its own draft', () => {
    const f = dragInteractionFixture();
    try {
      f.send('pointerdown'); f.send('pointermove', { clientX: 70 }); startMate('coincident');
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(useAppStore.getState().assemblyMateDraft?.kind).toBe('coincident');
      expect(f.callbacks.size).toBe(0);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(1);
    } finally { f.interaction.detach(); }
  });
});

beforeEach(resetTestStore);

function interactionFixture(previewWindow: EventTarget | null = null) {
  const part: PartDocument = { ...createEmptyPartDocument(), solids: [{ id: 'box', name: 'box', kind: 'importedSolid',
    suppressed: false, shapeRef: 'box-shape', bodyKind: 'solid',
    source: { format: 'step', fileName: 'box.step', unit: 'mm', byteLength: 1 } }] };
  const library = { ...EMPTY_PART_LIBRARY, parts: new Map([['part', part]]) };
  let document = createAssemblyDocument('組立');
  for (let i = 0; i < 2; i += 1) document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'part' }));
  useAppStore.getState().openAssembly(document, library);
  const resolved = resolveAssembly(document, { library, resolvedParts: new Map([['part', resolvePart(part,
    { importedShapes: new Map([['box-shape', Uint8Array.of(1)]]) })]]) });
  const view = { sourceDocument: document, resolved, bodies: new Map([['part', [body()]]]), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
  useAppStore.setState({ assemblyView: view, isComputing: false, selectionKind: 'face' });
  // EventTargetで実listenerを駆動する。canvasの描画/WebGL/ブラウザは起動しない。
  const canvas = Object.assign(new EventTarget(), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }),
    ownerDocument: { defaultView: previewWindow } });
  const scene = {
    pickAssemblyFace: vi.fn((x: number) => ({ componentId: x < 50 ? 'component-1' : 'component-2', partKey: 'part', bodyFeatureId: 'box', faceIndex: 3 })),
    pickComponent: vi.fn((): string | null => 'component-1'), worldToScreen: (point: readonly [number, number, number]): readonly [number, number] => [point[0], point[1]],
  };
  const interaction = attachAssemblyInteraction(canvas, scene);
  const downstream = vi.fn();
  for (const kind of ['pointerdown', 'pointermove', 'keydown']) canvas.addEventListener(kind, downstream);
  const send = (type: string, properties: object = {}) => {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }),
      { button: 0, buttons: 0, altKey: false, clientX: 0, clientY: 0, isComposing: false }, properties);
    canvas.dispatchEvent(event); return event;
  };
  return { document, view, canvas, scene, interaction, downstream, send };
}

function steelDivisionInteractionFixture(keyTarget: EventTarget | null = null, steelBody = body()) {
  const f = interactionFixture(keyTarget);
  const host = f.document.components[0];
  if (host === undefined) throw new Error('Missing placement host');
  const row = steelProducts('SS400', 'equalAngle').find((entry) => entry.size === 'L 50×50×6');
  if (row === undefined) throw new Error('Missing SS400 angle in the production catalogue');
  const steel = { ...host, source: createStandardPartSource(row.catalog, row.size, { ...steelProductOptions(row), length: '400' }) };
  const document = { ...f.document, components: [steel, ...f.document.components.slice(1)] };
  const partKeys = new Map(f.view.resolved.partKeys).set(steel.id, 'quarter-steel');
  const bodies = new Map(f.view.bodies).set('quarter-steel', [steelBody]);
  const resolved = { ...f.view.resolved, partKeys,
    placements: new Map(f.view.resolved.placements).set(steel.id, { position: [0, 0, 0], rotation: [0, 0, 0, 1] }) };
  Object.assign(f.scene, { worldToScreen: ([x, , z]: readonly [number, number, number]) => [x, z],
    screenToPlanePoint: () => [25, 40, 0] });
  // Open the steel document so that Undo returns to it.
  useAppStore.getState().openAssembly(document, useAppStore.getState().assemblyLibrary);
  useAppStore.setState({ assemblyView: { ...f.view, sourceDocument: document, resolved, bodies }, isComputing: false,
    selectionKind: 'face', snapEnabled: true, snapKinds: ['midpoint'] });
  return { ...f, document };
}

describe('assemblyの実listener', () => {
  it.each([false, true])('組立内編集の面選択は表示を取り直し、Esc=%s を尊重する', async cancelled => {
    const f = interactionFixture();
    f.interaction.detach();
    const embedded = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), 'part.pcad', '',
      { importedAt: '2026-11-23T00:00:00.000Z' });
    const base = createAssemblyDocument('組立');
    const target = createComponentFor(base, { kind: 'part', partRef: embedded.partRef });
    const state = useAppStore.getState();
    state.openAssembly(addComponent(base, target), embedded.library);
    expect(state.beginAssemblyPartEdit(target.id)).toBe(true);
    state.setPartEditContextPick('holeCenters');

    let invalidated = true;
    const settles: ((ready: boolean) => void)[] = [];
    const receipt = new Promise<boolean>(resolve => { settles.push(resolve); });
    const prepareMateInput = vi.fn(() => receipt);
    const interaction = attachAssemblyInteraction(f.canvas, { ...f.scene, assemblyDisplayInvalidated: () => invalidated },
      { viewDirection: () => [0, 0, 1], prepareMateInput });
    try {
      f.send('pointerdown', { pointerId: 1, clientX: 70, clientY: 30 });
      f.send('pointerup', { pointerId: 1, clientX: 70, clientY: 30 });
      expect(prepareMateInput).toHaveBeenCalledTimes(1);
      expect(f.scene.pickAssemblyFace).not.toHaveBeenCalled();
      if (cancelled) f.send('keydown', { key: 'Escape' });
      invalidated = false;
      const [settle] = settles;
      if (settle === undefined) throw new Error('Missing receipt continuation');
      settle(true);
      await receipt;
      if (cancelled) expect(f.scene.pickAssemblyFace).not.toHaveBeenCalled();
      else expect(f.scene.pickAssemblyFace).toHaveBeenCalledExactlyOnceWith(70, 30);
    } finally { interaction.detach(); }
  });

  it.each([
    { key: 's', ctrlKey: true, shiftKey: false },
    { key: 'S', ctrlKey: true, shiftKey: true },
    { key: 's', metaKey: true, shiftKey: false },
    { key: 'o', ctrlKey: true },
    { key: 'z', ctrlKey: true },
    { key: 'k' },
  ])('組立で処理しないキー%jを共通の保存・操作へ渡し、文書を変えない', properties => {
    const f = interactionFixture();
    try {
      const before = useAppStore.getState();
      const event = f.send('keydown', properties);
      expect(event.defaultPrevented).toBe(false);
      expect(f.downstream).toHaveBeenCalledExactlyOnceWith(event);
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().document).toBe(before.document);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    } finally { f.interaction.detach(); }
  });
  it.each([
    ['wrapped-bush', 'd15-L8', false, [0, 0, 0, 1], 0],
    [CATALOG_FAMILY_ID.sinteredBushStraight, 'd5-D8-L4', false, [0, 0, 0, 1], 0],
    [CATALOG_FAMILY_ID.sinteredBushStraight, 'd5-D8-L4', true, [1, 0, 0, 0], 4],
    ['angular-contact-ball-bearing', '7205B', true, [1, 0, 0, 0], 0],
    ['cylindrical-roller-bearing-nu', 'NU1005', false, [0, 0, 0, 1], 0],
    ['cylindrical-roller-bearing-nj', 'NJ207', true, [1, 0, 0, 0], 0],
    ['cylindrical-roller-bearing-nup', 'NUP206', true, [1, 0, 0, 0], 0],
    ['cylindrical-roller-bearing-n', 'N205', false, [0, 0, 0, 1], 0],
    ['cylindrical-roller-bearing-nf', 'NF204', true, [1, 0, 0, 0], 0],
    ['cam-follower-stud-metric', 'D19', false, [1, 0, 0, 0], 11],
    ['t-slot-adjuster', 'm12-d55-l68-h8-steel', false, [1, 0, 0, 0], 22],
  ] as const)('mounts %s through the viewport as one undoable part and two mates', async (familyId, itemKey, reversed, rotation, shoulderHeight) => {
    await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
    const f = interactionFixture();
    const invalid = -1, axis = 0, seat = 30, remote = 60, other = 90;
    const wrongDiameter = 15, shortShaft = 16, reversedShoulder = 17;
    try {
      const sintered = familyId === CATALOG_FAMILY_ID.sinteredBushStraight;
      const radius = sintered ? 2.5 : 6.5;
      const plane = { ...body().faces[0], boundaryEdgeIndices: sintered ? [8, 9] : [8] };
      const shaft = { ...plane, index: 4, surfaceKind: 'cylinder' as const, radius, axis: [0, 0, 1] as const,
        axisOrigin: [4, 5, 0] as const, cylinderExterior: true, cylinderSpan: [3, 20] as const, boundaryEdgeIndices: [8] };
      const circle = (index: number, r: number): SolidBody['edges'][number] => ({
        index, curveKind: 'circle', radius: r, axis: [0, 0, 1], axisOrigin: [4, 5, 3],
        length: 2 * r * Math.PI, start: [4 + r, 5, 3], end: [4 + r, 5, 3], midpoint: [4 - r, 5, 3],
        segmentOffset: 0, segmentCount: 0,
      });
      const host: SolidBody = { ...body(), ...(sintered ? { bodyKind: 'solid' as const } : {}), faces: [plane, shaft,
        { ...plane, index: 5, centroid: [20, 20, 25], boundaryEdgeIndices: [] },
        ...(sintered ? [{ ...shaft, index: 6, radius: 3 },
          { ...shaft, index: 7, centroid: [15, 20, 4], cylinderSpan: [3, 6] as const },
          { ...plane, index: 8, axis: [0, 0, -1] as const }] satisfies SolidBody['faces'] : [])],
        edges: sintered ? [circle(8, radius), circle(9, 5)] : [circle(8, radius)] };
      f.scene.pickAssemblyFace.mockImplementation(x => ({ componentId: x === invalid ? 'missing'
        : x === other ? 'component-2' : 'component-1', partKey: 'part', bodyFeatureId: 'box',
        faceIndex: x === axis ? 4 : x === remote ? 5 : x === wrongDiameter ? 6
          : x === shortShaft ? 7 : x === reversedShoulder ? 8 : 3 }));
      useAppStore.setState({ assemblyView: { ...f.view, bodies: new Map([['part', [host]]]) }, selectionKind: 'body' });
      const state = useAppStore.getState();
      expect(state.openStandardPartPicker()).toBe(true);
      const arm = () => useAppStore.getState().toggleComponentPick('placementMount', [], {
        kind: 'catalogItem', familyId, itemKey, values: undefined, accessory: undefined, mountReversed: reversed,
        recent: { kind: 'family', group: 'mechanical', start: { familyId, itemKey, material: '', values: {} } },
      });
      arm();
      f.send('pointerdown', { clientX: invalid });
      if (sintered) {
        for (const rejected of [wrongDiameter, shortShaft]) {
          f.send('pointerdown', { clientX: rejected });
          expect(useAppStore.getState().assemblyComponentPick?.mountAxis).toBeUndefined();
          expect(useAppStore.getState().assembly).toBe(f.document);
        }
      }
      f.send('pointerdown', { clientX: axis });
      expect(useAppStore.getState().assemblyComponentPick?.mountAxis?.componentId).toBe('component-1');
      f.send('pointerdown', { clientX: other });
      f.send('keydown', { key: 'Escape' });
      expect(useAppStore.getState().assembly).toBe(f.document);
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      arm();
      f.send('pointerdown', { clientX: axis });
      if (familyId === 't-slot-adjuster' || sintered) {
        for (const rejected of sintered ? [remote, reversedShoulder] : [remote]) {
          f.send('pointerdown', { clientX: rejected });
          expect(useAppStore.getState().assembly).toBe(f.document);
          expect(useAppStore.getState().assemblyComponentPick?.notice).toBe('notPlaced');
        }
      }
      f.send('pointerdown', { clientX: seat });
      const mounted = useAppStore.getState().assembly;
      expect(mounted?.components).toHaveLength(3);
      expect(mounted?.components[2]).toMatchObject({ source: { kind: 'standardPart', options: { family: familyId, item: itemKey } },
        placement: { position: [{ value: 4 }, { value: 5 }, { value: 3 + shoulderHeight }], rotation } });
      expect(mounted?.mates).toMatchObject([
        { kind: 'concentric', a: { element: 'z' }, b: { componentId: 'component-1', ref: { index: 4 } } },
        { kind: shoulderHeight === 0 ? 'coincident' : 'distance',
          a: { element: 'origin' }, b: { componentId: 'component-1', ref: { index: 3 } } },
      ]);
      if (shoulderHeight > 0) {
        expect(mounted?.mates[0]).toMatchObject({ alignmentSign: -1 });
        expect(mounted?.mates[1]).toMatchObject({ value: { value: shoulderHeight }, flipped: false });
      }
      useAppStore.getState().undoAssembly();
      expect(useAppStore.getState().assembly).toEqual(f.document);
      useAppStore.getState().redoAssembly();
      expect(useAppStore.getState().assembly).toEqual(mounted);
    } finally { f.interaction.detach(); }
  });

  it.each([[10, 25], [20, 75]])('previews a planar seat from either end (%i)', async (endX, station) => {
    const familyId = 't-slot-foot-base';
    const itemKey = 'foot-59x25x12-h2-d9-steel-130g';
    await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
    const f = interactionFixture();
    try {
      const face = body().faces[0];
      const host: SolidBody = { ...body(), faces: [
        { ...face, centroid: [50, 10, 3], boundaryEdgeIndices: [1, 2] },
        { ...face, index: 4, centroid: [0, 10, 0], axis: [-1, 0, 0], boundaryEdgeIndices: [1] },
        { ...face, index: 5, centroid: [100, 10, 0], axis: [1, 0, 0], boundaryEdgeIndices: [2] },
        { ...face, index: 6, centroid: [20, 0, 0], axis: [0, -1, 0], boundaryEdgeIndices: [] },
      ], edges: ([0, 100] as const).map((x, index) => ({ index: index + 1, curveKind: 'line',
        length: 20, start: [x, 0, 3], midpoint: [x, 10, 3], end: [x, 20, 3], axis: [0, 1, 0],
        radius: null, segmentOffset: 0, segmentCount: 1 })) };
      f.scene.pickAssemblyFace.mockImplementation((x) => ({ componentId: x === 90 ? 'component-2' : 'component-1',
        partKey: 'part', bodyFeatureId: 'box', faceIndex: x === 0 ? 3 : x === 20 ? 5 : x === 30 ? 6 : 4 }));
      useAppStore.setState({ assemblyView: { ...f.view, bodies: new Map([['part', [host]]]) } });
      expect(useAppStore.getState().openStandardPartPicker()).toBe(true);
      const arm = () => useAppStore.getState().toggleComponentPick('placementMount', [], {
        kind: 'catalogItem', familyId, itemKey, values: undefined, accessory: undefined, mountSideDistance: 25,
        recent: { kind: 'family', group: 'aluminumFrame', start: { familyId, itemKey, material: '', values: {} } },
      });
      const click = (clientX: number) => f.send('pointerdown', { clientX });
      const confirm = () => useAppStore.getState().confirmSideSeatMount();
      arm();
      click(0);
      click(90);
      expect(confirm()).toBe(false);
      click(30);
      expect(confirm()).toBe(false);
      click(endX);
      expect(useAppStore.getState().assemblyComponentPick?.mountSideOrigin).toEqual([station, 10, 3]);
      expect(useAppStore.getState().assembly).toBe(f.document);
      f.send('keydown', { key: 'Escape' });
      expect(confirm()).toBe(false);
      arm();
      click(0);
      click(endX);
      expect(confirm()).toBe(true);
      expect(useAppStore.getState().assembly?.components[2]).toMatchObject({
        source: { kind: 'standardPart', options: { family: familyId, item: itemKey } },
        placement: { position: [{ value: station }, { value: 10 }, { value: 3 }] },
      });
      expect(useAppStore.getState().assembly?.mates).toMatchObject([
        { kind: 'coincident', alignmentSign: 1, a: { element: 'xy' }, b: { ref: { index: 3 } }, value: { value: 0 } },
        { kind: 'coincident', alignmentSign: -1, a: { element: 'yz' },
          b: { ref: { index: endX === 10 ? 4 : 5 } }, value: { value: -25 } },
      ]);
      useAppStore.getState().undoAssembly();
      expect(useAppStore.getState().assembly).toEqual(f.document);
    } finally { f.interaction.detach(); }
  });

  it('places the existing JIS deep-groove source at two reviewed seats and undoes both together', () => {
    const f = interactionFixture();
    try {
      const face = body().faces[0];
      const host: SolidBody = { ...body(), faces: [
        face, { ...face, index: 4, surfaceKind: 'cylinder', radius: 8, axisOrigin: [4, 5, 0] },
        { ...face, index: 5, centroid: [1, 2, 23] },
      ] };
      f.scene.pickAssemblyFace.mockImplementation(x => ({ componentId: 'component-1', partKey: 'part',
        bodyFeatureId: 'box', faceIndex: x === 0 ? 4 : x === 20 ? 5 : 3 }));
      useAppStore.setState({ assemblyView: { ...f.view, bodies: new Map([['part', [host]]]) } });
      expect(useAppStore.getState().openStandardPartPicker()).toBe(true);
      const choiceKey = 'deepGrooveBallBearing:JIS-B-1521:2012:6206';
      useAppStore.getState().toggleComponentPick('placementMount', [], {
        kind: 'standardPart', category: 'deepGrooveBallBearing', choiceKey,
        lengthSource: '', dimensionSeries: 'annexJA', threadSeries: 'coarse', mountReversed: true, mountMultiple: true,
        accessory: undefined, recent: { kind: 'standard', category: 'deepGrooveBallBearing', choiceKey, dimensionSeries: null, lengthSource: null },
      });
      for (const clientX of [0, 10, 0, 20]) f.send('pointerdown', { clientX });
      expect(useAppStore.getState().assemblyComponentPick?.mountBatch?.map(site => site.contact)).toEqual([[4, 5, 3], [4, 5, 23]]);
      expect(useAppStore.getState().assembly).toBe(f.document);
      expect(useAppStore.getState().confirmMechanicalMountBatch()).toBe(true);
      expect(useAppStore.getState().assembly?.components.slice(2)).toMatchObject([3, 23].map(z => ({
        source: { kind: 'standardPart', catalog: 'deepGrooveBallBearing', size: '6206' },
        placement: { position: [{ value: 4 }, { value: 5 }, { value: z }], rotation: [1, 0, 0, 0] },
      })));
      expect(useAppStore.getState().assembly?.mates).toMatchObject([
        { kind: 'concentric', alignmentSign: -1 }, { kind: 'coincident', b: { ref: { index: 3 } } },
        { kind: 'concentric', alignmentSign: -1 }, { kind: 'coincident', b: { ref: { index: 5 } } },
      ]);
      useAppStore.getState().undoAssembly();
      expect(useAppStore.getState().assembly).toEqual(f.document);
    } finally { f.interaction.detach(); }
  });

  it('queues different seats on one axis and commits both signed adjuster offsets in one undo', async () => {
    const familyId = 't-slot-adjuster';
    const itemKey = 'm12-d55-l68-h8-steel';
    await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
    const f = interactionFixture();
    const face = body().faces[0];
    // The bore and each seat share a circular mouth edge (the 80's adjuster seat rule, mechanicalMount.ts isAdjusterBoreSeat).
    const mouth = (index: number, z: number) => ({ index, curveKind: 'circle' as const, radius: 5, axis: [0, 0, 1] as const,
      axisOrigin: [4, 5, z] as const, length: 10 * Math.PI, start: [9, 5, z] as const, end: [9, 5, z] as const,
      midpoint: [-1, 5, z] as const, segmentOffset: 0, segmentCount: 0 });
    const primary = { ...face, index: 4, surfaceKind: 'cylinder' as const, radius: 5,
      axisOrigin: [4, 5, 0] as const, boundaryEdgeIndices: [8, 9] };
    const host: SolidBody = { ...body(), faces: [
      { ...face, boundaryEdgeIndices: [8] }, primary, { ...primary, index: 5, radius: 6, boundaryEdgeIndices: [] },
      { ...face, index: 6, centroid: [1, 2, 23], boundaryEdgeIndices: [9] },
    ], edges: [mouth(8, 3), mouth(9, 23)] };
    const faceByX = new Map([[0, 4], [10, 5], [20, 3], [30, 6]]);
    f.scene.pickAssemblyFace.mockImplementation(x => ({ componentId: 'component-1',
      partKey: 'part', bodyFeatureId: 'box', faceIndex: faceByX.get(x) ?? 3 }));
    useAppStore.setState({ assemblyView: { ...f.view, bodies: new Map([['part', [host]]]) }, selectionKind: 'body' });
    try {
      const arm = (mountReversed: boolean) => useAppStore.getState().toggleComponentPick('placementMount', [], {
        kind: 'catalogItem', familyId, itemKey, values: undefined, accessory: undefined, mountReversed,
        mountMultiple: true, recent: { kind: 'family', group: 'aluminumFrame',
          start: { familyId, itemKey, material: '', values: {} } },
      });
      const click = (clientX: number) => f.send('pointerdown', { clientX });
      const pick = () => useAppStore.getState().assemblyComponentPick;
      const current = () => useAppStore.getState().assembly;
      const confirm = () => useAppStore.getState().confirmMechanicalMountBatch();
      for (const reversed of [false, true]) {
        // Undo invalidates the view; reattach the real saved references to its restored source document.
        const sourceDocument = current();
        if (sourceDocument === null) throw new Error('Restored assembly is absent');
        useAppStore.setState({ isComputing: false, assemblyView: { ...f.view, sourceDocument, bodies: new Map([['part', [host]]]) } });
        expect(useAppStore.getState().openStandardPartPicker()).toBe(true);
        arm(reversed);
        click(0);
        click(20);
        expect(pick()?.mountBatch).toHaveLength(1);
        expect(confirm()).toBe(false);
        click(10);
        click(20);
        expect(pick()?.notice).toBe('notPlaced');
        expect(pick()?.mountBatch).toHaveLength(1);
        useAppStore.getState().resetMechanicalMountAxis();
        click(0);
        click(30);
        expect(pick()?.mountBatch?.map(site => site.contact)).toEqual([[4, 5, 3], [4, 5, 23]]);
        expect(current()).toEqual(f.document);
        expect(confirm()).toBe(true);
        const mounted = current();
        const offset = reversed ? -22 : 22;
        expect(mounted?.components.map(component => component.placement.position[2].value).slice(2))
          .toEqual([3 + offset, 23 + offset]);
        expect(mounted?.mates).toMatchObject([
          { kind: 'concentric', alignmentSign: reversed ? 1 : -1, b: { ref: { index: 4 } } },
          { kind: 'distance', value: { value: 22 }, flipped: reversed, b: { ref: { index: 3 } } },
          { kind: 'concentric', alignmentSign: reversed ? 1 : -1, b: { ref: { index: 4 } } },
          { kind: 'distance', value: { value: 22 }, flipped: reversed, b: { ref: { index: 6 } } },
        ]);
        useAppStore.getState().undoAssembly();
        expect(current()).toEqual(f.document);
      }
    } finally { f.interaction.detach(); }
  });

  it('同一部品の面を実 listener で拾い、同じ面は除いて 90 度の寸法を 1 段で残す', () => {
    const f = interactionFixture();
    try {
      const original = body();
      const planes: SolidBody = { ...original, faces: [original.faces[0],
        { ...original.faces[0], index: 4, centroid: [10, 2, 3], axis: [1, 0, 0] }] };
      const view = { ...f.view, bodies: new Map([['part', [planes]]]) };
      useAppStore.setState({ assemblyView: view });
      f.scene.pickAssemblyFace.mockImplementation((x) => ({
        componentId: 'component-1', partKey: 'part', bodyFeatureId: 'box', faceIndex: x < 10 ? 3 : 4,
      }));
      expect(executeCommand('toolbar.assemblyUtility.dimension3d').status).toBe('executed');
      changeDimensionKind('planeAngle');
      f.send('pointerdown'); f.send('pointerdown');
      expect(useAppStore.getState().assemblyMateDraft?.targets).toHaveLength(1);
      f.send('pointerdown', { clientX: 20 });
      f.send('keydown', { key: 'Enter' });
      const state = useAppStore.getState(), document = state.assembly;
      if (document === null) throw new Error('Assembly fixture missing');
      expect(state.assemblyUndoStack?.past).toHaveLength(1);
      expect(document.schemaVersion).toBe(ASSEMBLY_ANGLE_RADIUS_SCHEMA);
      expect(document.mates).toEqual([]);
      expect(document.assemblyDimensions).toMatchObject([{ kind: 'planeAngle', a: { componentId: 'component-1', ref: { index: 3 } },
        b: { componentId: 'component-1', ref: { index: 4 } } }]);
      expect(assemblyDimensionMarks(document, view)).toMatchObject([{ result: { kind: 'faceAngle', value: 90, unit: 'degree' },
        angle: { from: [0, 0, 1], to: [1, 0, 0] } }]);
      const missing = { ...view, bodies: new Map() };
      expect(assemblyDimensionValues(document, missing).get('dimension-1')).toEqual({ ok: false, reason: 'missingSubShape' });
    } finally { f.interaction.detach(); }
  });

  it('円弧の辺は直線角度から除き、半径では解析中心と実半径から線を描く', () => {
    const f = interactionFixture();
    try {
      const original = body();
      const arc: SolidEdgeEntry = { index: 2, curveKind: 'circle', length: 5 * Math.PI,
        midpoint: [20 / Math.PI, 20 / Math.PI, 0], start: [10, 0, 0], end: [0, 10, 0],
        axis: [0, 0, 1], axisOrigin: [0, 0, 0], radius: 10, segmentOffset: 0, segmentCount: 2 };
      // 表示の折れ線は当たり判定にだけ使い、線と値は上の解析形状から求める。
      const edged: SolidBody = { ...original, edges: [arc], mesh: { ...original.mesh,
        edgePositions: new Float32Array([10, 0, 0, 7, 7, 0, 7, 7, 0, 0, 10, 0]) } };
      const view = { ...f.view, bodies: new Map([['part', [edged]]]) };
      useAppStore.setState({ assemblyView: view });
      expect(executeCommand('toolbar.assemblyUtility.dimension3d').status).toBe('executed');
      changeDimensionKind('lineAngle');
      f.send('pointerdown', { clientX: 7, clientY: 7 });
      expect(useAppStore.getState().assemblyMateDraft).toMatchObject({
        targets: [], issue: t('measure.dimension3d.reason.kind'),
      });
      changeDimensionKind('radius');
      f.send('pointerdown', { clientX: 7, clientY: 7 });
      f.send('keydown', { key: 'Enter' });
      const document = useAppStore.getState().assembly;
      if (document === null) throw new Error('Assembly fixture missing');
      expect(document.assemblyDimensions).toMatchObject([{ kind: 'radius', a: { componentId: 'component-1', ref: { index: 2 } } }]);
      expect(Object.hasOwn(document.assemblyDimensions?.[0] ?? {}, 'b')).toBe(false);
      expect(assemblyDimensionMarks(document, view)).toMatchObject([{ result: { kind: 'radius', value: 10,
        segment: [[0, 0, 0], [10, 0, 0]] }, text: `R10 ${t('numericInput.unit.mm')}` }]);
      const placed = { ...view, resolved: { ...view.resolved, placements: new Map(view.resolved.placements).set(
        'component-1', { position: [3, 4, 5], rotation: [0, 0, 1, 0] },
      ) } };
      expect(assemblyDimensionMarks(document, placed)).toMatchObject([{ result: { value: 10, segment: [[3, 4, 5], [-7, 4, 5]] } }]);
      const broken: SolidBody = { ...edged, edges: [{ ...arc, axisOrigin: null }] };
      const current = { ...view, bodies: new Map([['part', [broken]]]) };
      expect(assemblyDimensionValues(document, current).get('dimension-1')).toEqual({ ok: false, reason: 'missingAxis' });
      expect(assemblyDimensionMarks(document, current)).toEqual([]);
    } finally { f.interaction.detach(); }
  });

  it('円筒面は解析軸のある実対象へ解決し、同心候補として確定できる', () => {
    const f = interactionFixture();
    try {
      const cylinder: SolidBody = { ...body(), faces: [{ ...body().faces[0], surfaceKind: 'cylinder',
        radius: 5, axis: [0, 0, 1], axisOrigin: [0, 0, 0] }] };
      useAppStore.setState({ assemblyView: { ...f.view, bodies: new Map([['part', [cylinder]]]) } });
      f.send('pointerdown'); f.send('pointerdown', { clientX: 100 });
      expect(useAppStore.getState().assemblyMateDraft).toMatchObject({ targetKinds: ['cylinder', 'cylinder'] });
      expect(mateKindReadiness(useAppStore.getState(), 'concentric').ready).toBe(true);
      f.send('keydown', { key: 'Enter' });
      expect(useAppStore.getState().assembly?.mates[0].kind).toBe('concentric');
    } finally { f.interaction.detach(); }
  });

  it('編集した既存面が確定直前に消失したら文書・履歴を変更せず拒否する', () => {
    const f = interactionFixture();
    try {
      f.send('pointerdown'); f.send('pointerdown', { clientX: 100 }); f.send('keydown', { key: 'Enter' });
      const document = useAppStore.getState().assembly;
      if (document === null) throw new Error('fixture');
      useAppStore.setState({ assemblyView: { ...f.view, sourceDocument: document } });
      editAssemblyMate('mate-1');
      expect(useAppStore.getState().assemblyMateDraft).toMatchObject({ targetKinds: ['plane', 'plane'] });
      useAppStore.setState({ assemblyView: { ...f.view, sourceDocument: document, bodies: new Map() } });
      const before = useAppStore.getState();
      expect(commitMateDraft()).toMatchObject({ ok: false, reason: 'stale' });
      expect(useAppStore.getState().assembly).toBe(document);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      expect(useAppStore.getState().assemblyMateDraft?.issue).not.toBeNull();
    } finally { f.interaction.detach(); }
  });
  it.each([false, true])('command先行=%sでも面2枚とcanvas Enterで1段だけ確定する', (commandFirst) => {
    const f = interactionFixture();
    try {
      if (commandFirst) startMate('coincident');
      f.send('pointerdown'); f.send('pointerdown', { clientX: 100 });
      expect(useAppStore.getState().assemblyMateDraft?.targets).toHaveLength(2);
      expect(f.canvas.focus).toHaveBeenCalledTimes(2);
      f.send('keydown', { key: 'Enter' });
      expect(useAppStore.getState().assembly?.mates).toHaveLength(1);
      expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
      expect(f.downstream).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });

  it.each([{ altKey: true }, { altKey: true, shiftKey: true }, { button: 1 }, { button: 2 }])('視点・別ボタン操作%jを対象にしない', (properties) => {
    const f = interactionFixture();
    try {
      startMate('coincident'); f.send('pointerdown', properties);
      expect(f.scene.pickAssemblyFace).not.toHaveBeenCalled();
      expect(useAppStore.getState().assemblyMateDraft?.targets).toHaveLength(0);
    } finally { f.interaction.detach(); }
  });

  it('hoverはinstance付きID、Escapeは文書を変えず取消し、detachは全listenerを外す', () => {
    const f = interactionFixture();
    f.send('pointermove', { clientX: 100 });
    expect(parseAssemblyTargetId(useAppStore.getState().hoveredElementId ?? '')).toEqual({ componentId: 'component-2', elementId: 'box#face:3' });
    f.send('pointerdown'); f.send('keydown', { key: 'Escape' });
    expect(useAppStore.getState().assembly).toBe(f.document);
    expect(useAppStore.getState().assemblyMateDraft).toBeNull();
    expect(useAppStore.getState().hoveredElementId).toBeNull();
    f.interaction.detach(); f.send('pointerdown'); f.send('pointermove'); f.send('keydown', { key: 'Enter' });
    expect(f.downstream).toHaveBeenCalledTimes(3);
    expect(useAppStore.getState().assemblyMateDraft).toBeNull();
  });

  it('part文書では後続へ渡し、assemblyの4は既存の部品選択を使う', () => {
    const f = interactionFixture();
    try {
      f.send('keydown', { key: '4' }); f.send('pointerdown');
      expect(useAppStore.getState().selection).toEqual(['component-1']);
      expect(useAppStore.getState().assemblyMateDraft).toBeNull();
      useAppStore.getState().closeAssembly();
      f.send('pointerdown');
      expect(f.downstream).toHaveBeenCalledTimes(1);
    } finally { f.interaction.detach(); }
  });

  it('組立の 3D の 1〜4 もキーの割当に従い、1 を別の命令へ割り当てると選択の種類を変えずに後続へ渡す', () => {
    const validation = validateShortcutAssignments({ 'selection.vertex': { key: 'v', primary: false, shift: false, alt: false },
      'toolbar.view.grid': { key: '1', primary: false, shift: false, alt: false } });
    if (!validation.ok) throw new Error('assignment rejected');
    useAppStore.setState({ displaySettings: { ...useAppStore.getState().displaySettings, shortcutAssignments: validation.assignments } });
    const f = interactionFixture();
    try {
      useAppStore.setState({ selectionKind: 'face' });
      const one = f.send('keydown', { key: '1', code: 'Digit1' });
      expect(useAppStore.getState().selectionKind).toBe('face');
      expect(one.defaultPrevented).toBe(false);
      expect(f.downstream).toHaveBeenCalledTimes(1);
      f.send('keydown', { key: 'v', code: 'KeyV' });
      expect(useAppStore.getState().selectionKind).toBe('vertex');
      expect(f.downstream).toHaveBeenCalledTimes(1);
    } finally { f.interaction.detach(); }
  });

  it.each(['vertex', 'edge'] as const)('%sは配置を一度だけ適用して拾い、保存指紋は局所のまま', (kind) => {
    const f = interactionFixture();
    try {
      const origin = kind === 'vertex'
        ? { version: 1, shapeKind: 'vertex', identity: { kind: 'box-vertex', featureId: 'box', role: 'top-front-left' } } as const
        : { version: 1, shapeKind: 'edge', identity: { kind: 'box-edge', featureId: 'box', role: 'top-front' } } as const;
      const source: SolidBody = { ...body(), vertices: [{ index: 0, position: [2, 3, 0] }],
        edges: [{ index: 0, curveKind: 'line', length: 10, midpoint: [5, 0, 0], start: [0, 0, 0], end: [10, 0, 0], axis: [1, 0, 0], radius: null, segmentOffset: 0, segmentCount: 1 }],
        mesh: { ...body().mesh, edgePositions: new Float32Array([0, 0, 0, 10, 0, 0]) },
        origins: { version: 1, state: 'tracked', bindings: [
          { origin, state: 'unique', current: { kind, index: 0 } }] } };
      const view = { ...f.view, bodies: new Map([['part', [source]]]), resolved: { ...f.view.resolved,
        placements: new Map([['component-2', { position: [100, 20, 0] as const, rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const }]]) } };
      const point: readonly [number, number] = kind === 'vertex' ? [97, 22] : [100, 29];
      const hit = pickAssemblyMateTarget(f.document, view, f.scene, point, kind);
      expect(hit).toMatchObject({ kind: 'subShape', componentId: 'component-2', ref: { origin,
        fingerprint: { kind, position: kind === 'vertex' ? [2, 3, 0] : [5, 0, 0] } } });
    } finally { f.interaction.detach(); }
  });

  it.each(['hidden', 'suppressed', 'missingPart'] as const)('%sのface hitを拒否する', (condition) => {
    const f = interactionFixture();
    try {
      const document = { ...f.document, components: f.document.components.map((component) => condition === 'hidden' ? { ...component, visible: false }
        : condition === 'suppressed' ? { ...component, suppressed: true } : component) };
      const view = condition === 'missingPart' ? { ...f.view, bodies: new Map() } : f.view;
      expect(pickAssemblyMateTarget(document, view, f.scene, [0, 0], 'face')).toBeNull();
    } finally { f.interaction.detach(); }
  });
});

describe('straight fillet weld keys at the real viewport listener', () => {
  it('routes canvas Enter for a saved nested weld through the shared commit', () => {
    const f = interactionFixture();
    try {
      useAppStore.setState({
        assemblyFilletWeldDraft: { ...createFilletWeldDraft(f.document.id), weldId: 'weld-1', reselectFrom: f.document },
        assemblyNestedWeldDraft: createNestedWeldDraft(f.document.id),
      });
      const state = useAppStore.getState();
      const commit = vi.spyOn(state, 'commitFilletWeld').mockReturnValue(false);
      const createNested = vi.spyOn(state, 'commitNestedFilletWeld').mockReturnValue(false);
      try {
        expect(f.send('keydown', { key: 'Enter', keyCode: 13 }).defaultPrevented).toBe(true);
        expect(commit).toHaveBeenCalledOnce();
        expect(createNested).not.toHaveBeenCalled();
      } finally { commit.mockRestore(); createNested.mockRestore(); }
    } finally { f.interaction.detach(); }
  });
});

describe('bolted joint composition keys at the real viewport listener', () => {
  it.each([
    { key: 'Enter', isComposing: true }, { key: 'Escape', isComposing: true },
    { key: 'Enter', keyCode: 229 }, { key: 'Escape', keyCode: 229 }, { key: 'Process' },
  ])('does not commit/cancel or consume browser defaults for %j', properties => {
    const f = interactionFixture();
    try {
      expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
      const before = useAppStore.getState();
      const commit = vi.spyOn(before, 'commitBoltedJoint');
      const cancel = vi.spyOn(before, 'cancelBoltedJoint');
      try {
        const event = f.send('keydown', properties);
        expect(commit).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        expect(f.downstream).toHaveBeenCalledExactlyOnceWith(event);
        const after = useAppStore.getState();
        expect(after.assembly).toBe(before.assembly); expect(after.document).toBe(before.document);
        expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
        expect(after.assemblyBoltedJointDraft).toBe(before.assemblyBoltedJointDraft);
      } finally { commit.mockRestore(); cancel.mockRestore(); }
    } finally { f.interaction.detach(); }
  });
  it('the next normal Enter reaches commit once, and normal Escape still cancels', () => {
    const f = interactionFixture();
    try {
      useAppStore.getState().beginBoltedJoint();
      const before = useAppStore.getState();
      const commit = vi.spyOn(before, 'commitBoltedJoint').mockReturnValue(false);
      try {
        f.send('keydown', { key: 'Enter', keyCode: 229 });
        expect(commit).not.toHaveBeenCalled();
        expect(f.send('keydown', { key: 'Enter', keyCode: 13 }).defaultPrevented).toBe(true);
        expect(commit).toHaveBeenCalledOnce();
      } finally { commit.mockRestore(); }
      expect(f.send('keydown', { key: 'Escape', keyCode: 27 }).defaultPrevented).toBe(true);
      expect(useAppStore.getState().assemblyBoltedJointDraft).toBeNull();
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    } finally { f.interaction.detach(); }
  });
});

describe('締結の穴の枠だけで、実らせんの壁の当たりを組の選択にする(実listener)', () => {
  const wall = { kind: 'hole-face', featureId: 'thread', center: { sketchId: 'sketch', producer: { kind: 'point', featureId: 'c' } },
    placement: { kind: 'original' }, stage: 'bore', role: 'wall' } as const;
  const plane = (index: number, z: number, adjacentFaces: readonly number[]) => ({ index, surfaceKind: 'plane' as const, area: 100,
    centroid: [5, 5, z] as [number, number, number], axis: [0, 0, 1] as [number, number, number], radius: null,
    triangleOffset: 0, triangleCount: 1, adjacentFaces });
  const piece = (index: number, extent: readonly [number, number], adjacentFaces: readonly number[]) => ({ index,
    surfaceKind: 'cylinder' as const, area: 10, centroid: [0, 0, 14] as [number, number, number],
    axis: [0, 0, 1] as [number, number, number], axisOrigin: [0, 0, 20] as [number, number, number], cylinderSpan: null,
    cylinderAxialExtent: extent, radius: 2.5, triangleOffset: 0, triangleCount: 1, adjacentFaces });
  // 0〜2 は無関係な面。3・4 が壁の小片(z 8〜15・14〜20)、5 が溝、6 が入口の平面(z 20)、7 が底(z 8)。
  const threaded = (): SolidBody => ({ ...body(), faces: [plane(0, 30, []), plane(1, 31, []), plane(2, 32, []),
    piece(3, [-12, -5], [4, 5, 7]), piece(4, [-6, 0], [3, 5, 6]),
    { index: 5, surfaceKind: 'other', area: 1, centroid: [2, 0, 14], axis: null, radius: null, triangleOffset: 0, triangleCount: 1,
      adjacentFaces: [3, 4, 6] }, plane(6, 20, [4, 5]), plane(7, 8, [3])],
  origins: { version: 1, state: 'tracked', bindings: [
    { origin: { version: 1, shapeKind: 'face', identity: wall }, state: 'split',
      candidates: [{ kind: 'face', index: 3 }, { kind: 'face', index: 4 }] },
    { origin: { version: 1, shapeKind: 'face', identity: { ...wall, stage: 'thread', role: 'groove' } }, state: 'unique',
      current: { kind: 'face', index: 5 } },
  ] } });

  it('穴Aの枠では組になり、合わせ面の枠や普通の選択では split の面を断る', () => {
    const f = interactionFixture();
    try {
      const view = { ...f.view, bodies: new Map([['part', [threaded()]]]) };
      useAppStore.setState({ assemblyView: view });
      expect(pickAssemblyMateTarget(f.document, view, f.scene, [0, 0], 'face')).toBeNull();
      expect(pickAssemblyMateTarget(f.document, view, f.scene, [0, 0], 'face', undefined, true)).toEqual({
        kind: 'modeledThreadGroup', componentId: 'component-1', group: { bodyFeatureId: 'box', origin: wall, hitFaceIndex: 3 } });
      expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
      f.send('pointerdown');
      expect(useAppStore.getState().assemblyBoltedJointDraft?.picks).toEqual([
        { kind: 'modeledThreadGroup', componentId: 'component-1', group: { bodyFeatureId: 'box', origin: wall, hitFaceIndex: 3 } }]);
      const before = useAppStore.getState().assemblyBoltedJointDraft;
      f.send('pointerdown');
      expect(useAppStore.getState().assemblyBoltedJointDraft).toBe(before);
      expect(useAppStore.getState().assembly?.mates).toEqual(f.document.mates);
    } finally { f.interaction.detach(); }
  });

  it('pointermove: 穴の枠では組の今の面を hover し、合わせ面の枠・取消後・普通の選択では split の面を hover しない', () => {
    const f = interactionFixture();
    try {
      const view = { ...f.view, bodies: new Map([['part', [threaded()]]]) };
      useAppStore.setState({ assemblyView: view, hoveredElementId: null });
      // 期待の id は既存の面の対象(同じボディ・番地)から既存の関数で作る。
      const faceId = assemblyTargetId({ kind: 'subShape', componentId: 'component-1', ref: { bodyFeatureId: 'box', index: 3,
        fingerprint: { kind: 'face', surfaceKind: 'cylinder', area: 10, position: [0, 0, 14], axis: [0, 0, 1], radius: 2.5 } } });
      f.send('pointermove');
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
      expect(() => f.send('pointermove')).not.toThrow();
      expect(useAppStore.getState().hoveredElementId).toBe(faceId);
      f.send('pointerdown');
      f.send('pointermove');
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      useAppStore.getState().cancelBoltedJoint();
      f.send('pointermove');
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      expect(useAppStore.getState().assembly?.mates).toEqual(f.document.mates);
    } finally { f.interaction.detach(); }
  });

  it('同じ id のボディが2つあれば、穴の枠でも組にならない(同じ中身・片方が壊れた形、どちらの順でも)', () => {
    const f = interactionFixture();
    try {
      const good = threaded();
      const broken: SolidBody = { ...good, faces: good.faces.map((face) => face.index === 5
        ? { index: 5, surfaceKind: 'other' as const, area: 1, centroid: [2, 0, 14] as [number, number, number], axis: null,
          radius: null, triangleOffset: 0, triangleCount: 1 } : face) };
      for (const bodies of [[good, threaded()], [good, broken], [broken, good]]) {
        const view = { ...f.view, bodies: new Map([['part', bodies]]) };
        expect(pickAssemblyMateTarget(f.document, view, f.scene, [0, 0], 'face', undefined, true)).toBeNull();
      }
    } finally { f.interaction.detach(); }
  });

  it('無効なボディは、穴の枠でも組にならない(当たりの番地と由来が同じでも)', () => {
    const f = interactionFixture();
    try {
      const view = { ...f.view, bodies: new Map([['part', [{ ...threaded(), isValid: false }]]]) };
      expect(pickAssemblyMateTarget(f.document, view, f.scene, [0, 0], 'face', undefined, true)).toBeNull();
    } finally { f.interaction.detach(); }
  });

  it('溝の隣の一覧が無い形では、穴の枠でも組にならない', () => {
    const f = interactionFixture();
    try {
      const damaged = threaded();
      const view = { ...f.view, bodies: new Map([['part', [{ ...damaged, faces: damaged.faces.map((face) => face.index === 5
        ? { index: 5, surfaceKind: 'other' as const, area: 1, centroid: [2, 0, 14] as [number, number, number], axis: null,
          radius: null, triangleOffset: 0, triangleCount: 1 } : face) }]]]) };
      expect(pickAssemblyMateTarget(f.document, view, f.scene, [0, 0], 'face', undefined, true)).toBeNull();
    } finally { f.interaction.detach(); }
  });
});

describe('deferred component input keeps its owning pointer', () => {
  function deferredBodyInput() {
    const f = interactionFixture();
    f.interaction.detach();
    useAppStore.setState({ selectionKind: 'body', selection: [] });
    let settle: (ready: boolean) => void = () => { throw new Error('pending refresh missing'); };
    const ready = new Promise<boolean>(resolve => { settle = resolve; });
    const interaction = attachAssemblyInteraction(f.canvas, f.scene, {
      viewDirection: () => [0, 0, 1], prepareMateInput: () => ready,
    });
    const send = (type: string, properties: object = {}) => f.send(type,
      { pointerId: 7, buttons: type === 'pointerup' ? 0 : 1, ...properties });
    return { ...f, interaction, send, settle };
  }

  it.each(['pointercancel', 'lostpointercapture', 'pointermove'] as const)(
    'a different pointer %s cannot discard the original click', async kind => {
      const f = deferredBodyInput();
      try {
        const before = useAppStore.getState();
        f.send('pointerdown');
        f.send(kind, { pointerId: 8, clientX: 100 });
        f.send('pointerup'); f.send('pointerup');
        expect(useAppStore.getState().selection).toEqual([]);
        f.scene.pickComponent.mockClear();
        f.settle(true); await Promise.resolve(); await Promise.resolve();
        expect(useAppStore.getState().selection).toEqual(['component-1']);
        expect(f.scene.pickComponent).toHaveBeenCalledTimes(1);
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        await Promise.resolve(); f.send('pointerup');
        expect(f.scene.pickComponent).toHaveBeenCalledTimes(1);
      } finally { f.interaction.detach(); }
    });

  // Refusal path of the split rule: this fixture has no capture and no drag plane, so no drag can start and every
  // owning-pointer end or move still discards. The draggable path is in 'deferred component input held through ...'.
  it.each(['pointercancel', 'lostpointercapture', 'pointermove'] as const)(
    'the owning pointer %s still discards the pending input when no drag can start', async kind => {
      const f = deferredBodyInput();
      try {
        const before = useAppStore.getState();
        f.send('pointerdown'); f.send(kind, { clientX: 100 });
        f.scene.pickComponent.mockClear();
        f.settle(true); await Promise.resolve(); await Promise.resolve();
        expect(useAppStore.getState().selection).toEqual([]);
        expect(f.scene.pickComponent).not.toHaveBeenCalled();
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      } finally { f.interaction.detach(); }
    });
});

describe('deferred component input held through the ownership refresh', () => {
  // The P7-18 drag fixture (grab offset, frames, capture) with every ownership refresh still open at its press.
  // manualRefresh: the refresh is a thenable whose fulfilment the test calls itself, so an error thrown while adopting
  // reaches the test directly (with a real Promise it would only surface as a rejected promise).
  function heldDeferredDrag(options: { readonly echoLostCapture?: boolean; readonly manualRefresh?: boolean } = {}) {
    const f = interactionFixture();
    f.interaction.detach();
    useAppStore.setState({ selectionKind: 'body', selection: [] });
    const settles: ((ready: boolean) => void)[] = [];
    const adopters: ((ready: boolean) => unknown)[] = [];
    const callbacks = new Map<number, () => void>();
    let nextFrame = 0;
    const requestFrame = vi.fn((callback: () => void) => { nextFrame += 1; callbacks.set(nextFrame, callback); return nextFrame; });
    const cancelFrame = vi.fn((id: number) => { callbacks.delete(id); });
    let rect = { left: 40, top: 20 };
    const canvas = Object.assign(f.canvas, { setPointerCapture: vi.fn(),
      // A browser may deliver lostpointercapture while releasePointerCapture is still running (re-entry).
      releasePointerCapture: vi.fn((pointerId: number) => { if (options.echoLostCapture === true) f.send('lostpointercapture', { pointerId }); }),
      getBoundingClientRect: () => rect });
    const scene = { ...f.scene, screenToPlanePoint: vi.fn((x: number, y: number): readonly [number, number, number] | null => [x, y, 0]) };
    scene.pickComponent.mockReturnValue('component-2');
    const interaction = attachAssemblyInteraction(canvas, scene, {
      viewDirection: () => [0, 0, 1], requestFrame, cancelFrame,
      prepareMateInput: () => options.manualRefresh === true
        ? Object.assign(new Promise<boolean>(() => undefined), {
          then: (onReady: (ready: boolean) => unknown) => { adopters.push(onReady); return Promise.resolve(); } })
        : new Promise<boolean>(resolve => { settles.push(resolve); }),
    });
    const send = (type: string, properties: object = {}) => f.send(type,
      { pointerId: 7, buttons: type === 'pointerup' ? 0 : 1, clientX: 43, clientY: 25, ...properties });
    const flush = () => { const queued = [...callbacks.values()]; callbacks.clear(); for (const callback of queued) callback(); };
    const refreshed = async (value: boolean) => {
      for (const settle of settles.splice(0)) settle(value);
      await Promise.resolve(); await Promise.resolve();
    };
    const moveCanvas = (left: number) => { rect = { left, top: 20 }; };
    const overlayX = () => useAppStore.getState().assemblyDragOverlay?.placements.get('component-2')?.position[0];
    return { ...f, canvas, scene, interaction, send, flush, refreshed, moveCanvas, overlayX, callbacks, requestFrame, adopters };
  }

  it('a press still held when the refresh is applied starts the drag from the original press point', async () => {
    const f = heldDeferredDrag();
    try {
      const before = useAppStore.getState();
      f.send('pointerdown');
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(useAppStore.getState().selection).toEqual([]);
      expect(f.canvas.setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
      expect(f.canvas.setPointerCapture.mock.calls).toEqual([[7], [7]]);
      expect(f.canvas.releasePointerCapture).not.toHaveBeenCalled();
      f.send('pointermove', { clientX: 70 }); f.flush();
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(f.overlayX()).toBeCloseTo(27, 6);
      f.send('pointerup', { clientX: 73 });
      expect(useAppStore.getState().assembly?.components[1].placement.position[0].value).toBeCloseTo(30, 6);
      expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
    } finally { f.interaction.detach(); }
  });

  it('held moves while waiting are kept: at ready the drag starts at the original press and takes the latest position', async () => {
    const f = heldDeferredDrag();
    try {
      const before = useAppStore.getState();
      f.send('pointerdown'); f.send('pointermove', { clientX: 50 }); f.send('pointermove', { clientX: 60 });
      expect(useAppStore.getState().selection).toEqual([]);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.requestFrame).not.toHaveBeenCalled();
      f.scene.pickComponent.mockClear();
      await f.refreshed(true);
      expect(f.scene.pickComponent).toHaveBeenCalledExactlyOnceWith(3, 5);
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
      expect(f.callbacks.size).toBe(1);
      f.flush();
      expect(f.overlayX()).toBeCloseTo(17, 6);
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      f.send('pointermove', { clientX: 70 }); f.flush();
      expect(f.overlayX()).toBeCloseTo(27, 6);
      f.send('pointerup', { clientX: 73 });
      expect(useAppStore.getState().assembly?.components[1].placement.position[0].value).toBeCloseTo(30, 6);
      expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      const document = useAppStore.getState().assembly;
      f.send('pointerup', { clientX: 100 }); f.flush();
      expect(useAppStore.getState().assembly).toBe(document);
      expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    } finally { f.interaction.detach(); }
  });

  it('with a drag possible, the owning pointer pointermove with the left button held is kept for the drag', async () => {
    const f = heldDeferredDrag();
    try {
      f.send('pointerdown'); f.send('pointermove', { clientX: 100 });
      f.scene.pickComponent.mockClear();
      await f.refreshed(true);
      expect(f.scene.pickComponent).toHaveBeenCalledExactlyOnceWith(3, 5);
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
      f.flush();
      expect(f.overlayX()).toBeCloseTo(57, 6);
    } finally { f.interaction.detach(); }
  });

  it.each(['pointercancel', 'lostpointercapture'] as const)(
    'with a drag possible, the owning pointer %s still discards the pending input', async kind => {
      const f = heldDeferredDrag();
      try {
        const before = useAppStore.getState();
        f.send('pointerdown'); f.send(kind, { clientX: 100 });
        f.scene.pickComponent.mockClear();
        await f.refreshed(true);
        expect(useAppStore.getState().selection).toEqual([]);
        expect(f.scene.pickComponent).not.toHaveBeenCalled();
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      } finally { f.interaction.detach(); }
    });

  it('another pointer cannot release, discard or steer the held press', async () => {
    const f = heldDeferredDrag();
    try {
      f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
      f.send('pointermove', { pointerId: 8, clientX: 100 }); f.send('pointerup', { pointerId: 8, clientX: 100 });
      f.send('pointercancel', { pointerId: 8 }); f.send('lostpointercapture', { pointerId: 8 });
      await f.refreshed(true);
      expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
      expect(f.canvas.releasePointerCapture).not.toHaveBeenCalled();
      f.flush();
      expect(f.overlayX()).toBeCloseTo(17, 6);
    } finally { f.interaction.detach(); }
  });

  it.each([false, true])('a press released unmoved before the refresh only selects and never drags (capture echo %s)', async echo => {
    const f = heldDeferredDrag({ echoLostCapture: echo });
    try {
      const before = useAppStore.getState();
      f.send('pointerdown'); f.send('pointerup');
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.canvas.setPointerCapture).toHaveBeenCalledTimes(1);
      f.send('pointermove', { clientX: 70 }); f.flush(); f.send('pointerup', { clientX: 73 });
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      expect(f.callbacks.size).toBe(0);
    } finally { f.interaction.detach(); }
  });

  it('a held press that moved and was released before the refresh neither drags nor selects afterwards', async () => {
    const f = heldDeferredDrag();
    try {
      const before = useAppStore.getState();
      f.send('pointerdown'); f.send('pointermove', { clientX: 70 }); f.send('pointerup', { clientX: 73 });
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      f.scene.pickComponent.mockClear();
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual([]);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
      expect(f.canvas.setPointerCapture).toHaveBeenCalledTimes(1);
      f.send('pointermove', { clientX: 90 }); f.flush();
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      expect(useAppStore.getState().assemblyDragOverlay).toBe(before.assemblyDragOverlay);
    } finally { f.interaction.detach(); }
  });

  // The temporary capture is what delivers these to the canvas in a browser when the pointer is outside it.
  it.each(['pointerup', 'pointercancel', 'lostpointercapture'] as const)(
    'a held press dragged out of the canvas and ended there by %s before the refresh leaves no drag behind', async kind => {
      const f = heldDeferredDrag();
      try {
        const before = useAppStore.getState();
        f.send('pointerdown'); f.send('pointermove', { clientX: 2000, clientY: -300 });
        f.send(kind, { clientX: 2000, clientY: -300 });
        await f.refreshed(true);
        expect(useAppStore.getState().selection).toEqual([]);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
        f.send('pointermove', { clientX: 60, buttons: 0 }); f.flush();
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.callbacks.size).toBe(0);
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      } finally { f.interaction.detach(); }
    });

  it.each([false, true])('when the temporary capture is refused, a held move still discards and an unmoved press only selects (moved %s)',
    async moved => {
      const f = heldDeferredDrag();
      try {
        f.canvas.setPointerCapture.mockImplementation(() => { throw new Error('capture'); });
        const before = useAppStore.getState();
        f.send('pointerdown');
        if (moved) f.send('pointermove', { clientX: 70 });
        await f.refreshed(true);
        expect(useAppStore.getState().selection).toEqual(moved ? [] : ['component-2']);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.canvas.setPointerCapture).toHaveBeenCalledTimes(1);
        expect(f.canvas.releasePointerCapture).not.toHaveBeenCalled();
        f.send('pointermove', { clientX: 80 }); f.flush(); f.send('pointerup', { clientX: 90 });
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
        expect(f.callbacks.size).toBe(0);
      } finally { f.interaction.detach(); }
    });

  it.each([
    { press: {}, move: { buttons: 0 } }, { press: {}, move: { altKey: true } }, { press: { shiftKey: true }, move: {} },
  ])('a waiting press %j that cannot be held for a drag is discarded when it moves (no selection, no drag)', async ({ press, move }) => {
    const f = heldDeferredDrag();
    try {
      const before = useAppStore.getState();
      f.send('pointerdown', press); f.send('pointermove', { clientX: 70, ...move });
      f.scene.pickComponent.mockClear();
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual([]);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes('shiftKey' in press ? 0 : 1);
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    } finally { f.interaction.detach(); }
  });

  it.each(['not-ready', 'stale', 'draft', 'document', 'generation', 'projection', 'camera', 'canvasRect', 'escape', 'detach'] as const)(
    'a held, moved press is not adopted after %s and returns its temporary capture', async kind => {
      const f = heldDeferredDrag();
      try {
        const before = useAppStore.getState();
        f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
        if (kind === 'stale') useAppStore.setState({ selection: ['component-1'] });
        if (kind === 'draft') startMate('coincident');
        if (kind === 'document') useAppStore.setState({ activeDocumentId: 'another-document' });
        if (kind === 'generation') useAppStore.setState(state => ({ requestedGeneration: state.requestedGeneration + 1 }));
        if (kind === 'projection') useAppStore.setState({ projection: 'orthographic' });
        if (kind === 'camera') f.interaction.cancelDrag();
        if (kind === 'canvasRect') f.moveCanvas(41);
        if (kind === 'escape') f.send('keydown', { key: 'Escape' });
        if (kind === 'detach') f.interaction.detach();
        await f.refreshed(kind !== 'not-ready');
        expect(useAppStore.getState().selection).toEqual(kind === 'stale' ? ['component-1'] : []);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.canvas.setPointerCapture).toHaveBeenCalledTimes(1);
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
        expect(f.callbacks.size).toBe(0);
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      } finally { f.interaction.detach(); }
    });

  it('the lostpointercapture echo of a returned capture cancels neither the next press nor its drag', async () => {
    const f = heldDeferredDrag({ echoLostCapture: true });
    try {
      f.send('pointerdown'); f.send('keydown', { key: 'Escape' }); f.send('pointerup');
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
      f.flush();
      expect(f.overlayX()).toBeCloseTo(17, 6);
      f.send('pointerup', { clientX: 73 });
      expect(useAppStore.getState().assembly?.components[1].placement.position[0].value).toBeCloseTo(30, 6);
      expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(2);
    } finally { f.interaction.detach(); }
  });

  // rev64: the end conditions of a held press. Same and different position x buttons 0 / Alt, one-sided capture methods,
  // and a throw while adopting are fixed here as negatives (the earlier tests mostly moved the pointer).
  it.each([
    { clientX: 43, buttons: 0 }, { clientX: 43, altKey: true }, { clientX: 70, buttons: 0 }, { clientX: 70, altKey: true },
  ])('a held press whose owning pointer moves with %j (43 is the press point) ends: no pick, drag or Undo, capture returned', async move => {
    const f = heldDeferredDrag();
    try {
      const before = useAppStore.getState();
      f.send('pointerdown'); f.send('pointermove', move);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      f.scene.pickComponent.mockClear();
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual([]);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
      expect(f.canvas.setPointerCapture).toHaveBeenCalledTimes(1);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      // A later held move and release of the same pointer cannot revive the old press.
      f.send('pointermove', { clientX: 70 }); f.flush(); f.send('pointerup', { clientX: 73 });
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.callbacks.size).toBe(0);
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    } finally { f.interaction.detach(); }
  });

  it.each([
    { missing: 'releasePointerCapture', moved: false }, { missing: 'releasePointerCapture', moved: true },
    { missing: 'setPointerCapture', moved: false }, { missing: 'setPointerCapture', moved: true },
  ] as const)('a canvas with only one capture method %j takes no temporary capture: unmoved only selects, moved is discarded',
    async ({ missing, moved }) => {
      const f = heldDeferredDrag();
      try {
        const { setPointerCapture, releasePointerCapture } = f.canvas;
        expect(Reflect.deleteProperty(f.canvas, missing)).toBe(true);
        const before = useAppStore.getState();
        f.send('pointerdown');
        if (moved) f.send('pointermove', { clientX: 70 });
        f.scene.pickComponent.mockClear();
        await f.refreshed(true);
        expect(useAppStore.getState().selection).toEqual(moved ? [] : ['component-2']);
        expect(f.scene.pickComponent).toHaveBeenCalledTimes(moved ? 0 : 1);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(setPointerCapture).not.toHaveBeenCalled();
        expect(releasePointerCapture).not.toHaveBeenCalled();
        f.send('pointermove', { clientX: 80 }); f.flush(); f.send('pointerup', { clientX: 90 });
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
        expect(f.callbacks.size).toBe(0);
      } finally { f.interaction.detach(); }
    });

  it.each([false, true])('a throw while adopting the held press is not hidden and still returns its temporary capture once (capture echo %s)',
    echo => {
      const f = heldDeferredDrag({ echoLostCapture: echo, manualRefresh: true });
      try {
        const before = useAppStore.getState();
        const error = new Error('pick');
        f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
        f.scene.pickComponent.mockImplementation(() => { throw error; });
        expect(f.adopters).toHaveLength(1);
        expect(() => f.adopters[0](true)).toThrow(error);
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
        expect(useAppStore.getState().selection).toEqual([]);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.callbacks.size).toBe(0);
        // A second settle and every later end of the same press finish nothing again.
        expect(() => f.adopters[0](true)).not.toThrow();
        f.send('pointerup', { clientX: 73 }); f.send('lostpointercapture'); f.send('keydown', { key: 'Escape' });
        expect(f.scene.pickComponent).toHaveBeenCalledTimes(1);
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(1);
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
        // The next press is cancelled neither by the old capture nor by its echo, and drags and commits once.
        f.scene.pickComponent.mockImplementation(() => 'component-2');
        f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
        expect(f.adopters).toHaveLength(2);
        f.adopters[1](true);
        expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
        f.flush();
        expect(f.overlayX()).toBeCloseTo(17, 6);
        f.send('pointerup', { clientX: 73 });
        expect(useAppStore.getState().assembly?.components[1].placement.position[0].value).toBeCloseTo(30, 6);
        expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(2);
      } finally { f.interaction.detach(); }
    });

  it('the capture handed over to the adopted drag is returned once even when its first held move cancels the drag', async () => {
    const f = heldDeferredDrag({ echoLostCapture: true });
    try {
      const before = useAppStore.getState();
      f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
      // The grab at the original press still hits the drag plane; the first held move does not.
      f.scene.screenToPlanePoint.mockReturnValueOnce([3, 5, 0]).mockReturnValueOnce(null);
      await f.refreshed(true);
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(f.canvas.setPointerCapture.mock.calls).toEqual([[7], [7]]);
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
      expect(f.callbacks.size).toBe(0);
      f.send('pointerup', { clientX: 73 });
      expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    } finally { f.interaction.detach(); }
  });

  // rev65: the adopted drag's own setPointerCapture throws right after the held press handed its temporary capture over.
  // From the hand-over the capture belongs to the drag, so it is returned exactly once (rev64 returned it twice), also when
  // that release throws and when it re-enters with lostpointercapture; the next press of the same pointer still drags.
  it.each([
    { echo: false, releaseThrows: false }, { echo: false, releaseThrows: true },
    { echo: true, releaseThrows: false }, { echo: true, releaseThrows: true },
  ])('when the adopted drag cannot take the capture %j, the handed-over capture is returned once and the next press drags',
    async ({ echo, releaseThrows }) => {
      const f = heldDeferredDrag({ echoLostCapture: echo });
      try {
        const before = useAppStore.getState();
        f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
        f.canvas.setPointerCapture.mockImplementationOnce(() => { throw new Error('capture'); });
        if (releaseThrows) {
          f.canvas.releasePointerCapture.mockImplementationOnce((pointerId: number) => {
            if (echo) f.send('lostpointercapture', { pointerId });
            throw new Error('release');
          });
        }
        await f.refreshed(true);
        expect(useAppStore.getState().selection).toEqual(['component-2']);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(useAppStore.getState().assemblyDragNotice).toBe('failed');
        expect(f.canvas.setPointerCapture.mock.calls).toEqual([[7], [7]]);
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
        expect(f.callbacks.size).toBe(0);
        // Every later end of the same press releases nothing again and writes nothing.
        f.send('pointermove', { clientX: 70 }); f.flush();
        f.send('pointerup', { clientX: 73 }); f.send('lostpointercapture'); f.send('keydown', { key: 'Escape' });
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(1);
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        expect(f.callbacks.size).toBe(0);
        expect(useAppStore.getState().assembly).toBe(before.assembly);
        expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
        // The next press of the same pointer is not cancelled by the old capture, and drags and commits once.
        f.send('pointerdown'); f.send('pointermove', { clientX: 60 });
        await f.refreshed(true);
        expect(useAppStore.getState().assemblyDrag?.grab).toEqual([3, 5, 0]);
        f.flush();
        expect(f.overlayX()).toBeCloseTo(17, 6);
        f.send('pointerup', { clientX: 73 });
        expect(useAppStore.getState().assembly?.components[1].placement.position[0].value).toBeCloseTo(30, 6);
        expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
        expect(f.canvas.setPointerCapture).toHaveBeenCalledTimes(4);
        expect(f.canvas.releasePointerCapture).toHaveBeenCalledTimes(2);
      } finally { f.interaction.detach(); }
    });

  it('a press dropped because the refresh found the shape or the display not ready is told, and the next press clears it',
    async () => {
      const f = heldDeferredDrag();
      try {
        useAppStore.setState({ assemblyDragNotice: null });
        f.send('pointerdown');
        expect(useAppStore.getState().assemblyDragNotice).toBeNull();
        await f.refreshed(false);
        expect(useAppStore.getState().assemblyDragNotice).toBe('notReady');
        expect(useAppStore.getState().assemblyDrag).toBeNull();
        f.send('pointerdown');
        expect(useAppStore.getState().assemblyDragNotice).toBeNull();
      } finally { f.interaction.detach(); }
    });

  it.each(['escape', 'detach', 'stale', 'adopted'] as const)(
    'a press that was not dropped for an unready shape or display (%s) is not told as one', async kind => {
      const f = heldDeferredDrag();
      try {
        useAppStore.setState({ assemblyDragNotice: null });
        f.send('pointerdown');
        if (kind === 'escape') f.send('keydown', { key: 'Escape' });
        if (kind === 'detach') f.interaction.detach();
        if (kind === 'stale') useAppStore.setState({ activeDocumentId: 'another-document' });
        await f.refreshed(kind === 'adopted');
        expect(useAppStore.getState().assemblyDragNotice).not.toBe('notReady');
      } finally { f.interaction.detach(); }
    });

  it('a press refused as not ready after the canvas moved is stale and is not told', async () => {
    const f = heldDeferredDrag();
    try {
      useAppStore.setState({ assemblyDragNotice: null });
      f.send('pointerdown');
      f.moveCanvas(41);
      await f.refreshed(false);
      expect(useAppStore.getState().assemblyDragNotice).toBeNull();
      expect(useAppStore.getState().assemblyDrag).toBeNull();
    } finally { f.interaction.detach(); }
  });
});

describe('a 3D press whose ownership refresh could not be prepared is told on the status line', () => {
  it('a press whose preparation throws is told, and the next press clears the notice', () => {
    const f = interactionFixture();
    f.interaction.detach();
    useAppStore.setState({ selectionKind: 'body', selection: [], assemblyDragNotice: null });
    let throws = true;
    const interaction = attachAssemblyInteraction(f.canvas, f.scene, {
      viewDirection: () => [0, 0, 1],
      prepareMateInput: () => {
        if (throws) throw new Error('prepare');
        return new Promise<boolean>(() => undefined);
      },
    });
    try {
      f.send('pointerdown', { pointerId: 7, buttons: 1 });
      expect(useAppStore.getState().assemblyDragNotice).toBe('notReady');
      expect(useAppStore.getState().selection).toEqual([]);
      throws = false;
      f.send('pointerdown', { pointerId: 7, buttons: 1 });
      expect(useAppStore.getState().assemblyDragNotice).toBeNull();
    } finally { interaction.detach(); }
  });
});

/*
 * CI run 43102593955 の EX-18 Electron B/e(部品の行の強調が 30 秒付かない)。受領だけが失効した表示では hover の拾いが
 * 表示を片付けて null を返し、強調は元から null なので store は変わらない。hover は pointermove でしか決め直さないので、
 * 表示の持ち主の取り直しを待って、同じ点で 1 回だけ拾い直す。次の移動・離脱・押下・1〜4・detach で捨てる。
 */
describe('hover over a display invalidated by its receipt is picked again once after the ownership refresh', () => {
  type Prepared = 'pending' | 'ready' | 'spent' | 'reject' | 'none';
  function hoverRepickFixture(prepared: Prepared = 'pending') {
    const f = interactionFixture();
    f.interaction.detach();
    useAppStore.setState({ selectionKind: 'body', selection: [], hoveredElementId: null });
    // 片付いた表示の拾いは null(createViewportScene の pickComponent と同じ)。作り直した後は x で部品が決まる。
    const display = { invalidated: true };
    const pickComponent = vi.fn((x: number): string | null =>
      display.invalidated || x >= 500 ? null : x < 50 ? 'component-1' : 'component-2');
    const scene = { ...f.scene, pickComponent, assemblyDisplayInvalidated: vi.fn(() => display.invalidated) };
    let rect = { left: 0, top: 0 };
    const canvas = Object.assign(f.canvas, { getBoundingClientRect: () => rect });
    const settles: ((ready: boolean) => void)[] = [];
    // ViewportCanvas の口と同じ形: 準備済みなら表示を作り直して true、取り直し中ならその Promise、使い切りなら false。
    const prepareHoverInput = vi.fn((): Promise<boolean> | null => {
      if (prepared === 'none') return null;
      if (prepared === 'spent') return Promise.resolve(false);
      if (prepared === 'reject') return Promise.reject(new Error('ownership refresh failed'));
      if (prepared === 'ready') { display.invalidated = false; return Promise.resolve(true); }
      return new Promise<boolean>(resolve => { settles.push(resolve); });
    });
    const interaction = attachAssemblyInteraction(canvas, scene, { viewDirection: () => [0, 0, 1], prepareHoverInput });
    const move = (clientX: number): void => { f.send('pointermove', { pointerId: 1, clientX, clientY: 30 }); };
    const microtasks = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
    /** ViewportCanvas の取り直しと同じ順: 成功なら表示を作り直してから、待っている Promise が決着する。 */
    const refreshed = async (ready = true): Promise<void> => {
      if (ready) display.invalidated = false;
      for (const settle of settles.splice(0)) settle(ready);
      await microtasks();
    };
    const pickedAt = (): readonly number[] => pickComponent.mock.calls.map(call => call[0]);
    return { ...f, scene, interaction, display, settles, prepareHoverInput, move, microtasks, refreshed, pickedAt,
      moveCanvas: (left: number) => { rect = { left, top: 0 }; } };
  }

  it('(a) one move over the invalidated display is picked again once at the same point after the refresh', async () => {
    const f = hoverRepickFixture();
    try {
      const before = useAppStore.getState();
      f.move(100);
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
      await f.refreshed();
      expect(f.pickedAt()).toEqual([100, 100]);
      expect(useAppStore.getState().hoveredElementId).toBe('component-2');
      await f.refreshed();
      expect(f.pickedAt()).toEqual([100, 100]);
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().assembly).toBe(before.assembly);
      expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
      expect(useAppStore.getState().selection).toEqual([]);
    } finally { f.interaction.detach(); }
  });

  it('(a) a ready ownership rebuilds now and the one re-pick still runs after the current input', async () => {
    const f = hoverRepickFixture('ready');
    try {
      f.move(100);
      expect(f.pickedAt()).toEqual([100]);
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      await f.microtasks();
      expect(f.pickedAt()).toEqual([100, 100]);
      expect(useAppStore.getState().hoveredElementId).toBe('component-2');
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
    } finally { f.interaction.detach(); }
  });

  it('(b) a move while waiting discards the old re-pick and the new point decides', async () => {
    const f = hoverRepickFixture();
    try {
      f.move(100); f.move(30);
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(2);
      await f.refreshed();
      expect(f.pickedAt()).toEqual([100, 30, 30]);
      expect(useAppStore.getState().hoveredElementId).toBe('component-1');
    } finally { f.interaction.detach(); }
  });

  it('(b) a later move over a display already rebuilt is not overwritten by the older point', async () => {
    const f = hoverRepickFixture();
    try {
      f.move(100);
      f.display.invalidated = false;
      f.move(30);
      expect(useAppStore.getState().hoveredElementId).toBe('component-1');
      await f.refreshed();
      expect(f.pickedAt()).toEqual([100, 30]);
      expect(useAppStore.getState().hoveredElementId).toBe('component-1');
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
    } finally { f.interaction.detach(); }
  });

  it.each(['pointerleave', 'pointerdown', 'key-1', 'key-4', 'detach', 'canvas-moved', 'selection'] as const)(
    '(c) %s while waiting discards the re-pick', async change => {
      const f = hoverRepickFixture();
      try {
        f.move(100);
        switch (change) {
          case 'pointerleave': f.send('pointerleave', { pointerId: 1 }); break;
          case 'pointerdown':
            f.send('pointerdown', { pointerId: 1, clientX: 100, clientY: 30, buttons: 1 });
            f.send('pointerup', { pointerId: 1, clientX: 100, clientY: 30 });
            break;
          case 'key-1': f.send('keydown', { key: '1' }); break;
          case 'key-4': f.send('keydown', { key: '4' }); break;
          case 'detach': f.interaction.detach(); break;
          case 'canvas-moved': f.moveCanvas(10); break;
          case 'selection': useAppStore.setState({ selection: ['component-1'] }); break;
        }
        const picks = f.pickedAt().length;
        const hovered = useAppStore.getState().hoveredElementId;
        await f.refreshed();
        expect(f.pickedAt()).toHaveLength(picks);
        expect(useAppStore.getState().hoveredElementId).toBe(hovered);
        expect(hovered).toBeNull();
        expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
      } finally { f.interaction.detach(); }
    });

  it.each(['spent', 'reject', 'settled-false'] as const)('(d) a refresh that is %s leaves the hover off and is not repeated', async kind => {
    const f = hoverRepickFixture(kind === 'settled-false' ? 'pending' : kind);
    try {
      f.move(100);
      if (kind === 'settled-false') await f.refreshed(false);
      await f.microtasks();
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
      expect(f.pickedAt()).toEqual([100]);
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      await f.microtasks();
      expect(f.pickedAt()).toEqual([100]);
    } finally { f.interaction.detach(); }
  });

  it('(d) the re-pick itself never asks again even when the display is still invalidated', async () => {
    const f = hoverRepickFixture();
    try {
      f.move(100);
      for (const settle of f.settles.splice(0)) settle(true);
      await f.microtasks();
      expect(f.pickedAt()).toEqual([100, 100]);
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      await f.microtasks();
      expect(f.pickedAt()).toEqual([100, 100]);
    } finally { f.interaction.detach(); }
  });

  it('(d) an input without the hover entrance keeps the earlier behaviour: no refresh is asked and nothing is picked again', async () => {
    const f = hoverRepickFixture('none');
    try {
      f.move(100);
      await f.microtasks();
      expect(f.prepareHoverInput).toHaveBeenCalledTimes(1);
      expect(f.pickedAt()).toEqual([100]);
      expect(useAppStore.getState().hoveredElementId).toBeNull();
    } finally { f.interaction.detach(); }
  });

  it('(e) a current display picks once per move and asks for no refresh, also over empty space', async () => {
    const f = hoverRepickFixture();
    try {
      f.display.invalidated = false;
      f.move(100);
      expect(useAppStore.getState().hoveredElementId).toBe('component-2');
      f.move(30);
      expect(useAppStore.getState().hoveredElementId).toBe('component-1');
      f.move(600);
      expect(useAppStore.getState().hoveredElementId).toBeNull();
      await f.microtasks();
      expect(f.pickedAt()).toEqual([100, 30, 600]);
      expect(f.prepareHoverInput).not.toHaveBeenCalled();
      expect(f.settles).toHaveLength(0);
    } finally { f.interaction.detach(); }
  });

  it('(e) a held button or a drag never asks for a hover refresh', async () => {
    const f = hoverRepickFixture();
    try {
      f.send('pointermove', { pointerId: 1, clientX: 100, clientY: 30, buttons: 1 });
      f.send('pointermove', { pointerId: 1, clientX: 100, clientY: 30, altKey: true });
      await f.microtasks();
      expect(f.pickedAt()).toEqual([]);
      expect(f.prepareHoverInput).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });
});

describe('フレームの辺を選ぶ途中(J-01 包み 4b)の 3D の画面のクリック', () => {
  /** 200×100 の長方形の面 1 枚。辺 4 本を画面に写せるよう、辺ごとに線分 1 本を持たせる。 */
  function plateFixture() {
    const f = interactionFixture();
    const plate = planeBody([[0, 0, 0], [200, 0, 0], [200, 100, 0], [0, 100, 0]], [0, 0, 1]);
    const segments = plate.edges.flatMap((edge) => [...edge.start, ...edge.end]);
    const body: SolidBody = { ...plate, edges: plate.edges.map((edge, index) => ({ ...edge, segmentOffset: index, segmentCount: 1 })),
      mesh: { ...plate.mesh, edgePositions: new Float32Array(segments) } };
    const view = { ...f.view, bodies: new Map([['part', [body]]]) };
    useAppStore.setState({ assemblyView: view, selectionKind: 'body' });
    const edges = (frameEdgeChoices(f.document, view, 'component-1') ?? []).map((edge) => edge.targetId);
    return { ...f, edges };
  }

  it('部品の選択のままでも辺を選び、クリックで一覧のチェックを付け外し、合致の打ちかけは始めない', () => {
    const f = plateFixture();
    try {
      expect(f.edges).toHaveLength(4);
      useAppStore.getState().beginFrameEdgePick('component-1', f.edges);
      f.send('pointerdown', { clientX: 100, clientY: 1 });
      expect(useAppStore.getState().frameEdgePick?.checked).toEqual([f.edges[0]]);
      expect(useAppStore.getState().selection).toEqual([f.edges[0]]);
      f.send('pointerdown', { clientX: 199, clientY: 50 });
      expect(useAppStore.getState().frameEdgePick?.checked).toEqual([f.edges[0], f.edges[1]]);
      f.send('pointerdown', { clientX: 100, clientY: 1 });
      expect(useAppStore.getState().frameEdgePick?.checked).toEqual([f.edges[1]]);
      expect(useAppStore.getState().assemblyMateDraft).toBeNull();
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });

  it('何も無い所を押しても選択とチェックを空にせず、やめた後は前と同じく部品を選ぶ', () => {
    const f = plateFixture();
    try {
      useAppStore.getState().beginFrameEdgePick('component-1', f.edges);
      f.send('pointerdown', { clientX: 100, clientY: 1 });
      f.send('pointerdown', { clientX: 600, clientY: 600 });
      expect(useAppStore.getState().frameEdgePick?.checked).toEqual([f.edges[0]]);
      expect(useAppStore.getState().selection).toEqual([f.edges[0]]);
      useAppStore.getState().endFrameEdgePick();
      f.send('pointerdown', { clientX: 100, clientY: 1 });
      expect(f.scene.pickComponent).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().selection).toEqual(['component-1']);
    } finally { f.interaction.detach(); }
  });
});

describe('部品を押して欄へ入れる頼み(寸法で動かすの基準。P-A の残り)の 3D の画面のクリック', () => {
  it('面を選ぶ種類のままでも部品を拾って頼みへ渡し、選択もドラッグも変えない。候補でない部品は断って頼みを残す', () => {
    const f = interactionFixture();
    try {
      useAppStore.setState({ selection: ['component-2'] });
      expect(useAppStore.getState().beginDimensionMove()).toBe(true);
      useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['component-1']);
      f.scene.pickComponent.mockReturnValueOnce('component-2');
      f.send('pointerdown', { clientX: 10, clientY: 10 });
      expect(useAppStore.getState().assemblyComponentPick?.notice).toBe('notCandidate');
      expect(useAppStore.getState().assemblyDimensionMoveDraft?.reference).toBe('origin');
      f.send('pointerdown', { clientX: 10, clientY: 10 });
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(useAppStore.getState().assemblyDimensionMoveDraft?.reference).toBe('component-1');
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyDrag).toBeNull();
      expect(useAppStore.getState().assemblyMateDraft).toBeNull();
      expect(f.scene.pickAssemblyFace).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });

  it('頼みの間は何も無い所を押しても選択を空にせず、窓を閉じた後は前と同じく選ぶ', () => {
    const f = interactionFixture();
    try {
      useAppStore.setState({ selection: ['component-2'], selectionKind: 'body' });
      expect(useAppStore.getState().beginDimensionMove()).toBe(true);
      useAppStore.getState().toggleComponentPick('dimensionMoveReference', ['component-1']);
      f.scene.pickComponent.mockReturnValueOnce(null);
      f.send('pointerdown', { clientX: 600, clientY: 600 });
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyComponentPick).not.toBeNull();
      useAppStore.getState().cancelDimensionMove();
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      f.send('pointerdown', { clientX: 10, clientY: 10 });
      expect(useAppStore.getState().selection).toEqual(['component-1']);
    } finally { f.interaction.detach(); }
  });

  it('向き(面・辺を受ける頼み。P-A の残り (2b))の間は面を拾い、平らな面の法線を成分へ入れる。合致は始めず、選択も変えない', () => {
    const f = interactionFixture();
    try {
      useAppStore.setState({ selection: ['component-2'] });
      expect(useAppStore.getState().beginDimensionMove()).toBe(true);
      useAppStore.getState().updateDimensionMoveDraft({ direction: 'vector', vector: ['1', '1', '0'] });
      useAppStore.getState().toggleComponentPick('dimensionMoveDirection', []);
      f.send('pointerdown', { clientX: 10, clientY: 10 });
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(useAppStore.getState().assemblyDimensionMoveDraft?.vector).toEqual(['0', '0', '1']);
      expect(useAppStore.getState().assemblyMateDraft).toBeNull();
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });

  it.each([
    { modifier: 'none', expectedX: 40 },
    { modifier: 'shift', expectedX: 42 },
  ] as const)('鋼材の一筆書きでは吸着の一時停止と独立に Shift で軸を固定し、Esc で候補だけを消す ($modifier)',
  ({ modifier, expectedX }) => {
    const f = interactionFixture();
    try {
      Object.assign(f.scene, { screenToPlanePoint: () => [42, 19, 0] });
      const state = useAppStore.getState();
      useAppStore.setState({ displaySettings: { ...state.displaySettings, snapPauseModifier: modifier,
        grid: { mode: 'fixed', stepMm: 20, count: 10 } } });
      state.beginFrameStroke({ points: [[3, 7, 0]], closed: false }, 'z');
      f.send('pointermove', { clientX: 42, clientY: 19, shiftKey: true });
      expect(useAppStore.getState().snapIndicator?.screen ?? null).toEqual(modifier === 'shift' ? null : [40, 7]);
      f.send('pointerdown', { clientX: 42, clientY: 19, shiftKey: true });
      expect(useAppStore.getState().frameStroke?.points).toEqual([[3, 7, 0], [expectedX, 7, 0]]);
      f.send('pointermove', { clientX: 42, clientY: 19, shiftKey: false });
      expect(useAppStore.getState().snapIndicator?.screen).toEqual([40, 20]);
      f.send('keydown', { key: 'Escape' });
      expect(useAppStore.getState().snapIndicator).toBeNull();
      expect(useAppStore.getState().frameStroke).toMatchObject({ active: false, points: [[3, 7, 0], [expectedX, 7, 0]] });
    } finally { f.interaction.detach(); }
  });

  it.each([
    { modifier: 'none', key: 'Control', flags: { ctrlKey: true }, paused: false },
    { modifier: 'none', key: 'Shift', flags: { shiftKey: true }, paused: false },
    { modifier: 'shift', key: 'Control', flags: { ctrlKey: true }, paused: false },
    { modifier: 'shift', key: 'Shift', flags: { shiftKey: true }, paused: true },
    { modifier: 'ctrl', key: 'Control', flags: { ctrlKey: true }, paused: true },
    { modifier: 'ctrl', key: 'Meta', flags: { metaKey: true }, paused: true },
  ] as const)('uses the same steel quarter point for preview and placement unless snap is paused ($modifier / $key)',
  ({ modifier, key, flags, paused }) => {
    const keyTarget = new EventTarget();
    const f = steelDivisionInteractionFixture(keyTarget);
    const { document } = f;
    try {
      useAppStore.setState({ standardPartPickerOpen: true });
      const state = useAppStore.getState();
      state.setDisplaySettings({ ...state.displaySettings, snapPauseModifier: modifier });
      const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
      const recent = standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource);
      state.toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt',
        choiceKey, lengthSource, dimensionSeries, threadSeries, accessory: undefined, recent });
      const pointer = { clientX: 25, clientY: 101 };
      const quarter = { screen: [25, 100], kind: 'midpoint', division: '1/4', elementId: null };
      const clearsPreview = paused || key === 'Shift';
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(quarter);
      keyTarget.dispatchEvent(Object.assign(new Event('keydown'), { key, ...flags }));
      expect(useAppStore.getState().snapIndicator).toEqual(clearsPreview ? null : quarter);
      f.send('pointermove', { ...pointer, ...flags });
      expect(useAppStore.getState().snapIndicator).toEqual(paused ? null : quarter);
      // Pointer events carry fresh modifier flags even if the keyup has yet to reach this listener.
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(quarter);
      keyTarget.dispatchEvent(Object.assign(new Event('keyup'), { key }));
      expect(useAppStore.getState().snapIndicator).toEqual(clearsPreview ? null : quarter);
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(quarter);
      expect(useAppStore.getState().assembly).toBe(document);
      keyTarget.dispatchEvent(new Event('blur'));
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(quarter);
      f.send('pointercancel', pointer);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointerdown', { ...pointer, ...flags });
      expect(useAppStore.getState().assembly?.components[2]?.placement.position.map(({ value }) => value))
        .toEqual(paused ? [25, 40, 0] : [25, 25, 100]);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      useAppStore.getState().undoAssembly();
      expect(useAppStore.getState().assembly).toEqual(document);
    } finally { f.interaction.detach(); }
  });

  it('組立で中点(部材の分割点)の吸着を切ると、鋼材の 1/4 点へ吸い付かず、押した所の高さ0の面の点に置く', () => {
    const f = steelDivisionInteractionFixture();
    const { document } = f;
    try {
      useAppStore.setState({ standardPartPickerOpen: true, snapKinds: [] });
      const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
      const recent = standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource);
      useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt',
        choiceKey, lengthSource, dimensionSeries, threadSeries, accessory: undefined, recent });
      const pointer = { clientX: 25, clientY: 101 };
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointerdown', pointer);
      expect(useAppStore.getState().assembly?.components[2]?.placement.position.map(({ value }) => value)).toEqual([25, 40, 0]);
      useAppStore.getState().undoAssembly();
      expect(useAppStore.getState().assembly).toEqual(document);
    } finally { f.interaction.detach(); }
  });

  it.each([false, true])('置く点の原点を高さ0の面で決め、部品の拾いへ渡さない(固定方眼=%s)', (fixed) => {
    const f = interactionFixture();
    try {
      const planePoint = fixed ? [22, -39, 0] as const : [20, -40, 0] as const;
      Object.assign(f.scene, { screenToPlanePoint: vi.fn(() => planePoint) });
      const { displaySettings } = useAppStore.getState();
      useAppStore.setState({ selection: ['component-2'], standardPartPickerOpen: true,
        displaySettings: fixed ? { ...displaySettings, grid: { mode: 'fixed', stepMm: 20, count: 10 } } : displaySettings });
      const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
      useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt', choiceKey, lengthSource,
        dimensionSeries, threadSeries, accessory: undefined,
        recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) });
      const pointer = fixed ? { clientX: 22, clientY: -39 } : { clientX: 300, clientY: 300 };
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(fixed ? { screen: [20, -40], kind: 'grid', elementId: null } : null);
      f.send('pointerdown', pointer);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      const components = useAppStore.getState().assembly?.components ?? [];
      expect(components).toHaveLength(3);
      expect(components[2]?.placement.position.map((value) => value.value)).toEqual([20, -40, 0]);
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyMateDraft).toBeNull();
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
    } finally { f.interaction.detach(); }
  });

  it('置く途中の仮の姿(R-01): 押せば置かれる点に出し、回しだけ変えると吸着の印を残して向きを直す。Esc で隠し、押すとその向きで置く', () => {
    const f = interactionFixture();
    f.interaction.detach();
    const ghosts: (PlacementGhost | null)[] = [];
    const requestDraw = vi.fn();
    Object.assign(f.scene, { screenToPlanePoint: vi.fn(() => [22, -39, 0] as const),
      setPlacementGhost: (ghost: PlacementGhost | null): void => { ghosts.push(ghost); } });
    const interaction = attachAssemblyInteraction(f.canvas, f.scene, { viewDirection: () => [0, 0, 1], requestDraw });
    const half = Math.SQRT1_2;
    const expectRotation = (actual: readonly number[] | undefined, expected: readonly number[]): void => {
      expect(actual).toHaveLength(expected.length);
      expected.forEach((value, index) => { expect(actual?.[index]).toBeCloseTo(value, 12); });
    };
    try {
      const { displaySettings } = useAppStore.getState();
      useAppStore.setState({ standardPartPickerOpen: true, displaySettings: { ...displaySettings, grid: { mode: 'fixed', stepMm: 20, count: 10 } } });
      const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
      const bolt = { kind: 'standardPart' as const, category: 'hexBolt' as const, choiceKey, lengthSource, dimensionSeries, threadSeries,
        accessory: undefined, recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) };
      useAppStore.getState().toggleComponentPick('placementPoint', [], bolt);
      const pointer = { clientX: 22, clientY: -39 };
      const grid = { screen: [20, -40], kind: 'grid', elementId: null };
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(grid);
      // 同じ形の部品が表示に無いので、部品の元から見積もった箱を見積もりの印つきで出す(R-06)。
      const estimate = boltEstimate();
      expect(ghosts).toEqual([{ origin: [20, -40, 0], rotation: [0, 0, 0, 1], box: estimate, estimated: true }]);
      expect(requestDraw).toHaveBeenCalledTimes(1);
      // 同じ所へ動かしても、仮の姿が同じなら層へ渡さず描き直しも頼まない。
      f.send('pointermove', pointer);
      expect(ghosts).toHaveLength(1);
      expect(requestDraw).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
      expect(useAppStore.getState().snapIndicator).toEqual(grid);
      expect(ghosts).toHaveLength(2);
      expect(ghosts[1]).toMatchObject({ origin: [20, -40, 0], box: estimate, estimated: true });
      expectRotation(ghosts[1]?.rotation, [half, 0, 0, half]);
      expect(requestDraw).toHaveBeenCalledTimes(2);
      f.send('keydown', { key: 'Escape' });
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(useAppStore.getState().snapIndicator).toBeNull();
      expect(ghosts.at(-1)).toBeNull();
      expect(useAppStore.getState().assembly).toBe(f.document);
      // 開き直すと回しは無い。回してから動かし、押すとその向きで置き、仮の姿を隠す。
      useAppStore.getState().toggleComponentPick('placementPoint', [], bolt);
      expect(useAppStore.getState().assemblyComponentPick?.placementRotation).toBeUndefined();
      expect(useAppStore.getState().turnPlacement({ axis: 2, angleDeg: 90 })).toBe(true);
      f.send('pointermove', pointer);
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: estimate, estimated: true });
      expectRotation(ghosts.at(-1)?.rotation, [0, 0, half, half]);
      f.send('pointerdown', pointer);
      const placed = useAppStore.getState().assembly?.components[2];
      expect(placed?.placement.position.map((value) => value.value)).toEqual([20, -40, 0]);
      expectRotation(placed?.placement.rotation, [0, 0, half, half]);
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(ghosts.at(-1)).toBeNull();
    } finally { interaction.detach(); }
  });

  /** 既定の選びの六角ボルトの、部品の元から見積もった箱(R-06。同じ形の部品が表示に無い時の仮の姿の箱)。 */
  function boltEstimate(): PartBox {
    const { category, choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
    const selected = commitStandardPartChoice(category, choiceKey, lengthSource, dimensionSeries, threadSeries);
    const box = selected.ok ? estimatedPartBox(selected.value.source) : null;
    if (box === null) throw new Error('ボルトの箱を見積もれない');
    return box;
  }

  /** 置く途中の仮の姿を受ける場面(固定方眼 20 mm。押せば (20, -40, 0) に置かれる所へ動かす)と、六角ボルトを点で置く頼み。 */
  function ghostFixture(snapPauseModifier: 'none' | 'shift' | 'ctrl') {
    const keyTarget = new EventTarget();
    const f = interactionFixture(keyTarget);
    f.interaction.detach();
    const ghosts: (PlacementGhost | null)[] = [];
    Object.assign(f.scene, { screenToPlanePoint: vi.fn(() => [22, -39, 0] as const),
      setPlacementGhost: (ghost: PlacementGhost | null): void => { ghosts.push(ghost); } });
    const interaction = attachAssemblyInteraction(f.canvas, f.scene, { viewDirection: () => [0, 0, 1] });
    const { displaySettings } = useAppStore.getState();
    useAppStore.setState({ standardPartPickerOpen: true,
      displaySettings: { ...displaySettings, snapPauseModifier, grid: { mode: 'fixed', stepMm: 20, count: 10 } } });
    const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
    useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt', choiceKey, lengthSource,
      dimensionSeries, threadSeries, accessory: undefined,
      recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) });
    const move = (): void => { f.send('pointermove', { clientX: 22, clientY: -39 }); };
    const press = (key: string, flags: object = {}): void => {
      keyTarget.dispatchEvent(Object.assign(new Event('keydown'), { key, ...flags }));
    };
    return { f, keyTarget, ghosts, interaction, move, press };
  }

  const expectGhostRotation = (actual: readonly number[] | undefined, expected: readonly number[]): void => {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => { expect(actual?.[index]).toBeCloseTo(value, 12); });
  };

  /** 仮の姿を受ける場面(固定方眼 20 mm。押せば (20, -40, 0) に置かれる所)。頼みは各検査が開く。 */
  function ghostOnlyFixture() {
    const f = interactionFixture();
    f.interaction.detach();
    const ghosts: (PlacementGhost | null)[] = [];
    Object.assign(f.scene, { screenToPlanePoint: vi.fn(() => [22, -39, 0] as const),
      setPlacementGhost: (ghost: PlacementGhost | null): void => { ghosts.push(ghost); } });
    const interaction = attachAssemblyInteraction(f.canvas, f.scene, { viewDirection: () => [0, 0, 1] });
    const { displaySettings } = useAppStore.getState();
    useAppStore.setState({ displaySettings: { ...displaySettings, grid: { mode: 'fixed', stepMm: 20, count: 10 } } });
    return { f, ghosts, interaction, pointer: { clientX: 22, clientY: -39 } };
  }

  it('複写の仮の姿(R-05): 元の部品の表示の形の箱を、元の向きに回しを重ねた向きで出す。押すとその向きで同じ部品を足し、選択を移す', () => {
    const { f, ghosts, interaction, pointer } = ghostOnlyFixture();
    const half = Math.SQRT1_2;
    try {
      const key = f.view.resolved.partKeys.get('component-2');
      expect(key).toBeDefined();
      const shaped: SolidBody = { ...body(), mesh: { ...body().mesh, positions: Float32Array.of(-1, -2, 0, 3, 4, 5) } };
      useAppStore.setState({ assemblyView: { ...f.view, bodies: new Map([[key ?? '', [shaped]]]) }, selection: ['component-2'] });
      useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'copy', componentId: 'component-2' });
      f.send('pointermove', pointer);
      const box = { min: [-1, -2, 0], max: [3, 4, 5] };
      expect(ghosts).toHaveLength(1);
      expect(ghosts[0]).toMatchObject({ origin: [20, -40, 0], box });
      // 表示の網からの箱なので見積もりの印は付けない(R-06)。
      expect(ghosts[0]?.estimated).toBeUndefined();
      expectGhostRotation(ghosts[0]?.rotation, [0, 0, 0, 1]);
      expect(useAppStore.getState().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box });
      expectGhostRotation(ghosts.at(-1)?.rotation, [half, 0, 0, half]);
      // 置く途中の右クリック(輪を出す押下)は選択を変えないので、複写の頼みも仮の姿も消えない。
      const shownBefore = ghosts.length;
      f.send('pointerdown', { ...pointer, button: 2 });
      expect(useAppStore.getState().selection).toEqual(['component-2']);
      expect(useAppStore.getState().assemblyComponentPick?.placement).toEqual({ kind: 'copy', componentId: 'component-2' });
      expect(ghosts).toHaveLength(shownBefore);
      f.send('pointerdown', pointer);
      const components = useAppStore.getState().assembly?.components ?? [];
      expect(components).toHaveLength(3);
      expect(components[2]?.source).toEqual(components[1]?.source);
      expect(components[2]?.placement.position.map((value) => value.value)).toEqual([20, -40, 0]);
      expectGhostRotation(components[2]?.placement.rotation, [half, 0, 0, half]);
      expect(useAppStore.getState().selection).toEqual([components[2]?.id]);
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(ghosts.at(-1)).toBeNull();
      expect(f.scene.pickComponent).not.toHaveBeenCalled();
    } finally { interaction.detach(); }
  });

  it('規格部品を確定する前に吸着した点と数値を調整し、仮の姿と同じ配置で置く', () => {
    const { f, ghosts, interaction, pointer } = ghostOnlyFixture();
    try {
      useAppStore.setState({ standardPartPickerOpen: true });
      const { choiceKey, lengthSource, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
      const state = useAppStore.getState;
      state().toggleComponentPick('placementPoint', [], { kind: 'standardPart', category: 'hexBolt',
        choiceKey, lengthSource, dimensionSeries, threadSeries, accessory: undefined,
        recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, lengthSource) }, true);
      f.send('pointermove', pointer);
      f.send('pointerdown', pointer);
      expect(state().assembly).toBe(f.document);
      expect(state().assemblyComponentPick?.placementAdjustment?.position).toEqual(['20', '-40', '0']);
      state().updatePlacementAdjustment('position', 0, '20+1/3');
      state().updatePlacementAdjustment('angles', 0, '90');
      state().updatePlacementAdjustment('angles', 2, '90');
      const ghost = ghosts.at(-1);
      expect(ghost).toMatchObject({ origin: [20 + 1 / 3, -40, 0] });
      expectGhostRotation(ghost?.rotation, [0.5, 0.5, 0.5, 0.5]);
      expect(state().confirmAdjustedPlacement()).toBe(true);
      const placed = state().assembly?.components[2];
      expect(placed?.placement.position.map(value => value.value)).toEqual(ghost?.origin);
      expect(placed?.placement.position[0].source).toBe('20+1/3');
      expectGhostRotation(placed?.placement.rotation, ghost?.rotation ?? []);
      expect(state().standardPartPickerOpen).toBe(true);
      expect(ghosts.at(-1)).toBeNull();
    } finally { interaction.detach(); }
  });

  it('部品のファイルの仮の姿(R-05): 取り込む前の形は表示に無いので向きの印だけ。押すと欄と回しを置く窓へ移し、部品はまだ足さない', () => {
    const { f, ghosts, interaction, pointer } = ghostOnlyFixture();
    const half = Math.SQRT1_2;
    try {
      useAppStore.setState({ assemblyPlacement: { kind: 'ready', requestId: 'request-1', documentId: useAppStore.getState().activeDocumentId,
        fileName: '箱.pcad', document: createEmptyPartDocument(), attachments: emptyEmbeddedPartAttachments(), sources: ['0', '0', '0'] } });
      useAppStore.getState().toggleComponentPick('placementPoint', [], { kind: 'partFile' });
      expect(useAppStore.getState().turnPlacement({ axis: 2, angleDeg: 90 })).toBe(true);
      f.send('pointermove', pointer);
      expect(ghosts.at(-1)).toMatchObject({ origin: [0, 0, 0], box: null });
      expect(useAppStore.getState().snapIndicator).toMatchObject({ kind: 'grid', screen: [20, -40] });
      // 見積もりも作らない(R-06。部品のファイルは向きの印だけ)。
      expect(ghosts.at(-1)?.estimated).toBeUndefined();
      expectGhostRotation(ghosts.at(-1)?.rotation, [0, 0, half, half]);
      f.send('pointerdown', pointer);
      expect(useAppStore.getState().assemblyPlacement).toMatchObject({ kind: 'ready', sources: ['20', '-40', '0'],
        placementRotation: { turns: [{ axis: 2, angleDeg: 90 }], pending: null } });
      expect(useAppStore.getState().assembly).toBe(f.document);
      expect(useAppStore.getState().assemblyComponentPick).toBeNull();
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: null });
      expectGhostRotation(ghosts.at(-1)?.rotation, [0, 0, half, half]);
    } finally { interaction.detach(); }
  });

  it('置く途中の仮の姿(R-02): 画面を出た・ホイール・焦点が外れた・Alt・(止めない)Shift では吸着の印だけを消し、仮の姿は最後の点に残り、回すと向きを直す', () => {
    const { f, keyTarget, ghosts, interaction, move, press } = ghostFixture('none');
    const half = Math.SQRT1_2;
    try {
      const grid = { screen: [20, -40], kind: 'grid', elementId: null };
      const shown = { origin: [20, -40, 0], rotation: [0, 0, 0, 1], box: boltEstimate(), estimated: true };
      const leaves: readonly (() => void)[] = [
        () => { f.send('pointerleave'); },
        () => { f.send('wheel'); },
        () => { f.send('blur'); },
        () => { keyTarget.dispatchEvent(new Event('blur')); },
        () => { press('Alt', { altKey: true }); },
        () => { press('Shift', { shiftKey: true }); },
      ];
      for (const leave of leaves) {
        move();
        expect(useAppStore.getState().snapIndicator).toEqual(grid);
        leave();
        expect(useAppStore.getState().snapIndicator).toBeNull();
        expect(ghosts.at(-1)).toEqual(shown);
      }
      // 同じ点へ戻っても仮の姿は同じなので、層へは最初の 1 回しか渡していない。
      expect(ghosts).toEqual([shown]);
      expect(useAppStore.getState().turnPlacement({ axis: 2, angleDeg: -90 })).toBe(true);
      expect(ghosts).toHaveLength(2);
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: shown.box, estimated: true });
      expectGhostRotation(ghosts.at(-1)?.rotation, [0, 0, -half, half]);
      expect(useAppStore.getState().snapIndicator).toBeNull();
    } finally { interaction.detach(); }
  });

  it('置く途中の仮の姿(R-03): 右・中ボタンの押下、右ボタンを押したままの移動、capture を返した時は吸着の印だけを消して仮の姿を残し、数で打つ途中の回しで同じ点のまま向きが動く。pointercancel と左を押したままの移動は全部片付ける', () => {
    const { f, ghosts, interaction, move } = ghostFixture('none');
    const sin15 = Math.sin(Math.PI / 12);
    const cos15 = Math.cos(Math.PI / 12);
    try {
      const grid = { screen: [20, -40], kind: 'grid', elementId: null };
      const shown = { origin: [20, -40, 0], rotation: [0, 0, 0, 1], box: boltEstimate(), estimated: true };
      const keeps: readonly (() => void)[] = [
        () => { f.send('pointerdown', { button: 2, buttons: 2 }); },
        () => { f.send('pointerdown', { button: 1, buttons: 4 }); },
        () => { f.send('pointermove', { clientX: 30, clientY: -30, buttons: 2 }); },
        () => { f.send('lostpointercapture', { button: 2 }); },
      ];
      for (const keep of keeps) {
        move();
        expect(useAppStore.getState().snapIndicator).toEqual(grid);
        keep();
        expect(useAppStore.getState().snapIndicator).toBeNull();
        expect(ghosts.at(-1)).toEqual(shown);
      }
      expect(ghosts).toEqual([shown]);
      // 右クリックの輪の「角度を数で」で開いた欄に 30 を打った時と同じ(X のまわりに 30° の途中の回し)。
      expect(useAppStore.getState().previewPlacementTurn({ axis: 0, angleDeg: 30 })).toBe(true);
      expect(ghosts).toHaveLength(2);
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: shown.box, estimated: true });
      expectGhostRotation(ghosts.at(-1)?.rotation, [sin15, 0, 0, cos15]);
      expect(useAppStore.getState().assembly).toBe(f.document);
      f.send('pointercancel');
      expect(ghosts.at(-1)).toBeNull();
      expect(useAppStore.getState().assemblyComponentPick?.placementRotation?.pending).toEqual({ axis: 0, angleDeg: 30 });
      // 3D の画面の外で左を押したまま入った移動は、押す点が無いので全部片付ける(R-02 のまま)。
      move();
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: shown.box, estimated: true });
      f.send('pointermove', { clientX: 30, clientY: -30, buttons: 1 });
      expect(ghosts.at(-1)).toBeNull();
    } finally { interaction.detach(); }
  });

  it('吸着を止める修飾が Shift の時も、文字の欄(置く前に回す角度の欄)で打つ Shift は印だけを消し、仮の姿と最後の点を残して、打つ途中の回しで向きが動く(R-03)', () => {
    const { keyTarget, ghosts, interaction, move } = ghostFixture('shift');
    const sin15 = Math.sin(Math.PI / 12);
    const cos15 = Math.cos(Math.PI / 12);
    // 欄の input で押したキー: window の捕捉の段に届く出来事の対象は input。
    const typed = (type: 'keydown' | 'keyup', key: string): void => {
      const event = Object.assign(new Event(type), { key, shiftKey: type === 'keydown' });
      Object.defineProperty(event, 'target', { value: { tagName: 'INPUT', isContentEditable: false } });
      keyTarget.dispatchEvent(event);
    };
    try {
      const shown = { origin: [20, -40, 0], rotation: [0, 0, 0, 1], box: boltEstimate(), estimated: true };
      move();
      expect(useAppStore.getState().snapIndicator).toEqual({ screen: [20, -40], kind: 'grid', elementId: null });
      expect(ghosts).toEqual([shown]);
      // `15*2` の `*` を打つ時の Shift の押下と離し。
      typed('keydown', 'Shift');
      typed('keyup', 'Shift');
      expect(useAppStore.getState().snapIndicator).toBeNull();
      expect(ghosts).toEqual([shown]);
      // 最後の点が残っているので、打つ途中の回し(X のまわりに 30°)で同じ点のまま向きが動く。
      expect(useAppStore.getState().previewPlacementTurn({ axis: 0, angleDeg: 30 })).toBe(true);
      expect(ghosts).toHaveLength(2);
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: shown.box, estimated: true });
      expectGhostRotation(ghosts.at(-1)?.rotation, [sin15, 0, 0, cos15]);
    } finally { interaction.detach(); }
  });

  it.each([
    { modifier: 'shift', key: 'Shift', flags: { shiftKey: true } },
    { modifier: 'ctrl', key: 'Control', flags: { ctrlKey: true } },
    { modifier: 'ctrl', key: 'Meta', flags: { metaKey: true } },
  ] as const)('吸着を止める修飾($modifier / $key)は押す点が変わるので仮の姿も片付け、回してから動かすと回した向きで出す', ({ modifier, key, flags }) => {
    const { ghosts, interaction, move, press } = ghostFixture(modifier);
    const half = Math.SQRT1_2;
    try {
      const estimate = boltEstimate();
      move();
      expect(ghosts).toEqual([{ origin: [20, -40, 0], rotation: [0, 0, 0, 1], box: estimate, estimated: true }]);
      press(key, flags);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      expect(ghosts.at(-1)).toBeNull();
      expect(useAppStore.getState().turnPlacement({ axis: 0, angleDeg: 90 })).toBe(true);
      expect(ghosts.at(-1)).toBeNull();
      move();
      expect(ghosts.at(-1)).toMatchObject({ origin: [20, -40, 0], box: estimate, estimated: true });
      expectGhostRotation(ghosts.at(-1)?.rotation, [half, 0, 0, half]);
    } finally { interaction.detach(); }
  });
});

describe('frame stroke axis lock at the real assembly listener', () => {
  it.each([
    { fraction: '1/2', division: undefined, z: 200 },
    { fraction: '1/3', division: '1/3', z: 133.333 },
    { fraction: '2/3', division: '2/3', z: 266.667 },
    { fraction: '1/4', division: '1/4', z: 100 },
    { fraction: '3/4', division: '3/4', z: 300 },
  ] as const)('only labels the adopted point as $fraction when it remains at the division', ({ division, z }) => {
    const f = steelDivisionInteractionFixture();
    try {
      const state = useAppStore.getState();
      const pointer = { clientX: 25, clientY: z };
      const locked = { ...pointer, shiftKey: true };
      const marker = { screen: [25, z], kind: 'midpoint', elementId: null, ...(division === undefined ? {} : { division }) };
      for (const { previous, adopted, snap } of [
        { previous: [0, 0, 0], adopted: [0, 0, z], snap: null },
        { previous: [25, 25, 0], adopted: [25, 25, z], snap: marker },
      ] as const) {
        state.beginFrameStroke({ points: [previous], closed: false }, 'z');
        f.send('pointermove', pointer);
        expect(useAppStore.getState().snapIndicator).toEqual(marker);
        f.send('keydown', { key: 'Shift', shiftKey: true });
        expect(useAppStore.getState().snapIndicator).toBeNull();
        f.send('pointermove', locked);
        expect(useAppStore.getState().snapIndicator).toEqual(snap);
        f.send('pointerdown', locked);
        expect(useAppStore.getState().frameStroke?.points).toEqual([previous, adopted]);
        expect(useAppStore.getState().snapIndicator).toBeNull();
        expect(useAppStore.getState().assembly).toBe(f.document);
      }
    } finally { f.interaction.detach(); }
  });

  it.each([
    { modifier: 'shift', key: 'Shift', owner: 'layout', live: {}, paused: { shiftKey: true } },
    { modifier: 'ctrl', key: 'Control', owner: 'layout', live: { shiftKey: true }, paused: { shiftKey: true, ctrlKey: true } },
    { modifier: 'ctrl', key: 'Meta', owner: 'fence', live: { shiftKey: true }, paused: { shiftKey: true, metaKey: true } },
  ] as const)('re-picks for $owner with $key held or released, and clears the preview on Escape',
  ({ modifier, key, owner, live, paused }) => {
    const keyTarget = new EventTarget();
    const f = steelDivisionInteractionFixture(keyTarget);
    try {
      const state = useAppStore.getState();
      state.setDisplaySettings({ ...state.displaySettings, snapPauseModifier: modifier });
      const previous = [25, 25, 0] as const;
      state.beginFrameStroke({ points: [previous], closed: false }, 'z', owner);
      const pointer = { clientX: 25, clientY: 100 };
      const marker = { screen: [25, 100], kind: 'midpoint', division: '1/4', elementId: null };
      f.send('pointermove', { ...pointer, ...live });
      expect(useAppStore.getState().snapIndicator).toEqual(marker);
      keyTarget.dispatchEvent(Object.assign(new Event('keydown'), { key, ...paused }));
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointermove', { ...pointer, ...paused });
      expect(useAppStore.getState().snapIndicator).toBeNull();
      keyTarget.dispatchEvent(Object.assign(new Event('keyup'), { key, ...live }));
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointermove', { ...pointer, ...live });
      expect(useAppStore.getState().snapIndicator).toEqual(marker);
      // Click flags are fresh even after an unpaused hover.
      f.send('pointerdown', { ...pointer, ...paused });
      const points = [previous, [25, 40, 0]];
      expect(useAppStore.getState().frameStroke?.points).toEqual(points);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(marker);
      f.send('keydown', { key: 'Escape' });
      expect(useAppStore.getState().snapIndicator).toBeNull();
      expect(useAppStore.getState().frameStroke).toMatchObject({ active: false, owner, points });
    } finally { f.interaction.detach(); }
  });

  it.each([
    { onAxis: true, previous: [25, 25, 0], accepted: [25, 25, 100] },
    { onAxis: false, previous: [0, 0, 0], accepted: [0, 0, 100] },
  ] as const)('gives a coincident vertex priority and keeps its mark only on the axis ($onAxis)', ({ onAxis, previous, accepted }) => {
    const f = steelDivisionInteractionFixture(null, { ...body(), vertices: [{ index: 0, position: [25, 25, 100] }] });
    try {
      useAppStore.setState({ snapKinds: ['endpoint', 'midpoint'] });
      useAppStore.getState().beginFrameStroke({ points: [previous], closed: false }, 'z');
      const pointer = { clientX: 25, clientY: 100 };
      const marker = { screen: [25, 100], kind: 'endpoint', elementId: null };
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toEqual(marker);
      const locked = { ...pointer, shiftKey: true };
      f.send('pointermove', locked);
      expect(useAppStore.getState().snapIndicator).toEqual(onAxis ? marker : null);
      f.send('pointerdown', locked);
      expect(useAppStore.getState().frameStroke?.points).toEqual([previous, accepted]);
    } finally { f.interaction.detach(); }
  });

  it.each([
    { previous: [25.00049, 24.99951, 0], accepted: [25, 25, 100], showsDivision: true, addsPoint: true },
    { previous: [25, 25.00051, 0], accepted: [25, 25.001, 100], showsDivision: false, addsPoint: true },
    { previous: [25, 25, 100.0000002], accepted: [25, 25, 100], showsDivision: true, addsPoint: false },
  ] as const)('compares all three coordinates at the stored precision ($previous)', ({ previous, accepted, showsDivision, addsPoint }) => {
    const f = steelDivisionInteractionFixture();
    try {
      useAppStore.getState().beginFrameStroke({ points: [previous], closed: false }, 'z');
      const pointer = { clientX: 25, clientY: 100, shiftKey: true };
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator)
        .toEqual(showsDivision ? { screen: [25, 100], kind: 'midpoint', division: '1/4', elementId: null } : null);
      f.send('pointerdown', pointer);
      expect(useAppStore.getState().frameStroke?.points).toEqual(addsPoint ? [previous, accepted] : [previous]);
      expect(useAppStore.getState().snapIndicator).toBeNull();
    } finally { f.interaction.detach(); }
  });

  it('closes on an aligned division without adding the first point twice', () => {
    const f = steelDivisionInteractionFixture();
    try {
      const points = [[25, 25, 100], [25, 50, 100], [25, 25, 0]] as const;
      useAppStore.getState().beginFrameStroke({ points, closed: false }, 'z');
      const pointer = { clientX: 25, clientY: 100, shiftKey: true };
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator?.division).toBe('1/4');
      f.send('pointerdown', pointer);
      expect(useAppStore.getState().frameStroke).toMatchObject({ points, closed: true });
      f.send('pointermove', pointer);
      expect(useAppStore.getState().snapIndicator).toBeNull();
    } finally { f.interaction.detach(); }
  });

  it('drops the previous quarter preview when the next candidate moves off its division', () => {
    const f = steelDivisionInteractionFixture();
    try {
      const state = useAppStore.getState();
      state.setDisplaySettings({ ...state.displaySettings, snapPauseModifier: 'ctrl' });
      state.beginFrameStroke({ points: [[0, 0, 0]], closed: false }, 'z', 'fence');
      f.send('pointermove', { clientX: 25, clientY: 100 });
      expect(useAppStore.getState().snapIndicator?.division).toBe('1/4');
      const next = { clientX: 25, clientY: 300, shiftKey: true };
      f.send('pointermove', next);
      expect(useAppStore.getState().snapIndicator).toBeNull();
      f.send('pointerdown', next);
      expect(useAppStore.getState().frameStroke?.points).toEqual([[0, 0, 0], [0, 0, 300]]);
      f.send('keyup', { key: 'Shift' });
      const quarter = { clientX: 25, clientY: 100 };
      f.send('pointermove', quarter);
      expect(useAppStore.getState().snapIndicator?.division).toBe('1/4');
      f.send('pointerdown', quarter);
      expect(useAppStore.getState().frameStroke?.points).toEqual([[0, 0, 0], [0, 0, 300], [25, 25, 100]]);
    } finally { f.interaction.detach(); }
  });
});

it.each([{ key: 'Escape' }, { key: 'z', ctrlKey: true }] as const)('作業員の作業中、3Dのキー%jは既存履歴を動かさない', (keys) => {
  const f = interactionFixture(), state = useAppStore.getState;
  try {
    state().applyAssembly({ ...f.document, name: '以前の確定操作' });
    openWorkerPose();
    const before = state();
    expect(before.workerPoseDraft).not.toBeNull();
    expect(before.assemblyUndoStack?.past).toHaveLength(1);
    expect(f.send('keydown', { ...keys, keyCode: 229 }).defaultPrevented).toBe(false);
    expect(state().workerPoseDraft).toBe(before.workerPoseDraft);
    expect(f.send('keydown', keys).defaultPrevented).toBe(true);
    expect(state().workerPoseDraft).toBeNull();
    expect(state().assembly).toBe(before.assembly);
    expect(state().assemblyUndoStack).toBe(before.assemblyUndoStack);
    state().undo();
    expect(state().assembly).toBe(f.document);
  } finally { f.interaction.detach(); }
});
