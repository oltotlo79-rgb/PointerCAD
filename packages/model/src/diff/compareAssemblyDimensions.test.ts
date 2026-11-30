import { describe, expect, it } from 'vitest';
import type { AssemblyDimension, AssemblyDocument } from '../assembly/types.js';
import { addComponent, createComponentFor } from '../assembly/assemblyEdit.js';
import { createAssemblyDocument } from '../assembly/createAssemblyDocument.js';
import { compareAssemblyDocuments, type AssemblyLibraryDigest } from './compareAssemblyDrawing.js';

const library: AssemblyLibraryDigest = { parts: new Map([['part-1', { name: '部品', hash: 'h1' }]]), assemblies: new Map(),
  attachmentsDigest: 'a1' };
const options = { relationship: 'versions' as const, beforeLibrary: library, afterLibrary: library };

function twoParts(): AssemblyDocument {
  let document = createAssemblyDocument('寸法');
  for (let index = 0; index < 2; index += 1) {
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'part-1' }));
  }
  return document;
}

describe('3D の寸法記入(N-30)の文書の比べ', () => {
  const before = twoParts();
  const [first, second] = before.components;
  const dimension: AssemblyDimension = { id: 'dimension-1', name: '寸法1', kind: 'pointDistance',
    a: { kind: 'origin', componentId: first.id, element: 'origin' },
    b: { kind: 'origin', componentId: second.id, element: 'origin' }, leader: [0, 0, 20] };

  it('記入の追加・名前の変更・削除を、組立の文書の欄 assemblyDimensions の変更として示し、入力を変えない', () => {
    const added: AssemblyDocument = { ...before, assemblyDimensions: [dimension] };
    const renamed: AssemblyDocument = { ...added, assemblyDimensions: [{ ...dimension, name: '幅' }] };
    const original = JSON.stringify([before, added, renamed]);
    for (const [left, right] of [[before, added], [added, renamed], [renamed, { ...added, assemblyDimensions: [] }]]) {
      const { changes } = compareAssemblyDocuments(left, right, options);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ group: 'assembly-document', status: 'changed' });
      expect(changes[0].differences.length).toBeGreaterThan(0);
      expect(changes[0].differences.every((item) => item.path[0] === 'assemblyDimensions')).toBe(true);
    }
    expect(compareAssemblyDocuments(added, renamed, options).changes[0].differences)
      .toEqual([{ path: ['assemblyDimensions', '1', 'name'], kind: 'value', before: JSON.stringify('寸法1'), after: JSON.stringify('幅') }]);
    expect(JSON.stringify([before, added, renamed])).toBe(original);
  });

  it('記入の欄が無い文書と空の記入の文書は、どちら向きにも同じとみなす', () => {
    const empty: AssemblyDocument = { ...before, assemblyDimensions: [] };
    expect(compareAssemblyDocuments(before, empty, options).changes).toEqual([]);
    expect(compareAssemblyDocuments(empty, before, options).changes).toEqual([]);
  });
});
