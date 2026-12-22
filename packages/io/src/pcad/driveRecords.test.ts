/**
 * ベルト・チェーンの記録(Q-02)の保存の形。記録を使った組立の文書だけが版 30 を名乗り、記録を使わない文書は今と同じ版とバイトで書く
 * (版 29 以下のままなので、読める上限が 29 の前の版でも開ける)。版 23・27〜29 と同じ「使ったファイルだけ新しい版」。
 * 記録は入力だけを持ち、部品の id が文書に無い記録や、種類と輪の大きさが合わない記録は断らずに読む(作り直しが理由を出す)。
 */
import {
  addComponent, createAssemblyDocument, createAssemblyDocumentBundle, createComponentFor, createDrawingDocument, DRIVE_RECORDS_SCHEMA,
  buildBom, createCatalogItemSource, EMPTY_PART_LIBRARY, PRODUCT_CATALOG_REGISTRY, PRODUCT_DRIVE_CATALOG,
  type AssemblyComponent, type AssemblyDocument, type DriveRecord,
} from '@pointercad/model';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { ArchiveReadSource } from './archiveReadSource.js';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { readDrawingBundle, readDrawingFromSource, writeDrawingBundle } from './drawingBundle.js';
import { readAssemblyFromSource, readDocumentBundle, writeDocumentBundle } from './pcadFile.js';
import { PCAD_MAX_SCHEMA_VERSION } from './schema.js';
import { pcadWriteDiagnosticOf } from './writeDiagnostic.js';

const SAVED_AT = '2026-12-07T00:00:00.000Z';
/** 記録を持たない文書が名乗れる最も新しい版(30 の 1 つ前)。 */
const BEFORE_DRIVES = DRIVE_RECORDS_SCHEMA - 1;

const BELT: DriveRecord = { id: 'drive-1', kind: 'timingBelt',
  members: [{ componentId: 'pulley-1', axis: { kind: 'origin', componentId: 'pulley-1', element: 'z' },
    size: { type: 'toothedPulley', toothCount: 20, pitch: 5 } }, { componentId: 'pulley-2' }],
  designation: { profile: 'profile-a', width: 'width-a' }, selection: 100, componentIds: ['belt-1'] };
const CHAIN: DriveRecord = { id: 'drive-2', kind: 'rollerChain',
  members: [{ componentId: 'sprocket-1' }, { componentId: 'sprocket-2', size: { type: 'sprocket', toothCount: 30, pitch: 12 } },
    { componentId: 'idler-1', size: { type: 'referenceDiameter', diameter: 40, lineOffset: -2.5 } }],
  designation: { profile: 'chain-a' }, selection: 120, componentIds: [] };
const RIBBED: DriveRecord = { id: 'drive-3', kind: 'vRibbedBelt',
  members: [{ componentId: 'pulley-3', size: { type: 'referenceDiameter', diameter: 80 } }, { componentId: 'pulley-4' }],
  designation: { profile: 'rib-a', ribCount: 6 }, selection: 1250.5, componentIds: ['belt-2'] };
const COMPONENT_IDS = ['pulley-1', 'pulley-2', 'belt-1', 'sprocket-1', 'sprocket-2', 'idler-1', 'pulley-3', 'pulley-4', 'belt-2'];

function component(id: string): AssemblyComponent {
  const zero = { source: '0', value: 0, display: '0' };
  return { id, name: `${id}:1`, source: { kind: 'part', partRef: 'part-1' },
    placement: { position: [zero, zero, zero], rotation: [0, 0, 0, 1] }, fixed: false, visible: true, suppressed: false };
}

function parts(schemaVersion: number): AssemblyDocument {
  return { ...createAssemblyDocument('伝動'), schemaVersion, components: COMPONENT_IDS.map(component) };
}

function withDrives(drives: readonly DriveRecord[], schemaVersion = DRIVE_RECORDS_SCHEMA): AssemblyDocument {
  return { ...parts(schemaVersion), drives };
}

