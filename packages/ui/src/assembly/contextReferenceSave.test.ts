/**
 * 組立の文脈の参照を持つ組立を組み替えた後も、保存したファイルを開き直せる(X-22)。指し先を失った参照が保存に残ると、
 * 読込の確かめがファイル全体を断る。置く・入れ子の差し替え・削除・差し替えを、どれも保存して読み戻して確かめる。
 */
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  absoluteCoordinate, addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument,
  embedPart, EMPTY_PART_LIBRARY, nestedComponentEditScope,
  type AssemblyDocument, type AssemblyDocumentBundle, type ComponentSource, type ContextReferenceLink, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { appendCoordinatePoints, commitWorkPlane } from '../sketch/referenceCommands.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { removeComponents } from './placeComponent.js';
import { confirmComponentReplacement, placeSubAssemblyBundle, prepareComponentReplacement } from './replaceCommands.js';
import { commitStandardPartChoice, defaultStandardPartChoice } from './standardPartPicker.js';

beforeEach(resetTestStore);

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const state = () => useAppStore.getState();

/** 3 つの点で決めた作図面を 1 つ持つ部品(平面の結び付けの先になれる)。 */
function planePart(id: string): { readonly part: PartDocument; readonly planeId: string; readonly pointIds: readonly [string, string, string] } {
  const local = appendCoordinatePoints({ ...createEmptyPartDocument(), id, name: id },
    [absoluteCoordinate(0, 0, 0), absoluteCoordinate(10, 0, 0), absoluteCoordinate(0, 10, 0)]);
  const [p1, p2, p3] = local.points;
  if (p1?.kind !== 'point' || p2?.kind !== 'point' || p3?.kind !== 'point') throw new Error('points');
  const plane = commitWorkPlane(local.document, { kind: 'threePoints', p1, p2, p3 });
  return { part: plane.document, planeId: plane.featureId, pointIds: [p1.pointId, p2.pointId, p3.pointId] };
}

const PLATE = planePart('plate');
const BASE = planePart('base');
const FACE: ContextReferenceLink['source'] = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } };
/** 平面の結び付けの元の面(読込の確かめが面の出どころを求める)。 */
const PLANE_FACE: ContextReferenceLink['source'] = { ...FACE,
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };

/** 板(component-1、part-1)と台(component-2、part-2)の組立。 */
async function plateOnBase(): Promise<{ readonly document: AssemblyDocument; readonly library: PartLibrary }> {
  const plate = await embedPart(EMPTY_PART_LIBRARY, PLATE.part, 'plate.pcad', '', { importedAt: SAVED_AT });
  const base = await embedPart(plate.library, BASE.part, 'base.pcad', '', { importedAt: SAVED_AT });
  let document = createAssemblyDocument('unit');
  for (const partRef of [plate.partRef, base.partRef]) {
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef }));
  }
  return { document, library: base.library };
}

/** 板の作図面を台の面に結び付けた組立のファイル。 */
async function unitFile(): Promise<AssemblyDocumentBundle> {
  const { document, library } = await plateOnBase();
  const link: ContextReferenceLink = { id: 'link-1', targetComponentId: 'component-1', targetReferenceId: PLATE.planeId,
    sourceComponentId: 'component-2', source: PLANE_FACE,
    plane: { targetPartRef: 'part-1', targetPartId: PLATE.part.id, sourcePartRef: 'part-2', sourcePartId: BASE.part.id,
      sourceInvalidated: true, pointIds: PLATE.pointIds } };
  return createAssemblyDocumentBundle({ ...document, contextReferences: [link] }, library);
}

/** 部品を 1 つ置いた組立に `unitFile` を置いて開く。部品の参照が重なるので、中の部品は part-2・part-3 になる。 */
async function openPlacedUnit(): Promise<{ readonly componentId: string; readonly assemblyRef: string }> {
  const own = await embedPart(EMPTY_PART_LIBRARY, { ...createEmptyPartDocument(), id: 'own' }, 'own.pcad', '', { importedAt: SAVED_AT });
  const empty = createAssemblyDocument('parent');
  const parent = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef: own.partRef }));
  state().openAssembly(parent, own.library);
  const result = placeSubAssemblyBundle(parent, own.library, await unitFile());
  if (!result.ok || result.component.source.kind !== 'subAssembly') throw new Error('the unit was not placed');
  state().applyAssembly(result.document, result.library);
  return { componentId: result.component.id, assemblyRef: result.component.source.assemblyRef };
}

/** 規格部品(六角ボルト)。 */
function boltSource(): ComponentSource {
  const bolt = commitStandardPartChoice('hexBolt', defaultStandardPartChoice('hexBolt').key, '30');
  if (!bolt.ok) throw new Error('bolt');
  return bolt.value.source;
}

const linksOfUnit = (assemblyRef: string) => state().assemblyLibrary.assemblies?.get(assemblyRef)?.contextReferences;

/** 今の組立を保存して読み戻せるか。 */
async function savedFileOpens(): Promise<boolean> {
  const { assembly, assemblyLibrary } = state();
  if (assembly === null) throw new Error('no assembly');
  const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary), { savedAt: SAVED_AT });
  return (await readDocumentBundle(bytes, 'assembly')).ok;
}

