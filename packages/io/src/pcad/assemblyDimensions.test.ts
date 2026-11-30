/**
 * 組立の 3D の寸法記入(N-30)の保存の形。記入を使ったファイルだけが版 28 を名乗り、記入を使わないファイルは今と同じバイトで書く
 * (利用者の回答 2026-12-01「欄を足して入れる」。版 27 の手動の直交の接合と同じ形)。値は保存せず、指す所が外れた記入も残す。
 * 今ある固定の文字(版 23)を保存し直して同じバイトになる事は accessorySetsRound12.test.ts が確かめる。
 */
import {
  ASSEMBLY_DIMENSIONS_SCHEMA, createAssemblyDocument, removeComponent,
  type AssemblyComponent, type AssemblyDimension, type AssemblyDocument, type SubShapeRef,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { PCAD_MAX_SCHEMA_VERSION } from './schema.js';
import { pcadWriteDiagnosticOf } from './writeDiagnostic.js';

const SAVED_AT = '2026-12-01T00:00:00.000Z';

function component(id: string): AssemblyComponent {
  const zero = { source: '0', value: 0, display: '0' };
  return { id, name: `${id}:1`, source: { kind: 'part', partRef: 'part-1' },
    placement: { position: [zero, zero, zero], rotation: [0, 0, 0, 1] }, fixed: false, visible: true, suppressed: false };
}

function faceRef(index: number): SubShapeRef {
  return { bodyFeatureId: 'extrude-1', index,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1200, position: [0, 0, 10], axis: [0, 0, 1], radius: null } };
}

const POINTS: AssemblyDimension = { id: 'dimension-1', name: '寸法1', kind: 'pointDistance',
  a: { kind: 'origin', componentId: 'component-1', element: 'origin' },
  b: { kind: 'origin', componentId: 'component-2', element: 'origin' }, leader: [0, 0, 25] };
const PLANES: AssemblyDimension = { id: 'dimension-2', name: '面の間', kind: 'planeDistance',
  a: { kind: 'subShape', componentId: 'component-1', ref: faceRef(3) },
  b: { kind: 'origin', componentId: 'component-2', element: 'xy' }, leader: [-12.5, 3, 0] };

function twoParts(schemaVersion: number): AssemblyDocument {
  return { ...createAssemblyDocument('寸法'), schemaVersion, components: [component('component-1'), component('component-2')] };
}

function withDimensions(dimensions: readonly AssemblyDimension[]): AssemblyDocument {
  return { ...twoParts(ASSEMBLY_DIMENSIONS_SCHEMA), assemblyDimensions: dimensions };
}

