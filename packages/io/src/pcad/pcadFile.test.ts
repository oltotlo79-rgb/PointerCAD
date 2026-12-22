import {
  createAssemblyDocument,
  createDrawingDocument,
  createPartDocumentBundle,
  createAssemblyDocumentBundle,
  importedShapeOf,
  partLibraryOfBundle,
  embedPart,
  EMPTY_PART_LIBRARY,
  resolvePart,
  createEmptyPartDocument,
  appendSolid,
  emptyAppearanceTable,
  PART_SCHEMA_VERSION,
  buildStandardPartFromSource,
  countHelixSplitMarks,
  createCatalogItemSource,
  helixSplitBodies,
  PRODUCT_CATALOG_REGISTRY,
  type AssemblyDocument,
  type DrawingSource,
  type PartDocument,
  type SubShapeRef,
} from '@pointercad/model';
import { expectWithinBudget } from '@pointercad/test-utils';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { IO_LIMITS } from '../limits.js';
import { parseDocument, serializeDocument } from './documentJson.js';
import {
  decodeImportedMeshBytes,
  emptyPcadAttachments,
  encodeImportedMeshBytes,
  isTemplateKind,
  PCAD_CANVAS_ENTRY_PREFIX,
  PCAD_CANVAS_ENTRY_SUFFIX,
  PCAD_DOCUMENT_ENTRY,
  PCAD_MESH_ENTRY_PREFIX,
  PCAD_MESH_ENTRY_SUFFIX,
  PCAD_PART_ATTACHMENTS_DIGEST_ENTRY,
  PCAD_PART_ENTRY_PREFIX,
  PCAD_PART_ENTRY_SUFFIX,
  PCAD_SHAPE_ENTRY_PREFIX,
  PCAD_SHAPE_ENTRY_SUFFIX,
  PCAD_SOURCE_ENTRY_PREFIX,
  PCAD_SOURCE_ENTRY_SUFFIX,
  PCAD_THUMBNAIL_ENTRY,
  readPcadaFile,
  readPcaddFile,
  readPcadFile,
  readPcadEntries,
  readDocumentBundle,
  writeDocumentBundle,
  writePcadaFile,
  writePcaddFile,
  writePcadFile,
  type ImportedMeshBytes,
  type PcadAttachments,
  type ReadPcadaFileResult,
  type ReadPcadFileError,
  type ReadPcadFileResult,
} from './pcadFile.js';
import { readArchive } from './readArchive.js';
import { isPcadWriteDiagnostic, pcadWriteDiagnosticOf } from './writeDiagnostic.js';
import {
  PCAD_APP_NAME,
  PCAD_DOCUMENT_KIND,
  PCAD_SCHEMA_VERSION,
  PCAD_TEMPLATE_KIND,
  type PcadPartFile,
  type PcadToolDefaults,
} from './schema.js';

/** 検査で保存時刻を固定する(時刻が違ってもバイト列が同じであることを確かめるため)。 */
const SAVED_AT = '2026-09-03T01:23:45.678Z';

describe('validated archive entries parser', () => {
  it('borrows public entries independently and transfers private archive mesh views once', () => {
    const bytes = writePcadFile(importedDocument(), { savedAt: SAVED_AT, attachments: importedAttachments() });
    const archive = readArchive(bytes, { shouldExtract: () => true });
    if (!archive.ok) throw new Error('archive');
    const source = archive.entries.get('meshes/mesh-1.bin');
    if (source === undefined) throw new Error('mesh input');
    const borrowed = expectOk(readPcadEntries(archive.entries)).attachments.meshes.get('mesh-1');
    const owned = expectOk(readPcadFile(bytes)).attachments.meshes.get('mesh-1');
    if (borrowed === undefined || owned === undefined) throw new Error('mesh');
    expect(borrowed.positions.buffer).not.toBe(source.buffer);
    expect(owned.positions.buffer).toBe(owned.normals.buffer);
    expect(owned.positions.buffer).toBe(owned.indices.buffer);
    const backing = owned.positions.buffer;
    if (!(backing instanceof ArrayBuffer)) throw new Error('expected transferable buffer');
    const transfer = [backing];
    const moved = structuredClone(owned, { transfer });
    expect(moved).toEqual(borrowed);
    const unaligned = new Uint8Array(source.byteLength + 1); unaligned.set(source, 1);
    expect(decodeImportedMeshBytes(unaligned.subarray(1))).toEqual(borrowed);
  });

  it('preserves all metadata, attachments and template kind without another ZIP read', () => {
    for (const kind of [PCAD_DOCUMENT_KIND, PCAD_TEMPLATE_KIND] as const) {
      const bytes = writePcadFile({ ...importedDocument(), canvases: canvasDocument().canvases }, {
        savedAt: SAVED_AT, kind, thumbnailPng: fakePng(),
        attachments: { ...importedAttachments(), canvases: new Map([['canvas-1', fakePng()]]) },
      });
      const archive = readArchive(bytes, { shouldExtract: () => true });
      if (!archive.ok) throw new Error('Expected valid bounded archive');
      const parsed = readPcadEntries(archive.entries);
      expect(parsed).toEqual(readPcadFile(bytes));
      expect(expectOk(parsed).kind).toBe(kind);
    }
  });

  it('retains malformed document, missing attachment and broken mesh rejection', () => {
    const cases: [Record<string, Uint8Array>, string][] = [
      [{ 'notes.txt': strToU8('missing') }, 'missingDocument'],
      [{ 'document.json': strToU8('{') }, 'invalidJson'],
      [{ 'document.json': strToU8(serializeDocument(canvasDocument(), { savedAt: SAVED_AT })) }, 'missingField'],
      [{ 'document.json': strToU8(envelopeText()), 'meshes/broken.bin': Uint8Array.of(1, 2, 3) }, 'invalidField'],
    ];
    for (const [entries, code] of cases) {
      const bytes = zipSync(entries), archive = readArchive(bytes, { shouldExtract: () => true });
      if (!archive.ok) throw new Error('Expected valid ZIP with invalid PCAD content');
      const parsed = readPcadEntries(archive.entries);
      expect(parsed).toEqual(readPcadFile(bytes));
      expect(parsed).toMatchObject({ ok: false, error: { code } });
    }
  });
});

describe('文書の束とZIPの変換', () => {
  it('旧pcadの原本にSHA-256を補い、再解決時に原本を読み直さない', () => {
    const file = writePcadFile(importedDocument(), { savedAt: SAVED_AT, attachments: importedAttachments() });
    const result = expectOk(readPcadFile(file));
    const bytes = result.attachments.shapes.get('shape-1');
    if (bytes === undefined) throw new Error('原本が必要');
    const prepared = importedShapeOf(bytes);
    expect(result.attachments.shapeDigests?.get('shape-1')).toBe(prepared.shapeDigest);
    expect(prepared.shapeDigest).toMatch(/^[0-9a-f]{64}$/);
    let reads = 0;
    const length = bytes.byteLength;
    Object.defineProperty(bytes, 'byteLength', { get: () => { reads += 1; return length; } });
    const keys = Array.from({ length: 25 }, () =>
      resolvePart(result.document, { importedShapes: result.attachments.shapes }).steps[0].key,
    );
    expect(new Set(keys).size).toBe(1);
    expect(reads).toBe(0);
  });

  it('部品の束は原本3種類を保ち、既存writePcadFileと同じZIPになる', async () => {
    const bundle = createPartDocumentBundle(importedDocument(), importedAttachments());
    const bytes = await writeDocumentBundle(bundle, { savedAt: SAVED_AT });
    expect(bytes).toEqual(writePcadFile(bundle.document, { savedAt: SAVED_AT, attachments: bundle.attachments }));
    const read = await readDocumentBundle(bytes, 'part');
    expect(read.ok).toBe(true);
    if (!read.ok) throw new Error(read.error.message);
    expect(read.bundle.document).toEqual(bundle.document);
    expect(read.bundle.attachments.shapes).toEqual(bundle.attachments.shapes);
    expect(read.bundle.attachments.meshes).toEqual(bundle.attachments.meshes);
    expect(read.bundle.attachments.canvases).toEqual(bundle.attachments.canvases);
    expect(await writeDocumentBundle(read.bundle, { savedAt: SAVED_AT })).toEqual(bytes);
  });

  it('2部品の同じshapeRefと異なる原本を束の往復後も区別し、現行封筒とparts/*.jsonを保つ', async () => {
    const first = await embedPart(EMPTY_PART_LIBRARY, importedDocument(), 'a.pcad', './a.pcad', {
      importedAt: SAVED_AT, attachments: importedAttachments(),
    });
    const secondAttachments = { ...importedAttachments(), shapes: new Map([['shape-1', fakeBrep(99)]]) };
    const second = await embedPart(first.library, importedDocument(), 'b.pcad', './b.pcad', {
      importedAt: SAVED_AT, attachments: secondAttachments,
    });
    const bundle = createAssemblyDocumentBundle(createAssemblyDocument('組立1'), second.library);
    const bytes = await writeDocumentBundle(bundle, { savedAt: SAVED_AT });
    const oldApiBytes = await writePcadaFile(bundle.document, {
      savedAt: SAVED_AT, partFiles: second.library.partFiles,
      parts: second.library.parts, partAttachments: second.library.attachments,
    });
    expect(bytes).toEqual(oldApiBytes);
    const entries = unzipSync(bytes);
    expect(strFromU8(entries['document.json'])).toContain(`"schema": ${String(PCAD_SCHEMA_VERSION)}`);
    expect(strFromU8(entries[`parts/${first.partRef}.json`]))
      .toBe(serializeDocument(importedDocument(), { savedAt: SAVED_AT }));
    const read = await readDocumentBundle(bytes, 'assembly');
    expect(read.ok).toBe(true);
    if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('アセンブリの束が必要');
    const library = partLibraryOfBundle(read.bundle);
    expect(library.partFiles).toEqual(second.library.partFiles);
    expect(library.parts).toEqual(second.library.parts);
    const keys = [...read.bundle.embeddedDocuments.values()].map((part) =>
      resolvePart(part.document, { importedShapes: part.attachments.shapes }).steps[0].key,
    );
    expect(new Set(keys).size).toBe(2);
    expect(await writeDocumentBundle(read.bundle, { savedAt: SAVED_AT })).toEqual(bytes);
  });

  it.each(['part', 'assembly'] as const)('%sの未来版は束への変換でも同じ理由で拒否する', async (kind) => {
    const bundle = kind === 'part' ? createPartDocumentBundle(createEmptyPartDocument())
      : createAssemblyDocumentBundle(createAssemblyDocument('組立1'));
    const entries = unzipSync(await writeDocumentBundle(bundle, { savedAt: SAVED_AT }));
    entries['document.json'] = strToU8(strFromU8(entries['document.json'])
      .replace(`"schema": ${String(PCAD_SCHEMA_VERSION)}`, '"schema": 999'));
    const bytes = zipSync(entries);
    const expected = kind === 'part' ? readPcadFile(bytes) : await readPcadaFile(bytes);
    expect(expected.ok).toBe(false);
    expect(await readDocumentBundle(bytes, kind)).toEqual(expected);
  });

  it('部品に属さないアセンブリの原本を黙って保存から落とさない', async () => {
    const bundle = {
      ...createAssemblyDocumentBundle(createAssemblyDocument('組立1')),
      attachments: importedAttachments(),
    };
    await expect(writeDocumentBundle(bundle)).rejects.toThrow('embedded part');
  });
});

