/**
 * 組立の中で部品を直す間に写した作図面と、部分組立の中の部品の面との結び付け(組立の版 36)。元か先が部分組立の中に在っても
 * 結び付けが残り、保存と読み戻しで同じ相手に戻り、置き方を変えた後の更新で作図面が付いて動く。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, appendSolid, createAssemblyDocument, createAssemblyDocumentBundle, createEmptyPartDocument, embedPart,
  emptyEmbeddedPartAttachments, EMPTY_PART_LIBRARY, moveComponent, removeComponent, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type ContextReferenceLink, type JointOccurrenceInputs,
  type JointOccurrencePath, type PartDocument, type PrimitiveFeature, type SolidBody,
} from '@pointercad/model';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { AssemblyContextReferenceForm } from './AssemblyContextReferenceForm.js';
import { runContextReferenceCommit } from './contextReferenceCommand.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { copyPickedAssemblyPlane } from './partEditPlaneCopy.js';

/** 上面 z=3 の平らな面 1 枚。箱の上面という由来を持つので、形が変わっても選び直せる。 */
const SHAPE = planeBody([[0, 0, 3], [10, 0, 3], [10, 10, 3], [0, 10, 3]], [0, 0, 1]);
const BODY: SolidBody = { ...SHAPE, faces: SHAPE.faces.map((face) => ({ ...face,
  planarBasis: { origin: [0, 0, 3], xAxis: [1, 0, 0], yAxis: [0, 1, 0], normal: [0, 0, 1] } })),
origins: { version: 1, state: 'tracked', bindings: [{ state: 'unique', current: { kind: 'face', index: 0 },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'extrude-1', role: 'top' } } }] } };

function boxPart(name: string): PartDocument {
  const size = expressionValueFromNumber(10);
  const box: PrimitiveFeature = { id: 'extrude-1', name, kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, 0) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: size, sizeY: size, sizeZ: size } };
  return appendSolid({ ...createEmptyPartDocument(), name }, box);
}
const position = (x: number, y: number, z: number): AssemblyComponent['placement'] =>
  ({ position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)], rotation: [0, 0, 0, 1] });
function component(id: string, source: ComponentSource, placement: AssemblyComponent['placement']): AssemblyComponent {
  return { id, name: id, source, fixed: false, visible: true, suppressed: false, placement };
}

/** 今の組立の、形の計算が終わった表示を出す。どの部品の形も BODY。 */
function publish(): AssemblyDocument {
  const { assembly: document, assemblyLibrary: library } = useAppStore.getState();
  if (document === null) throw new Error('組立が必要');
  const subAssemblies = library.assemblies ?? new Map<string, AssemblyDocument>();
  const source: JointOccurrenceInputs = { document, library, subAssemblies };
  useAppStore.setState({ isComputing: false, requestedGeneration: 1, completedGeneration: 1, lastOutcome: 'success', recomputeCancelled: false,
    assemblyView: { sourceDocument: document, source, resolved: resolveAssembly(document, { library, subAssemblies }),
      bodies: new Map([...library.parts.keys()].map((ref) => [ref, [BODY]] as const)), appearances: new Map(), diagnosis: null,
      mateTargetErrors: new Map() } });
  return document;
}

/** 根の腕 arm(5, 0, 0)と、板 plate を持つ部分組立 unit を B(0, 100, 50)に置く。 */
async function open() {
  const options = { importedAt: '2026-12-22T00:00:00.000Z', attachments: emptyEmbeddedPartAttachments() };
  const arm = await embedPart(EMPTY_PART_LIBRARY, boxPart('腕'), 'arm.pcad', './arm.pcad', options);
  const plate = await embedPart(arm.library, boxPart('板'), 'plate.pcad', './plate.pcad', options);
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'),
    components: [component('plate', { kind: 'part', partRef: plate.partRef }, position(0, 0, 0))] };
  useAppStore.getState().openAssembly({ ...createAssemblyDocument('根'), components: [
    component('arm', { kind: 'part', partRef: arm.partRef }, position(5, 0, 0)),
    component('B', { kind: 'subAssembly', assemblyRef: 'unit' }, position(0, 100, 50))] },
  { ...plate.library, assemblies: new Map([['unit', unit]]) });
  publish();
  const nestedHit: AssemblyMateFaceHit = { componentId: 'B/plate', occurrencePath: ['B', 'plate'], partKey: plate.partRef,
    bodyFeatureId: 'extrude-1', faceIndex: 0 };
  const armHit: AssemblyMateFaceHit = { componentId: 'arm', partKey: arm.partRef, bodyFeatureId: 'extrude-1', faceIndex: 0 };
  return { armRef: arm.partRef, plateRef: plate.partRef, nestedHit, armHit };
}

