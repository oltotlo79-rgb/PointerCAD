import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createEmptyPartDocument, createPartDocumentBundle, DENSITY_MATERIALS,
  embedPart, emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, mateTargetForOccurrence, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type JointOccurrenceInputs, type Placement, type PrimitiveFeature, type SolidBody,
} from '@pointercad/model';
import { FACE_COLORS, normalizeHexColor } from '../appearance/appearancePropertyValues.js';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { AssemblyPropertyPanel } from './AssemblyPropertyPanel.js';
import { applyNestedComponentLook } from './componentLook.js';
import { nestedComponentPathOf, toggleNestedComponentSuppressed, toggleNestedComponentVisible } from './nestedComponentEdit.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { confirmReplacementPreview, startReplaceSelectedComponent } from './replaceActions.js';

/*
 * X-07 C: a row of a component inside a subassembly changes that placement only. Fixture: leaf = fixed `base` + `arm`;
 * mid = fixed `mid-base` + the leaf placed as `M`; the parent places mid twice as A and B (both point at the same
 * definition `mid`, so a change under A must copy mid and leaf for A and leave B on the original definitions).
 */
function placement(z: number): Placement {
  return { position: [expressionValueFromNumber(0), expressionValueFromNumber(0), expressionValueFromNumber(z)], rotation: [0, 0, 0, 1] };
}
function component(id: string, source: ComponentSource, change: Partial<AssemblyComponent> = {}): AssemblyComponent {
  return { id, name: id, source, placement: placement(0), fixed: false, visible: true, suppressed: false, ...change };
}

async function publish(armSuppressed = false): Promise<void> {
  const size = expressionValueFromNumber(4);
  const box: PrimitiveFeature = { id: 'solid-1', name: 'box', suppressed: false, kind: 'primitive',
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) },
    axis: { kind: 'world', axis: 'z' }, shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  const embedded = await embedPart(EMPTY_PART_LIBRARY, appendSolid(createEmptyPartDocument(), box), 'plate.pcad', 'plate.pcad',
    { importedAt: '2026-01-01T00:00:00.000Z' });
  const part = { kind: 'part', partRef: embedded.partRef } as const;
  const leaf: AssemblyDocument = { ...createAssemblyDocument('leaf'),
    components: [component('base', part, { fixed: true }), component('arm', part, { suppressed: armSuppressed })] };
  const mid: AssemblyDocument = { ...createAssemblyDocument('mid'), components: [component('mid-base', part, { fixed: true }),
    component('M', { kind: 'subAssembly', assemblyRef: 'leaf' }, { placement: placement(5) })] };
  const subAssemblies = new Map([['leaf', leaf], ['mid', mid]]);
  const library = { ...embedded.library, assemblies: subAssemblies };
  const document: AssemblyDocument = { ...createAssemblyDocument('parent'), components: [
    component('A', { kind: 'subAssembly', assemblyRef: 'mid' }),
    component('B', { kind: 'subAssembly', assemblyRef: 'mid' }, { placement: placement(10) }),
  ] };
  useAppStore.getState().openAssembly(document, library);
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, source,
    resolved: resolveAssembly(document, { library, subAssemblies }),
    bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map(), mateTargets: new Map(), jointFrames: new Map() } });
}