describe('図面の .pcadd', () => {
  const drawingSource: DrawingSource = {
    sourceRef: 'source-1',
    sourceKind: 'part',
    fileName: 'part.pcad',
    path: './part.pcad',
    contentHash: 'hash-1',
    importedAt: SAVED_AT,
  };

  it('document・thumbnail・sourceの3種類を入れる', () => {
    const bytes = writePcaddFile(createDrawingDocument('部品図', drawingSource), {
      source: { sourceKind: 'part', document: createEmptyPartDocument() },
      savedAt: SAVED_AT,
      thumbnailPng: new Uint8Array([137, 80, 78, 71]),
    });
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual([
      PCAD_DOCUMENT_ENTRY,
      `${PCAD_SOURCE_ENTRY_PREFIX}${drawingSource.sourceRef}${PCAD_SOURCE_ENTRY_SUFFIX}`,
      PCAD_THUMBNAIL_ENTRY,
    ].sort());
  });

  it('同じ入力と保存時刻から同じバイト列を作る', () => {
    const document = createDrawingDocument('部品図', drawingSource);
    const options = {
      source: { sourceKind: 'part' as const, document: createEmptyPartDocument() },
      savedAt: SAVED_AT,
    };
    expect(writePcaddFile(document, options)).toEqual(writePcaddFile(document, options));
  });

  it('図面と抱き込んだ部品を往復する', () => {
    const document = createDrawingDocument('部品図', drawingSource);
    const sourceDocument = createEmptyPartDocument();
    const result = readPcaddFile(writePcaddFile(document, {
      source: { sourceKind: 'part', document: sourceDocument }, savedAt: SAVED_AT,
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document).toEqual(document);
    expect(result.source).toEqual({ sourceKind: 'part', document: sourceDocument });
    expect(result.savedAt).toBe(SAVED_AT);
  });

  it('図面と抱き込んだアセンブリを往復する', () => {
    const assemblySource = { ...drawingSource, sourceKind: 'assembly' as const };
    const document = createDrawingDocument('組図', assemblySource);
    const sourceDocument = createAssemblyDocument('組立1');
    const result = readPcaddFile(writePcaddFile(document, {
      source: { sourceKind: 'assembly', document: sourceDocument }, savedAt: SAVED_AT,
    }));
    expect(result.ok && result.source.sourceKind).toBe('assembly');
    if (!result.ok) return;
    expect(result.source.document).toEqual(sourceDocument);
  });

  it('展開図の元が合わない図面は、文の表の鍵を運ぶ例外で保存を断る', () => {
    const document = createEmptyPartDocument();
    const reference = { partId: document.id, sourceFeatureId: 'missing', fixedPanelId: 'panel-1', seamConnectionIds: [] };
    for (const [flatSheet, key] of [
      [{ ...reference, partId: 'other' }, 'sheetMetal.flatReferencePart'],
      [reference, 'sheetMetal.flatReferenceFeature'],
    ] as const) {
      let caught: unknown;
      try {
        writePcaddFile(createDrawingDocument('展開図', { ...drawingSource, flatSheet }), {
          source: { sourceKind: 'part', document, flatSheet }, savedAt: SAVED_AT,
        });
      } catch (error) { caught = error; }
      const diagnostic = pcadWriteDiagnosticOf(caught);
      expect(diagnostic).toEqual({ code: 'flatReference', key });
      expect(isPcadWriteDiagnostic(structuredClone(diagnostic))).toBe(true);
    }
    for (const value of [{ code: 'flatReference' }, { code: 'flatReference', key: 'sheetMetal.other' },
      { code: 'flatReference', key: 'sheetMetal.flatReferencePart', extra: 1 }]) {
      expect(isPcadWriteDiagnostic(value)).toBe(false);
    }
  });

  it('参照元エントリが無ければ場所を添えて断る', () => {
    const bytes = writePcaddFile(createDrawingDocument('部品図', drawingSource), {
      source: { sourceKind: 'part', document: createEmptyPartDocument() }, savedAt: SAVED_AT,
    });
    const entries = unzipSync(bytes);
    const withoutSource = Object.fromEntries(
      Object.entries(entries).filter(([name]) => !name.startsWith(PCAD_SOURCE_ENTRY_PREFIX)),
    );
    const result = readPcaddFile(zipSync(withoutSource));
    expect(result).toMatchObject({ ok: false, error: { code: 'missingField' } });
    if (result.ok) return;
    expect(result.error.message).toContain('source/source-1.json');
  });

  it('抱き込んだ文書が壊れていても例外を投げない', () => {
    const bytes = writePcaddFile(createDrawingDocument('部品図', drawingSource), {
      source: { sourceKind: 'part', document: createEmptyPartDocument() }, savedAt: SAVED_AT,
    });
    const entries = unzipSync(bytes);
    const broken = {
      ...entries,
      [`${PCAD_SOURCE_ENTRY_PREFIX}${drawingSource.sourceRef}${PCAD_SOURCE_ENTRY_SUFFIX}`]: strToU8('{'),
    };
    expect(readPcaddFile(zipSync(broken))).toMatchObject({
      ok: false, error: { code: 'invalidField' },
    });
  });

  it('ZIPでなければnotZip、documentが無ければmissingDocument', () => {
    expect(readPcaddFile(strToU8('zipではない'))).toMatchObject({
      ok: false, error: { code: 'notZip' },
    });
    expect(readPcaddFile(zipSync({ 'memo.txt': strToU8('x') }))).toMatchObject({
      ok: false, error: { code: 'missingDocument' },
    });
  });

  it('部品ファイルを図面として読めば種別で断る', () => {
    expect(readPcaddFile(writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT })))
      .toEqual({
        ok: false,
        error: { code: 'unsupportedKind', message: 'wrongDrawingKind', reason: 'wrongDrawingKind', parameters: {} },
      });
  });
});

/** 計画書 §2.8 の例(40×30 の面を 10mm 押し出した箱)に相当する部品文書。 */
function exampleDocument(): PartDocument {
  return {
    ...createEmptyPartDocument(),
    id: 'part-1',
    name: '部品1',
    schemaVersion: PART_SCHEMA_VERSION,
    sketches: [
      {
        id: 'sketch-1',
        name: 'スケッチ1',
        features: [
          {
            id: 'line-1',
            kind: 'line',
            name: '線分1',
            planeId: 'xy',
            from: {
              mode: 'absolute',
              x: { source: '0', value: 0, display: '0' },
              y: { source: '0', value: 0, display: '0' },
              z: { source: '0', value: 0, display: '0' },
            },
            to: {
              mode: 'relative',
              base: { kind: 'previous' },
              dx: { source: '40', value: 40, display: '40' },
              dy: { source: '0', value: 0, display: '0' },
              dz: { source: '0', value: 0, display: '0' },
            },
            construction: false,
          },
          {
            id: 'face-1',
            kind: 'face',
            name: '面1',
            planeId: 'xy',
            boundary: [{ featureId: 'line-1' }],
            color: '#7aa2f7',
          },
        ],
      },
    ],
    activeSketchId: 'sketch-1',
    references: [],
    solids: [
      {
        id: 'extrude-1',
        kind: 'extrude',
        name: '押し出し1',
        suppressed: false,
        profile: { sketchId: 'sketch-1', faceFeatureId: 'face-1' },
        distance: { source: '5*2', value: 10, display: '10' },
        reversed: false,
        symmetric: false,
      },
    ],
    // パラメータ表(FR-207、P4b タスク2)。中身の読み書きは版5(タスク21)から。
    parameters: [],
    // 外観の割り当て(FR-1106〜1110、P5 タスク5)。この例は割り当てを持たない。
    appearance: emptyAppearanceTable(),
    // 選択セット(FR-112)と下絵(FR-332)(P6 タスク37・38)。この例はどちらも持たない
    // (下絵を持つ例は「下絵の画像の添付」の検査が別に作る)。
    selectionSets: [],
    canvases: [],
  };
}

/**
 * 下絵を 1 枚だけ持つ部品文書(FR-332、P6 タスク38)。`imageId` が ZIP の
 * `canvases/canvas-1.png` を指す。
 */
function canvasDocument(): PartDocument {
  return {
    ...createEmptyPartDocument(),
    canvases: [
      {
        id: 'canvas-1',
        name: '下絵1',
        plane: 'xy',
        imageId: 'canvas-1',
        width: { source: '400', value: 400, display: '400' },
        height: { source: '300', value: 300, display: '300' },
        origin: {
          mode: 'absolute',
          x: { source: '0', value: 0, display: '0' },
          y: { source: '0', value: 0, display: '0' },
          z: { source: '0', value: 0, display: '0' },
        },
        rotation: { source: '0', value: 0, display: '0' },
        opacity: { source: '0.5', value: 0.5, display: '0.5' },
        visible: true,
      },
    ],
  };
}

/** PNG の署名で始まる、それらしいバイト列(画像として正しい必要はない)。 */
function fakePng(): Uint8Array {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const body: number[] = [];
  for (let index = 0; index < 64; index += 1) {
    body.push((index * 7) % 256);
  }
  return new Uint8Array([...signature, ...body]);
}

/** 他のアプリが作った .pcad を模した ZIP。圧縮の強さを変えられる。 */
function makeZip(entries: Record<string, Uint8Array>, level: 0 | 1 | 9): Uint8Array {
  const withLevel: Zippable = {};
  for (const [name, content] of Object.entries(entries)) {
    withLevel[name] = [content, { level }];
  }
  return zipSync(withLevel);
}

/** 封筒の欄を自由に差し替えた document.json の文字列。 */
function envelopeText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: PCAD_SCHEMA_VERSION,
    kind: PCAD_DOCUMENT_KIND,
    app: PCAD_APP_NAME,
    savedAt: SAVED_AT,
    document: createEmptyPartDocument(),
    ...overrides,
  });
}

type ReadPcadFileSuccess = Extract<ReadPcadFileResult, { readonly ok: true }>;

function expectOk(result: ReadPcadFileResult): ReadPcadFileSuccess {
  if (!result.ok) {
    throw new Error(`読み込みに失敗しました: ${result.error.code} / ${result.error.message}`);
  }
  return result;
}

function expectError(result: ReadPcadFileResult): ReadPcadFileError {
  if (result.ok) {
    throw new Error('断るはずの入力を読み込んでしまいました');
  }
  return result.error;
}

describe('.pcad の書き出し(writePcadFile)', () => {
  it('ZIP の署名 PK で始まる', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT });
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it('入っているのは document.json だけ(サムネイルを渡さないとき)', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT });
    expect(Object.keys(unzipSync(bytes))).toEqual([PCAD_DOCUMENT_ENTRY]);
  });

  it('サムネイルを渡すと document.json と thumbnail.png の 2 つが入る(要件§8)', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      thumbnailPng: fakePng(),
    });
    expect(Object.keys(unzipSync(bytes))).toEqual([PCAD_DOCUMENT_ENTRY, PCAD_THUMBNAIL_ENTRY]);
  });

  it('中の document.json は serializeDocument の文字列そのもの', () => {
    const document = exampleDocument();
    const bytes = writePcadFile(document, { savedAt: SAVED_AT });
    const entry = unzipSync(bytes)[PCAD_DOCUMENT_ENTRY];
    expect([...entry]).toEqual([...strToU8(serializeDocument(document, { savedAt: SAVED_AT }))]);
  });

  it('document.json は圧縮して入れる(元の文字列より短くなる)', () => {
    const document = exampleDocument();
    const text = strToU8(serializeDocument(document, { savedAt: SAVED_AT }));
    expect(writePcadFile(document, { savedAt: SAVED_AT }).length).toBeLessThan(text.length);
  });

  it('同じ入力からは同じバイト列ができる(決定的)', () => {
    const first = writePcadFile(exampleDocument(), { savedAt: SAVED_AT });
    const second = writePcadFile(exampleDocument(), { savedAt: SAVED_AT });
    expect(second).toEqual(first);
  });

  it('サムネイルつきでも同じ入力からは同じバイト列ができる', () => {
    const first = writePcadFile(exampleDocument(), { savedAt: SAVED_AT, thumbnailPng: fakePng() });
    const second = writePcadFile(exampleDocument(), { savedAt: SAVED_AT, thumbnailPng: fakePng() });
    expect(second).toEqual(first);
  });

  it('書き出した時刻が違ってもバイト列は変わらない(ZIP の日時は固定値)', () => {
    const document = exampleDocument();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-09-03T00:00:00.000Z'));
      const first = writePcadFile(document, { savedAt: SAVED_AT });
      vi.setSystemTime(new Date('2027-04-01T12:34:56.000Z'));
      const second = writePcadFile(document, { savedAt: SAVED_AT });
      expect(second).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it('保存時刻を渡さなければ今の時刻が document.json に入る', () => {
    const before = Date.now();
    const bytes = writePcadFile(createEmptyPartDocument());
    const after = Date.now();
    const at = Date.parse(expectOk(readPcadFile(bytes)).savedAt);
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(after);
  });

  it('空の部品文書の .pcad は数百バイトに収まる', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT });
    // 実測 373 バイト(document.json の文字列は 441 バイト。2026-09-05、P5 タスク5で
    // appearance の欄が増えた後の値。P4b までの実測 337/350 バイトより増えたのは、この
    // 欄の分だけであり、上限には十分収まる)。
    expect(bytes.length).toBeGreaterThan(100);
    expect(bytes.length).toBeLessThan(1000);
  });

  it('計画書 §2.8 の例の .pcad は 4KB 未満に収まる', () => {
    // 実測 728 バイト(document.json の文字列は 2280 バイト。2026-09-05、appearance の
    // 欄が増えた後の値。P4b までの実測 683/2154 バイトより増えたのはこの欄の分だけ)。
    expect(writePcadFile(exampleDocument(), { savedAt: SAVED_AT }).length).toBeLessThan(4096);
  });
});