function reopened(text: string): AssemblyDocument {
  const result = readAssemblyDocument(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.document;
}

/** 書いた文字の文書の中身(欄の名前と値)。 */
function savedBody(text: string): Record<string, unknown> {
  const saved: unknown = JSON.parse(text);
  if (typeof saved !== 'object' || saved === null || !('document' in saved)) throw new Error('封筒が読めません');
  const body = saved.document;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('文書が読めません');
  return Object.fromEntries(Object.entries(body));
}

function envelope(schema: number, body: Record<string, unknown>): string {
  return JSON.stringify({ schema, kind: 'assembly', app: 'PointerCAD', savedAt: SAVED_AT,
    document: { ...body, schemaVersion: schema }, partFiles: [] });
}

describe('3D の寸法記入の保存の形 28', () => {
  it('記入を使わない文書は、版 22 と版 27 のどちらも欄を書かず、空の記入でも同じバイトで書き、開き直しても同じバイト', () => {
    for (const schemaVersion of [22, 27]) {
      const original = writeAssemblyDocument(twoParts(schemaVersion), { savedAt: SAVED_AT });
      expect(original).not.toContain('assemblyDimensions');
      expect(writeAssemblyDocument({ ...twoParts(schemaVersion), assemblyDimensions: [] }, { savedAt: SAVED_AT })).toBe(original);
      const document = reopened(original);
      expect(document.schemaVersion).toBe(schemaVersion);
      expect(Object.hasOwn(document, 'assemblyDimensions')).toBe(false);
      expect(writeAssemblyDocument(document, { savedAt: SAVED_AT })).toBe(original);
    }
  });

  it('記入を使わない版 22〜27 の文書は今までどおり開け、版 28 も開ける(読める上限は 28 以上)', () => {
    expect(PCAD_MAX_SCHEMA_VERSION).toBeGreaterThanOrEqual(ASSEMBLY_DIMENSIONS_SCHEMA);
    for (let schemaVersion = 22; schemaVersion <= PCAD_MAX_SCHEMA_VERSION; schemaVersion += 1) {
      const document = reopened(writeAssemblyDocument({ ...createAssemblyDocument('古い版'), schemaVersion }, { savedAt: SAVED_AT }));
      expect(document.schemaVersion).toBe(schemaVersion);
      expect(Object.hasOwn(document, 'assemblyDimensions')).toBe(false);
    }
  });

  it('記入を持つ文書は版 28 で往復し、種類・指す所・名前・置き場所だけを書く(値は書かない)', () => {
    const text = writeAssemblyDocument(withDimensions([POINTS, PLANES]), { savedAt: SAVED_AT });
    const saved: unknown = JSON.parse(text);
    expect(saved).toMatchObject({ schema: 28, document: { schemaVersion: 28 } });
    const list = savedBody(text)['assemblyDimensions'];
    const first: unknown = Array.isArray(list) ? list[0] : null;
    expect(typeof first === 'object' && first !== null ? Object.keys(first) : []).toEqual(['id', 'name', 'kind', 'a', 'b', 'leader']);
    const document = reopened(text);
    expect(document.assemblyDimensions).toEqual([POINTS, PLANES]);
    expect(writeAssemblyDocument(document, { savedAt: SAVED_AT })).toBe(text);
  });

  it('記入を全部消した文書は欄を書かず、版は 28 のまま(版を下げない)', () => {
    const text = writeAssemblyDocument({ ...withDimensions([POINTS]), assemblyDimensions: [] }, { savedAt: SAVED_AT });
    expect(text).not.toContain('assemblyDimensions');
    const document = reopened(text);
    expect(document.schemaVersion).toBe(28);
    expect(Object.hasOwn(document, 'assemblyDimensions')).toBe(false);
  });

  it('記入を版 27 以下の文書として書こうとすると、版 28 が要る理由で断る', () => {
    for (const schemaVersion of [22, 27]) {
      let caught: unknown = null;
      try {
        writeAssemblyDocument({ ...twoParts(schemaVersion), assemblyDimensions: [POINTS] }, { savedAt: SAVED_AT });
      } catch (error) {
        caught = error;
      }
      expect(pcadWriteDiagnosticOf(caught)).toEqual({ code: 'requiresVersion', field: 'assemblyDimensions', requiredVersion: 28,
        actualVersion: schemaVersion, documentName: '寸法' });
    }
  });

  it('版 27 以下の封筒が記入の欄を持てば、欄を黙って捨てずに断る', () => {
    const body = savedBody(writeAssemblyDocument(withDimensions([POINTS]), { savedAt: SAVED_AT }));
    for (const schema of [22, 27]) {
      const result = readAssemblyDocument(envelope(schema, body));
      expect(result).toMatchObject({ ok: false, error: { code: 'notPcad' } });
      if (result.ok) throw new Error('記入が黙って捨てられました');
      expect(result.error.message).toContain('28');
    }
    expect(readAssemblyDocument(envelope(28, body)).ok).toBe(true);
  });

  it('指す部品が文書に無い記入(外れた記入)も読み書きでき、部品を消しても記入は残る', () => {
    const missing: AssemblyDimension = { ...POINTS, b: { kind: 'origin', componentId: 'component-9', element: 'origin' } };
    expect(reopened(writeAssemblyDocument(withDimensions([missing]), { savedAt: SAVED_AT })).assemblyDimensions).toEqual([missing]);
    const removed = removeComponent(withDimensions([POINTS, PLANES]), 'component-2');
    expect(removed.components.map(({ id }) => id)).toEqual(['component-1']);
    expect(removed.assemblyDimensions).toEqual([POINTS, PLANES]);
    expect(reopened(writeAssemblyDocument(removed, { savedAt: SAVED_AT })).assemblyDimensions).toEqual([POINTS, PLANES]);
  });

  it.each([
    ['空の id', [{ ...POINTS, id: '' }], 'invalidField'],
    ['重なった id', [POINTS, { ...PLANES, id: POINTS.id }], 'invalidField'],
    ['知らない種類', [{ ...POINTS, kind: 'angle' }], 'invalidField'],
    ['置き場所が 2 つ', [{ ...POINTS, leader: [0, 0] }], 'invalidField'],
    ['置き場所に null', [{ ...POINTS, leader: [0, null, 0] }], 'invalidField'],
    ['指す所が無い', [{ id: 'dimension-1', name: '寸法1', kind: 'pointDistance', b: POINTS.b, leader: [0, 0, 0] }], 'missingField'],
    ['一覧でない', { id: 'dimension-1' }, 'invalidField'],
  ])('壊れた記入(%s)は読まずに断る', (_label, assemblyDimensions, code) => {
    const body = { ...savedBody(writeAssemblyDocument(twoParts(28), { savedAt: SAVED_AT })), assemblyDimensions };
    expect(readAssemblyDocument(envelope(28, body))).toMatchObject({ ok: false, error: { code } });
  });

  it('壊れた記入(id の重なり・有限でない置き場所)は書かない', () => {
    expect(() => writeAssemblyDocument(withDimensions([POINTS, { ...PLANES, id: POINTS.id }]), { savedAt: SAVED_AT })).toThrow();
    expect(() => writeAssemblyDocument(withDimensions([{ ...POINTS, leader: [0, Number.NaN, 0] }]), { savedAt: SAVED_AT })).toThrow();
  });
});
