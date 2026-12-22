import { expressionValueFromNumber } from '@pointercad/expression';
import {
  addComponent, appendSolid, assemblySchemaWithoutWorkerPoses, buildStandardPartFromSource, commitBoltedJoint, commitBoltedJointEdit,
  createAssemblyDocument, createComponentFor, createEmptyPartDocument, DRIVE_RECORDS_SCHEMA, neutralWorkerPose, PRODUCT_CATALOG_REGISTRY,
  previewBoltedJoint, previewBoltedJointEdit, withBoltedJointRecord, WORKER_POSES_SCHEMA,
  type AssemblyDocument, type BoltedJointCatalogChoices, type BoltedJointChoices, type BoltedJointRecord,
  type BoltedJointUserChoices, type FaceResolution, type FasteningGeometryContext, type FasteningHolePick, type HoleFeature,
  type Mate, type MateSubShapeGeometry, type PartDocument, type SubShapeRef, type Vec3,
} from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { isRecord } from './guards.js';

/*
 * P-11: the nut and washer kinds of a joint, saved and reopened. Plate A: z -10..0, plate B: z 0..12, both with a 9 mm
 * through hole on the z axis. Large plain washer M8 (t 2) under the head and a flange nut M8 (height 8):
 * grip 10 + 12 + 2 = 24, L >= 32 -> 35 from the test candidates; the nut sits on B's outer face z 12, the bolt head
 * bears on the washer at z -12.
 */

const SAVED_AT = '2026-12-22T00:00:00.000Z';
const REVISIONS: ReadonlyMap<string, string> = new Map([['plateA', 'rev-a'], ['plateB', 'rev-b']]);
const HOLE_RADIUS = 4.5;
const THICKNESS: Readonly<Record<string, number>> = { plateA: -10, plateB: 12 };
const KINDS: Pick<BoltedJointUserChoices, 'nutKind' | 'headWasherVariant'> = { nutKind: 'flange', headWasherVariant: 'plainLarge' };
const CHOICES: BoltedJointUserChoices = { dimensionSeries: 'annexJA', explicitBolt: { nominal: 'M8', threadSeries: 'coarse' },
  minimumProtrusion: 0, headWashers: ['plainWasher'], nutWashers: [], ...KINDS };
const LENGTHS: BoltedJointCatalogChoices = { lengthAvailability: [{ boltRowKey: 'JIS-B-1180:2014:M8:P1.25:annexJA',
  lengths: [20, 25, 30, 35, 40], basis: 'perDiameterEvidence', verified: true, source: 'test fixture (not a JIS value)' }] };

function wallGeometry(partRef: string): MateSubShapeGeometry {
  const thickness = THICKNESS[partRef] ?? Number.NaN, length = Math.abs(thickness), center: Vec3 = [0, 0, thickness / 2];
  return { kind: 'face', surfaceKind: 'cylinder', area: 2 * Math.PI * HOLE_RADIUS * length, position: center,
    axis: [0, 0, 1], axisOrigin: center, cylinderSpan: [-length / 2, length / 2], radius: HOLE_RADIUS };
}

const MATING: MateSubShapeGeometry = { kind: 'face', surfaceKind: 'plane', area: 400, position: [0, 0, 0], axis: [0, 0, 1], radius: null };

function wallRef(partRef: string): SubShapeRef {
  const thickness = THICKNESS[partRef] ?? Number.NaN;
  return { bodyFeatureId: 'hole-1', index: 1, fingerprint: { kind: 'face', surfaceKind: 'cylinder',
    area: 2 * Math.PI * HOLE_RADIUS * Math.abs(thickness), position: [0, 0, thickness / 2], axis: [0, 0, 1], radius: HOLE_RADIUS } };
}

function pick(componentId: string, partRef: string): FasteningHolePick {
  return { componentId, holeFeatureId: 'hole-1', holeFace: wallRef(partRef), matingFace: { bodyFeatureId: 'hole-1', index: 2,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 400, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } };
}