describe('.pcad の往復(writePcadFile → readPcadFile)', () => {
  it('サムネイルなしで往復し、文書と保存時刻が一致する', () => {
    const document = exampleDocument();
    const result = expectOk(readPcadFile(writePcadFile(document, { savedAt: SAVED_AT })));
    expect(result.document).toEqual(document);
    expect(result.savedAt).toBe(SAVED_AT);
    expect(result.thumbnailPng).toBeUndefined();
  });

  it('サムネイルつきで往復し、PNG のバイト列がそのまま戻る', () => {
    const png = fakePng();
    const bytes = writePcadFile(exampleDocument(), { savedAt: SAVED_AT, thumbnailPng: png });
    const result = expectOk(readPcadFile(bytes));
    expect(result.thumbnailPng).toEqual(png);
  });

  it('空の部品文書も往復で一致する', () => {
    const document = createEmptyPartDocument();
    expect(expectOk(readPcadFile(writePcadFile(document, { savedAt: SAVED_AT }))).document).toEqual(
      document,
    );
  });

  it('往復した文書をもう一度書き出すと同じバイト列になる', () => {
    const bytes = writePcadFile(exampleDocument(), { savedAt: SAVED_AT });
    const again = writePcadFile(expectOk(readPcadFile(bytes)).document, { savedAt: SAVED_AT });
    expect(again).toEqual(bytes);
  });
});

describe('他のアプリが作った ZIP の読み込み', () => {
  it('無圧縮(level 0)で作られた .pcad も読める', () => {
    const zip = makeZip({ [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()) }, 0);
    expect(expectOk(readPcadFile(zip)).document).toEqual(createEmptyPartDocument());
  });

  it('強く圧縮(level 9)された .pcad も読める', () => {
    const zip = makeZip({ [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()) }, 9);
    expect(expectOk(readPcadFile(zip)).document).toEqual(createEmptyPartDocument());
  });

  it('圧縮された .pcad でもサムネイルを取り出せる', () => {
    const png = fakePng();
    const zip = makeZip(
      { [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()), [PCAD_THUMBNAIL_ENTRY]: png },
      9,
    );
    expect(expectOk(readPcadFile(zip)).thumbnailPng).toEqual(png);
  });

  it('知らないエントリが入っていても読める(document.json だけを見る)', () => {
    const zip = makeZip(
      { 'notes.txt': strToU8('メモ'), [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()) },
      1,
    );
    expect(expectOk(readPcadFile(zip)).savedAt).toBe(SAVED_AT);
  });
});

describe(
  '版3 → 版4の移行(construction 無し・pointArray がフラット形式、SCHEMA_MIGRATIONS[3]、' +
    'P4 タスク31・§0.a-0.24。元は統括の差し戻し 2026-09-04、要件§8・P3完了条件9)',
  () => {
    it('construction の無い線分・layout の無い点列を含む版3の .pcad も読める', () => {
      const legacyDocument = {
        id: 'part-1',
        name: '部品1',
        // 封筒(schema)と文書自身の版をそろえた、genuine な版3の文書(references も無い)。
        schemaVersion: 3,
        sketches: [
          {
            id: 'sketch-1',
            name: 'スケッチ1',
            features: [
              {
                id: 'line-1',
                kind: 'line',
                name: '線分1',
                planeId: 'xy',
                from: {
                  mode: 'absolute',
                  x: { source: '0', value: 0, display: '0' },
                  y: { source: '0', value: 0, display: '0' },
                  z: { source: '0', value: 0, display: '0' },
                },
                to: {
                  mode: 'absolute',
                  x: { source: '10', value: 10, display: '10' },
                  y: { source: '0', value: 0, display: '0' },
                  z: { source: '0', value: 0, display: '0' },
                },
                // construction は無い(版3以前)。
              },
              {
                id: 'pointArray-1',
                kind: 'pointArray',
                name: '点列1',
                planeId: 'xy',
                // layout を挟まない、版3以前のフラットな形式。
                base: {
                  mode: 'absolute',
                  x: { source: '0', value: 0, display: '0' },
                  y: { source: '0', value: 0, display: '0' },
                  z: { source: '0', value: 0, display: '0' },
                },
                azimuth: { source: '0', value: 0, display: '0' },
                spacing: { source: '10', value: 10, display: '10' },
                count: { source: '3', value: 3, display: '3' },
              },
            ],
          },
        ],
        activeSketchId: 'sketch-1',
        solids: [],
      };
      const zip = makeZip(
        { [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText({ schema: 3, document: legacyDocument })) },
        1,
      );
      const result = expectOk(readPcadFile(zip));
      const line = result.document.sketches[0].features[0];
      if (line.kind !== 'line') {
        throw new Error('線分のはず');
      }
      expect(line.construction).toBe(false);
      const array = result.document.sketches[0].features[1];
      if (array.kind !== 'pointArray') {
        throw new Error('点列のはず');
      }
      expect(array.layout.kind).toBe('linear');
      // 移行の結果、文書自身も現在の版になっている。
      expect(result.document.schemaVersion).toBe(PCAD_SCHEMA_VERSION);
      expect(result.document.references).toEqual([]);
    });
  },
);

describe('.pcad の断り方(FR-504、NFR-UX-5)', () => {
  it('空のバイト列は例外にせず理由を返す', () => {
    const error = expectError(readPcadFile(new Uint8Array(0)));
    expect(error.code).toBe('notZip');
    expect(error.reason).toBe('archiveUnreadable');
  });

  it('ZIP でないバイト列も例外にせず理由を返す', () => {
    const error = expectError(readPcadFile(strToU8('これはただの文章です')));
    expect(error.code).toBe('notZip');
    expect(error.reason).toBe('archiveUnreadable');
  });

  it('先頭だけ PK の壊れたバイト列も理由を返す', () => {
    const error = expectError(readPcadFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])));
    expect(error.code).toBe('notZip');
  });

  it('document.json が入っていない ZIP は、その旨を添えて断る', () => {
    const zip = makeZip({ [PCAD_THUMBNAIL_ENTRY]: fakePng() }, 0);
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('missingDocument');
    expect(error.reason).toBe('documentEntryMissing');
  });

  it('中身が JSON として読めなければ、そのままの理由を返す(タスク14 の文言)', () => {
    const zip = makeZip({ [PCAD_DOCUMENT_ENTRY]: strToU8('{') }, 0);
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('invalidJson');
    expect(error.reason).toBe('malformedPartJson');
  });

  it('版 1 のファイルは「対応していない古い版です」と断る', () => {
    const zip = makeZip({ [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText({ schema: 1 })) }, 0);
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('unsupportedOldVersion');
    expect(error.reason).toBe('partVersionTooOld');
  });

  it('種別が assembly のファイルは、その種別を添えてまだ対応していないと断る', () => {
    const zip = makeZip({ [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText({ kind: 'assembly' })) }, 0);
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('unsupportedKind');
    expect(error.message).toContain('assembly');
    expect(error.reason).toBe('wrongPartKind');
  });

  it('文書の欄が壊れていれば、その場所を添えて断る', () => {
    const zip = makeZip(
      { [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText({ document: { id: 'part-1' } })) },
      0,
    );
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('missingField');
    expect(error.message).toContain('document.name');
  });
});

// ---------------------------------------------------------------------------
// 添付(P6 タスク21、§0.a-0.9・0.24・0.45・0.55)
// ---------------------------------------------------------------------------

/** OCCT の `BinTools` が書いたバイト列を模したもの(中身は解釈しないので何でもよい)。 */
function fakeBrep(seed: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(256);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = (index * seed) % 256;
  }
  return bytes;
}

/** 三角形 `count` 枚の、それらしい中身の三角形(頂点は三角形ごとに 3 つ持つ)。 */
function makeMesh(count: number): ImportedMeshBytes {
  const positions = new Float32Array(count * 9);
  const normals = new Float32Array(count * 9);
  const indices = new Uint32Array(count * 3);
  for (let triangle = 0; triangle < count; triangle += 1) {
    for (let corner = 0; corner < 3; corner += 1) {
      const at = triangle * 9 + corner * 3;
      positions[at] = triangle * 0.5 + corner;
      positions[at + 1] = corner * 1.25;
      positions[at + 2] = triangle * 0.125;
      normals[at] = 0;
      normals[at + 1] = 0;
      normals[at + 2] = 1;
      indices[triangle * 3 + corner] = triangle * 3 + corner;
    }
  }
  return { positions, normals, indices };
}

/** 読み込んだ形 1 つと読み込んだ三角形 1 つを履歴に持つ部品文書。 */
function importedDocument(): PartDocument {
  return {
    ...createEmptyPartDocument(),
    solids: [
      {
        id: 'importedSolid-1',
        kind: 'importedSolid',
        name: '読み込んだ形1',
        suppressed: false,
        shapeRef: 'shape-1',
        source: {
          format: 'step',
          fileName: 'bracket.step',
          unit: 'inch',
          byteLength: 4494,
          importedAt: '2026-09-06T00:00:00.000Z',
        },
        bodyKind: 'solid',
      },
      {
        id: 'importedMesh-1',
        kind: 'importedMesh',
        name: '読み込んだ三角形の形1',
        suppressed: false,
        meshRef: 'mesh-1',
        source: { format: 'stl', fileName: 'cover.stl', unit: 'mm', byteLength: 684 },
        triangleCount: 12,
        volume: 8000,
      },
    ],
  };
}

/** 上の文書がそろえておくべき添付。 */
function importedAttachments(): PcadAttachments {
  return {
    shapes: new Map([['shape-1', fakeBrep(7)]]),
    meshes: new Map([['mesh-1', makeMesh(12)]]),
    canvases: new Map(),
  };
}

describe('meshes/<id>.bin の並び(PCM1、§2.8)', () => {
  it('頭は PCM1 + 頂点の数 + 三角形の数 の 12 バイトで、全体の長さは 12 + 24n + 12m', () => {
    const mesh = makeMesh(12);
    const bytes = encodeImportedMeshBytes(mesh);
    if (bytes === null) {
      throw new Error('書けるはず');
    }
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x43, 0x4d, 0x31]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(4, true)).toBe(36);
    expect(view.getUint32(8, true)).toBe(12);
    expect(bytes.length).toBe(12 + 36 * 24 + 12 * 12);
  });

  it('位置 → 法線 → 添字の順に並ぶ(§2.8 の並び)', () => {
    const mesh = makeMesh(2);
    const bytes = encodeImportedMeshBytes(mesh);
    if (bytes === null) {
      throw new Error('書けるはず');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // 位置の先頭は positions[0]、法線の先頭は 12 + 6 頂点 × 3 × 4 バイトの位置。
    expect(view.getFloat32(12, true)).toBe(mesh.positions[0]);
    expect(view.getFloat32(12 + 6 * 3 * 4, true)).toBe(mesh.normals[0]);
    expect(view.getUint32(12 + 6 * 3 * 4 * 2, true)).toBe(mesh.indices[0]);
  });

  it('往復して 3 本の配列がそのまま戻る', () => {
    const mesh = makeMesh(37);
    const bytes = encodeImportedMeshBytes(mesh);
    if (bytes === null) {
      throw new Error('書けるはず');
    }
    expect(decodeImportedMeshBytes(bytes)).toEqual(mesh);
  });

  it('マジックが違う・長さが合わない・短すぎるバイト列は null(例外を投げない)', () => {
    const bytes = encodeImportedMeshBytes(makeMesh(3));
    if (bytes === null) {
      throw new Error('書けるはず');
    }
    const wrongMagic = new Uint8Array(bytes);
    wrongMagic[0] = 0x51;
    expect(decodeImportedMeshBytes(wrongMagic)).toBeNull();
    expect(decodeImportedMeshBytes(bytes.slice(0, bytes.length - 4))).toBeNull();
    expect(decodeImportedMeshBytes(new Uint8Array(8))).toBeNull();
    expect(decodeImportedMeshBytes(new Uint8Array(0))).toBeNull();
  });

  it('位置と法線の長さがそろっていない三角形は書けない(null)', () => {
    const mesh = makeMesh(2);
    expect(
      encodeImportedMeshBytes({ ...mesh, normals: new Float32Array(mesh.normals.length - 3) }),
    ).toBeNull();
    expect(
      encodeImportedMeshBytes({
        positions: new Float32Array(4),
        normals: new Float32Array(4),
        indices: new Uint32Array(3),
      }),
    ).toBeNull();
  });
});

