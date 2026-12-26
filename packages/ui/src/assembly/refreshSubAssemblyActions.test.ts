/**
 * 置いた部分組立の取り込み直しの命令(X-17)。平面の結び付けを持つファイルを使い、中の参照が替わっても「変わり無し」と分かる。
 */
import {
  absoluteCoordinate, addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument,
  embedPart, EMPTY_PART_LIBRARY, mateTargetForOccurrence, resolveAssembly,
  type AssemblyDocument, type AssemblyDocumentBundle, type ContextReferenceLink, type Mate, type PartDocument, type PartLibrary,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { appendCoordinatePoints, commitWorkPlane } from '../sketch/referenceCommands.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import {
  confirmSubAssemblyRefresh, dismissSubAssemblyRefresh, lostReferenceNames, startRefreshSubAssembly,
} from './refreshSubAssemblyActions.js';
import type { PlaceSubAssemblyDeps } from './replaceActions.js';
import { placeSubAssemblyBundle } from './replaceCommands.js';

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

/** 板(component-1)と台(component-2)の組立。板の作図面を台の面に結び付けてある。 */
async function unitFile(): Promise<AssemblyDocumentBundle> {
  const plate = await embedPart(EMPTY_PART_LIBRARY, PLATE.part, 'plate.pcad', '', { importedAt: SAVED_AT });
  const base = await embedPart(plate.library, BASE.part, 'base.pcad', '', { importedAt: SAVED_AT });
  let document = createAssemblyDocument('unit');
  for (const partRef of [plate.partRef, base.partRef]) {
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef }));
  }
  const link: ContextReferenceLink = { id: 'link-1', targetComponentId: 'component-1', targetReferenceId: PLATE.planeId,
    sourceComponentId: 'component-2',
    source: { bodyFeatureId: 'box-1', index: 0, fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0],
      axis: [0, 0, 1], radius: null },
    origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } },
    plane: { targetPartRef: plate.partRef, targetPartId: PLATE.part.id, sourcePartRef: base.partRef, sourcePartId: BASE.part.id,
      sourceInvalidated: true, pointIds: PLATE.pointIds } };
  return createAssemblyDocumentBundle({ ...document, contextReferences: [link] }, base.library);
}

interface Placed { readonly document: AssemblyDocument; readonly library: PartLibrary; readonly componentId: string; readonly assemblyRef: string }

/** 部品を 1 つ置いた組立に、`unitFile` を置いた物。部品の参照が重なるので、中の部品は別の参照になる。 */
async function placed(): Promise<Placed> {
  const own = await embedPart(EMPTY_PART_LIBRARY, { ...createEmptyPartDocument(), id: 'own' }, 'own.pcad', '', { importedAt: SAVED_AT });
  const empty = createAssemblyDocument('parent');
  const parent = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef: own.partRef }));
  const result = placeSubAssemblyBundle(parent, own.library, await unitFile());
  if (!result.ok || result.component.source.kind !== 'subAssembly') throw new Error('the unit was not placed');
  return { document: result.document, library: result.library, componentId: result.component.id,
    assemblyRef: result.component.source.assemblyRef };
}

/** 台(component-2)を外したファイルを選ぶ口。 */
function depsWithoutBase(): PlaceSubAssemblyDeps {
  return {
    choose: () => Promise.resolve({ name: 'unit.pcada', bytes: new Uint8Array(), saveTargetToken: null }),
    read: async () => {
      const file = await unitFile();
      return { ok: true, savedAt: SAVED_AT, bundle: { ...file,
        document: { ...file.document, components: file.document.components.slice(0, 1), contextReferences: [] } } };
    },
  };
}

/** 置いた部分組立の台に、根の部品を合致で結んだ組立を開く。 */
async function openWithMate(): Promise<Placed> {
  const unit = await placed();
  const tip = { bodyFeatureId: 'body', index: 0, fingerprint: { kind: 'vertex', position: [0, 0, 10] } } as const;
  const mate: Mate = { id: 'mate-1', name: 'to base', kind: 'coincident', a: mateTargetForOccurrence(['component-1'], tip),
    b: mateTargetForOccurrence([unit.componentId, 'component-2'], tip), flipped: false, suppressed: false };
  const document: AssemblyDocument = { ...unit.document, mates: [mate] };
  state().openAssembly(document, unit.library);
  useAppStore.setState({ isComputing: false });
  return { ...unit, document };
}

/** 今の文書と一式を解いた形を置く。`missing` は相手が見つからない合致の id。 */
function solve(missing: readonly string[]): void {
  const { assembly: document, assemblyLibrary: library } = state();
  if (document === null) throw new Error('no assembly');
  const subAssemblies = library.assemblies ?? new Map<string, AssemblyDocument>();
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: document, source: { document, library, subAssemblies },
    resolved: resolveAssembly(document, { library, subAssemblies }), bodies: new Map(), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map(missing.map((id) => [id, ['missing']])) } });
}

const unitSize = (assemblyRef: string) => state().assemblyLibrary.assemblies?.get(assemblyRef)?.components.length;