/** 部品 `rowId` を直して `hit` の面を写し、直すのを終えて、残った結び付けを返す。 */
async function linkBy(rowId: string, path: JointOccurrencePath | undefined, hit: AssemblyMateFaceHit): Promise<ContextReferenceLink> {
  expect(useAppStore.getState().beginAssemblyPartEdit(rowId, path)).toBe(true);
  useAppStore.getState().setPartEditContextPick('plane');
  copyPickedAssemblyPlane(hit);
  await vi.waitFor(() => { expect(useAppStore.getState().partEdit?.contextPick).toBeNull(); });
  expect(useAppStore.getState().fileMessage).toBeNull();
  useAppStore.getState().endAssemblyPartEdit();
  const links = useAppStore.getState().assembly?.contextReferences ?? [];
  expect(links).toHaveLength(1);
  const [link] = links;
  if (link === undefined) throw new Error('結び付けが必要');
  return link;
}

/** 部品の文書の、作図面を決める 3 つの点。 */
function planePoints(partRef: string): readonly (readonly number[])[] {
  return (useAppStore.getState().assemblyLibrary.parts.get(partRef)?.references ?? []).flatMap((feature) => feature.kind === 'referencePoint'
    && feature.definition.kind === 'coordinate' && feature.definition.at.mode === 'absolute'
    ? [[feature.definition.at.x.value, feature.definition.at.y.value, feature.definition.at.z.value]] : []);
}
function expectPoints(actual: readonly (readonly number[])[], expected: readonly (readonly number[])[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((point, index) => { point.forEach((value, axis) => { expect(actual[index]?.[axis]).toBeCloseTo(value, 9); }); });
}

async function reopened(): Promise<AssemblyDocument> {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary)), 'assembly');
  if (!restored.ok || restored.bundle.kind !== 'assembly') throw new Error('読み戻せない');
  return restored.bundle.document;
}

/** 組立の置き方を替えて、形の計算が終わった表示にする。 */
function moved(id: string, placement: AssemblyComponent['placement']): void {
  const { assembly, applyAssembly } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  applyAssembly(moveComponent(assembly, id, placement));
  publish();
}

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('部分組立の中の部品の面との、作図面の結び付け', () => {
  it('元が中の部品の結び付けを版 36 で保存し、部分組立を動かした後の更新で作図面が付いて動く', async () => {
    const f = await open();
    const link = await linkBy('arm', undefined, f.nestedHit);
    expect(link).toMatchObject({ targetComponentId: 'arm', sourceComponentId: 'B', sourcePath: ['plate'],
      plane: { targetPartRef: f.armRef, sourcePartRef: f.plateRef } });
    expect(link.targetPath).toBeUndefined();
    expectPoints(planePoints(f.armRef), [[-5, 100, 53], [-4, 100, 53], [-5, 101, 53]]);
    expect(await reopened()).toMatchObject({ schemaVersion: 36, contextReferences: [link] });

    moved('B', position(0, 120, 50));
    expect(await runContextReferenceCommit(useAppStore.getState, link)).toEqual({ status: 'committed' });
    expectPoints(planePoints(f.armRef), [[-5, 120, 53], [-4, 120, 53], [-5, 121, 53]]);
    expect(useAppStore.getState().assembly?.contextReferences).toEqual([link]);
  });

  it('先が中の部品の結び付けは、中の部品の区画の欄から更新と解除ができる', async () => {
    const f = await open();
    const link = await linkBy('B/plate', ['B', 'plate'], f.armHit);
    expect(link).toMatchObject({ targetComponentId: 'B', targetPath: ['plate'], sourceComponentId: 'arm',
      plane: { targetPartRef: f.plateRef, sourcePartRef: f.armRef } });
    expect(link.sourcePath).toBeUndefined();
    expect((await reopened()).contextReferences).toEqual([link]);

    moved('arm', position(25, 0, 0));
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    expect(renderToStaticMarkup(<AssemblyContextReferenceForm componentId="B" path={['B', 'plate']} />)).toContain('assembly-context-update');
    expect(renderToStaticMarkup(<AssemblyContextReferenceForm componentId="B" path={['B', 'other']} />)).toBe('');
    expect(await runContextReferenceCommit(useAppStore.getState, link)).toEqual({ status: 'committed' });
    expectPoints(planePoints(f.plateRef), [[25, -100, -47], [26, -100, -47], [25, -99, -47]]);
    expect(await runContextReferenceCommit(useAppStore.getState, link, 'detach')).toEqual({ status: 'committed' });
    expect(useAppStore.getState().assembly?.contextReferences).toEqual([]);
  });

  it('元の部分組立か、その中の部品が無くなると、結び付けも同じ 1 段で外れる', async () => {
    const f = await open();
    await linkBy('arm', undefined, f.nestedHit);
    const { assembly, assemblyLibrary, applyAssembly } = useAppStore.getState();
    if (assembly === null) throw new Error('組立が必要');
    applyAssembly(removeComponent(assembly, 'B'));
    expect(useAppStore.getState().assembly?.contextReferences).toEqual([]);
    useAppStore.getState().undoAssembly();
    expect(useAppStore.getState().assembly?.contextReferences).toHaveLength(1);
    applyAssembly(assembly, { ...assemblyLibrary, assemblies: new Map([['unit', createAssemblyDocument('unit')]]) });
    expect(useAppStore.getState().assembly?.contextReferences).toEqual([]);
  });
});