describe('.pcad の添付(§0.a-0.55)', () => {
  it('添付を渡さなければエントリは増えない(版 6 までの .pcad と同じ形)', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT });
    expect(Object.keys(unzipSync(bytes))).toEqual([PCAD_DOCUMENT_ENTRY]);
  });

  it('添付は shapes/<ref>.brep・meshes/<ref>.bin・canvases/<id>.png に入る', () => {
    const bytes = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: {
        ...importedAttachments(),
        canvases: new Map([['canvas-1', fakePng()]]),
      },
    });
    expect(Object.keys(unzipSync(bytes))).toEqual([
      PCAD_DOCUMENT_ENTRY,
      `${PCAD_SHAPE_ENTRY_PREFIX}shape-1${PCAD_SHAPE_ENTRY_SUFFIX}`,
      `${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`,
      `${PCAD_CANVAS_ENTRY_PREFIX}canvas-1${PCAD_CANVAS_ENTRY_SUFFIX}`,
    ]);
  });

  it('添付のある .pcad を往復すると、文書も 3 種の添付もそのまま戻る', () => {
    const document = importedDocument();
    const attachments = importedAttachments();
    const png = fakePng();
    const bytes = writePcadFile(document, {
      savedAt: SAVED_AT,
      attachments: { ...attachments, canvases: new Map([['canvas-1', png]]) },
    });
    const result = expectOk(readPcadFile(bytes));
    expect(result.document).toEqual(document);
    expect(result.attachments.shapes.get('shape-1')).toEqual(attachments.shapes.get('shape-1'));
    expect(result.attachments.meshes.get('mesh-1')).toEqual(attachments.meshes.get('mesh-1'));
    expect(result.attachments.canvases.get('canvas-1')).toEqual(png);
  });

  it('読み直した添付でもう一度書くとバイト列が完全に一致する(決定性)', () => {
    const bytes = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: importedAttachments(),
    });
    const again = writePcadFile(expectOk(readPcadFile(bytes)).document, {
      savedAt: SAVED_AT,
      attachments: expectOk(readPcadFile(bytes)).attachments,
    });
    expect(again).toEqual(bytes);
  });

  it('同じ添付から 2 回書いてもバイト列が完全に一致する(日時を固定しているため)', () => {
    const first = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: importedAttachments(),
    });
    const second = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: importedAttachments(),
    });
    expect(second).toEqual(first);
  });

  it('表の並び順が違っても、名前の順に並べるので同じバイト列になる', () => {
    const first = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      attachments: {
        ...emptyPcadAttachments(),
        shapes: new Map([
          ['b', fakeBrep(3)],
          ['a', fakeBrep(5)],
        ]),
      },
    });
    const second = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      attachments: {
        ...emptyPcadAttachments(),
        shapes: new Map([
          ['a', fakeBrep(5)],
          ['b', fakeBrep(3)],
        ]),
      },
    });
    expect(second).toEqual(first);
  });

  it('B-rep と三角形は圧縮して入れる(素の数値の並びなので deflate が効く)', () => {
    const brep = fakeBrep(7);
    const mesh = makeMesh(200);
    const raw = encodeImportedMeshBytes(mesh);
    if (raw === null) {
      throw new Error('書けるはず');
    }
    const withAttachments = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      attachments: {
        shapes: new Map([['shape-1', brep]]),
        meshes: new Map([['mesh-1', mesh]]),
        canvases: new Map(),
      },
    });
    const empty = writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT });
    // 添付が増やしたぶんは、素のバイト数より小さい(= 圧縮が効いている)。
    console.log(
      `[実測] 添付 brep ${String(brep.length)} バイト + bin ${String(raw.length)} バイト → ` +
        `.pcad の増分 ${String(withAttachments.length - empty.length)} バイト`,
    );
    expect(withAttachments.length - empty.length).toBeLessThan(brep.length + raw.length);
  });

  it('添付を持たない .pcad を読むと、3 つとも空の表が返る(欄ごと無くさない)', () => {
    const result = expectOk(readPcadFile(writePcadFile(createEmptyPartDocument())));
    expect(result.attachments.shapes.size).toBe(0);
    expect(result.attachments.meshes.size).toBe(0);
    expect(result.attachments.canvases.size).toBe(0);
    expect(emptyPcadAttachments().shapes.size).toBe(0);
  });

  it('文書が参照していない添付も捨てずに返す(まだ欄になっていない下絵を失わない)', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      attachments: {
        shapes: new Map([['unused-shape', fakeBrep(11)]]),
        meshes: new Map([['unused-mesh', makeMesh(2)]]),
        canvases: new Map([['canvas-1', fakePng()]]),
      },
    });
    const result = expectOk(readPcadFile(bytes));
    expect([...result.attachments.shapes.keys()]).toEqual(['unused-shape']);
    expect([...result.attachments.meshes.keys()]).toEqual(['unused-mesh']);
    expect([...result.attachments.canvases.keys()]).toEqual(['canvas-1']);
  });

  it('読んだ shapes の表はそのまま importedShapes(鍵は shapeRef、値はバイト列)になっている', () => {
    const bytes = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: importedAttachments(),
    });
    const shapes = expectOk(readPcadFile(bytes)).attachments.shapes;
    const solid = importedDocument().solids[0];
    if (solid.kind !== 'importedSolid') {
      throw new Error('読み込んだ形のはず');
    }
    expect(shapes.get(solid.shapeRef)).toBeInstanceOf(Uint8Array);
  });

  it('階層のある名前(shapes/a/b.brep)は添付として扱わず、読み飛ばす', () => {
    const zip = makeZip(
      {
        [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()),
        'shapes/a/b.brep': fakeBrep(3),
        'shapes/.brep': fakeBrep(4),
      },
      1,
    );
    expect(expectOk(readPcadFile(zip)).attachments.shapes.size).toBe(0);
  });

  it('文書が指す B-rep の添付が欠けていれば missingField で断る(コードを増やさない)', () => {
    const bytes = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: { ...importedAttachments(), shapes: new Map() },
    });
    const error = expectError(readPcadFile(bytes));
    expect(error.code).toBe('missingField');
    expect(error.message).toContain(`${PCAD_SHAPE_ENTRY_PREFIX}shape-1${PCAD_SHAPE_ENTRY_SUFFIX}`);
  });

  it('文書が指す三角形の添付が欠けていれば missingField で断る', () => {
    const bytes = writePcadFile(importedDocument(), {
      savedAt: SAVED_AT,
      attachments: { ...importedAttachments(), meshes: new Map() },
    });
    const error = expectError(readPcadFile(bytes));
    expect(error.code).toBe('missingField');
    expect(error.message).toContain(`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`);
  });

  it('下絵の画像は往復してもバイト列が 1 バイトも変わらない(FR-332、タスク38)', () => {
    const png = fakePng();
    const document = canvasDocument();
    const bytes = writePcadFile(document, {
      savedAt: SAVED_AT,
      attachments: { ...emptyPcadAttachments(), canvases: new Map([['canvas-1', png]]) },
    });
    const result = expectOk(readPcadFile(bytes));
    expect(result.document).toEqual(document);
    expect(result.attachments.canvases.get('canvas-1')).toEqual(png);
    // 画像は圧縮済みなので掛け直さない(`ATTACHMENT_IMAGE_LEVEL` は 0)。長さも変わらない。
    expect(result.attachments.canvases.get('canvas-1')?.length).toBe(png.length);
  });

  it('四隅補正を保存しても下絵画像のZIP原本を同じバイトで開く', () => {
    const base = canvasDocument();
    const sourceQuad = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]] as const;
    const document: PartDocument = { ...base,
      canvases: [{ ...base.canvases[0], rectification: { sourceQuad } }] };
    const png = fakePng();
    const attachments = { ...emptyPcadAttachments(), canvases: new Map([['canvas-1', png]]) };
    const bytes = writePcadFile(document, { savedAt: SAVED_AT, attachments });
    const read = expectOk(readPcadFile(bytes));
    expect(read.document.canvases[0]?.rectification).toEqual({ sourceQuad });
    expect(read.attachments.canvases.get('canvas-1')).toEqual(png);
    const entries = unzipSync(bytes);
    expect(entries[`${PCAD_CANVAS_ENTRY_PREFIX}canvas-1${PCAD_CANVAS_ENTRY_SUFFIX}`]).toEqual(png);
    expect(writePcadFile(read.document, { savedAt: SAVED_AT, attachments: read.attachments })).toEqual(bytes);
  });

  it('文書が指す下絵の画像が欠けていれば missingField で断る(コードを増やさない)', () => {
    const bytes = writePcadFile(canvasDocument(), {
      savedAt: SAVED_AT,
      attachments: emptyPcadAttachments(),
    });
    const error = expectError(readPcadFile(bytes));
    expect(error.code).toBe('missingField');
    expect(error.message).toContain(
      `${PCAD_CANVAS_ENTRY_PREFIX}canvas-1${PCAD_CANVAS_ENTRY_SUFFIX}`,
    );
  });

  it('三角形の添付の並びが壊れていれば invalidField で断る', () => {
    const zip = makeZip(
      {
        [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()),
        [`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`]: strToU8('これは三角形ではない'),
      },
      1,
    );
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('invalidField');
    expect(error.message).toContain(`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`);
  });

  it('三角形の添付の位置に NaN があれば invalidField で断る', () => {
    const mesh = makeMesh(1);
    mesh.positions[0] = Number.NaN;
    const raw = encodeImportedMeshBytes(mesh);
    if (raw === null) {
      throw new Error('長さは正しいので書けるはず');
    }
    const zip = makeZip(
      {
        [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()),
        [`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`]: raw,
      },
      1,
    );
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('invalidField');
    expect(error.message).toContain(`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`);
  });

  it('三角形の添付の法線に Infinity があれば invalidField で断る', () => {
    const mesh = makeMesh(1);
    mesh.normals[0] = Number.POSITIVE_INFINITY;
    const raw = encodeImportedMeshBytes(mesh);
    if (raw === null) {
      throw new Error('長さは正しいので書けるはず');
    }
    const zip = makeZip(
      {
        [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()),
        [`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`]: raw,
      },
      1,
    );
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('invalidField');
  });

  it('三角形の添付の index が頂点数以上なら invalidField で断る', () => {
    const mesh = makeMesh(1);
    mesh.indices[0] = mesh.positions.length / 3;
    const raw = encodeImportedMeshBytes(mesh);
    if (raw === null) {
      throw new Error('長さは正しいので書けるはず');
    }
    const zip = makeZip(
      {
        [PCAD_DOCUMENT_ENTRY]: strToU8(envelopeText()),
        [`${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`]: raw,
      },
      1,
    );
    const error = expectError(readPcadFile(zip));
    expect(error.code).toBe('invalidField');
  });

  it('ひな形(kind: partTemplate)の .pcad も同じ経路で読み書きできる(§0.a-0.35)', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      kind: PCAD_TEMPLATE_KIND,
    });
    const result = expectOk(readPcadFile(bytes));
    expect(result.kind).toBe(PCAD_TEMPLATE_KIND);
    expect(expectOk(readPcadFile(writePcadFile(createEmptyPartDocument()))).kind).toBe(
      PCAD_DOCUMENT_KIND,
    );
  });
});

describe('10 万三角形の添付を含む .pcad の大きさと所要(§1.5-18)', () => {
  // §2.8 の見積もり: 三角形 10 万・頂点 5 万で `12 + 24×50000 + 12×100000` = 2,400,012 バイト。
  // **上限は要件の数値ではなく、この実測で桁が変わったら気づくための見張り**として置く。
  const TRIANGLE_COUNT = 100_000;
  const VERTEX_COUNT = 50_000;
  const WRITE_LIMIT_MS = 5000;
  const READ_LIMIT_MS = 5000;

  /**
   * §2.8 の見積もりと同じ、頂点を共有する三角形(頂点 5 万・三角形 10 万)。
   *
   * **座標が規則的なので deflate がよく効く**(実測 0.13 倍)。実際に読み込んだ形は
   * もっと不規則なので、計画書 §2.8 の見込み「1MB 前後」のほうを目安として扱う
   * ——この検査が測っているのは**圧縮率の下限**ではなく、**桁が変わったら気づく**ことである。
   */
  function sharedMesh(): ImportedMeshBytes {
    const positions = new Float32Array(VERTEX_COUNT * 3);
    const normals = new Float32Array(VERTEX_COUNT * 3);
    const indices = new Uint32Array(TRIANGLE_COUNT * 3);
    for (let vertex = 0; vertex < VERTEX_COUNT; vertex += 1) {
      positions[vertex * 3] = (vertex % 200) * 0.5;
      positions[vertex * 3 + 1] = Math.floor(vertex / 200) * 0.5;
      positions[vertex * 3 + 2] = ((vertex * 7) % 13) * 0.125;
      normals[vertex * 3 + 2] = 1;
    }
    for (let triangle = 0; triangle < TRIANGLE_COUNT; triangle += 1) {
      indices[triangle * 3] = triangle % VERTEX_COUNT;
      indices[triangle * 3 + 1] = (triangle + 1) % VERTEX_COUNT;
      indices[triangle * 3 + 2] = (triangle + 2) % VERTEX_COUNT;
    }
    return { positions, normals, indices };
  }

  it('meshes/<id>.bin の大きさが §2.8 の見積もり(2,400,012 バイト)と一致する', () => {
    const raw = encodeImportedMeshBytes(sharedMesh());
    expect(raw?.length).toBe(2_400_012);
  });

  it('大きさと読み書きの所要を実測して記録する', () => {
    const mesh = sharedMesh();
    const raw = encodeImportedMeshBytes(mesh);
    if (raw === null) {
      throw new Error('書けるはず');
    }
    const document: PartDocument = {
      ...createEmptyPartDocument(),
      solids: [
        {
          id: 'importedMesh-1',
          kind: 'importedMesh',
          name: '読み込んだ三角形の形1',
          suppressed: false,
          meshRef: 'mesh-1',
          source: { format: 'stl', fileName: 'big.stl', unit: 'mm', byteLength: raw.length },
          triangleCount: TRIANGLE_COUNT,
        },
      ],
    };
    const attachments: PcadAttachments = {
      ...emptyPcadAttachments(),
      meshes: new Map([['mesh-1', mesh]]),
    };
    const writeStart = performance.now();
    const bytes = writePcadFile(document, { savedAt: SAVED_AT, attachments });
    const writeMs = performance.now() - writeStart;
    const readStart = performance.now();
    const result = expectOk(readPcadFile(bytes));
    const readMs = performance.now() - readStart;
    console.log(
      `[実測] 三角形 ${String(TRIANGLE_COUNT)} 枚: meshes/mesh-1.bin ${String(raw.length)} バイト → ` +
        `.pcad ${String(bytes.length)} バイト(${(bytes.length / raw.length).toFixed(3)} 倍)、` +
        `書き ${writeMs.toFixed(1)} ms / 読み ${readMs.toFixed(1)} ms`,
    );
    expect(result.attachments.meshes.get('mesh-1')?.indices.length).toBe(TRIANGLE_COUNT * 3);
    expectWithinBudget(writeMs, WRITE_LIMIT_MS, '10 万三角形の .pcad の書き出し');
    expectWithinBudget(readMs, READ_LIMIT_MS, '10 万三角形の .pcad の読み込み');
  });
});