function write(document: AssemblyDocument): string {
  return writeAssemblyDocument(document, { savedAt: SAVED_AT });
}

function reopened(text: string): AssemblyDocument {
  const result = readAssemblyDocument(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
}

/** 書いた文字の封筒(欄の名前と値)。 */
function savedEnvelope(text: string): Record<string, unknown> {
  const saved: unknown = JSON.parse(text);
  if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) throw new Error('封筒が読めません');
  return Object.fromEntries(Object.entries(saved));
}

/** 書いた文字の文書の中身(欄の名前と値)。 */
function savedBody(text: string): Record<string, unknown> {
  const body = savedEnvelope(text)['document'];
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('文書が読めません');
  return Object.fromEntries(Object.entries(body));
}

function envelope(schema: number, body: Record<string, unknown>): string {
  return JSON.stringify({ schema, kind: 'assembly', app: 'PointerCAD', savedAt: SAVED_AT,
    document: { ...body, schemaVersion: schema }, partFiles: [] });
}

it('開き直した歯付きベルトの部品表は保存した名前と実際の呼び・歯数を保つ', async () => {
  const profile = PRODUCT_DRIVE_CATALOG.profiles.find(({ row }) => row.key === 'XL');
  if (profile === undefined) throw new Error('XL が登録されていません');
  await PRODUCT_CATALOG_REGISTRY.ensure([profile.family.id]);
  const source = createCatalogItemSource(profile.family, profile.row,
    { pulleyTeeth0: '20', pulleyTeeth1: '20', teeth: '100', width: '7.9' });
  const document = { ...createAssemblyDocument('伝動'), components: [
    { ...component('belt-1'), source, name: '交換用ベルト' },
    { ...component('belt-2'), source, name: '予備ベルト' },
  ] };
  const bomInputs = { partKeys: new Map(), bodies: new Map() };
  const text = write(document);
  const opened = reopened(text);
  expect(write(opened)).toBe(text);
  const rows = buildBom(opened, bomInputs);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    name: '交換用ベルト', quantity: 2,
    standardDetails: { number: profile.row.standardLabel, mechanical: { designation: 'XL', teeth: 100, widthMm: 7.9 } },
  });
});

function rangeOf(bytes: Uint8Array): ArchiveReadSource {
  return { size: bytes.length, read: (offset, length) => Promise.resolve(bytes.slice(offset, offset + length)) };
}

function thrown(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('断られませんでした');
}

