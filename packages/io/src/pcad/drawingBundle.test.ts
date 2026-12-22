import { describe, expect, it } from 'vitest';
import { createAssemblyDocument, createAssemblyDocumentBundle, createDrawingDocument, createEmptyPartDocument,
  createPartDocumentBundle, embedDrawingSource, embedPart, EMPTY_PART_LIBRARY, emptyDrawingSourceLibrary,
  emptyEmbeddedPartAttachments, partLibraryOfBundle, type AssemblyDocument, type DrawingDocument, type DrawingSourceInput,
  type DrawingSubShapeRef, type PartDocument } from '@pointercad/model';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { IO_LIMITS } from '../limits.js';
import { readDrawingBundle, writeDrawingBundle } from './drawingBundle.js';
import { FIXED_ENTRY_MTIME, PCAD_DOCUMENT_ENTRY, readDocumentBundle, readPcaddFile, writeDocumentBundle,
  writePcaddFile, type ReadPcaddFileResult, type WritePcaddFileOptions } from './pcadFile.js';
import { readArchive, type ArchiveReadLimits } from './readArchive.js';

const savedAt = '2026-09-10T00:00:00.000Z';
async function fixture(source: DrawingSourceInput) {
  const embedded = await embedDrawingSource(emptyDrawingSourceLibrary(), source, 'source.pcad', '', { importedAt: savedAt });
  return { document: createDrawingDocument('図面', embedded.source), source };
}
async function assemblySource(): Promise<Extract<DrawingSourceInput, { sourceKind: 'assembly' }>> {
  const attachments = { ...emptyEmbeddedPartAttachments(), shapes: new Map([['original', new Uint8Array([1, 2, 3, 4])]]) };
  const part = await embedPart(EMPTY_PART_LIBRARY, createEmptyPartDocument(), 'part.pcad', '', { attachments, importedAt: savedAt });
  return { sourceKind: 'assembly', document: createAssemblyDocument('組'), library: part.library };
}