// ---------------------------------------------------------------------------
// ひな形(.pcadt)の往復(FR-814、§2.10、P6 タスク27)
// ---------------------------------------------------------------------------

describe('ひな形の .pcadt の読み書き(FR-814、§2.10)', () => {
  /** 検査で使う道具の既定値(既定からずらして、持ち運ばれたことを見分ける)。 */
  const TOOL_DEFAULTS: PcadToolDefaults = {
    extrudeDistance: '25',
    holeDiameter: '8.5',
    filletRadius: '板厚',
    chamferDistance: '0.5',
    circleRadius: '12',
  };

  /** ひな形として書き出すときの口(ZIP の作りは部品とまったく同じ)。 */
  function writeTemplate(): Uint8Array {
    return writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      kind: PCAD_TEMPLATE_KIND,
      lengthUnit: 'inch',
      toolDefaults: TOOL_DEFAULTS,
    });
  }

  it('種別・単位・道具の既定値が往復で戻る', () => {
    const result = expectOk(readPcadFile(writeTemplate()));
    expect(result.kind).toBe(PCAD_TEMPLATE_KIND);
    expect(result.lengthUnit).toBe('inch');
    expect(result.toolDefaults).toEqual(TOOL_DEFAULTS);
  });

  it('同じひな形から 2 回書くとバイト列が完全に一致する(決定性)', () => {
    expect(writeTemplate()).toEqual(writeTemplate());
  });

  it('部品の .pcad は 2 欄を書かないので、今までどおりのバイト列になる', () => {
    const part = writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT });
    const entries = unzipSync(part);
    const text = strFromU8(entries[PCAD_DOCUMENT_ENTRY]);
    expect(text).not.toContain('lengthUnit');
    expect(text).not.toContain('toolDefaults');
    const result = expectOk(readPcadFile(part));
    expect(result.lengthUnit).toBeUndefined();
    expect(result.toolDefaults).toBeUndefined();
  });

  it('ひな形かどうかは封筒の種別で判断する(isTemplateKind)', () => {
    expect(isTemplateKind(expectOk(readPcadFile(writeTemplate())).kind)).toBe(true);
    // 部品の .pcad をひな形として開こうとした場合。断りの文言は ui が持つ
    // (`file.error.wrongKind`。**エラーコードは増やさない**)。
    const part = expectOk(readPcadFile(writePcadFile(createEmptyPartDocument())));
    expect(isTemplateKind(part.kind)).toBe(false);
  });

  it('ひな形の 2 欄を渡さずにひな形として書いても読める(任意の欄)', () => {
    const bytes = writePcadFile(createEmptyPartDocument(), {
      savedAt: SAVED_AT,
      kind: PCAD_TEMPLATE_KIND,
    });
    const result = expectOk(readPcadFile(bytes));
    expect(result.kind).toBe(PCAD_TEMPLATE_KIND);
    expect(result.lengthUnit).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// アセンブリ(`.pcada`)の ZIP コンテナ(P7 §2.2、タスク3)
// ---------------------------------------------------------------------------

describe('.pcada の読み書き(P7 タスク3、FR-601、FR-801、要件§8)', () => {
  /** 抱き込む部品の素性 1 件。 */
  function partFile(ref: string, fileName: string): PcadPartFile {
    return {
      ref,
      fileName,
      path: `../parts/${fileName}`,
      contentHash: `hash-${ref}`,
      importedAt: SAVED_AT,
    };
  }

  /** 式文字列と評価値の組(FR-202)。 */
  function ev(source: string, value: number): PartDocument['parameters'][number]['value'] {
    return { source, value, display: String(value) };
  }

  /** 部品 2 つを別々の出どころから置いたアセンブリ。 */
  function assembly(): AssemblyDocument {
    return {
      ...createAssemblyDocument('組立1'),
      components: [
        {
          id: 'component-1',
          name: '部品1:1',
          source: { kind: 'part', partRef: 'part-1' },
          placement: { position: [ev('0', 0), ev('0', 0), ev('0', 0)], rotation: [0, 0, 0, 1] },
          fixed: true,
          visible: true,
          suppressed: false,
        },
        {
          id: 'component-2',
          name: '部品2:1',
          source: { kind: 'part', partRef: 'part-2' },
          placement: { position: [ev('40', 40), ev('0', 0), ev('0', 0)], rotation: [0, 0, 0, 1] },
          fixed: false,
          visible: true,
          suppressed: false,
        },
      ],
    };
  }

  /** 抱き込む部品文書 2 つ(計画書 §2.8 の例の箱と、空の部品)。 */
  function parts(): ReadonlyMap<string, PartDocument> {
    return new Map<string, PartDocument>([
      ['part-1', exampleDocument()],
      ['part-2', createEmptyPartDocument()],
    ]);
  }

  function attachedPartDocument(): PartDocument {
    return { ...importedDocument(), canvases: canvasDocument().canvases };
  }

  function attachedPartFiles(): ReadonlyMap<string, PartDocument> {
    return new Map([
      ['part-1', attachedPartDocument()],
      ['part-2', createEmptyPartDocument()],
    ]);
  }

  function attachedPartAttachments(): ReadonlyMap<string, PcadAttachments> {
    return new Map([
      [
        'part-1',
        {
          ...importedAttachments(),
          canvases: new Map([['canvas-1', fakePng()]]),
        },
      ],
    ]);
  }

  /** 部品 2 つを抱き込んだ `.pcada` のバイト列。 */
  function writeExample(): Promise<Uint8Array> {
    return writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      partFiles: [partFile('part-1', 'ブラケット.pcad'), partFile('part-2', '台座.pcad')],
      parts: parts(),
    });
  }

  function expectPcadaOk(
    result: ReadPcadaFileResult,
  ): Extract<ReadPcadaFileResult, { readonly ok: true }> {
    if (!result.ok) {
      throw new Error(`読み込みに失敗しました: ${result.error.code} / ${result.error.message}`);
    }
    return result;
  }

  function expectPcadaError(result: ReadPcadaFileResult): ReadPcadFileError {
    if (result.ok) {
      throw new Error('断るはずの入力を読み込んでしまいました');
    }
    return result.error;
  }

  it('ZIP の署名 PK で始まる', async () => {
    const bytes = await writePcadaFile(createAssemblyDocument('組立1'), { savedAt: SAVED_AT });
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it('部品もサムネイルも渡さなければ document.json だけが入る', async () => {
    const bytes = await writePcadaFile(createAssemblyDocument('組立1'), { savedAt: SAVED_AT });
    expect(Object.keys(unzipSync(bytes))).toEqual([PCAD_DOCUMENT_ENTRY]);
  });

  it('エントリの並びは document.json → thumbnail.png → parts/*.json → 部品添付(各名前順)', async () => {
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      thumbnailPng: fakePng(),
      // 表へ入れた順(part-2 が先)と ZIP の並び(名前順)が違うことを確かめる。
      parts: new Map<string, PartDocument>([
        ['part-2', createEmptyPartDocument()],
        ['part-1', exampleDocument()],
      ]),
      partAttachments: attachedPartAttachments(),
    });
    expect(Object.keys(unzipSync(bytes))).toEqual([
      PCAD_DOCUMENT_ENTRY,
      PCAD_THUMBNAIL_ENTRY,
      `${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`,
      `${PCAD_PART_ENTRY_PREFIX}part-2${PCAD_PART_ENTRY_SUFFIX}`,
      `${PCAD_PART_ENTRY_PREFIX}part-1/${PCAD_PART_ATTACHMENTS_DIGEST_ENTRY}`,
      `${PCAD_PART_ENTRY_PREFIX}part-1/${PCAD_CANVAS_ENTRY_PREFIX}canvas-1${PCAD_CANVAS_ENTRY_SUFFIX}`,
      `${PCAD_PART_ENTRY_PREFIX}part-1/${PCAD_MESH_ENTRY_PREFIX}mesh-1${PCAD_MESH_ENTRY_SUFFIX}`,
      `${PCAD_PART_ENTRY_PREFIX}part-1/${PCAD_SHAPE_ENTRY_PREFIX}shape-1${PCAD_SHAPE_ENTRY_SUFFIX}`,
    ]);
  });

  it('同じ文書から 2 回書くとバイト列が完全に一致する(決定性、FIXED_ENTRY_MTIME)', async () => {
    expect(await writeExample()).toEqual(await writeExample());
  });

  it('保存時刻を渡さなくても、封筒と抱き込んだ部品の savedAt は同じ値になる', async () => {
    const entries = unzipSync(await writePcadaFile(assembly(), { parts: parts() }));
    const savedAtOf = (bytes: Uint8Array): unknown => {
      const value: unknown = JSON.parse(strFromU8(bytes));
      return typeof value === 'object' && value !== null ? Reflect.get(value, 'savedAt') : null;
    };
    const envelope = savedAtOf(entries[PCAD_DOCUMENT_ENTRY]);
    expect(typeof envelope).toBe('string');
    expect(savedAtOf(entries[`${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`])).toBe(
      envelope,
    );
  });

  it('抱き込んだ部品は部品の document.json と同じ文字列(既存の読み手をそのまま使える)', async () => {
    const entries = unzipSync(await writeExample());
    const text = strFromU8(entries[`${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`]);
    expect(text).toBe(serializeDocument(exampleDocument(), { savedAt: SAVED_AT }));
  });

  it('部品 2 つ・素性・サムネイルを往復しても変わらない', async () => {
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      thumbnailPng: fakePng(),
      partFiles: [partFile('part-1', 'ブラケット.pcad'), partFile('part-2', '台座.pcad')],
      parts: parts(),
    });
    const result = expectPcadaOk(await readPcadaFile(bytes));
    expect(result.document).toEqual(assembly());
    expect(result.savedAt).toBe(SAVED_AT);
    expect(result.partFiles).toEqual([
      partFile('part-1', 'ブラケット.pcad'),
      partFile('part-2', '台座.pcad'),
    ]);
    expect(result.parts.get('part-1')).toEqual(exampleDocument());
    expect(result.parts.get('part-2')).toEqual(createEmptyPartDocument());
    expect(result.thumbnailPng).toEqual(fakePng());
  });

  it('サムネイルを入れなければ thumbnailPng は付かない', async () => {
    expect(expectPcadaOk(await readPcadaFile(await writeExample())).thumbnailPng).toBeUndefined();
  });

  it('部品の読み込んだ B-rep を名前空間へ抱き込み、同じバイト列で往復する', async () => {
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: attachedPartFiles(),
      partAttachments: attachedPartAttachments(),
    });
    const result = expectPcadaOk(await readPcadaFile(bytes));
    expect(result.partAttachments.get('part-1')?.shapes.get('shape-1')).toEqual(fakeBrep(7));
  });

  it('部品の下絵 PNG を名前空間へ抱き込み、同じバイト列で往復する', async () => {
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: attachedPartFiles(),
      partAttachments: attachedPartAttachments(),
    });
    const result = expectPcadaOk(await readPcadaFile(bytes));
    expect(result.partAttachments.get('part-1')?.canvases.get('canvas-1')).toEqual(fakePng());
  });

  it('部品の PCM1 メッシュを名前空間へ抱き込み、同じ配列で往復する', async () => {
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: attachedPartFiles(),
      partAttachments: attachedPartAttachments(),
    });
    const result = expectPcadaOk(await readPcadaFile(bytes));
    expect(result.partAttachments.get('part-1')?.meshes.get('mesh-1')).toEqual(makeMesh(12));
  });

  it('部品文書が指す添付の実体が無ければ missingField で断る', async () => {
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: new Map([
        ['part-1', importedDocument()],
        ['part-2', createEmptyPartDocument()],
      ]),
      partAttachments: new Map([['part-1', emptyPcadAttachments()]]),
    });
    const error = expectPcadaError(await readPcadaFile(bytes));
    expect(error.code).toBe('missingField');
    expect(error.message).toContain('parts/part-1/shapes/shape-1.brep');
  });

  it('部品添付のバイト列をダイジェスト作成後に変えると missingField で断る', async () => {
    const entries = unzipSync(
      await writePcadaFile(assembly(), {
        savedAt: SAVED_AT,
        parts: attachedPartFiles(),
        partAttachments: attachedPartAttachments(),
      }),
    );
    const shapeEntry = `${PCAD_PART_ENTRY_PREFIX}part-1/${PCAD_SHAPE_ENTRY_PREFIX}shape-1${PCAD_SHAPE_ENTRY_SUFFIX}`;
    entries[shapeEntry] = fakeBrep(13);
    const error = expectPcadaError(await readPcadaFile(makeZip(entries, 1)));
    expect(error.code).toBe('missingField');
    expect(error.reason).toBe('partAttachmentDigestMismatch');
  });

  it('部品添付を含む同じ入力を 2 回書くとバイト列が完全に一致する', async () => {
    const options = {
      savedAt: SAVED_AT,
      parts: attachedPartFiles(),
      partAttachments: attachedPartAttachments(),
    };
    expect(await writePcadaFile(assembly(), options)).toEqual(
      await writePcadaFile(assembly(), options),
    );
  });

  it('部品の B-rep とメッシュも .pcad と同じく deflate が効く', async () => {
    const attachments = attachedPartAttachments();
    const withAttachments = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: attachedPartFiles(),
      partAttachments: attachments,
    });
    const withoutAttachments = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: attachedPartFiles(),
    });
    const part = attachments.get('part-1');
    const rawMesh = part === undefined ? null : encodeImportedMeshBytes(part.meshes.get('mesh-1') ?? makeMesh(0));
    const rawBytes = (part?.shapes.get('shape-1')?.length ?? 0) + (rawMesh?.length ?? 0);
    expect(withAttachments.length - withoutAttachments.length).toBeLessThan(rawBytes);
  });

  it('10 万三角形のメッシュを持つ部品 2 種でも圧縮後 500KB 以内', async () => {
    const triangleCount = 100_000;
    const vertexCount = 50_000;
    const largeMesh = (seed: number): ImportedMeshBytes => {
      const positions = new Float32Array(vertexCount * 3);
      const normals = new Float32Array(vertexCount * 3);
      const indices = new Uint32Array(triangleCount * 3);
      positions[0] = seed;
      for (let vertex = 0; vertex < vertexCount; vertex += 1) {
        normals[vertex * 3 + 2] = 1;
      }
      for (let index = 0; index < indices.length; index += 1) {
        indices[index] = index % 3;
      }
      return { positions, normals, indices };
    };
    const meshDocument = (ref: string, fileName: string): PartDocument => ({
      ...createEmptyPartDocument(),
      solids: [
        {
          id: `importedMesh-${ref}`,
          kind: 'importedMesh',
          name: fileName,
          suppressed: false,
          meshRef: ref,
          source: { format: 'stl', fileName, unit: 'mm', byteLength: 2_400_012 },
          triangleCount,
        },
      ],
    });
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: new Map([
        ['part-1', meshDocument('mesh-1', 'a.stl')],
        ['part-2', meshDocument('mesh-2', 'b.stl')],
      ]),
      partAttachments: new Map([
        ['part-1', { ...emptyPcadAttachments(), meshes: new Map([['mesh-1', largeMesh(1)]]) }],
        ['part-2', { ...emptyPcadAttachments(), meshes: new Map([['mesh-2', largeMesh(2)]]) }],
      ]),
    });
    console.log(`[実測] 10 万三角形 × 2 部品の .pcada: ${String(bytes.length)} バイト`);
    expect(bytes.length).toBeLessThanOrEqual(500 * 1024);
    const result = expectPcadaOk(await readPcadaFile(bytes));
    expect(result.partAttachments.get('part-2')?.meshes.get('mesh-2')?.indices.length).toBe(
      triangleCount * 3,
    );
  });

  it('共通の展開量上限は parts/<ref>/shapes にも効く', async () => {
    const largeShape = new Uint8Array(4_096);
    largeShape.fill(65);
    const bytes = await writePcadaFile(assembly(), {
      savedAt: SAVED_AT,
      parts: new Map([
        ['part-1', createEmptyPartDocument()],
        ['part-2', createEmptyPartDocument()],
      ]),
      partAttachments: new Map([
        ['part-1', { ...emptyPcadAttachments(), shapes: new Map([['shape-1', largeShape]]) }],
      ]),
    });
    const entries = unzipSync(bytes);
    const beforeShape =
      entries[PCAD_DOCUMENT_ENTRY].length +
      entries[`${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`].length +
      entries[`${PCAD_PART_ENTRY_PREFIX}part-2${PCAD_PART_ENTRY_SUFFIX}`].length +
      entries[`${PCAD_PART_ENTRY_PREFIX}part-1/${PCAD_PART_ATTACHMENTS_DIGEST_ENTRY}`].length;
    const error = expectPcadaError(
      await readPcadaFile(bytes, {
        limits: {
          archiveCompressedBytes: bytes.length + 1,
          archiveEntryCount: IO_LIMITS.archiveEntryCount,
          archiveEntryExpandedBytes: IO_LIMITS.archiveEntryExpandedBytes,
          archiveTotalExpandedBytes: beforeShape + 1_000,
        },
      }),
    );
    expect(error.code).toBe('notZip');
    expect(error.reason).toBe('archiveTooLarge');
  });

  it('parts/ が空でインスタンスが partRef を指していれば「部品が見つかりません」で断る', async () => {
    const bytes = await writePcadaFile(assembly(), { savedAt: SAVED_AT });
    const error = expectPcadaError(await readPcadaFile(bytes));
    expect(error.code).toBe('missingField');
    expect(error.reason).toBe('embeddedPartMissing');
    expect(error.message).toContain(`${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`);
  });

  it('抱き込んだ部品文書が壊れていれば、エントリ名を添えて断る(コードは中身の理由のまま)', async () => {
    const entries = unzipSync(await writeExample());
    const broken: Record<string, Uint8Array> = {};
    for (const [name, content] of Object.entries(entries)) {
      broken[name] =
        name === `${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`
          ? strToU8(strFromU8(content).replace('"sketches"', '"sketchez"'))
          : content;
    }
    const error = expectPcadaError(await readPcadaFile(makeZip(broken, 1)));
    expect(error.code).toBe('missingField');
    expect(error.message).toContain(`${PCAD_PART_ENTRY_PREFIX}part-1${PCAD_PART_ENTRY_SUFFIX}`);
    expect(error.message).toContain('document.sketches');
    expect(error.cause).toEqual({ reason: 'missingField', parameters: { path: 'document.sketches' } });
  });

  it('知らないエントリは読み飛ばす(parts/ の入れ子は部品として扱わない)', async () => {
    const withExtra: Record<string, Uint8Array> = { ...unzipSync(await writeExample()) };
    withExtra['notes.txt'] = strToU8('メモ');
    withExtra[`${PCAD_PART_ENTRY_PREFIX}nested/part-3${PCAD_PART_ENTRY_SUFFIX}`] = strToU8('{}');
    const result = expectPcadaOk(await readPcadaFile(makeZip(withExtra, 1)));
    expect([...result.parts.keys()].sort()).toEqual(['part-1', 'part-2']);
  });

  it('ZIP でなければ notZip、document.json が無ければ missingDocument', async () => {
    expect(expectPcadaError(await readPcadaFile(strToU8('これは ZIP ではない'))).code).toBe('notZip');
    expect(expectPcadaError(await readPcadaFile(makeZip({ 'a.txt': strToU8('x') }, 0))).code).toBe(
      'missingDocument',
    );
  });

  it('部品の .pcad を .pcada として読むと種別で断る(取り違えない)', async () => {
    const error = expectPcadaError(
      await readPcadaFile(writePcadFile(createEmptyPartDocument(), { savedAt: SAVED_AT })),
    );
    expect(error.code).toBe('unsupportedKind');
    expect(error.reason).toBe('wrongAssemblyKind');
  });

  it('アセンブリの .pcada を .pcad として読むと種別で断る(取り違えない)', async () => {
    const error = expectError(readPcadFile(await writeExample()));
    expect(error.code).toBe('unsupportedKind');
    expect(error.message).toContain('assembly');
  });
});