/** 型どおりでない記録の並び(文書の drives の欄に入れる値)と、断りの符号。 */
const INVALID: readonly (readonly [string, unknown, 'invalidField' | 'missingField'])[] = [
  ['並びでない', { ...BELT }, 'invalidField'],
  ['id が空', [{ ...BELT, id: '' }], 'invalidField'],
  ['id が重なる', [BELT, { ...CHAIN, id: 'drive-1' }], 'invalidField'],
  ['知らない種類', [{ ...BELT, kind: 'flatBelt' }], 'invalidField'],
  ['掛ける部品が 1 つ', [{ ...BELT, members: [BELT.members[0]] }], 'invalidField'],
  ['同じ部品を 2 度掛ける', [{ ...BELT, members: [BELT.members[0], { componentId: 'pulley-1' }] }], 'invalidField'],
  ['掛ける部品の id が空', [{ ...BELT, members: [BELT.members[0], { componentId: '' }] }], 'invalidField'],
  ['軸の対象が別の部品', [{ ...BELT, members: [{ componentId: 'pulley-1', axis: { kind: 'origin', componentId: 'pulley-2', element: 'z' } },
    { componentId: 'pulley-2' }] }], 'invalidField'],
  ['歯数が 0', [{ ...BELT, members: [{ componentId: 'pulley-1', size: { type: 'toothedPulley', toothCount: 0, pitch: 5 } },
    { componentId: 'pulley-2' }] }], 'invalidField'],
  ['歯数が整数でない', [{ ...CHAIN, members: [{ componentId: 'sprocket-1', size: { type: 'sprocket', toothCount: 17.5, pitch: 12 } },
    { componentId: 'sprocket-2' }] }], 'invalidField'],
  ['ピッチが負', [{ ...BELT, members: [{ componentId: 'pulley-1', size: { type: 'toothedPulley', toothCount: 20, pitch: -5 } },
    { componentId: 'pulley-2' }] }], 'invalidField'],
  ['径が 0', [{ ...RIBBED, members: [{ componentId: 'pulley-3', size: { type: 'referenceDiameter', diameter: 0 } },
    { componentId: 'pulley-4' }] }], 'invalidField'],
  ['知らない輪の大きさの種類', [{ ...RIBBED, members: [{ componentId: 'pulley-3', size: { type: 'outerDiameter', diameter: 80 } },
    { componentId: 'pulley-4' }] }], 'invalidField'],
  ['呼びが空', [{ ...BELT, designation: { profile: '', width: 'width-a' } }], 'invalidField'],
  ['歯付きベルトに幅の呼びが無い', [{ ...BELT, designation: { profile: 'profile-a' } }], 'missingField'],
  ['V ベルトが幅の呼びを持つ', [{ ...BELT, kind: 'vBelt', designation: { profile: 'v-a', width: 'width-a' }, selection: 1000 }], 'invalidField'],
  ['チェーンがリブの数を持つ', [{ ...CHAIN, designation: { profile: 'chain-a', ribCount: 2 } }], 'invalidField'],
  ['V リブドにリブの数が無い', [{ ...RIBBED, designation: { profile: 'rib-a' } }], 'missingField'],
  ['リブの数が整数でない', [{ ...RIBBED, designation: { profile: 'rib-a', ribCount: 2.5 } }], 'invalidField'],
  ['リンク数が整数でない', [{ ...CHAIN, selection: 120.5 }], 'invalidField'],
  ['長さが 0', [{ ...RIBBED, selection: 0 }], 'invalidField'],
  ['作った部品の id が重なる', [{ ...BELT, componentIds: ['belt-1', 'belt-1'] }], 'invalidField'],
  ['作った部品が掛ける部品と同じ', [{ ...BELT, componentIds: ['pulley-2'] }], 'invalidField'],
  ['同じ作った部品を 2 つの記録が持つ', [BELT, { ...RIBBED, componentIds: ['belt-1'] }], 'invalidField'],
  ['決めた長さが文字', [{ ...BELT, selection: '100' }], 'invalidField'],
  ['歯数が null', [{ ...BELT, members: [{ componentId: 'pulley-1', size: { type: 'toothedPulley', toothCount: null, pitch: 5 } },
    { componentId: 'pulley-2' }] }], 'invalidField'],
  ['線の差が文字', [{ ...RIBBED, members: [{ componentId: 'pulley-3', size: { type: 'referenceDiameter', diameter: 80, lineOffset: '-2' } },
    { componentId: 'pulley-4' }] }], 'invalidField'],
  ['作った部品の id が数', [{ ...BELT, componentIds: [1] }], 'invalidField'],
  ['掛ける部品が並びでない', [{ ...BELT, members: { first: BELT.members[0], second: BELT.members[1] } }], 'invalidField'],
  ['作った部品が並びでない', [{ ...BELT, componentIds: 'belt-1' }], 'invalidField'],
  ['呼びが無い', [{ id: BELT.id, kind: BELT.kind, members: BELT.members, selection: BELT.selection, componentIds: BELT.componentIds }],
    'invalidField'],
];