describe('部分組立の中の平面の結び付け', () => {
  it('置くと部品の参照も新しい参照になり、保存したファイルを開き直せる', async () => {
    const { assemblyRef } = await openPlacedUnit();
    expect(linksOfUnit(assemblyRef)?.[0]?.plane).toMatchObject({ targetPartRef: 'part-2', sourcePartRef: 'part-3' });
    expect(await savedFileOpens()).toBe(true);
  });

  it('結び付けの先の部品を差し替えると結び付けも同じ 1 回で外れ、保存したファイルを開き直せ、元に戻すと戻る', async () => {
    const { componentId, assemblyRef } = await openPlacedUnit();
    const { assembly } = state();
    const next = await embedPart(state().assemblyLibrary, { ...createEmptyPartDocument(), id: 'next' }, 'next.pcad', '', { importedAt: SAVED_AT });
    const scope = assembly === null ? null : nestedComponentEditScope(assembly, next.library, [componentId, 'component-1']);
    const prepared = scope === null ? null
      : prepareComponentReplacement(scope.owner, 'component-1', { kind: 'part', partRef: next.partRef }, []);
    const written = scope === null || prepared === null ? null : scope.commit(confirmComponentReplacement(prepared));
    if (written === null) throw new Error('the nested replacement was not written');
    state().applyAssembly(written.document, written.library);
    expect(linksOfUnit(assemblyRef)).toEqual([]);
    expect(await savedFileOpens()).toBe(true);
    state().undo();
    expect(linksOfUnit(assemblyRef)).toHaveLength(1);
    expect(await savedFileOpens()).toBe(true);
  });

  it('結び付けの先の部品を規格部品へ差し替えても結び付けが外れ、保存したファイルを開き直せる', async () => {
    const { componentId, assemblyRef } = await openPlacedUnit();
    const { assembly, assemblyLibrary } = state();
    const scope = assembly === null ? null : nestedComponentEditScope(assembly, assemblyLibrary, [componentId, 'component-1']);
    const prepared = scope === null ? null : prepareComponentReplacement(scope.owner, 'component-1', boltSource(), []);
    const written = scope === null || prepared === null ? null : scope.commit(confirmComponentReplacement(prepared));
    if (written === null) throw new Error('the nested replacement was not written');
    state().applyAssembly(written.document, written.library);
    expect(linksOfUnit(assemblyRef)).toEqual([]);
    expect(await savedFileOpens()).toBe(true);
  });
});

describe('根の組立の基準点の参照', () => {
  /** 板の基準点を台の面の中心に合わせた組立を開く。 */
  async function openPointLink(): Promise<AssemblyDocument> {
    const { document, library } = await plateOnBase();
    const link: ContextReferenceLink = { id: 'link-1', targetComponentId: 'component-1', targetReferenceId: PLATE.pointIds[0],
      sourceComponentId: 'component-2', source: FACE };
    const linked: AssemblyDocument = { ...document, contextReferences: [link] };
    state().openAssembly(linked, library);
    return linked;
  }

  it.each(['component-1', 'component-2'])('参照の先か元の %s を消すと参照も消え、保存したファイルを開き直せる', async (id) => {
    state().applyAssembly(removeComponents(await openPointLink(), [id]));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(await savedFileOpens()).toBe(true);
  });

  it('元の部品を先と同じ部品へ差し替えると、循環になる参照は外れ、保存したファイルを開き直せる', async () => {
    const prepared = prepareComponentReplacement(await openPointLink(), 'component-2', { kind: 'part', partRef: 'part-1' }, []);
    if (prepared === null) throw new Error('the replacement was not prepared');
    state().applyAssembly(confirmComponentReplacement(prepared));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(await savedFileOpens()).toBe(true);
  });

  it('先の部品を規格部品へ差し替えると参照は外れ、元に戻しても、やり直しても、保存したファイルを開き直せる', async () => {
    const linked = await openPointLink();
    const prepared = prepareComponentReplacement(linked, 'component-1', boltSource(), []);
    if (prepared === null) throw new Error('the replacement was not prepared');
    state().applyAssembly(confirmComponentReplacement(prepared));
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(await savedFileOpens()).toBe(true);
    state().undo();
    expect(state().assembly?.contextReferences).toEqual(linked.contextReferences);
    expect(await savedFileOpens()).toBe(true);
    state().redo();
    expect(state().assembly?.components[0]?.source.kind).toBe('standardPart');
    expect(state().assembly?.contextReferences).toEqual([]);
    expect(await savedFileOpens()).toBe(true);
  });

  it('差し替えで 2 つの参照の先が同じ基準点になると、後の参照だけが外れ、保存したファイルを開き直せる', async () => {
    const { document, library } = await plateOnBase();
    const other = await embedPart(library, { ...createEmptyPartDocument(), id: 'other' }, 'other.pcad', '', { importedAt: SAVED_AT });
    const three = addComponent(document, createComponentFor(document, { kind: 'part', partRef: other.partRef }));
    const first: ContextReferenceLink = { id: 'link-1', targetComponentId: 'component-1', targetReferenceId: PLATE.pointIds[0],
      sourceComponentId: 'component-2', source: FACE };
    const linked: AssemblyDocument = { ...three, contextReferences: [first, { ...first, id: 'link-2', targetComponentId: 'component-3' }] };
    state().openAssembly(linked, other.library);
    const prepared = prepareComponentReplacement(linked, 'component-3', { kind: 'part', partRef: 'part-1' }, []);
    if (prepared === null) throw new Error('the replacement was not prepared');
    state().applyAssembly(confirmComponentReplacement(prepared));
    expect(state().assembly?.contextReferences).toEqual([first]);
    expect(await savedFileOpens()).toBe(true);
  });

  it('参照に関わらない部品を足しても、参照と文書はそのまま残る', async () => {
    const document = await openPointLink();
    const added = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'part-1' }));
    state().applyAssembly(added);
    expect(state().assembly).toBe(added);
    expect(await savedFileOpens()).toBe(true);
  });
});
