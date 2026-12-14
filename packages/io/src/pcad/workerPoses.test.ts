import {
  addComponent, ASSEMBLY_FEATURE_SCHEMA, assemblySchemaWithoutWorkerPoses, createAssemblyDocument, createAssemblyDocumentBundle,
  createComponentFor, DRIVE_RECORDS_SCHEMA, EMPTY_PART_LIBRARY, neutralWorkerPose, WORKER_POSES_SCHEMA,
  type AssemblyDocument, type DriveRecord, type WorkerPoseRecord,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { readDocumentBundle, writeDocumentBundle } from './pcadFile.js';
import { PCAD_MAX_ASSEMBLY_SCHEMA_VERSION, PCAD_SCHEMA_VERSION } from './schema.js';

const OPTIONS = { savedAt: '2026-12-10T00:00:00.000Z' };
const FIRST: WorkerPoseRecord = { id: 'worker-1', pose: { ...neutralWorkerPose(1000), position: [25, 100, -15],
  upperBody: { bend: -0.25, twist: 0.6 } } };
const SECOND: WorkerPoseRecord = { id: 'worker-2', pose: { ...neutralWorkerPose(2000), rotation: [0.3, 0.00011, -0.8],
  lowerBody: { bend: 0.12, twist: -0.25 }, joints: { ...neutralWorkerPose().joints, rightWrist: [0.27, 0, 0.22] } } };
const BELT: DriveRecord = { id: 'drive-1', kind: 'timingBelt',
  members: [{ componentId: 'pulley-1' }, { componentId: 'pulley-2' }],
  designation: { profile: 'profile-a', width: 'width-a' }, selection: 100, componentIds: ['belt-1'] };

describe('作業員の保存版', () => {
  it('作業員を使う組立だけ版31を名乗り、複数の全入力を保存して最後の作業員を除いた文書は元の形式に戻る', () => {
    const empty = createAssemblyDocument('組立');
    const draft = { ...empty, workerPoses: [FIRST, SECOND] };
    const text = writeAssemblyDocument(draft, OPTIONS);
    const parsed = readAssemblyDocument(text);
    expect(JSON.parse(text)).toMatchObject({ schema: WORKER_POSES_SCHEMA, workerBaseSchemaVersion: PCAD_SCHEMA_VERSION,
      document: { schemaVersion: WORKER_POSES_SCHEMA, workerPoses: [FIRST, SECOND] } });
    expect(PCAD_MAX_ASSEMBLY_SCHEMA_VERSION).toBe(ASSEMBLY_FEATURE_SCHEMA);
    expect(parsed).toMatchObject({ ok: true, document: draft });
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(writeAssemblyDocument(parsed.document, OPTIONS)).toBe(text);
    expect(writeAssemblyDocument({ ...parsed.document, workerPoses: [] }, OPTIONS)).toBe(writeAssemblyDocument(empty, OPTIONS));
  });

  it('作業員と駆動を使う文書は駆動が必要とする版を保持し、除いた後はその時点の内容で決める', () => {
    const document: AssemblyDocument = { ...createAssemblyDocument('組立'), workerPoses: [FIRST], drives: [BELT] };
    expect(assemblySchemaWithoutWorkerPoses(document)).toBe(DRIVE_RECORDS_SCHEMA);
    const parsed = readAssemblyDocument(writeAssemblyDocument(document, OPTIONS));
    expect(parsed).toMatchObject({ ok: true, document: { schemaVersion: DRIVE_RECORDS_SCHEMA, drives: [BELT], workerPoses: [FIRST] } });
    expect(JSON.parse(writeAssemblyDocument({ ...document, drives: [] }, OPTIONS))).toMatchObject({
      schema: WORKER_POSES_SCHEMA, workerBaseSchemaVersion: PCAD_SCHEMA_VERSION,
    });
  });

  it('旧版に混ぜた記録、文書との版の不一致、重複ID、壊れた角度を断る', () => {
    const valid = writeAssemblyDocument({ ...createAssemblyDocument('組立'), workerPoses: [FIRST] }, OPTIONS);
    const attempt = (text: string, code: string) => expect(readAssemblyDocument(text)).toMatchObject({ ok: false, error: { code } });
    attempt(valid.replace('"schema": 31', '"schema": 30'), 'notPcad');
    attempt(valid.replace('"schemaVersion": 31', '"schemaVersion": 30'), 'versionMismatch');
    attempt(valid.replace('"bend": -0.25', '"bend": "wrong"'), 'invalidField');
    const duplicate = writeAssemblyDocument({ ...createAssemblyDocument('組立'), workerPoses: [FIRST, SECOND] }, OPTIONS)
      .replace('"worker-2"', '"worker-1"');
    attempt(duplicate, 'invalidField');
  });

  it('子組立だけの作業員は親の通常の版と独立に保存される', async () => {
    const child = { ...createAssemblyDocument('子'), workerPoses: [FIRST] };
    const blank = createAssemblyDocument('親');
    const parent = addComponent(blank, createComponentFor(blank, { kind: 'subAssembly', assemblyRef: 'child' }, { partName: '子' }));
    const library = { ...EMPTY_PART_LIBRARY, assemblies: new Map([['child', child]]) };
    const bytes = await writeDocumentBundle(createAssemblyDocumentBundle(parent, library), OPTIONS);
    const reopened = await readDocumentBundle(bytes, 'assembly');
    expect(reopened).toMatchObject({ ok: true, bundle: { document: parent,
      embeddedAssemblies: new Map([['child', { kind: 'assembly', document: child }]]) } });
  });
});
