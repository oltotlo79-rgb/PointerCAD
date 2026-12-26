/** 先が部分組立の中の部品の作図面の結び付けを、読む時に外した時の名(組立の版 36)。外の部分組立だけでなく、中の部品の名で知らせる。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createEmptyPartDocument, embedPart, EMPTY_PART_LIBRARY,
  type AssemblyDocument, type PartDocument, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readDocumentBundle, writeDocumentBundle } from './pcadFile.js';

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const FACE: SubShapeRef = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };

/** 部分組立「台座」の中の部品「板」の作図面を、もう無い部品 component-9 の面に結び付けたままの組立を保存し、開いた時に外した物の名。 */
async function droppedNames(targetPath: readonly [string, ...string[]]) {
  const plate: PartDocument = { ...createEmptyPartDocument(), id: 'plate', references: [{ id: 'plane-1', kind: 'referencePlane',
    name: '合わせ面', visible: true, plane: { kind: 'workPlane', planeId: 'xy', offset: expressionValueFromNumber(5) } }] };
  const { library, partRef } = await embedPart(EMPTY_PART_LIBRARY, plate, 'plate.pcad', '', { importedAt: SAVED_AT });
  const empty = createAssemblyDocument('unit');
  const unit = addComponent(empty, { ...createComponentFor(empty, { kind: 'part', partRef }), id: 'leaf', name: '板' });
  const root = createAssemblyDocument('root');
  const document: AssemblyDocument = {
    ...addComponent(root, { ...createComponentFor(root, { kind: 'subAssembly', assemblyRef: 'unit' }), id: 'base', name: '台座' }),
    contextReferences: [{ id: 'link-1', targetComponentId: 'base', targetPath, targetReferenceId: 'plane-1', sourceComponentId: 'component-9', source: FACE,
      plane: { targetPartRef: partRef, targetPartId: 'plate', sourcePartRef: 'part-9', sourcePartId: 'gone', pointIds: ['p1', 'p2', 'p3'] } }] };
  const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(document, { ...library, assemblies: new Map([['unit', unit]]) }),
    { savedAt: SAVED_AT });
  const file = await readDocumentBundle(bytes, 'assembly');
  if (!file.ok) throw new Error('the file was not opened');
  return file.droppedPlaneLinks;
}

describe('部分組立の中の部品の結び付けを外して開いた知らせ', () => {
  it('外の部分組立と中の部品の名を並べて返す', async () => {
    expect(await droppedNames(['leaf'])).toEqual([{ componentName: '台座 / 板', planeName: '合わせ面', otherCause: true }]);
  });

  it('中の部品を引けない時は、外の部分組立の名だけを返す', async () => {
    expect(await droppedNames(['missing'])).toEqual([{ componentName: '台座', planeName: '合わせ面', otherCause: true }]);
  });
});