function holedPlate(): PartDocument {
  const hole: HoleFeature = {
    id: 'hole-1', name: '穴1', suppressed: false, kind: 'hole', targetFeatureId: 'extrude-1',
    face: { bodyFeatureId: 'extrude-1', index: 0, fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200,
      position: [0, 0, 0], axis: [0, 0, 1], radius: null } },
    centers: [{ sketchId: 'sketch-1', pointFeatureId: 'point-1' }], diameter: expressionValueFromNumber(9),
    depth: { kind: 'through' }, tiltAngle: expressionValueFromNumber(0), tiltAzimuth: expressionValueFromNumber(0),
  };
  return appendSolid(createEmptyPartDocument(), hole);
}

function jointContext(document: AssemblyDocument): FasteningGeometryContext {
  return {
    document, partRevisions: REVISIONS,
    partDocument: (component) => (component.source.kind === 'part' ? holedPlate() : null),
    resolveFace: (component, reference): FaceResolution => {
      if (component.source.kind !== 'part') return { status: 'missing' };
      if (reference.index !== 1) return { status: 'matched', geometry: MATING, wall: { status: 'unnamed' } };
      return { status: 'matched', geometry: wallGeometry(component.source.partRef), wall: { status: 'hole', origin: {
        kind: 'hole-face', featureId: 'hole-1', center: { sketchId: 'sketch-1', producer: { kind: 'point', featureId: 'point-1' } },
        placement: { kind: 'original' }, stage: 'bore', role: 'wall' } } };
    },
  };
}

/** The joint committed and recorded exactly as the store does it. */
function committedJoint(user: BoltedJointUserChoices): AssemblyDocument {
  let before = createAssemblyDocument('締結の種類の保存');
  for (const partRef of ['plateA', 'plateB']) before = addComponent(before, createComponentFor(before, { kind: 'part', partRef }));
  const first = pick('component-1', 'plateA'), second = pick('component-2', 'plateB');
  const choices: BoltedJointChoices = { ...user, ...LENGTHS };
  const preview = previewBoltedJoint(jointContext(before), first, second, choices);
  if (!preview.ok) throw new Error(JSON.stringify(preview.rejections));
  const committed = commitBoltedJoint(jointContext(before), first, second, choices, preview.plan);
  if (!committed.ok) throw new Error(JSON.stringify(committed.rejections));
  return withBoltedJointRecord(committed.document, first, second, choices, committed.componentIds);
}

function write(document: AssemblyDocument): string {
  return writeAssemblyDocument(document, { savedAt: SAVED_AT });
}

function reopen(text: string): AssemblyDocument {
  const read = readAssemblyDocument(text);
  if (!read.ok) throw new Error(JSON.stringify(read.error));
  return read.document;
}

function writtenSchema(text: string): number {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || typeof parsed.schema !== 'number') throw new Error('保存の版が無い');
  return parsed.schema;
}

function recordOf(document: AssemblyDocument): BoltedJointRecord {
  const record = document.boltedJoints?.[0];
  if (record === undefined) throw new Error('締結の記録が無い');
  return record;
}

/** Placed hardware as [family or table name, size, z of the seat]. */
function hardwareOf(document: AssemblyDocument): readonly (readonly [string, string, number])[] {
  return document.components.flatMap((component) => (component.source.kind !== 'standardPart' ? []
    : [[component.source.options.family ?? component.source.catalog, component.source.size, component.placement.position[2].value] as const]));
}

/** The same saved text with the choices replaced, as another version of the application would write them. */
function withChoices(text: string, change: (choices: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>): string {
  type Saved = Readonly<Record<string, unknown>> & { readonly document: Readonly<Record<string, unknown>> & {
    readonly boltedJoints: readonly (Readonly<Record<string, unknown>> & { readonly choices: Readonly<Record<string, unknown>> })[] } };
  const saved = JSON.parse(text) as Saved;
  return JSON.stringify({ ...saved, document: { ...saved.document,
    boltedJoints: saved.document.boltedJoints.map((joint) => ({ ...joint, choices: change(joint.choices) })) } });
}

/** A version that does not know the kinds keeps the parts and drops the kinds from the record. */
function savedByOlderVersion(): AssemblyDocument {
  return reopen(withChoices(write(committedJoint(CHOICES)),
    (choices) => Object.fromEntries(Object.entries(choices).filter(([key]) => !(key in KINDS)))));
}

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure(['flange-nut', 'plain-washer-large']); });