describe('円筒の側面の穴の .pcad と組立への埋め込み(EX05、版20)', () => {
  const expression = (source: string, value: number) => ({ source, value, display: source });
  function cylindricalHoleDocument(schemaVersion: number): PartDocument {
    return {
      ...createEmptyPartDocument(),
      schemaVersion,
      solids: [{
        id: 'hole-1', kind: 'hole', name: '穴1', suppressed: false, targetFeatureId: 'cylinder-1',
        face: { bodyFeatureId: 'cylinder-1', index: 2, fingerprint: {
          kind: 'face', surfaceKind: 'cylinder', area: 2513.2741228718346, position: [0, 0, 20], axis: [0, 0, 1], radius: 10,
        } },
        centers: [], diameter: expression('4', 4), depth: { kind: 'through' },
        tiltAngle: expression('0', 0), tiltAzimuth: expression('0', 0),
        cylindrical: { kind: 'cylinder-face', locations: [{ height: expression('h', 12), angle: expression('90', 90) }] },
      }],
    };
  }

  it('部品の .pcad は高さ・角度を式のまま往復し、書き直しても同じバイト列になる', () => {
    const document = cylindricalHoleDocument(PCAD_SCHEMA_VERSION);
    const bytes = writePcadFile(document, { savedAt: SAVED_AT });
    const read = expectOk(readPcadFile(bytes));
    expect(read.document).toEqual(document);
    expect(writePcadFile(read.document, { savedAt: SAVED_AT })).toEqual(bytes);
  });

  it('版19と名乗る部品の .pcad には書かない', () => {
    const write = () => writePcadFile(cylindricalHoleDocument(19), { savedAt: SAVED_AT });
    expect(write).toThrow('cylindricalHole');
    let refusal: unknown;
    try { write(); } catch (error) { refusal = pcadWriteDiagnosticOf(error); }
    expect(refusal).toMatchObject({ code: 'requiresVersion', field: 'cylindricalHole', requiredVersion: 20, actualVersion: 19 });
  });

  it('組立に埋め込んだ部品も円筒の穴を保って往復し、版19と名乗る埋め込みは保存で断る', async () => {
    const embedded = await embedPart(EMPTY_PART_LIBRARY, cylindricalHoleDocument(PCAD_SCHEMA_VERSION), 'c.pcad', './c.pcad', {
      importedAt: SAVED_AT,
    });
    const bundle = createAssemblyDocumentBundle(createAssemblyDocument('組立1'), embedded.library);
    const bytes = await writeDocumentBundle(bundle, { savedAt: SAVED_AT });
    const read = await readDocumentBundle(bytes, 'assembly');
    if (!read.ok || read.bundle.kind !== 'assembly') throw new Error('アセンブリの束が必要');
    const parts = [...read.bundle.embeddedDocuments.values()];
    expect(parts).toHaveLength(1);
    const hole = parts[0]?.document.solids[0];
    expect(hole?.kind === 'hole' ? hole.cylindrical : undefined).toEqual(
      { kind: 'cylinder-face', locations: [{ height: expression('h', 12), angle: expression('90', 90) }] });
    expect(await writeDocumentBundle(read.bundle, { savedAt: SAVED_AT })).toEqual(bytes);
    const writeOld = async () => {
      const old = await embedPart(EMPTY_PART_LIBRARY, cylindricalHoleDocument(19), 'old.pcad', './old.pcad', { importedAt: SAVED_AT });
      return writeDocumentBundle(createAssemblyDocumentBundle(createAssemblyDocument('組立1'), old.library), { savedAt: SAVED_AT });
    };
    await expect(writeOld()).rejects.toThrow('cylindricalHole');
    const refusal: unknown = await writeOld().then(() => undefined, pcadWriteDiagnosticOf);
    expect(refusal).toMatchObject({ code: 'requiresVersion', field: 'cylindricalHole', requiredVersion: 20, actualVersion: 19 });
  });
});