describe('ベルト・チェーンの記録の保存の形 30', () => {
  it('記録を使わない文書は版 22〜29 のどれも欄を書かず、空の記録でも同じバイトで、開き直しても版とバイトが変わらない', () => {
    for (let schemaVersion = 22; schemaVersion <= BEFORE_DRIVES; schemaVersion += 1) {
      const original = write(parts(schemaVersion));
      expect(original).not.toContain('"drives"');
      expect(savedEnvelope(original)['schema']).toBe(schemaVersion);
      expect(write({ ...parts(schemaVersion), drives: [] })).toBe(original);
      const document = reopened(original);
      expect(document.schemaVersion).toBe(schemaVersion);
      expect(Object.hasOwn(document, 'drives')).toBe(false);
      expect(write(document)).toBe(original);
    }
  });

  it('記録を使った文書は版 30 を名乗って記録を往復し、保存し直しても同じバイト', () => {
    const text = write(withDrives([BELT, CHAIN, RIBBED]));
    expect(savedEnvelope(text)['schema']).toBe(DRIVE_RECORDS_SCHEMA);
    expect(savedBody(text)['drives']).toEqual([BELT, CHAIN, RIBBED]);
    const document = reopened(text);
    expect(document.drives).toEqual([BELT, CHAIN, RIBBED]);
    expect(write(document)).toBe(text);
  });

  it('記録の欄は決まった順で書く(欄の並びが違う入力からも同じバイト)', () => {
    const shuffled: DriveRecord = { componentIds: BELT.componentIds, selection: BELT.selection,
      designation: { width: 'width-a', profile: 'profile-a' },
      members: [{ size: { pitch: 5, toothCount: 20, type: 'toothedPulley' }, axis: { element: 'z', componentId: 'pulley-1', kind: 'origin' },
        componentId: 'pulley-1' }, { componentId: 'pulley-2' }],
      kind: 'timingBelt', id: 'drive-1' };
    expect(write(withDrives([shuffled]))).toBe(write(withDrives([BELT])));
  });

  it('版 29 以下を名乗る文書の記録は書かずに断り、理由に必要な版を持つ', () => {
    const caught = thrown(() => write(withDrives([BELT], BEFORE_DRIVES)));
    expect(pcadWriteDiagnosticOf(caught)).toMatchObject({ code: 'requiresVersion', field: 'drives',
      requiredVersion: DRIVE_RECORDS_SCHEMA, actualVersion: BEFORE_DRIVES });
    expect(() => write(withDrives([{ ...BELT, members: [BELT.members[0]] }]))).toThrow(/Invalid drive record/u);
  });

  it('版 29 以下の封筒に記録の欄があれば移行の前に断り、封筒が 30 でも文書が 29 を名乗れば断る', () => {
    const body = savedBody(write(withDrives([BELT])));
    for (const schema of [21, 22, BEFORE_DRIVES]) {
      const result = readAssemblyDocument(envelope(schema, body));
      if (result.ok) throw new Error('古い版を名乗る記録が読み込まれました');
      expect(result.error.code).toBe('notPcad');
      expect(result.error.message).toContain(String(DRIVE_RECORDS_SCHEMA));
    }
    const mismatch = JSON.stringify({ schema: DRIVE_RECORDS_SCHEMA, kind: 'assembly', app: 'PointerCAD', savedAt: SAVED_AT,
      document: { ...body, schemaVersion: BEFORE_DRIVES }, partFiles: [] });
    expect(readAssemblyDocument(mismatch)).toMatchObject({ ok: false, error: { code: 'invalidField' } });
  });

  it('読める上限は 30 以上で、記録の無い版 30 の文書も開ける', () => {
    expect(PCAD_MAX_SCHEMA_VERSION).toBeGreaterThanOrEqual(DRIVE_RECORDS_SCHEMA);
    expect(reopened(write(parts(DRIVE_RECORDS_SCHEMA))).schemaVersion).toBe(DRIVE_RECORDS_SCHEMA);
  });

  it('文書に無い部品を指す記録と、種類と輪の大きさが合わない記録は、ファイル全体を断らずに読む', () => {
    const loose: DriveRecord = { ...BELT, members: [{ componentId: 'gone-1', size: { type: 'referenceDiameter', diameter: 30 } },
      { componentId: 'gone-2', size: { type: 'sprocket', toothCount: 15, pitch: 8 } }], componentIds: ['gone-3'] };
    const document: AssemblyDocument = { ...createAssemblyDocument('伝動'), schemaVersion: DRIVE_RECORDS_SCHEMA, drives: [loose] };
    expect(reopened(write(document)).drives).toEqual([loose]);
  });

  it('子組立の記録を、束と組図の参照元の中で往復させ、親と図面の版は従来のままにする', async () => {
    const child: AssemblyDocument = { ...createAssemblyDocument('子'), schemaVersion: DRIVE_RECORDS_SCHEMA, drives: [BELT] };
    const empty = createAssemblyDocument('親');
    const parent = addComponent(empty, createComponentFor(empty, { kind: 'subAssembly', assemblyRef: 'child' }, { partName: '子' }));
    const library = { ...EMPTY_PART_LIBRARY, assemblies: new Map([['child', child]]) };
    const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(parent, library), { savedAt: SAVED_AT });
    const expected = await readDocumentBundle(bytes, 'assembly');
    expect(expected).toMatchObject({ ok: true, bundle: { document: { schemaVersion: empty.schemaVersion },
      embeddedAssemblies: new Map([['child', { kind: 'assembly', document: child }]]) } });
    await expect(readAssemblyFromSource(rangeOf(bytes))).resolves.toEqual(expected);

    const drawing = createDrawingDocument('組図', { sourceKind: 'assembly', sourceRef: 'source', fileName: 'parent.pcada',
      path: '', contentHash: '', importedAt: SAVED_AT });
    const source = { sourceKind: 'assembly', document: parent, library } as const;
    const drawingBytes = await writeDrawingBundle(drawing, { source, savedAt: SAVED_AT });
    const reopenedDrawing = await readDrawingBundle(drawingBytes);
    expect(reopenedDrawing).toMatchObject({ ok: true, document: { schemaVersion: drawing.schemaVersion },
      source: { document: { schemaVersion: parent.schemaVersion }, library: { assemblies: new Map([['child', child]]) } } });
    await expect(readDrawingFromSource(rangeOf(drawingBytes))).resolves.toEqual(reopenedDrawing);

    // 子の封筒は 30 でも文書が 29 を名乗る記録と、壊れた子は、束と組図のどちらも子の文書の誤りとして断る。
    const entries = unzipSync(bytes), drawingEntries = unzipSync(drawingBytes);
    const childBody = savedBody(write(child));
    const olderChild = JSON.stringify({ schema: DRIVE_RECORDS_SCHEMA, kind: 'assembly', app: 'PointerCAD', savedAt: SAVED_AT,
      document: { ...childBody, schemaVersion: BEFORE_DRIVES }, partFiles: [] });
    for (const [text, code] of [[olderChild, 'invalidField'], ['{', 'invalidJson']]) {
      entries['parts/child.json'] = strToU8(text);
      drawingEntries['source/source/parts/child.json'] = strToU8(text);
      const error = { ok: false, error: { code, diagnostic: 'embeddedDocument' } };
      await expect(readAssemblyFromSource(rangeOf(zipSync(entries)))).resolves.toMatchObject(error);
      await expect(readDrawingBundle(zipSync(drawingEntries))).resolves.toMatchObject(error);
    }
  });

  it('知らない欄は捨てる', () => {
    const body = savedBody(write(withDrives([BELT])));
    const extra = { ...BELT, note: 'x', designation: { ...BELT.designation, pitch: 5 },
      members: [{ ...BELT.members[0], role: 'driver' }, BELT.members[1]] };
    const document = reopened(envelope(DRIVE_RECORDS_SCHEMA, { ...body, drives: [extra] }));
    expect(document.drives).toEqual([BELT]);
    expect(write(document)).toBe(write(withDrives([BELT])));
  });

  it.each(INVALID)('型どおりでない記録はファイル全体を断る: %s', (_label, drives, code) => {
    const body = savedBody(write(withDrives([BELT, CHAIN, RIBBED])));
    expect(readAssemblyDocument(envelope(DRIVE_RECORDS_SCHEMA, { ...body, drives }))).toMatchObject({ ok: false, error: { code } });
  });
});