describe('締結のナット・座金の種類の保存と読込み(P-11)', () => {
  it('種類・部品・配置を保ち、2 回目の書き出しも同じバイトになり、同じ入力から同じ金物を導く', () => {
    const document = committedJoint(CHOICES), text = write(document), reopened = reopen(text);
    expect(hardwareOf(document)).toEqual([['plain-washer-large', '8', -10], ['hexBolt', 'M8', -12], ['flange-nut', 'M8', 12]]);
    // 種類を使った文書だけ、書く時に版が上がる(下の「保存の版」)。ほかの中身は書く前と同じ。
    expect(reopened).toEqual({ ...document, schemaVersion: DRIVE_RECORDS_SCHEMA });
    expect(write(reopened)).toBe(text);
    expect(recordOf(reopened).choices).toEqual(CHOICES);
    for (const component of reopened.components) {
      if (component.source.kind === 'standardPart') expect(buildStandardPartFromSource(component.source)).not.toBeNull();
    }
    const record = recordOf(reopened);
    const same = previewBoltedJointEdit(jointContext(reopened), record.id, record.choices, LENGTHS);
    if (!same.ok) throw new Error(JSON.stringify(same));
    expect([same.plan.boltLength, same.plan.gripLength, same.plan.nutKind]).toEqual([35, 24, 'flange']);
  });

  it('種類を選ばない締結には欄を書かない', () => {
    const text = write(committedJoint({ ...CHOICES, nutKind: undefined, headWasherVariant: undefined }));
    for (const field of ['nutKind', 'headWasherVariant', 'nutWasherVariant']) expect(text).not.toContain(field);
    expect(recordOf(reopen(text)).choices).not.toHaveProperty('nutKind');
  });

  it.each(['nutKind', 'headWasherVariant', 'nutWasherVariant'])('知らない %s は既定に読み替えずに断る', (field) => {
    const read = readAssemblyDocument(withChoices(write(committedJoint(CHOICES)), (choices) => ({ ...choices, [field]: 'unknown' })));
    expect(read.ok).toBe(false);
  });

  it('種類を六角ナットと今までの平座金へ戻す直しができる', () => {
    const reopened = reopen(write(committedJoint(CHOICES))), record = recordOf(reopened);
    const plain: BoltedJointUserChoices = { ...record.choices, nutKind: undefined, headWasherVariant: undefined };
    const preview = previewBoltedJointEdit(jointContext(reopened), record.id, plain, LENGTHS);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    const edited = commitBoltedJointEdit(jointContext(reopened), record.id, plain, LENGTHS, preview.plan);
    if (!edited.ok) throw new Error(JSON.stringify(edited));
    expect(hardwareOf(edited.document).map(([name]) => name)).toEqual(['plainWasher', 'hexBolt', 'hexNut']);
    expect(write(edited.document)).not.toContain('nutKind');
  });
});

