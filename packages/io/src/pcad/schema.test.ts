import {
  ASSEMBLY_BODY_WELD_SCHEMA, ASSEMBLY_EXTENSION_SCHEMAS, ASSEMBLY_FEATURE_SCHEMA,
  addComponent, ASSEMBLY_SCHEMA_VERSION, createAssemblyDocument, createComponentFor, PART_SCHEMA_VERSION,
  WORKER_POSES_SCHEMA, type JointOccurrenceConnection, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';
import { PCAD_MAX_ASSEMBLY_SCHEMA_VERSION, PCAD_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from './schema.js';
import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { migrateToCurrentSchema } from './documentJson.js';

describe('schema22 nested joint compatibility gate', () => {
  it('uses the unified model and file version22', () => {
    expect(PCAD_SCHEMA_VERSION).toBe(22);
    expect(PART_SCHEMA_VERSION).toBe(22);
    expect(ASSEMBLY_SCHEMA_VERSION).toBe(22);
  });

  it.each(['part', 'assembly', 'drawing'])('migrates20 %s envelope and body together without manufacturing provenance', kind => {
    const raw = { schema: 20, kind, document: { schemaVersion: 20, id: 'id/日本:[]', custom: { retained: true } } };
    expect(migrateToCurrentSchema(raw, 20)).toEqual({ ...raw, schema: 22,
      document: { ...raw.document, schemaVersion: 22 } });
    expect(raw.schema).toBe(20);
    expect(raw.document.schemaVersion).toBe(20);
  });

  it('leaves malformed input malformed for the actual reader to reject', () => {
    const migrate = SCHEMA_MIGRATIONS[20];
    if (migrate === undefined) throw new Error('missing migration20');
    expect(migrate(null)).toBeNull();
    expect(migrate({ schema: 20, document: null })).toEqual({ schema: 20, document: null });
  });
});

describe('assembly file format versions', () => {
  it('keeps the assigned format numbers and rejects the first unsupported assembly version', () => {
    expect(ASSEMBLY_EXTENSION_SCHEMAS).toEqual({ workerPoses: 31, extendedFeatures: 32, bodyWeld: 33, helixSplit: 34, nestedMateTarget: 35, nestedOccurrence: 36 });
    expect([WORKER_POSES_SCHEMA, ASSEMBLY_FEATURE_SCHEMA, ASSEMBLY_BODY_WELD_SCHEMA]).toEqual([31, 32, 33]);
    expect(PCAD_MAX_ASSEMBLY_SCHEMA_VERSION).toBe(36);

    const ordinary = createAssemblyDocument('assembly');
    const text = writeAssemblyDocument(ordinary);
    expect(JSON.parse(text)).toMatchObject({ schema: 22, document: { schemaVersion: 22 } });
    const unsupported = String(PCAD_MAX_ASSEMBLY_SCHEMA_VERSION + 1);
    const future = text.replace('"schema": 22', `"schema": ${unsupported}`).replace('"schemaVersion": 22', `"schemaVersion": ${unsupported}`);
    expect(readAssemblyDocument(future)).toMatchObject({ ok: false, error: { code: 'unsupportedNewVersion' } });
  });

  it('writes body-weld provenance at 33 and refuses it in a version 32 envelope', () => {
    const options = { savedAt: '2026-12-16T00:00:00Z' };
    const ordinary = createAssemblyDocument('assembly');
    const part = createComponentFor(ordinary, { kind: 'part', partRef: 'part-1' });
    const assembled = addComponent(ordinary, part);
    const bead = createComponentFor(assembled, { kind: 'standardPart', catalog: 'filletWeld', size: 'fixture',
      options: {}, catalogRevision: 'test-catalog', generatorRevision: 'test-generator' });
    const face = (bodyFeatureId: string): SubShapeRef => ({ bodyFeatureId, index: 0,
      fingerprint: { kind: 'face', surfaceKind: 'plane', area: 10, position: [0, 0, 0], axis: [0, 0, 1], radius: null } });
    const connection: JointOccurrenceConnection = { kind: 'weld', firstPath: [part.id], secondPath: [part.id],
      componentIds: [bead.id], bodyWeld: { shape: 'straight', firstFace: face('body-1'), secondFace: face('body-2'),
        edge: { bodyFeatureId: 'body-1', index: 0, fingerprint: { kind: 'edge', curveKind: 'line', length: 10,
          position: [0, 0, 0], axis: null, radius: null } } } };
    const document = addComponent(assembled, bead);
    const text = writeAssemblyDocument({ ...document, jointOccurrenceConnections: [connection] }, options);
    expect(JSON.parse(text)).toMatchObject({ schema: 33, document: { schemaVersion: 33 } });
    const opened = readAssemblyDocument(text);
    if (!opened.ok) throw new Error(opened.error.message);
    expect(opened.document.jointOccurrenceConnections).toEqual([connection]);
    expect(writeAssemblyDocument(opened.document, options)).toBe(text);
    const invalid = text.replace('"schema": 33', '"schema": 32').replace('"schemaVersion": 33', '"schemaVersion": 32');
    expect(readAssemblyDocument(invalid)).toMatchObject({ ok: false, error: { code: 'invalidField' } });
  });
});