/*
 * EX04 差の requireRemoval の保存と読み込み(UNEXECUTED until Root runs it)。
 * 書くのは true だけ。欄が無い差は以前と同じ JSON のまま往復し、true 以外の値は壊れた欄として断る。
 */
describe('差の requireRemoval を保存・読み込みする', () => {
  function subtractDocument(requireRemoval: boolean): PartDocument {
    const feature = {
      id: 'subtract-1', name: '差', suppressed: false, kind: 'boolean' as const, operation: 'subtract' as const,
      targetFeatureId: 'extrude-1', toolFeatureId: 'extrude-2',
    };
    return appendSolid(createEmptyPartDocument(), requireRemoval ? { ...feature, requireRemoval: true } : feature);
  }

  function documentText(bytes: Uint8Array): string {
    const entry = unzipSync(bytes)[PCAD_DOCUMENT_ENTRY];
    if (entry === undefined) throw new Error('document.json がありません');
    return strFromU8(entry);
  }

  it('true は true のまま、欄なしは欄なしのまま往復する', () => {
    for (const flag of [true, false]) {
      const document = subtractDocument(flag);
      const bytes = writePcadFile(document, { savedAt: SAVED_AT });
      expect(documentText(bytes).includes('requireRemoval')).toBe(flag);
      const read = expectOk(readPcadFile(bytes));
      const solid = read.document.solids.find((feature) => feature.id === 'subtract-1');
      expect(solid).toEqual(document.solids.find((feature) => feature.id === 'subtract-1'));
      expect(solid !== undefined && 'requireRemoval' in solid).toBe(flag);
    }
  });

  it.each([['"yes"'], ['false'], ['1']])('requireRemoval が %s の文書は壊れた欄として断る', (value) => {
    const entries = unzipSync(writePcadFile(subtractDocument(true), { savedAt: SAVED_AT }));
    const original = entries[PCAD_DOCUMENT_ENTRY];
    if (original === undefined) throw new Error('document.json がありません');
    const text = strFromU8(original);
    const broken = text.replace(/"requireRemoval":\s*true/, `"requireRemoval": ${value}`);
    expect(broken).not.toBe(text);
    entries[PCAD_DOCUMENT_ENTRY] = strToU8(broken);
    expect(readPcadFile(zipSync(entries))).toMatchObject({ ok: false, error: { code: 'invalidField' } });
  });
});

/*
 * EX04 押し出しの「対象を貫く」終端の保存と読み込み(closed-profile-cut-parametric-r1。UNEXECUTED until Root runs it)。
 * 書くのは種類と対象の id だけ。対象の id が無い・文字列でない・空なら壊れた欄として断る。
 */
describe('押し出しの「対象を貫く」終端を保存・読み込みする', () => {
  function cutterDocument(): PartDocument {
    return appendSolid(createEmptyPartDocument(), {
      id: 'extrude-2', name: '押し出し2', suppressed: false, kind: 'extrude',
      profile: { sketchId: 'sketch-1', faceFeatureId: 'face-2' },
      distance: { source: '69', value: 69, display: '69' }, reversed: false, symmetric: false,
      end: { kind: 'throughTarget', targetFeatureId: 'extrude-1' },
    });
  }

  function documentTextOf(bytes: Uint8Array): string {
    const entry = unzipSync(bytes)[PCAD_DOCUMENT_ENTRY];
    if (entry === undefined) throw new Error('document.json がありません');
    return strFromU8(entry);
  }

  it('種類と対象の id がそのまま往復する', () => {
    const document = cutterDocument();
    const bytes = writePcadFile(document, { savedAt: SAVED_AT });
    expect(documentTextOf(bytes)).toContain('"throughTarget"');
    const read = expectOk(readPcadFile(bytes));
    const solid = read.document.solids.find((feature) => feature.id === 'extrude-2');
    expect(solid).toEqual(document.solids.find((feature) => feature.id === 'extrude-2'));
    expect(solid?.kind === 'extrude' ? solid.end : undefined).toEqual({ kind: 'throughTarget', targetFeatureId: 'extrude-1' });
  });

  // 欄が無いのは documentJson.ts の約束どおり missingField、形が違うのは invalidField。
  it.each([
    ['対象の id が無い', '"targetFeatureId": "extrude-1"', '"other": "extrude-1"', 'missingField'],
    ['対象の id が数', '"targetFeatureId": "extrude-1"', '"targetFeatureId": 1', 'invalidField'],
    ['対象の id が空', '"targetFeatureId": "extrude-1"', '"targetFeatureId": ""', 'invalidField'],
    ['知らない種類', '"kind": "throughTarget"', '"kind": "throughAll"', 'invalidField'],
  ])('%s文書は理由つきで断る', (_title, from, to, code) => {
    const entries = unzipSync(writePcadFile(cutterDocument(), { savedAt: SAVED_AT }));
    const original = entries[PCAD_DOCUMENT_ENTRY];
    if (original === undefined) throw new Error('document.json がありません');
    const text = strFromU8(original);
    const pattern = new RegExp(from.replace(': ', ':\\s*'));
    const broken = text.replace(pattern, to);
    expect(broken).not.toBe(text);
    entries[PCAD_DOCUMENT_ENTRY] = strToU8(broken);
    expect(readPcadFile(zipSync(entries))).toMatchObject({ ok: false, error: { code } });
  });
});

/*
 * EX-04 W3 閉じた輪郭の切断の残す側の保存と読み込み(UNEXECUTED until Root runs it)。
 * 残す側は演算(差 = 外側、積 = 内側)で、両方は差と積の対(2 つ目だけが `pairedWith` で 1 つ目を指す)。
 * 欄があるときだけ書き、JSON と .pcad の往復で同じ定義に戻る。欄の無い以前のファイルは欄なしのまま
 * (単独の外側を残す差 = 従来の動き)。空文字列・文字列でない値は壊れた欄として断る。
 */
describe('閉じた輪郭の切断の残す側(差・積・対の結び)を保存・読み込みする', () => {
  const OUTSIDE = {
    id: 'subtract-1', name: '差1', suppressed: false, kind: 'boolean' as const, operation: 'subtract' as const,
    targetFeatureId: 'extrude-1', toolFeatureId: 'extrude-2', requireRemoval: true as const,
  };

  function pairDocument(): PartDocument {
    const inside = { ...OUTSIDE, id: 'intersect-1', name: '積1', operation: 'intersect' as const, pairedWith: OUTSIDE.id };
    return appendSolid(appendSolid(createEmptyPartDocument(), OUTSIDE), inside);
  }

  function documentTextOf(bytes: Uint8Array): string {
    const entry = unzipSync(bytes)[PCAD_DOCUMENT_ENTRY];
    if (entry === undefined) throw new Error('document.json がありません');
    return strFromU8(entry);
  }

  it('JSON と .pcad の往復で差・積・対の結びがそのまま戻り、結びは 2 つ目にだけ書く', () => {
    const document = pairDocument();
    const parsed = parseDocument(serializeDocument(document, { savedAt: SAVED_AT }));
    if (!parsed.ok) throw new Error(`JSON を読めませんでした: ${parsed.error.code}`);
    expect(parsed.document.solids).toEqual(document.solids);
    const bytes = writePcadFile(document, { savedAt: SAVED_AT });
    const text = documentTextOf(bytes);
    expect(text.match(/"pairedWith"/g)).toHaveLength(1);
    const read = expectOk(readPcadFile(bytes));
    expect(read.document.solids).toEqual(document.solids);
    // 読み込んだ文書をもう一度保存しても同じ中身(欄が増えも減りもしない)。
    expect(documentTextOf(writePcadFile(read.document, { savedAt: SAVED_AT }))).toBe(text);
    const inside = read.document.solids.find((feature) => feature.id === 'intersect-1');
    expect(inside).toMatchObject({ kind: 'boolean', operation: 'intersect', requireRemoval: true, pairedWith: 'subtract-1' });
  });

  it('欄の無い以前のファイルは欄なしのまま読み、単独の外側を残す差のまま(従来の動き)', () => {
    const before = appendSolid(createEmptyPartDocument(), OUTSIDE);
    const bytes = writePcadFile(before, { savedAt: SAVED_AT });
    expect(documentTextOf(bytes).includes('pairedWith')).toBe(false);
    const read = expectOk(readPcadFile(bytes));
    const solid = read.document.solids.find((feature) => feature.id === OUTSIDE.id);
    expect(solid).toEqual(OUTSIDE);
    expect(solid !== undefined && 'pairedWith' in solid).toBe(false);
    const parsed = parseDocument(serializeDocument(before, { savedAt: SAVED_AT }));
    if (!parsed.ok) throw new Error(`JSON を読めませんでした: ${parsed.error.code}`);
    expect(parsed.document.solids).toEqual(before.solids);
  });

  it.each([['""'], ['1'], ['null'], ['true']])('pairedWith が %s の文書は JSON でも .pcad でも壊れた欄として断る', (value) => {
    const entries = unzipSync(writePcadFile(pairDocument(), { savedAt: SAVED_AT }));
    const original = entries[PCAD_DOCUMENT_ENTRY];
    if (original === undefined) throw new Error('document.json がありません');
    const text = strFromU8(original);
    const broken = text.replace(/"pairedWith":\s*"subtract-1"/, `"pairedWith": ${value}`);
    expect(broken).not.toBe(text);
    entries[PCAD_DOCUMENT_ENTRY] = strToU8(broken);
    expect(readPcadFile(zipSync(entries))).toMatchObject({ ok: false, error: { code: 'invalidField' } });
    expect(parseDocument(broken)).toMatchObject({ ok: false, error: { code: 'invalidField' } });
  });
});

/**
 * 10 巻を超えるらせんを分けて作るのに伴う、前の版の組立の参照の選び直しの印(組立の版 34)。
 * 抱えた部品(part-1)は巻数を変えるばね(spring-1)1 本。合致 1 本の a が spring-1 の面を名前なしで指す。
 */
