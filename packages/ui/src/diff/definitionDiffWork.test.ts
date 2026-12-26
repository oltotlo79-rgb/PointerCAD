import { describe, expect, it } from 'vitest';
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createDrawingDocument, createEmptyPartDocument,
  createPrimitiveFeature, embedDrawingSource, embedPart, emptyDrawingSourceLibrary, EMPTY_PART_LIBRARY, type AssemblyDocument,
} from '@pointercad/model';
import { expressionValueFromNumber } from '@pointercad/expression';
import { PCAD_TEMPLATE_KIND, writeDocumentBundle, writeDrawingBundle, writePcadFile } from '@pointercad/io';
import { uncomparedLinksMessage } from './definitionDiffFailureMessage.js';
import { executeDefinitionDiffWork } from './definitionDiffWork.js';
import { DEFINITION_DIFF_MAX_FILE_BYTES, isDefinitionDiffReply } from './definitionDiffProtocol.js';

describe('実ファイルを別々に読んだ比較結果を画面へ返す', () => {
  it('保存ファイル2個の差を求め、元の圧縮バイト列を更新しない', async () => {
    const empty = createEmptyPartDocument(), original = { ...empty, solids: [createPrimitiveFeature(empty, 'box')] };
    const before = writePcadFile(original), after = writePcadFile({ ...original, solids: [{ ...original.solids[0],
      shape: { kind: 'box', sizeX: expressionValueFromNumber(30), sizeY: expressionValueFromNumber(20), sizeZ: expressionValueFromNumber(20) } }] });
    const originals = [[...before], [...after]];
    const result = await executeDefinitionDiffWork({ kind: 'compare', before, after, relationship: 'versions' });
    expect(result.kind).toBe('compared');
    if (result.kind === 'compared') { expect(result.result.geometryCompared).toBe(false); expect(result.result.changes.some(change => change.group === 'solid')).toBe(true); }
    expect([[...before], [...after]]).toEqual(originals);
  });
  it('片側の破損、不正な関係、ひな形を完成した比較に読み替えない', async () => {
    const bytes = writePcadFile(createEmptyPartDocument());
    expect(await executeDefinitionDiffWork({ kind: 'compare', before: bytes, after: new Uint8Array([1]), relationship: 'versions' }))
      .toEqual({ kind: 'failed', failure: { code: 'documentRead', reason: 'notZip' } });
    for (const request of [{ kind: 'compare', before: bytes, after: bytes, relationship: 'guess' },
      { kind: 'inspect', bytes: 'not bytes' }]) {
      expect(await executeDefinitionDiffWork(request)).toEqual({ kind: 'failed', failure: { code: 'invalidRequest' } });
    }
    const template = writePcadFile(createEmptyPartDocument(), { kind: PCAD_TEMPLATE_KIND });
    expect(await executeDefinitionDiffWork({ kind: 'inspect', bytes: template }))
      .toEqual({ kind: 'failed', failure: { code: 'partRequired' } });
  });
});

describe('読む時に外した、アセンブリの中の参照(X-25)', () => {
  const importedAt = '2026-12-22T00:00:00.000Z';

  /** 元の部品が無い参照を 1 本持つ組立と、その参照だけが無い同じ組立。 */
  async function units() {
    const { partRef, library } = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), 'plate.pcad', '', { importedAt });
    const empty = createAssemblyDocument('unit');
    const plain = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef }));
    const broken: AssemblyDocument = { ...plain, contextReferences: [{ id: 'link-1', targetComponentId: 'component-1',
      targetReferenceId: 'point-1', sourceComponentId: 'component-9', source: { bodyFeatureId: 'box-1', index: 0,
        fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } }] };
    return { plain, broken, library };
  }

  it('組立の比べは差が無くても、比べていない参照の数を返し、外した物が無ければ返さない', async () => {
    const { plain, broken, library } = await units();
    const bytesOf = (document: AssemblyDocument) => writeDocumentBundle(createAssemblyDocumentBundle(document, library), { savedAt: importedAt });
    const before = await bytesOf(broken), after = await bytesOf(plain);
    const reply = await executeDefinitionDiffWork({ kind: 'compare', before, after, relationship: 'versions', documentKind: 'assembly' });
    if (reply.kind !== 'compared') throw new Error(JSON.stringify(reply));
    expect(reply.result.changes).toEqual([]);
    expect(reply.uncomparedLinks).toEqual({ before: 1, after: 0 });
    expect(isDefinitionDiffReply(reply)).toBe(true);
    expect(isDefinitionDiffReply({ ...reply, uncomparedLinks: { before: -1, after: 0 } })).toBe(false);
    expect(uncomparedLinksMessage({ before: 1, after: 0 })).toContain('(変更前 1 件・変更後 0 件)は、読む時に外したので比べていません。');
    const same = await executeDefinitionDiffWork({ kind: 'compare', before: after, after, relationship: 'versions', documentKind: 'assembly' });
    expect(same.kind).toBe('compared');
    expect('uncomparedLinks' in same).toBe(false);
  });

  it('図面の比べも、抱えた元の組立で外した数を返す', async () => {
    const { broken, library } = await units();
    const source = { sourceKind: 'assembly' as const, document: broken, library };
    const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source, 'unit.pcada', '', { importedAt });
    const bytes = await writeDrawingBundle(createDrawingDocument('図面', embedded.source), { source });
    const reply = await executeDefinitionDiffWork({ kind: 'compare', before: bytes, after: bytes, relationship: 'versions',
      documentKind: 'drawing' });
    expect(reply).toMatchObject({ kind: 'compared', uncomparedLinks: { before: 1, after: 1 } });
  });
});

describe('比較Workerの失敗返信', () => {
  it('既知の読込理由と追加診断を受理し、生の例外文を拒否する', () => {
    expect(isDefinitionDiffReply({ kind: 'failed',
      failure: { code: 'documentRead', reason: 'invalidField', diagnostic: 'partAttachmentDigestMismatch' } })).toBe(true);
    expect(isDefinitionDiffReply({ kind: 'failed',
      failure: { code: 'documentRead', reason: 'invalidField', diagnostic: 'drawingReadDetailScale' } })).toBe(true);
    expect(isDefinitionDiffReply({ kind: 'failed',
      failure: { code: 'documentRead', reason: 'invalidField' } })).toBe(true);
    for (const bad of [
      { kind: 'failed', message: 'raw' },
      { kind: 'failed', failure: { code: 'documentRead', reason: 'other' } },
      { kind: 'failed', failure: { code: 'documentRead', reason: 'invalidField', diagnostic: 'other' } },
      { kind: 'failed', failure: { code: 'internal', message: 'raw' } },
    ]) expect(isDefinitionDiffReply(bad)).toBe(false);
  });
});

describe('文書の種類の指定', () => {
  it('保存点から渡す比較入力でも、圧縮ファイルの上限を読込み前に報告する', async () => {
    const before = new Uint8Array(DEFINITION_DIFF_MAX_FILE_BYTES + 1);
    const after = new Uint8Array();
    expect(await executeDefinitionDiffWork({ kind: 'compare', before, after, relationship: 'versions', documentKind: 'assembly' }))
      .toEqual({ kind: 'failed', failure: { code: 'fileLimit' } });
  });
  it('不明な種類は失敗にし、種類の違うファイルを組立・図面として読まない', async () => {
    const bytes = writePcadFile(createEmptyPartDocument());
    for (const documentKind of ['sheet', 'assembly', 'drawing']) {
      expect((await executeDefinitionDiffWork({ kind: 'compare', before: bytes, after: bytes, relationship: 'versions', documentKind })).kind).toBe('failed');
    }
  });
});
