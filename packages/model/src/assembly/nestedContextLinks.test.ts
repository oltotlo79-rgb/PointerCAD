/** 部分組立の中の部品を指す作図面の結び付け(組立の版 36)が、開く時と編集の後の確かめで残り、相手が無くなった時だけ名を付けて外れる。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import type { SubShapeRef } from '../geometry/subShapeRef.js';
import { appendSolid, createEmptyPartDocument, createPrimitiveFeature } from '../part/createPartDocument.js';
import type { PartDocument, ReferenceFeature } from '../part/types.js';
import { removeComponent } from './assemblyEdit.js';
import { contextLinksLostBy, openableContextLinks, pruneContextPlaneLinks, type ContextReferenceLink } from './contextReference.js';
import { createAssemblyDocument } from './createAssemblyDocument.js';
import { EMPTY_PART_LIBRARY, type PartLibrary } from './partLibrary.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource } from './types.js';

const ZERO = expressionValueFromNumber(0);
const FACE: SubShapeRef = { bodyFeatureId: 'box-1', index: 0,
  fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null },
  origin: { version: 1, shapeKind: 'face', identity: { kind: 'box-face', featureId: 'box-1', role: 'top' } } };

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: `名 ${id}`, source, placement: { position: [ZERO, ZERO, ZERO], rotation: [0, 0, 0, 1] },
    fixed: false, visible: true, suppressed: false };
}
const partOf = (partRef: string): ComponentSource => ({ kind: 'part', partRef });

/** 3 つの点で決まる作図面「合わせ面」を持つ板と、箱を持つ台。 */
function library(unit: AssemblyDocument): PartLibrary {
  const empty = createEmptyPartDocument();
  const references: readonly ReferenceFeature[] = [
    ...['p1', 'p2', 'p3'].map((id): ReferenceFeature => ({ id, name: id, visible: true, kind: 'referencePoint',
      definition: { kind: 'coordinate', at: { mode: 'absolute', x: ZERO, y: ZERO, z: ZERO } } })),
    { id: 'plane-1', name: '合わせ面', visible: true, kind: 'referencePlane', plane: { kind: 'threePoints',
      p1: { kind: 'point', pointId: 'p1' }, p2: { kind: 'point', pointId: 'p2' }, p3: { kind: 'point', pointId: 'p3' } } }];
  const plate: PartDocument = { ...empty, id: 'plate', references };
  const base: PartDocument = { ...appendSolid(empty, { ...createPrimitiveFeature(empty, 'box'), id: 'box-1' }), id: 'base' };
  return { ...EMPTY_PART_LIBRARY, parts: new Map([['part-1', plate], ['part-2', base]]), assemblies: new Map([['unit', unit]]) };
}

/** 部分組立の中の板 leaf の作図面を、根の台の面に結び付ける。 */
const LINK: ContextReferenceLink = { id: 'link-1', targetComponentId: 'unit-1', targetPath: ['leaf'], targetReferenceId: 'plane-1',
  sourceComponentId: 'base', source: FACE,
  plane: { targetPartRef: 'part-1', targetPartId: 'plate', sourcePartRef: 'part-2', sourcePartId: 'base', pointIds: ['p1', 'p2', 'p3'] } };
const UNIT: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [component('leaf', partOf('part-1'))] };
const ROOT: AssemblyDocument = { ...createAssemblyDocument('root'), contextReferences: [LINK],
  components: [component('unit-1', { kind: 'subAssembly', assemblyRef: 'unit' }), component('base', partOf('part-2'))] };

describe('部分組立の中の部品を指す作図面の結び付け', () => {
  it('開く時の確かめと編集の後の確かめで外れない', () => {
    expect(openableContextLinks(ROOT)).toEqual([LINK]);
    expect(pruneContextPlaneLinks(ROOT, library(UNIT))).toBe(ROOT);
    expect(contextLinksLostBy(ROOT, ROOT, library(UNIT))).toEqual([]);
  });

  it('元の部品か、部分組立の中の先の部品が無くなると外れ、無くなる前の名を返す', () => {
    expect(contextLinksLostBy(ROOT, removeComponent(ROOT, 'base'), library(UNIT)))
      .toEqual([{ componentName: '名 unit-1 / 名 leaf', referenceName: '合わせ面' }]);
    const emptied = pruneContextPlaneLinks(ROOT, library(createAssemblyDocument('unit')));
    expect(emptied.contextReferences).toEqual([]);
    expect(emptied.components).toBe(ROOT.components);
  });
});