/** The component at `path` in the current document, walked through the subassembly definitions of the current library. */
function placed(path: readonly string[]): AssemblyComponent | undefined {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  let owner: AssemblyDocument | undefined = assembly ?? undefined;
  let found: AssemblyComponent | undefined;
  for (const id of path) {
    found = owner?.components.find(item => item.id === id);
    owner = found?.source.kind === 'subAssembly' ? assemblyLibrary.assemblies?.get(found.source.assemblyRef) : undefined;
  }
  return found;
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('a component row inside a subassembly changes that placement only (X-07 C)', () => {
  it('maps nested rows of any kind to paths from the resolved tree, refusing top-level, unknown and stale rows', async () => {
    await publish();
    const { assembly, assemblyView } = useAppStore.getState();
    if (assembly === null) throw new Error('assembly');
    expect(nestedComponentPathOf(assembly, assemblyView, 'A/M/arm')).toEqual(['A', 'M', 'arm']);
    expect(nestedComponentPathOf(assembly, assemblyView, 'B/mid-base')).toEqual(['B', 'mid-base']);
    expect(nestedComponentPathOf(assembly, assemblyView, 'A/M')).toEqual(['A', 'M']);
    expect(nestedComponentPathOf(assembly, assemblyView, 'A')).toBeNull();
    expect(nestedComponentPathOf(assembly, assemblyView, 'X/M')).toBeNull();
    expect(nestedComponentPathOf(assembly, null, 'A/M/arm')).toBeNull();
    expect(nestedComponentPathOf(createAssemblyDocument('other'), assemblyView, 'A/M/arm')).toBeNull();
    // A suppressed part still has its row (to unsuppress it).
    await publish(true);
    const suppressed = useAppStore.getState();
    if (suppressed.assembly === null) throw new Error('assembly');
    expect(nestedComponentPathOf(suppressed.assembly, suppressed.assemblyView, 'A/M/arm')).toEqual(['A', 'M', 'arm']);
  });

  it('toggles visibility and suppression under A only, copying the shared definitions once (one Undo step each)', async () => {
    await publish();
    const before = useAppStore.getState().assemblyLibrary.assemblies;
    expect(toggleNestedComponentVisible(['A', 'M', 'arm'])).toBe(true);
    expect(placed(['A', 'M', 'arm'])?.visible).toBe(false);
    expect(placed(['B', 'M', 'arm'])?.visible).toBe(true);
    const library = useAppStore.getState().assemblyLibrary.assemblies;
    expect(library?.get('mid')).toBe(before?.get('mid'));
    expect(library?.get('leaf')).toBe(before?.get('leaf'));
    expect(library?.size).toBe(4);
    expect(toggleNestedComponentSuppressed(['A', 'mid-base'])).toBe(true);
    expect(placed(['A', 'mid-base'])?.suppressed).toBe(true);
    expect(placed(['B', 'mid-base'])?.suppressed).toBe(false);
    expect(placed(['A', 'M', 'arm'])?.visible).toBe(false);
    // The copy for A is now used by A alone, so the second change rewrites it instead of copying again.
    expect(useAppStore.getState().assemblyLibrary.assemblies?.size).toBe(4);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(2);
    expect(toggleNestedComponentVisible(['A', 'missing'])).toBe(false);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(2);
  });

  it('changes the material and colour of the part under A only, and refuses a stale document', async () => {
    await publish();
    const document = useAppStore.getState().assembly;
    if (document === null) throw new Error('assembly');
    const material = DENSITY_MATERIALS[0].id;
    const color = FACE_COLORS[0];
    expect(applyNestedComponentLook(document, ['A', 'M', 'arm'], { kind: 'material', materialId: material })).toBe(true);
    expect(placed(['A', 'M', 'arm'])?.materialId).toBe(material);
    expect(placed(['B', 'M', 'arm'])?.materialId).toBeUndefined();
    expect(applyNestedComponentLook(document, ['A', 'M', 'arm'], { kind: 'color', color })).toBe(false);
    const current = useAppStore.getState().assembly;
    if (current === null) throw new Error('assembly');
    expect(applyNestedComponentLook(current, ['A', 'M', 'arm'], { kind: 'color', color })).toBe(true);
    expect(placed(['A', 'M', 'arm'])?.appearance?.color).toBe(normalizeHexColor(color));
    expect(placed(['B', 'M', 'arm'])?.appearance).toBeUndefined();
  });

  it('shows the component section for a nested part row and keeps the joint controls of a nested subassembly row', async () => {
    await publish();
    useAppStore.setState({ selection: ['A/M/arm'] });
    const part = renderToStaticMarkup(<AssemblyPropertyPanel />);
    expect(part).toContain('data-testid="assembly-nested-component"');
    expect(part).toContain('data-nested-path="A/M/arm"');
    expect(part).toContain(t('propertyPanel.assemblyNested.scope'));
    expect(part).toContain('data-testid="assembly-component-material"');
    expect(part).not.toContain(t('propertyPanel.empty'));
    expect(part).not.toContain('data-testid="assembly-subjoint-controls"');
    useAppStore.setState({ selection: ['A/M'] });
    const sub = renderToStaticMarkup(<AssemblyPropertyPanel />);
    expect(sub).toContain('data-nested-path="A/M"');
    expect(sub).toContain('data-occurrence-path="A/M"');
    expect(sub).not.toContain('data-testid="assembly-component-material"');
  });

  it('tells the operations that need the subassembly itself to be opened, for a nested part and a nested subassembly row', async () => {
    await publish();
    for (const selected of ['A/M/arm', 'A/M']) {
      useAppStore.setState({ selection: [selected] });
      const markup = renderToStaticMarkup(<AssemblyPropertyPanel />);
      expect(markup).toContain(`data-nested-path="${selected}"`);
      expect(markup.split(t('propertyPanel.assemblyNested.openGuide'))).toHaveLength(2);
    }
    // 根の部品の区画には、この案内を出さない(根では位置と向き・固定・複製・削除ができる)。
    useAppStore.setState({ selection: ['A'] });
    expect(renderToStaticMarkup(<AssemblyPropertyPanel />)).not.toContain(t('propertyPanel.assemblyNested.openGuide'));
  });

  it('replaces the part under A only with the chosen part file and keeps the nested row selected', async () => {
    await publish();
    const bytes = await writeDocumentBundle(createPartDocumentBundle({ ...createEmptyPartDocument(), name: 'new part' },
      emptyEmbeddedPartAttachments()));
    const original = placed(['A', 'M', 'arm'])?.source;
    useAppStore.setState({ assemblyReplacementRunner: { resolve: () => Promise.resolve([]) }, selection: ['A/M/arm'] });
    await startReplaceSelectedComponent({
      choose: () => Promise.resolve({ kind: 'pcad', fileName: 'new.pcad', bytes }),
      read: value => readDocumentBundle(value, 'part'),
      embed: (library, document, fileName, attachments) => embedPart(library, document, fileName, '', { attachments }),
    });
    const state = useAppStore.getState();
    const replaced = placed(['A', 'M', 'arm'])?.source;
    expect(replaced?.kind).toBe('part');
    expect(replaced).not.toEqual(original);
    expect(placed(['B', 'M', 'arm'])?.source).toEqual(original);
    expect(state.selection).toEqual(['A/M/arm']);
    expect(state.assemblyUndoStack?.past).toHaveLength(1);
    expect(state.assemblyReplacementPreview).toBeNull();
    expect(state.assemblyReplacementBusy).toBe(false);
  });

  /** The parent mates the face of A/M/arm to the origin of B; then that arm is replaced by a part whose bodies are `bodies`. */
  async function replaceMatedArm(bodies: readonly SolidBody[]): Promise<AssemblyDocument> {
    await publish();
    const { assembly, assemblyView, assemblyLibrary } = useAppStore.getState();
    if (assembly === null || assemblyView === null) throw new Error('assembly');
    const mated: AssemblyDocument = { ...assembly, mates: [{ id: 'mate-1', name: 'mate-1', kind: 'coincident',
      a: mateTargetForOccurrence(['A', 'M', 'arm'], { bodyFeatureId: 'old-body', index: 0, fingerprint: {
        kind: 'face', surfaceKind: 'plane', area: 1, position: [5, 5, 0], axis: [0, 0, 1], radius: null } }),
      b: { kind: 'origin', componentId: 'B', element: 'origin' }, flipped: false, suppressed: false }] };
    useAppStore.getState().openAssembly(mated, assemblyLibrary);
    const bytes = await writeDocumentBundle(createPartDocumentBundle({ ...createEmptyPartDocument(), name: 'new part' },
      emptyEmbeddedPartAttachments()));
    useAppStore.setState({ isComputing: false, assemblyView: { ...assemblyView, sourceDocument: mated }, selection: ['A/M/arm'],
      assemblyReplacementRunner: { resolve: () => Promise.resolve(bodies) } });
    await startReplaceSelectedComponent({
      choose: () => Promise.resolve({ kind: 'pcad', fileName: 'new.pcad', bytes }),
      read: value => readDocumentBundle(value, 'part'),
      embed: (library, document, fileName, attachments) => embedPart(library, document, fileName, '', { attachments }),
    });
    return mated;
  }

  it('re-selects the face that the parent mates on the replaced nested part, keeping its path', async () => {
    const mated = await replaceMatedArm([planeBody([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], [0, 0, 1])]);
    const state = useAppStore.getState();
    expect(state.assemblyReplacementPreview).toBeNull();
    expect(state.assembly?.mates[0]).toMatchObject({ a: { componentId: 'A', path: ['M', 'arm'], ref: { bodyFeatureId: 'extrude-1', index: 0 } },
      b: mated.mates[0].b });
    expect(state.assemblyUndoStack?.past).toHaveLength(1);
  });

  it('asks before replacing when the parent mate has no matching face, and keeps the old reference after confirming', async () => {
    const mated = await replaceMatedArm([]);
    const waiting = useAppStore.getState();
    expect(waiting.assembly).toBe(mated);
    expect(waiting.assemblyReplacementPreview?.prepared?.outerReferences).toEqual({ affectedCount: 1, unmatchedCount: 1 });
    const original = placed(['B', 'M', 'arm'])?.source;
    confirmReplacementPreview();
    expect(placed(['A', 'M', 'arm'])?.source).not.toEqual(original);
    expect(useAppStore.getState().assembly?.mates).toEqual(mated.mates);
  });
});
