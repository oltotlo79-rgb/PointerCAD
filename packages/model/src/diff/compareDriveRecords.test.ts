import { describe, expect, it } from 'vitest';
import type { DriveRecord } from '../assembly/drive/driveRecord.js';
import type { AssemblyDocument } from '../assembly/types.js';
import { addComponent, createComponentFor } from '../assembly/assemblyEdit.js';
import { createAssemblyDocument } from '../assembly/createAssemblyDocument.js';
import { compareAssemblyDocuments, type AssemblyLibraryDigest } from './compareAssemblyDrawing.js';

const library: AssemblyLibraryDigest = { parts: new Map([['part-1', { name: '部品', hash: 'h1' }]]), assemblies: new Map(),
  attachmentsDigest: 'a1' };
const options = { relationship: 'versions' as const, beforeLibrary: library, afterLibrary: library };

function twoParts(): AssemblyDocument {
  let document = createAssemblyDocument('伝動');
  for (let index = 0; index < 2; index += 1) {
    document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'part-1' }));
  }
  return document;
}

describe('ベルト・チェーンの記録(Q-02)の文書の比べ', () => {
  const before = twoParts();
  const [first, second] = before.components;
  const record: DriveRecord = { id: 'drive-1', kind: 'rollerChain', members: [{ componentId: first.id }, { componentId: second.id }],
    designation: { profile: 'chain-a' }, selection: 100, componentIds: [] };

  it('記録の追加・長さの変更・削除を、組立の文書の欄 drives の変更として示す', () => {
    const added: AssemblyDocument = { ...before, drives: [record] };
    const longer: AssemblyDocument = { ...added, drives: [{ ...record, selection: 102 }] };
    for (const [left, right] of [[before, added], [added, longer], [longer, { ...added, drives: [] }]]) {
      const { changes } = compareAssemblyDocuments(left, right, options);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ group: 'assembly-document', status: 'changed' });
      expect(changes[0].differences.every((item) => item.path[0] === 'drives')).toBe(true);
    }
  });

  it('記録の欄が無い文書と空の記録の文書は、どちら向きにも同じとみなす', () => {
    const empty: AssemblyDocument = { ...before, drives: [] };
    expect(compareAssemblyDocuments(before, empty, options).changes).toEqual([]);
    expect(compareAssemblyDocuments(empty, before, options).changes).toEqual([]);
  });
});