/** 2026-12-22 の利用者の回答「使ったファイルだけ新形式」。書き方は threadRepresentationSchema.test.ts と同じ。 */
describe('ナット・座金の種類と保存の版(P-11)', () => {
  const PLAIN: BoltedJointUserChoices = { ...CHOICES, nutKind: undefined, headWasherVariant: undefined };

  it('種類を選ばない締結の組立は、文書の版のまま同じ中身で書く', () => {
    const document = committedJoint(PLAIN), text = write(document);
    expect(document.schemaVersion).toBeLessThan(DRIVE_RECORDS_SCHEMA);
    expect(writtenSchema(text)).toBe(document.schemaVersion);
    expect(reopen(text)).toEqual(document);
  });

  it.each([
    ['nutKind', { nutKind: 'flange' }], ['headWasherVariant', { headWasherVariant: 'plainLarge' }],
    ['nutWasherVariant', { nutWashers: ['plainWasher'], nutWasherVariant: 'plainLarge' }],
  ] as const)('%s だけを選んだ締結でも版 30 で書き、読み直すと欄と版が残る', (field, chosen) => {
    const document = committedJoint({ ...PLAIN, ...chosen }), text = write(document), reopened = reopen(text);
    expect(document.schemaVersion).toBeLessThan(DRIVE_RECORDS_SCHEMA);
    expect(writtenSchema(text)).toBe(DRIVE_RECORDS_SCHEMA);
    expect(reopened.schemaVersion).toBe(DRIVE_RECORDS_SCHEMA);
    expect(recordOf(reopened).choices).toHaveProperty(field);
  });

  it('作業員を置いた組立でも、作業員を除いた後の版は種類の有無で決まる', () => {
    const worker = { id: 'worker-1', pose: neutralWorkerPose(1000) };
    for (const [choices, base] of [[CHOICES, DRIVE_RECORDS_SCHEMA], [PLAIN, committedJoint(PLAIN).schemaVersion]] as const) {
      const document: AssemblyDocument = { ...committedJoint(choices), workerPoses: [worker] };
      expect(assemblySchemaWithoutWorkerPoses(document)).toBe(base);
      expect(JSON.parse(write(document))).toMatchObject({ schema: WORKER_POSES_SCHEMA, workerBaseSchemaVersion: base });
      expect(reopen(write(document)).schemaVersion).toBe(base);
    }
  });

  it('部分組立の中の部品を指す合致も使う組立は版 35 で書き、その合致を外すと種類の版 30 で書く', () => {
    const joined = committedJoint(CHOICES);
    const unit = createComponentFor(joined, { kind: 'subAssembly', assemblyRef: 'unit' }, { partName: '部分組立' });
    const nested: Mate = { id: 'mate-1', name: '合致1', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'subShape', componentId: unit.id, path: ['leaf'], ref: pick('component-1', 'plateA').matingFace },
      b: { kind: 'origin', componentId: 'component-1', element: 'xy' } };
    const text = write({ ...addComponent(joined, unit), mates: [nested] }), reopened = reopen(text);
    expect(JSON.parse(text)).toMatchObject({ schema: 35, document: { schemaVersion: 35 } });
    expect(reopened.mates).toEqual([nested]);
    expect(recordOf(reopened).choices).toEqual(CHOICES);
    expect(write(reopened)).toBe(text);
    expect(writtenSchema(write({ ...reopened, mates: [] }))).toBe(DRIVE_RECORDS_SCHEMA);
  });
});

describe('種類の欄を知らない版で保存し直した締結(P-11)', () => {
  it('部品は種類を保って開けて組めるが、記録のまま直すと別の種類へ作り替えずに理由つきで断る', () => {
    const reopened = savedByOlderVersion(), record = recordOf(reopened);
    expect(record.choices).not.toHaveProperty('nutKind');
    expect(hardwareOf(reopened)).toEqual([['plain-washer-large', '8', -10], ['hexBolt', 'M8', -12], ['flange-nut', 'M8', 12]]);
    const refused = previewBoltedJointEdit(jointContext(reopened), record.id, record.choices, LENGTHS);
    expect(refused).toEqual({ ok: false, reason: 'planRejected', rejections: [{ code: 'staleSource',
      detail: { reason: 'hardwareKindMismatch', families: 'plain-washer-large,flange-nut' } }] });
  });

  it('置いてある部品と同じ種類を選び直すと直せて、記録に種類が戻る', () => {
    const reopened = savedByOlderVersion(), record = recordOf(reopened);
    const chosen: BoltedJointUserChoices = { ...record.choices, ...KINDS };
    const preview = previewBoltedJointEdit(jointContext(reopened), record.id, chosen, LENGTHS);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    const edited = commitBoltedJointEdit(jointContext(reopened), record.id, chosen, LENGTHS, preview.plan);
    if (!edited.ok) throw new Error(JSON.stringify(edited));
    expect(recordOf(edited.document).choices).toEqual(CHOICES);
    expect(hardwareOf(edited.document)).toEqual(hardwareOf(reopened));
  });
});