describe('図面が参照元の部品文書と原本を一緒に保存する(P8-59/64)', () => {
  it('図面へ抱き込んだ部品の選択参照を再読込後も意味起点付きで保つ', async () => {
    const ref = { bodyFeatureId: 'box-1', index: 5,
      fingerprint: { kind: 'face' as const, surfaceKind: 'plane' as const, area: 1200,
        position: [0, 0, 20] as const, axis: [0, 0, 1] as const, radius: null },
      origin: { version: 1 as const, shapeKind: 'face' as const,
        identity: { kind: 'box-face' as const, featureId: 'box-1', role: 'top' as const } } };
    const part: PartDocument = { ...createEmptyPartDocument(),
      selectionSets: [{ id: 'top', name: 'top face', members: [{ kind: 'face', ref }] }] };
    const input = await fixture({ sourceKind: 'part', document: part });
    const saved = await writeDrawingBundle(input.document, { source: input.source, savedAt });
    const opened = await readDrawingBundle(saved);
    expect(opened).toMatchObject({ ok: true, source: { document: part } });
    if (!opened.ok || opened.source.sourceKind !== 'part') return;
    expect(opened.source.document.selectionSets[0]?.members[0]).toEqual({ kind: 'face', ref });
    expect(await writeDrawingBundle(opened.document, { source: opened.source, savedAt })).toEqual(saved);
  });
  it('新しい部品の図面を往復する', async () => {
    const input = await fixture({ sourceKind: 'part', document: createEmptyPartDocument() });
    const read = await readDrawingBundle(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    expect(read).toMatchObject({ ok: true, document: input.document, source: input.source, savedAt });
  });
  it('従来の添付なしpcaddも開ける', async () => {
    const input = await fixture({ sourceKind: 'part', document: createEmptyPartDocument() });
    expect(await readDrawingBundle(writePcaddFile(input.document, { source: input.source, savedAt }))).toMatchObject({ ok: true, document: input.document });
  });
  it('部品の未参照原本も捨てずに保存する', async () => {
    const attachments = { ...emptyEmbeddedPartAttachments(), shapes: new Map([['source-a', new Uint8Array([8, 9])]]),
      canvases: new Map([['canvas-a', new Uint8Array([10, 11])]]) };
    const input = await fixture({ sourceKind: 'part', document: createEmptyPartDocument(), attachments });
    const result = await readDrawingBundle(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    expect(result).toMatchObject({ ok: true, source: { attachments } });
  });
  it('組図の部品文書・原本・素性を再起動後にも取り出せる', async () => {
    const input = await fixture(await assemblySource());
    const read = await readDrawingBundle(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    expect(read).toMatchObject({ ok: true, source: input.source });
  });
  it('同じ名前空間にあるサブアセンブリ文書も保持する', async () => {
    const source = await assemblySource();
    if (source.library === undefined) throw new Error('Missing fixture library');
    const nested = createAssemblyDocument('内部の組');
    const input = await fixture({ ...source, library: { ...source.library, assemblies: new Map([['assembly-1', nested]]) } });
    const read = await readDrawingBundle(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    expect(read).toMatchObject({ ok: true, source: { library: { assemblies: new Map([['assembly-1', nested]]) } } });
  });
  it('同じ時刻と文書なら組図のZIP全体が一致する', async () => {
    const input = await fixture(await assemblySource());
    expect(await writeDrawingBundle(input.document, { source: input.source, savedAt }))
      .toEqual(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
  });
  it('部品の原本が書き換わったときはダイジェスト検査で断る', async () => {
    const input = await fixture(await assemblySource());
    const entries = unzipSync(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    const path = Object.keys(entries).find((key) => key.endsWith('/shapes/original.brep'));
    if (path === undefined) throw new Error('Missing fixture original');
    entries[path] = new Uint8Array([99]);
    expect(await readDrawingBundle(zipSync(entries))).toMatchObject({ ok: false });
  });
  it('欠落した部品の参照と素性を保持し、開いた後に未解決を知らせられる', async () => {
    const input = await fixture(await assemblySource());
    const entries = unzipSync(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    const path = Object.keys(entries).find((key) => key.endsWith('/parts/part-1.json'));
    if (path === undefined) throw new Error('Missing fixture part');
    delete entries[path];
    const read = await readDrawingBundle(zipSync(entries));
    expect(read).toMatchObject({ ok: true, source: { library: { parts: new Map(),
      partFiles: [{ ref: 'part-1', fileName: 'part.pcad' }] } } });
  });
  it('壊れた抱き込み文書のJSONを断る', async () => {
    const input = await fixture(await assemblySource());
    const entries = unzipSync(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    const path = Object.keys(entries).find((key) => key.endsWith('/parts/part-1.json'));
    if (path === undefined) throw new Error('Missing fixture part');
    entries[path] = strToU8('{');
    expect(await readDrawingBundle(zipSync(entries))).toMatchObject({ ok: false });
  });
  it('種類の異なる参照を誤って保存しない', async () => {
    const input = await fixture({ sourceKind: 'part', document: createEmptyPartDocument() });
    await expect(writeDrawingBundle(input.document, { source: await assemblySource(), savedAt })).rejects.toThrow('kind mismatch');
  });
  it('危険な参照名で名前空間の外へ書かない', async () => {
    const input = await fixture({ sourceKind: 'part', document: createEmptyPartDocument() });
    await expect(writeDrawingBundle({ ...input.document, source: { ...input.document.source, sourceRef: '../outside' } },
      { source: input.source, savedAt })).rejects.toThrow('reference');
  });
  it('ZIPでない入力は例外を漏らさず断る', async () => {
    expect(await readDrawingBundle(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false });
  });
});

// ---------------------------------------------------------------------------
// R06: 結合のためだけの圧縮・展開をなくした後も、出力のバイト列・読み取り結果・上限・断りが変わらない
// ---------------------------------------------------------------------------

function legacyArchiveEntries(bytes: Uint8Array): ReadonlyMap<string, Uint8Array> {
  const archive = readArchive(bytes, { shouldExtract: () => true });
  if (!archive.ok) throw new Error(archive.error.reason);
  return archive.entries;
}
function legacyAdd(entries: Zippable, name: string, bytes: Uint8Array, level: 0 | 6): void {
  Object.defineProperty(entries, name, { configurable: true, enumerable: true, writable: true,
    value: [bytes, { level, mtime: FIXED_ENTRY_MTIME }] });
}
/** R06 の前の書き手(参照元と図面を一度 ZIP にし、展開し直して結合し、もう一度 ZIP にする)。互換の基準。 */
async function legacyWriteDrawingBundle(document: DrawingDocument, options: WritePcaddFileOptions): Promise<Uint8Array> {
  const prefix = `source/${document.source.sourceRef}/`;
  const savedAt = options.savedAt ?? new Date().toISOString();
  const source = options.source;
  const bundle = source.sourceKind === 'part'
    ? createPartDocumentBundle(source.document, source.attachments)
    : createAssemblyDocumentBundle(source.document, source.library);
  const native = legacyArchiveEntries(await writeDocumentBundle(bundle, { savedAt }));
  const entries: Zippable = {};
  for (const [name, bytes] of legacyArchiveEntries(writePcaddFile(document, { ...options, savedAt }))) {
    legacyAdd(entries, name, bytes, 6);
  }
  for (const [name, bytes] of native) {
    legacyAdd(entries, name === PCAD_DOCUMENT_ENTRY ? `source/${document.source.sourceRef}.json` : `${prefix}${name}`, bytes, 6);
  }
  return zipSync(entries);
}
/** R06 の前の読み手(取り出した参照元を ZIP に作り直して部品・アセンブリの読み手へ渡す)。互換の基準。 */
async function legacyReadDrawingBundle(bytes: Uint8Array): Promise<ReadPcaddFileResult> {
  const drawing = readPcaddFile(bytes);
  if (!drawing.ok) return drawing;
  const ref = drawing.document.source.sourceRef;
  const prefix = `source/${ref}/`;
  const archive = readArchive(bytes, { shouldExtract: (name) => name === `source/${ref}.json` || name.startsWith(prefix) });
  if (!archive.ok) return { ok: false, error: { code: 'notZip', message: archive.error.reason, reason: archive.error.reason, parameters: {} } };
  const entries: Zippable = {};
  for (const [name, value] of archive.entries) {
    legacyAdd(entries, name === `source/${ref}.json` ? PCAD_DOCUMENT_ENTRY : name.slice(prefix.length), value, 0);
  }
  const parsed = await readDocumentBundle(zipSync(entries), drawing.source.sourceKind);
  if (!parsed.ok) return parsed;
  const bundle = parsed.bundle;
  const source: DrawingSourceInput = bundle.kind === 'part'
    ? { sourceKind: 'part', document: bundle.document, attachments: bundle.attachments }
    : { sourceKind: 'assembly', document: bundle.document, library: partLibraryOfBundle(bundle) };
  return { ...drawing, source };
}

const ev = (source: string, value: number) => ({ source, value, display: String(value) });
/** 式・パラメータ・添付への参照(読み込んだ形・三角形・下絵)を持つ部品文書。 */
function richPartDocument(): PartDocument {
  const base = createEmptyPartDocument();
  return {
    ...base,
    parameters: [{ name: '板厚', value: ev('2*3', 6), unit: 'mm', description: '板の厚み' }],
    configurations: base.configurations.map((configuration) => ({ ...configuration, values: { 板厚: '2*3' } })),
    solids: [
      { id: 'importedSolid-1', kind: 'importedSolid', name: '読み込んだ形1', suppressed: false, shapeRef: 'shape-1',
        source: { format: 'step', fileName: 'bracket.step', unit: 'mm', byteLength: 64, importedAt: savedAt }, bodyKind: 'solid' },
      { id: 'importedMesh-1', kind: 'importedMesh', name: '読み込んだ三角形の形1', suppressed: false, meshRef: 'mesh-1',
        source: { format: 'stl', fileName: 'cover.stl', unit: 'mm', byteLength: 84 }, triangleCount: 1 },
    ],
    canvases: [{ id: 'canvas-1', name: '下絵1', plane: 'xy', imageId: 'canvas-1', width: ev('板厚*100', 600),
      height: ev('300', 300), origin: { mode: 'absolute', x: ev('0', 0), y: ev('0', 0), z: ev('0', 0) },
      rotation: ev('0', 0), opacity: ev('0.5', 0.5), visible: true }],
  };
}
/** 圧縮がよく効く大きめの原本(展開後の大きさが圧縮後よりずっと大きい)。 */
function richAttachments(shapeBytes = 64) {
  const shape = new Uint8Array(shapeBytes);
  for (let i = 0; i < shape.length; i += 1) shape[i] = i % 7;
  return { ...emptyEmbeddedPartAttachments(),
    shapes: new Map([['shape-1', shape]]),
    meshes: new Map([['mesh-1', { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) }]]),
    canvases: new Map([['canvas-1', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])]]) };
}
async function richPartInput(shapeBytes?: number) {
  return fixture({ sourceKind: 'part', document: richPartDocument(), attachments: richAttachments(shapeBytes) });
}
async function richAssemblyInput() {
  const part = await embedPart(EMPTY_PART_LIBRARY, richPartDocument(), 'part.pcad', 'sub/part.pcad',
    { attachments: richAttachments(), importedAt: savedAt });
  const library = { ...part.library, assemblies: new Map([['assembly-1', createAssemblyDocument('内部の組')]]) };
  return fixture({ sourceKind: 'assembly', document: createAssemblyDocument('組'), library });
}
const thumbnailPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]);

describe('図面の束の保存・読込で結合のための往復をしない(R06)', () => {
  it('新しい書き手の出力は以前の書き手とバイト単位で一致する(部品・組図、サムネイルあり)', async () => {
    for (const input of [await richPartInput(), await richAssemblyInput()]) {
      const options = { source: input.source, savedAt, thumbnailPng };
      expect(await writeDrawingBundle(input.document, options)).toEqual(await legacyWriteDrawingBundle(input.document, options));
    }
  });

  it('新しい出力を以前の読み手で、以前の出力を新しい読み手で同じ結果に読める', async () => {
    for (const input of [await richPartInput(), await richAssemblyInput()]) {
      const options = { source: input.source, savedAt, thumbnailPng };
      const current = await writeDrawingBundle(input.document, options);
      const legacy = await legacyWriteDrawingBundle(input.document, options);
      const expected = await legacyReadDrawingBundle(legacy);
      expect(expected.ok).toBe(true);
      expect(await legacyReadDrawingBundle(current)).toEqual(expected);
      expect(await readDrawingBundle(legacy)).toEqual(expected);
    }
  });

  it('保存して開き直すと文書・式・参照・添付・サムネイルが同じ', async () => {
    const part = await richPartInput();
    const readPart = await readDrawingBundle(await writeDrawingBundle(part.document, { source: part.source, savedAt, thumbnailPng }));
    if (!readPart.ok || readPart.source.sourceKind !== 'part') throw new Error('部品の図面が読めない');
    expect(readPart.document).toEqual(part.document);
    expect(readPart.savedAt).toBe(savedAt);
    expect(readPart.thumbnailPng).toEqual(thumbnailPng);
    expect(readPart.source.document).toEqual(richPartDocument());
    const expected = richAttachments();
    expect(readPart.source.attachments?.shapes).toEqual(expected.shapes);
    expect(readPart.source.attachments?.meshes).toEqual(expected.meshes);
    expect(readPart.source.attachments?.canvases).toEqual(expected.canvases);
    const assembly = await richAssemblyInput();
    const readAssembly = await readDrawingBundle(await writeDrawingBundle(assembly.document, { source: assembly.source, savedAt }));
    expect(readAssembly).toMatchObject({ ok: true, document: assembly.document, source: assembly.source });
  });

  it('保存できた図面は同じ上限の読み手で必ず開け、上限を1つでも下回れば保存も読込も断る', async () => {
    const input = await richPartInput(64 * 1024);
    const bytes = await writeDrawingBundle(input.document, { source: input.source, savedAt });
    const entries = unzipSync(bytes);
    const sizes = Object.entries(entries);
    const drawingBytes = sizes.filter(([name]) => !name.startsWith('source/source-1/'))
      .reduce((sum, [, value]) => sum + value.length, 0);
    const sourceBytes = sizes.filter(([name]) => name.startsWith('source/source-1'))
      .reduce((sum, [, value]) => sum + value.length, 0);
    const exact: ArchiveReadLimits = {
      archiveCompressedBytes: bytes.length,
      archiveEntryCount: sizes.length,
      archiveEntryExpandedBytes: Math.max(...sizes.map(([, value]) => value.length)),
      archiveTotalExpandedBytes: Math.max(drawingBytes, sourceBytes),
    };
    expect(Object.keys(entries)).toContain('source/source-1.json');
    // 展開後の参照元は圧縮後の図面より大きい。読み手は参照元を ZIP に作り直さないので、
    // 圧縮後の大きさの上限は元のファイルにだけ効き、保存できた図面を開けないことはない。
    expect(sourceBytes).toBeGreaterThan(bytes.length);
    expect(await writeDrawingBundle(input.document, { source: input.source, savedAt }, exact)).toEqual(bytes);
    expect(await readDrawingBundle(bytes, { limits: exact })).toMatchObject({ ok: true, source: input.source });
    for (const key of Object.keys(exact) as (keyof ArchiveReadLimits)[]) {
      const tight = { ...exact, [key]: exact[key] - 1 };
      await expect(writeDrawingBundle(input.document, { source: input.source, savedAt }, tight)).rejects.toThrow('archiveTooLarge');
      expect(await readDrawingBundle(bytes, { limits: tight })).toMatchObject({ ok: false, error: { reason: 'archiveTooLarge' } });
    }
    expect(await readDrawingBundle(bytes)).toMatchObject({ ok: true });
    expect(IO_LIMITS.archiveEntryCount).toBe(4_096);
  });

  it('参照元の原本の CRC が合わないものを断る', async () => {
    const input = await richPartInput();
    const entries = unzipSync(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    const stored: Zippable = {};
    for (const [name, value] of Object.entries(entries)) stored[name] = [value, { level: 0, mtime: FIXED_ENTRY_MTIME }];
    const bytes = zipSync(stored);
    const shape = entries['source/source-1/shapes/shape-1.brep'];
    if (shape === undefined) throw new Error('Missing fixture shape');
    const at = bytes.findIndex((_, index) => shape.every((value, offset) => bytes[index + offset] === value));
    expect(at).toBeGreaterThan(0);
    bytes[at] = (bytes[at] ?? 0) ^ 0xff;
    expect(await readDrawingBundle(bytes)).toMatchObject({ ok: false, error: { code: 'notZip' } });
    expect(await legacyReadDrawingBundle(bytes)).toMatchObject({ ok: false, error: { code: 'notZip' } });
  });

  it('参照元の名前空間で名前を戻すと不正になる項目(空・先頭の斜線・ドライブ名)を以前と同じく断る', async () => {
    const input = await richPartInput();
    const entries = unzipSync(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    for (const name of ['source/source-1/', 'source/source-1//outside.brep', 'source/source-1/C:outside.brep']) {
      const bytes = zipSync({ ...entries, [name]: new Uint8Array([1]) });
      const expected = await legacyReadDrawingBundle(bytes);
      expect(expected).toMatchObject({ ok: false, error: { code: 'notZip' } });
      expect(await readDrawingBundle(bytes)).toEqual(expected);
    }
  });
});

/**
 * 10 巻を超えるらせんを分けて作るのに伴う、前の版の図面の参照の選び直しの印(版 30)。
 * 参照元は巻数を変えるばね(spring-1)1 本の部品。引出線注記 1 つが spring-1 の面を名前なしで指す。
 */
describe('10 巻を超えるらせんの選び直しの印(図面。版 30)', () => {
  const value = (n: number) => ({ source: String(n), value: n, display: String(n) });
  const springFace = { bodyFeatureId: 'spring-1', index: 3,
    fingerprint: { kind: 'face' as const, surfaceKind: 'plane' as const, area: 1200,
      position: [0, 0, 10] as const, axis: [0, 0, 1] as const, radius: null } };

  function springPart(turns: number): PartDocument {
    const spring: PartDocument['solids'][number] = { id: 'spring-1', kind: 'spring', name: 'ばね1', suppressed: false,
      origin: { sketchId: 'sketch-1', pointFeatureId: 'point-1' }, axis: { kind: 'world', axis: 'z' },
      tiltAngle: value(0), tiltAzimuth: value(0), length: value(turns * 5), pitch: value(5), turns: value(turns),
      derived: 'length', coilDiameter: value(20), wireDiameter: value(2), handedness: 'right' };
    return { ...createEmptyPartDocument(), schemaVersion: 24, solids: [spring] };
  }

  function withNote(document: DrawingDocument, target: DrawingDocument['annotations'][number]['target']): DrawingDocument {
    return { ...document, annotations: [{ id: 'note-1', kind: 'leaderNote', text: '注記', position: [20, 30],
      leader: [[10, 10], [20, 30]], target, height: 3.5, layerId: 'layer-5' }] };
  }

  /** 前の版のアプリが書いた図面(図面の版 22)。参照元の文字列は今の書き手のまま。 */
  function older(bytes: Uint8Array): Uint8Array {
    const entries = unzipSync(bytes);
    const original = entries[PCAD_DOCUMENT_ENTRY];
    if (original === undefined) throw new Error('document.json がありません');
    const envelope: unknown = JSON.parse(strFromU8(original));
    if (typeof envelope !== 'object' || envelope === null) throw new Error('封筒がありません');
    const document: unknown = Reflect.get(envelope, 'document');
    if (typeof document !== 'object' || document === null) throw new Error('文書がありません');
    entries[PCAD_DOCUMENT_ENTRY] = strToU8(JSON.stringify({ ...envelope, schema: 22, document: { ...document, schemaVersion: 22 } }));
    return zipSync(entries);
  }

  async function open(bytes: Uint8Array): Promise<Extract<ReadPcaddFileResult, { readonly ok: true }>> {
    const result = await readDrawingBundle(bytes);
    if (!result.ok) throw new Error(`読み込みに失敗しました: ${result.error.code} / ${result.error.message}`);
    return result;
  }

  it('版 22 の図面で 24 巻のばねを指す名前の無い注記に印が付き、書くと版 30 で印が残る', async () => {
    const input = await fixture({ sourceKind: 'part', document: springPart(24) });
    const fresh = await writeDrawingBundle(withNote(input.document, springFace), { source: input.source, savedAt });
    // 今の版で選んで書いた参照は版 30 で書き、印を付けない。
    const current = await open(fresh);
    expect(current.document.schemaVersion).toBe(30);
    expect(current.document.annotations[0].target).toEqual(springFace);
    const opened = await open(older(fresh));
    expect(opened.document.schemaVersion).toBe(22);
    expect(opened.document.annotations[0].target).toEqual({ ...springFace, reselect: 'helixSplit' });
    const reopened = await open(await writeDrawingBundle(opened.document, { source: opened.source, savedAt }));
    expect(reopened.document.schemaVersion).toBe(30);
    expect(reopened.document.annotations).toEqual(opened.document.annotations);
    // 選び直した注記は版 30 で書き、開き直しても印は付かない(また外れない)。
    const picked = { ...springFace, index: 5 };
    const reselected = await open(await writeDrawingBundle(withNote(opened.document, picked), { source: opened.source, savedAt }));
    expect(reselected.document.schemaVersion).toBe(30);
    expect(reselected.document.annotations[0].target).toEqual(picked);
    // 版 30 未満の図面に印が書いてあれば読まずに断る。
    expect(await readDrawingBundle(older(await writeDrawingBundle(opened.document, { source: opened.source, savedAt }))))
      .toMatchObject({ ok: false, error: { code: 'notPcad' } });
  });

  it('8 巻のばね(10 巻以下は 1 本の辺のまま)の図面は版 22 のまま書き、印を付けずに同じ文書を読む', async () => {
    const input = await fixture({ sourceKind: 'part', document: springPart(8) });
    const document = withNote(input.document, springFace);
    const opened = await open(await writeDrawingBundle(document, { source: input.source, savedAt }));
    expect(opened.document.schemaVersion).toBe(22);
    expect(opened.document.annotations).toEqual(document.annotations);
  });

  function placed(id: string, source: AssemblyDocument['components'][number]['source']): AssemblyDocument['components'][number] {
    return { id, name: `${id}:1`, source, placement: { position: [value(0), value(0), value(0)], rotation: [0, 0, 0, 1] },
      fixed: id === 'component-1', visible: true, suppressed: false };
  }

  /** 24 巻のばね(component-1)と 8 巻のばね(component-2)を置いた組立の参照元。どちらの部品も立体の id は spring-1。 */
  async function twoSpringSource(mates: AssemblyDocument['mates'] = []): Promise<Extract<DrawingSourceInput, { sourceKind: 'assembly' }>> {
    const long = await embedPart(EMPTY_PART_LIBRARY, springPart(24), 'long.pcad', '', { importedAt: savedAt });
    const short = await embedPart(long.library, springPart(8), 'short.pcad', '', { importedAt: savedAt });
    const document: AssemblyDocument = { ...createAssemblyDocument('組'), components: [
      placed('component-1', { kind: 'part', partRef: long.partRef }), placed('component-2', { kind: 'part', partRef: short.partRef })], mates };
    return { sourceKind: 'assembly', document, library: short.library };
  }

  function sourceTarget(document: DrawingDocument, componentId: string, ref: DrawingSubShapeRef) {
    return { kind: 'subShape' as const, viewId: 'view-1', sourceRef: document.source.sourceRef, componentId, ref };
  }

  /** spring-1 の面を名前なしで指す引出線注記。componentId は図面の参照の形(根は id、副組立の中は「親/子」の道)。 */
  function pathNote(document: DrawingDocument, id: string, componentId: string): DrawingDocument['annotations'][number] {
    return { id, kind: 'leaderNote', text: '注記', position: [20, 30], leader: [[10, 10], [20, 30]], target: springFace,
      sourceTarget: sourceTarget(document, componentId, springFace), height: 3.5, layerId: 'layer-5' };
  }

  it('24 巻と 8 巻のばね(立体の id はどちらも spring-1)の組立の図面では、24 巻の部品を指す注記だけに印が付く', async () => {
    const input = await fixture(await twoSpringSource());
    const document: DrawingDocument = { ...input.document,
      annotations: [pathNote(input.document, 'note-1', 'component-1'), pathNote(input.document, 'note-2', 'component-2')] };
    const opened = await open(older(await writeDrawingBundle(document, { source: input.source, savedAt })));
    const marked: DrawingSubShapeRef = { ...springFace, reselect: 'helixSplit' };
    expect(opened.document.annotations.map((annotation) => [annotation.target, annotation.sourceTarget])).toEqual([
      [marked, sourceTarget(input.document, 'component-1', marked)],
      [springFace, sourceTarget(input.document, 'component-2', springFace)]]);
  });

  it('副組立の中の 8 巻のばねを「親/子」の道で指す注記には印が付かず、根に置いた 24 巻のばねを指す注記にだけ付く', async () => {
    const long = await embedPart(EMPTY_PART_LIBRARY, springPart(24), 'long.pcad', '', { importedAt: savedAt });
    const short = await embedPart(long.library, springPart(8), 'short.pcad', '', { importedAt: savedAt });
    const child: AssemblyDocument = { ...createAssemblyDocument('子'), components: [placed('inner-1', { kind: 'part', partRef: short.partRef })] };
    const document: AssemblyDocument = { ...createAssemblyDocument('組'), components: [
      placed('component-1', { kind: 'subAssembly', assemblyRef: 'child' }), placed('component-2', { kind: 'part', partRef: long.partRef })] };
    const input = await fixture({ sourceKind: 'assembly', document,
      library: { ...short.library, assemblies: new Map([['child', child]]) } });
    // 道の文字列は組立の描画層が作る形(ui/viewport/createAssemblyLayer.ts:267 の `${親}/${子の id}`)。
    const drawing: DrawingDocument = { ...input.document, annotations: [
      pathNote(input.document, 'note-1', 'component-1/inner-1'), pathNote(input.document, 'note-2', 'component-2')] };
    const opened = await open(older(await writeDrawingBundle(drawing, { source: input.source, savedAt })));
    const marked: DrawingSubShapeRef = { ...springFace, reselect: 'helixSplit' };
    expect(opened.document.annotations.map((annotation) => [annotation.target, annotation.sourceTarget])).toEqual([
      [springFace, sourceTarget(input.document, 'component-1/inner-1', springFace)],
      [marked, sourceTarget(input.document, 'component-2', marked)]]);
  });

  it('図面が抱えた前の版の組立の参照を選び直して保存すると、元の組立は版 34 で書き、開き直しても印は付かない', async () => {
    const mate = (ref: DrawingSubShapeRef): AssemblyDocument['mates'][number] => ({ id: 'mate-1', name: '合致1', kind: 'coincident',
      a: { kind: 'subShape', componentId: 'component-1', ref }, b: { kind: 'origin', componentId: 'component-2', element: 'xy' },
      value: value(5), flipped: true, suppressed: false });
    const input = await fixture(await twoSpringSource([mate(springFace)]));
    const entries = unzipSync(await writeDrawingBundle(input.document, { source: input.source, savedAt }));
    // 前の版のアプリが書いた元の組立(版 22)にする。
    const name = `source/${input.document.source.sourceRef}.json`, original = entries[name];
    if (original === undefined) throw new Error('元の組立がありません');
    const envelope: unknown = JSON.parse(strFromU8(original));
    const saved: unknown = typeof envelope === 'object' && envelope !== null ? Reflect.get(envelope, 'document') : undefined;
    if (typeof envelope !== 'object' || envelope === null || typeof saved !== 'object' || saved === null) throw new Error('封筒がありません');
    entries[name] = strToU8(JSON.stringify({ ...envelope, schema: 22, document: { ...saved, schemaVersion: 22 } }));
    const opened = await open(zipSync(entries));
    if (opened.source.sourceKind !== 'assembly') throw new Error('元が組立ではありません');
    expect(opened.source.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1',
      ref: { ...springFace, reselect: 'helixSplit' } });
    const picked = { ...springFace, index: 5 };
    const source = { ...opened.source, document: { ...opened.source.document, mates: [mate(picked)] } };
    const reopened = await open(await writeDrawingBundle(opened.document, { source, savedAt }));
    if (reopened.source.sourceKind !== 'assembly') throw new Error('元が組立ではありません');
    expect(reopened.source.document.schemaVersion).toBe(34);
    expect(reopened.source.document.mates[0].a).toEqual({ kind: 'subShape', componentId: 'component-1', ref: picked });
  });

  // 図面の版は図面の参照だけで決め(drawingHelixSplit.ts:65-73。長いらせんを指せば 30)、元の組立の版 34 には揃えない。
  it.each([['component-1', 30, 34], ['component-2', 22, 22]] as const)(
    '図面の注記と元の組立の合致が %s のばねを名前なしで指す図面の束は、図面を版 %i・元の組立を版 %i で書く',
    async (componentId, drawingSchema, sourceSchema) => {
      const other = componentId === 'component-1' ? 'component-2' : 'component-1';
      const input = await fixture(await twoSpringSource([{ id: 'mate-1', name: '合致1', kind: 'coincident',
        a: { kind: 'subShape', componentId, ref: springFace }, b: { kind: 'origin', componentId: other, element: 'xy' },
        value: value(5), flipped: true, suppressed: false }]));
      const drawing: DrawingDocument = { ...input.document, annotations: [pathNote(input.document, 'note-1', componentId)] };
      const opened = await open(await writeDrawingBundle(drawing, { source: input.source, savedAt }));
      if (opened.source.sourceKind !== 'assembly') throw new Error('元が組立ではありません');
      expect([opened.document.schemaVersion, opened.source.document.schemaVersion]).toEqual([drawingSchema, sourceSchema]);
      expect(opened.document.annotations).toEqual(drawing.annotations);
    });
});
