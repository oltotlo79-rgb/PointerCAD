/**
 * 前の版が部品の差し替えと部分組立の配置で残した、先の部品の参照だけが違う平面の結び付け(X-22)。その結び付けだけを外して開き、
 * 外した事を結果に載せる。ほかの壊れ方が重なっていても、壊れた結び付けだけを外して開く(X-25)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument, embedPart,
  EMPTY_PART_LIBRARY, partLibraryOfBundle,
  type AssemblyDocument, type ContextReferenceLink, type PartDocument, type PartLibrary, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { readDocumentBundle, writeDocumentBundle } from './pcadFile.js';

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const FACE: SubShapeRef = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };

/** 板 component-1(part-1)と台 component-2(part-2)。板の作図面を台の面に結び付ける。 */
function scene(targetPartRef: string, change: Partial<ContextReferenceLink> = {}): AssemblyDocument {
  let document = createAssemblyDocument('unit');
  for (const partRef of ['part-1', 'part-2']) {
    document = addComponent(document, { ...createComponentFor(document, { kind: 'part', partRef }), name: partRef });
  }
  return { ...document, contextReferences: [{ id: 'link-1', targetComponentId: 'component-1', targetReferenceId: 'plane-1',
    sourceComponentId: 'component-2', source: FACE,
    plane: { targetPartRef, targetPartId: 'plate', sourcePartRef: 'part-2', sourcePartId: 'base', pointIds: ['p1', 'p2', 'p3'] },
    ...change }] };
}

const linksOf = (document: AssemblyDocument): readonly ContextReferenceLink[] => document.contextReferences ?? [];
const pointLink = (id: string, target: string, source: string): ContextReferenceLink => ({ id, targetComponentId: target,
  targetReferenceId: 'point-1', sourceComponentId: source, source: FACE });
const read = (document: AssemblyDocument) => readAssemblyDocument(writeAssemblyDocument(document, { savedAt: SAVED_AT }));

/** 作図面「合わせ面」を持つ板と、台の一式。 */
async function plateAndBase(): Promise<PartLibrary> {
  const plate: PartDocument = { ...createEmptyPartDocument(), id: 'plate', references: [{ id: 'plane-1', kind: 'referencePlane',
    name: '合わせ面', visible: true, plane: { kind: 'workPlane', planeId: 'xy', offset: expressionValueFromNumber(5) } }] };
  const first = await embedPart(EMPTY_PART_LIBRARY, plate, 'plate.pcad', '', { importedAt: SAVED_AT });
  return (await embedPart(first.library, { ...createEmptyPartDocument(), id: 'base' }, 'base.pcad', '', { importedAt: SAVED_AT })).library;
}

/** 保存して開いた一式と、外した結び付けの名。 */
async function reopened(document: AssemblyDocument, library: PartLibrary) {
  const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(document, library), { savedAt: SAVED_AT });
  const file = await readDocumentBundle(bytes, 'assembly');
  if (!file.ok || file.bundle.kind !== 'assembly') throw new Error('the file was not opened');
  return { document: file.bundle.document, library: partLibraryOfBundle(file.bundle), dropped: file.droppedPlaneLinks };
}

describe('先の部品の参照だけが違う平面の結び付け', () => {
  it('その結び付けだけを外して開き、ほかの参照と配置は残す', () => {
    const stale = scene('part-9'), point = pointLink('link-2', 'component-1', 'component-2');
    const result = read({ ...stale, contextReferences: [...linksOf(stale), point] });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.contextReferences).toEqual([point]);
    expect(result.document.components).toEqual(stale.components);
    expect(result.detachedPlaneLinks).toHaveLength(1);
  });

  it('参照が今の部品と同じ結び付けは残り、外した物の欄も付かない', () => {
    const result = read(scene('part-1'));
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.contextReferences).toEqual(scene('part-1').contextReferences);
    expect('detachedPlaneLinks' in result).toBe(false);
  });

  it('本体でも抱き込んだ部分組立でも、部品と作図面の名を返し、保存し直した後は知らせずに開く', async () => {
    const parts = await plateAndBase();
    const root = await reopened(scene('part-9'), parts);
    expect(root.dropped).toEqual([{ componentName: 'part-1', planeName: '合わせ面' }]);
    const empty = createAssemblyDocument('parent');
    const parent = addComponent(empty, createComponentFor(empty, { kind: 'subAssembly', assemblyRef: 'sub-1' }));
    const nested = await reopened(parent, { ...parts, assemblies: new Map([['sub-1', scene('part-9')]]) });
    expect(nested.dropped).toEqual(root.dropped);
    const again = await reopened(nested.document, nested.library);
    expect(again.dropped).toBeUndefined();
    expect(again.library.assemblies?.get('sub-1')?.contextReferences).toEqual([]);
  });

  it('先が規格部品に替わったファイルも、その結び付けだけを外して開く', () => {
    const stale = scene('part-1');
    const components = stale.components.map((component): typeof component => component.id !== 'component-1' ? component
      : { ...component, source: { kind: 'standardPart', catalog: 'hexBolt', size: 'M8', options: {},
        catalogRevision: 'test-catalog', generatorRevision: 'test-generator' } });
    const result = read({ ...stale, components });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.contextReferences).toEqual([]);
    expect(result.document.components).toEqual(components);
    expect(result.detachedPlaneLinks).toHaveLength(1);
  });

  it.each<readonly [string, AssemblyDocument, readonly ContextReferenceLink[]]>([
    ['先の配置が無い', scene('part-9', { targetComponentId: 'component-9' }), []],
    ['元の配置が無い', scene('part-9', { sourceComponentId: 'component-9' }), []],
    ['元と先が同じ配置', scene('part-9', { sourceComponentId: 'component-1' }), []],
    ['同じ id が 2 つ', { ...scene('part-9'), contextReferences: [...linksOf(scene('part-9')), ...linksOf(scene('part-1'))] },
      linksOf(scene('part-1'))],
    ['残る参照が循環する', { ...scene('part-9'), contextReferences: [...linksOf(scene('part-9')),
      pointLink('link-2', 'component-1', 'component-2'), pointLink('link-3', 'component-2', 'component-1')] },
    [pointLink('link-2', 'component-1', 'component-2')]],
  ])('ほかの壊れ方が在る時も、壊れた結び付けだけを外して開く(%s)', (_case, document, kept) => {
    const result = read(document);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.document.contextReferences).toEqual(kept);
    expect(result.detachedPlaneLinks).toHaveLength(linksOf(document).length - kept.length);
  });
});