const edit = (document: AssemblyDocument): void => { state().applyAssembly({ ...document, name: 'renamed' }); };
const attach = (): void => { state().addImportedAttachments(new Map([['shape', Uint8Array.of(1)]]), new Map()); };
/** ファイルを待つ間に起きる文書の変化。 */
const CHANGES_WHILE_WAITING: readonly (readonly [string, 'choose' | 'read', (document: AssemblyDocument) => void])[] = [
  ['選ぶ間に組立を編集した', 'choose', edit], ['読む間に組立を編集した', 'read', edit],
  ['選ぶ間に添付だけが替わった', 'choose', attach], ['読む間に添付だけが替わった', 'read', attach],
];

describe('置いた部分組立の取り込み直しの命令', () => {
  it('確かめるまで文書を変えず、確定すると位置と合致を残して中身だけが替わり、元に戻す 1 回で前の中身に戻る', async () => {
    const { document, componentId, assemblyRef } = await openWithMate();
    await startRefreshSubAssembly(componentId, depsWithoutBase());
    expect(state().assembly).toBe(document);
    expect(unitSize(assemblyRef)).toBe(2);
    expect(state().assemblyReplacementBusy).toBe(false);
    expect(state().assemblySubRefresh).toMatchObject({ stage: 'confirm', fileName: 'unit.pcada',
      plan: { keptCount: 1, addedCount: 0, removedCount: 1, losses: [{ kind: 'mate', name: 'to base', reason: 'gone' }] } });

    expect(confirmSubAssemblyRefresh()).toBe(true);
    expect(unitSize(assemblyRef)).toBe(1);
    expect(state().assembly?.components).toEqual(document.components);
    expect(state().assembly?.mates).toEqual(document.mates);
    expect(state().assemblySubRefresh?.stage).toBe('applied');
    expect(state().assemblyUndoStack?.past).toHaveLength(1);

    state().undo();
    expect(unitSize(assemblyRef)).toBe(2);
    expect(state().assembly?.mates).toEqual(document.mates);
  });

  it('窓で戻ると何も変えず、窓の間に文書が替わっていれば確定しても入れない', async () => {
    const { document, componentId, assemblyRef } = await openWithMate();
    await startRefreshSubAssembly(componentId, depsWithoutBase());
    dismissSubAssemblyRefresh();
    expect(confirmSubAssemblyRefresh()).toBe(false);
    expect(state().assembly).toBe(document);

    await startRefreshSubAssembly(componentId, depsWithoutBase());
    state().applyAssembly({ ...document, name: 'renamed' }, state().assemblyLibrary);
    expect(confirmSubAssemblyRefresh()).toBe(false);
    expect(state().assemblySubRefresh).toBeNull();
    expect(unitSize(assemblyRef)).toBe(2);
  });

  it.each(CHANGES_WHILE_WAITING)('ファイルを%sら、確かめの窓を出さず、中身も替えない', async (_name, wait, change) => {
    const { document, componentId, assemblyRef } = await openWithMate();
    const deps = depsWithoutBase();
    const changedAfter = async <T>(result: Promise<T>): Promise<T> => {
      const value = await result;
      change(document);
      return value;
    };
    await startRefreshSubAssembly(componentId, wait === 'choose'
      ? { ...deps, choose: (gateway) => changedAfter(deps.choose(gateway)) }
      : { ...deps, read: (bytes) => changedAfter(deps.read(bytes)) });
    expect(state().assemblySubRefresh).toBeNull();
    expect(state().fileMessage).toBeNull();
    expect(unitSize(assemblyRef)).toBe(2);
    expect(state().assemblyReplacementBusy).toBe(false);
  });

  it('入れた後の形が解けてから外れた合致の名を出し、元に戻すと消える', async () => {
    const { componentId } = await openWithMate();
    solve([]);
    await startRefreshSubAssembly(componentId, depsWithoutBase());
    expect(confirmSubAssemblyRefresh()).toBe(true);
    expect(lostReferenceNames(state())).toBe('');
    solve(['mate-1']);
    expect(lostReferenceNames(state())).toBe('to base');
    state().undo();
    expect(lostReferenceNames(state())).toBe('');
  });

  it('入れる前から相手が見つからない合致は、外れた物に数えない', async () => {
    const { componentId } = await openWithMate();
    solve(['mate-1']);
    await startRefreshSubAssembly(componentId, depsWithoutBase());
    expect(confirmSubAssemblyRefresh()).toBe(true);
    solve(['mate-1']);
    expect(lostReferenceNames(state())).toBe('');
  });

  it('同じ中身のファイルは窓を出さずに知らせる', async () => {
    const { document, componentId } = await openWithMate();
    await startRefreshSubAssembly(componentId, { ...depsWithoutBase(), read: async () => ({ ok: true, savedAt: SAVED_AT, bundle: await unitFile() }) });
    expect(state().assemblySubRefresh).toBeNull();
    expect(state().fileMessage).toMatchObject({ key: 'assembly.refreshSub.unchanged', failed: false });
    expect(state().assembly).toBe(document);
  });
});