describe('10 巻を超えるらせんの選び直しの印(組立。版 34)', () => {
  const value = (n: number) => ({ source: String(n), value: n, display: String(n) });
  const springFace: SubShapeRef = { bodyFeatureId: 'spring-1', index: 3,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200, position: [0, 0, 10], axis: [0, 0, 1], radius: null } };

  function springPart(turns: number): PartDocument {
    const spring: PartDocument['solids'][number] = { id: 'spring-1', kind: 'spring', name: 'ばね1', suppressed: false,
      origin: { sketchId: 'sketch-1', pointFeatureId: 'point-1' }, axis: { kind: 'world', axis: 'z' },
      tiltAngle: value(0), tiltAzimuth: value(0), length: value(turns * 5), pitch: value(5), turns: value(turns),
      derived: 'length', coilDiameter: value(20), wireDiameter: value(2), handedness: 'right' };
    return { ...createEmptyPartDocument(), schemaVersion: 24, solids: [spring] };
  }

  function component(id: string, source: AssemblyDocument['components'][number]['source']): AssemblyDocument['components'][number] {
    return { id, name: `${id}:1`, source, placement: { position: [value(0), value(0), value(0)], rotation: [0, 0, 0, 1] },
      fixed: id === 'component-1', visible: true, suppressed: false };
  }

  /** 合致の a を component-1 の ref にした組立(b は component-2 の原点の XY 平面)。 */
  function helixAssembly(ref: SubShapeRef, first: AssemblyDocument['components'][number]['source'] = { kind: 'part', partRef: 'part-1' }): AssemblyDocument {
    return { ...createAssemblyDocument('組立1'),
      components: [component('component-1', first), component('component-2', { kind: 'part', partRef: 'part-2' })],
      mates: [{ id: 'mate-1', name: '合致1', kind: 'coincident', a: { kind: 'subShape', componentId: 'component-1', ref },
        b: { kind: 'origin', componentId: 'component-2', element: 'xy' }, value: value(5), flipped: true, suppressed: false }] };
  }

  /** helixAssembly に、抱えた部品 part-2(component-2)の面 2 つと辺の溶接(溶け込みは component-3)を足した組立(版 33 の欄)。 */
  function weldedAssembly(): AssemblyDocument {
    const document = helixAssembly(springFace);
    const face = (bodyFeatureId: string): SubShapeRef => ({ ...springFace, bodyFeatureId, index: 0 });
    const bead = component('component-3', { kind: 'standardPart', catalog: 'filletWeld', size: 'fixture', options: {},
      catalogRevision: 'test-catalog', generatorRevision: 'test-generator' });
    return { ...document, components: [...document.components, bead],
      jointOccurrenceConnections: [{ kind: 'weld', firstPath: ['component-2'], secondPath: ['component-2'], componentIds: [bead.id],
        bodyWeld: { shape: 'straight', firstFace: face('body-1'), secondFace: face('body-2'),
          edge: { bodyFeatureId: 'body-1', index: 0, fingerprint: { kind: 'edge', curveKind: 'line', length: 10,
            position: [0, 0, 0], axis: null, radius: null } } } }] };
  }

  function write(document: AssemblyDocument, parts: ReadonlyMap<string, PartDocument>): Promise<Uint8Array> {
    return writePcadaFile(document, { savedAt: SAVED_AT, parts });
  }

  function springParts(turns: number): ReadonlyMap<string, PartDocument> {
    return new Map([['part-1', springPart(turns)], ['part-2', createEmptyPartDocument()]]);
  }

  async function open(bytes: Uint8Array): Promise<Extract<ReadPcadaFileResult, { readonly ok: true }>> {
    const result = await readPcadaFile(bytes);
    if (!result.ok) throw new Error(`読み込みに失敗しました: ${result.error.code} / ${result.error.message}`);
    return result;
  }

  /**
   * 前の版のアプリが書いた組立(本体の版 22。30・33 は、らせんを分けて作る前の main がベルト・チェーン・溶接で書く版)。
   * 抱えた部品の文字列は今の書き手のまま。
   */
  function older(bytes: Uint8Array, schema = 22): Uint8Array {
    const entries = unzipSync(bytes);
    const original = entries[PCAD_DOCUMENT_ENTRY];
    if (original === undefined) throw new Error('document.json がありません');
    const envelope: unknown = JSON.parse(strFromU8(original));
    if (typeof envelope !== 'object' || envelope === null) throw new Error('封筒がありません');
    const document: unknown = Reflect.get(envelope, 'document');
    if (typeof document !== 'object' || document === null) throw new Error('文書がありません');
    entries[PCAD_DOCUMENT_ENTRY] = strToU8(JSON.stringify({ ...envelope, schema, document: { ...document, schemaVersion: schema } }));
    return zipSync(entries);
  }

  it('版 22 の組立で 24 巻のばねを指す名前の無い合致に印が付き、書くと版 34 で印が残る', async () => {
    const opened = await open(older(await write(helixAssembly(springFace), springParts(24))));
    expect(opened.document.schemaVersion).toBe(22);
    expect(opened.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1',
      ref: { ...springFace, reselect: 'helixSplit' } });
    expect(countHelixSplitMarks(opened.document)).toBe(1);
    const reopened = await open(await write(opened.document, opened.parts));
    expect(reopened.document.schemaVersion).toBe(34);
    expect(reopened.document.mates).toEqual(opened.document.mates);
  });

  it('選び直した合致は版 34 で書き、開き直しても印は付かない(また外れない)', async () => {
    const opened = await open(older(await write(helixAssembly(springFace), springParts(24))));
    const picked: SubShapeRef = { ...springFace, index: 5 };
    const reselected: AssemblyDocument = { ...opened.document, mates: opened.document.mates.map((mate): AssemblyDocument['mates'][number] => ({
      ...mate, a: { kind: 'subShape', componentId: 'component-1', ref: picked } })) };
    const reopened = await open(await write(reselected, opened.parts));
    expect(reopened.document.schemaVersion).toBe(34);
    expect(reopened.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1', ref: picked });
    expect(countHelixSplitMarks(reopened.document)).toBe(0);
  });

  it('8 巻のばね(10 巻以下は 1 本の辺のまま)の組立は版 22 のまま書き、印を付けずに同じ文書を読む', async () => {
    const document = helixAssembly(springFace);
    const opened = await open(older(await write(document, springParts(8))));
    expect(opened.document).toEqual(document);
    expect((await open(await write(document, springParts(8)))).document.schemaVersion).toBe(22);
  });

  it('24 巻と 8 巻のばね(どちらも立体の id は spring-1)を組んだ組立では、24 巻の側の合致だけに印が付く', async () => {
    const parts = new Map([['part-1', springPart(24)], ['part-2', springPart(8)]]);
    const document: AssemblyDocument = { ...helixAssembly(springFace), mates: [
      ...helixAssembly(springFace).mates,
      { id: 'mate-2', name: '合致2', kind: 'coincident', a: { kind: 'subShape', componentId: 'component-2', ref: springFace },
        b: { kind: 'origin', componentId: 'component-1', element: 'xy' }, value: value(0), flipped: false, suppressed: false }] };
    const opened = await open(older(await write(document, parts)));
    expect(opened.document.mates.map((mate) => mate.a)).toEqual([
      { kind: 'subShape', componentId: 'component-1', ref: { ...springFace, reselect: 'helixSplit' } },
      { kind: 'subShape', componentId: 'component-2', ref: springFace }]);
    expect(countHelixSplitMarks(opened.document)).toBe(1);
  });

  it('版 34 未満の組立に印が書いてあれば読まずに断る', async () => {
    const opened = await open(older(await write(helixAssembly(springFace), springParts(24))));
    const error = await readPcadaFile(older(await write(opened.document, opened.parts)));
    expect(error).toMatchObject({ ok: false, error: { code: 'notPcad' } });
  });

  it('規格部品(寸法指定のボールねじ。溝 20 巻)の立体を指す名前の無い合致にも、族の表を読んで印を付ける', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['ball-screw-specified']);
    const family = PRODUCT_CATALOG_REGISTRY.loaded('ball-screw-specified'), row = family?.rows[0];
    if (family === undefined || row === undefined) throw new Error('ball screw family is missing');
    const source = createCatalogItemSource(family, row, { shaftDiameter: '20', shaftLength: '60*2', lead: '5', grooveDepth: '1',
      endMargin: '10', nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37' });
    const built = buildStandardPartFromSource(source);
    const [body] = built === null ? [] : [...helixSplitBodies(built)];
    if (body === undefined) throw new Error('ball screw has no long helix');
    const ref: SubShapeRef = { ...springFace, bodyFeatureId: body };
    const parts = new Map([['part-2', createEmptyPartDocument()]]);
    const opened = await open(older(await write(helixAssembly(ref, source), parts)));
    expect(opened.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1', ref: { ...ref, reselect: 'helixSplit' } });
  });

  // らせんを分けて作る前の main は、ベルト・チェーンの組立を版 30、溶接の組立を版 33 で書く(分けた形の参照とは見分けられない)。
  it.each([30, 33])('分けて作る前の main が書いた版 %i の組立でも、24 巻のばねを指す名前の無い合致に印が付き、書くと版 34 になる',
    async (schema) => {
      const document = schema === 33 ? weldedAssembly() : helixAssembly(springFace);
      const opened = await open(older(await write(document, springParts(24)), schema));
      expect(opened.document.schemaVersion).toBe(schema);
      expect(opened.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1',
        ref: { ...springFace, reselect: 'helixSplit' } });
      expect(countHelixSplitMarks(opened.document)).toBe(1);
      expect((await open(await write(opened.document, opened.parts))).document.schemaVersion).toBe(34);
    });

  it('溶接の組立が長いらせんを指せば版 34 で書き、開いても印は付かない。指す合致を外して書くと溶接の版 33 へ下がる', async () => {
    const opened = await open(await write(weldedAssembly(), springParts(24)));
    expect(opened.document.schemaVersion).toBe(34);
    expect(opened.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1', ref: springFace });
    expect(countHelixSplitMarks(opened.document)).toBe(0);
    expect(opened.document.jointOccurrenceConnections).toEqual(weldedAssembly().jointOccurrenceConnections);
    const dropped = await open(await write({ ...opened.document, mates: [] }, opened.parts));
    expect(dropped.document.schemaVersion).toBe(33);
  });

  // 直角の合致を持つ組立は、らせんを分けて作る前から版 32 で書く(assemblyJson.ts:541・:543-546、workerPoseDocument.ts:16)。
  it.each([[24, 34], [8, 32]])('版 32 で書く組立(直角の合致)が %i 巻のばねを名前なしで指すと、版 %i で書く', async (turns, schema) => {
    const document: AssemblyDocument = { ...helixAssembly(springFace), mates: [...helixAssembly(springFace).mates,
      { id: 'mate-2', name: '合致2', kind: 'perpendicular', a: { kind: 'origin', componentId: 'component-1', element: 'z' },
        b: { kind: 'origin', componentId: 'component-2', element: 'x' }, flipped: false, suppressed: false }] };
    const opened = await open(await write(document, springParts(turns)));
    expect(opened.document.schemaVersion).toBe(schema);
    expect(opened.document.mates).toEqual(document.mates);
  });

  /** 上の組立と、それが component-1 に置く副組立 sub-1 を書く(抱えた部品は springParts)。 */
  function writeNested(upper: AssemblyDocument, sub: AssemblyDocument, turns: number): Promise<Uint8Array> {
    return writePcadaFile(upper, { savedAt: SAVED_AT, parts: springParts(turns), assemblies: new Map([['sub-1', sub]]) });
  }

  it('上の組立の合致が副組立の中の 24 巻のばねを名前なしで指すと、上は版 34 で書き、指さない副組立は版 22 のまま', async () => {
    const sub: AssemblyDocument = { ...createAssemblyDocument('副組立'),
      components: [component('component-1', { kind: 'part', partRef: 'part-1' })] };
    const opened = await open(await writeNested(helixAssembly(springFace, { kind: 'subAssembly', assemblyRef: 'sub-1' }), sub, 24));
    expect([opened.document.schemaVersion, opened.assemblies.get('sub-1')?.schemaVersion]).toEqual([34, 22]);
    expect(countHelixSplitMarks(opened.document)).toBe(0);
  });

  it('副組立の中の合致だけが 24 巻のばねを名前なしで指すと、副組立だけ版 34 で書き、上の組立は版 22 のまま', async () => {
    const upper: AssemblyDocument = { ...createAssemblyDocument('組立1'),
      components: [component('component-1', { kind: 'subAssembly', assemblyRef: 'sub-1' })] };
    const opened = await open(await writeNested(upper, helixAssembly(springFace), 24));
    expect([opened.document.schemaVersion, opened.assemblies.get('sub-1')?.schemaVersion]).toEqual([22, 34]);
    expect(countHelixSplitMarks(opened.assemblies.get('sub-1'))).toBe(0);
  });

  it('上の組立の合致が副組立の中の 24 巻のばねを道で指すと、上は版 35 で書き、開いても相手がそのままで印は付かない', async () => {
    const sub: AssemblyDocument = { ...createAssemblyDocument('副組立'),
      components: [component('component-1', { kind: 'part', partRef: 'part-1' })] };
    const plain = helixAssembly(springFace, { kind: 'subAssembly', assemblyRef: 'sub-1' });
    const upper: AssemblyDocument = { ...plain, mates: plain.mates.map((mate): AssemblyDocument['mates'][number] => ({ ...mate,
      a: { kind: 'subShape', componentId: 'component-1', path: ['component-1'], ref: springFace } })) };
    const opened = await open(await writeNested(upper, sub, 24));
    expect([opened.document.schemaVersion, opened.assemblies.get('sub-1')?.schemaVersion]).toEqual([35, 22]);
    expect(opened.document.mates).toEqual(upper.mates);
    expect(countHelixSplitMarks(opened.document)).toBe(0);
  });

  it('溶接の組立が副組立の中の部品も合致で指せば版 35 で書き、溶接の記録を残す。指す合致を外して書くと版 33 へ下がる', async () => {
    const welded = weldedAssembly();
    const document: AssemblyDocument = { ...welded,
      components: [...welded.components, component('component-4', { kind: 'subAssembly', assemblyRef: 'sub-1' })],
      mates: [{ id: 'mate-2', name: '合致2', kind: 'coincident',
        a: { kind: 'subShape', componentId: 'component-4', path: ['component-1'], ref: { ...springFace, bodyFeatureId: 'body-1' } },
        b: { kind: 'origin', componentId: 'component-2', element: 'xy' }, flipped: false, suppressed: false }] };
    const sub: AssemblyDocument = { ...createAssemblyDocument('副組立'),
      components: [component('component-1', { kind: 'part', partRef: 'part-2' })] };
    const opened = await open(await writeNested(document, sub, 8));
    expect(opened.document.schemaVersion).toBe(35);
    expect(opened.document.mates).toEqual(document.mates);
    expect(opened.document.jointOccurrenceConnections).toEqual(welded.jointOccurrenceConnections);
    const dropped = await open(await writePcadaFile({ ...opened.document, mates: [] },
      { savedAt: SAVED_AT, parts: opened.parts, assemblies: opened.assemblies }));
    expect(dropped.document.schemaVersion).toBe(33);
  });
});
