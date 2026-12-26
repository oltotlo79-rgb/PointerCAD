/**
 * 「組立の全部」の形の表し方の切り替えが、部分組立の中の規格部品にも効く事(X-20)。同じ部分組立の全部の配置が 1 回の Undo で替わり、
 * 外側の組立の合致は新しい形の面へ選び直され、外側の溶接が面を選んだ部品は残る。形の計算は検査の中の偽物(平らな体を返す)。
 */
import {
  componentRepresentation, createAssemblyDocument, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT, EMPTY_PART_LIBRARY,
  mateTargetForOccurrence, PRODUCT_CATALOG_REGISTRY,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type SubShapeRef,
} from '@pointercad/model';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { subShapeRefOf } from '../solid/subShapeSelection.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { ComponentRepresentationControls } from './ComponentRepresentationControls.js';
import { planeBody } from './filletWeldBodies.testSupport.js';
import { startRepresentationChangeEverywhere } from './nestedRepresentationChange.js';
import { confirmReplacementPreview } from './replaceActions.js';

const HEX = 'hex-bolt-main';
const BODY = planeBody([[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0]], [0, 0, 1]);

function component(id: string, source: ComponentSource): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
}
function bolt(id: string): AssemblyComponent {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(HEX);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error('family');
  return component(id, createCatalogItemSource(family, row, {}));
}
function faceRef(): SubShapeRef {
  const ref = subShapeRefOf([BODY], `${BODY.featureId}#face:0`);
  if (ref === null) throw new Error('ref');
  return ref;
}

/** 根にボルト bolt-0、部分組立 unit(bolt-1・bolt-2)を A と B に 2 回置いた組立を開く。 */
function open(change: Partial<AssemblyDocument> = {}): AssemblyDocument {
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'), components: [bolt('bolt-1'), bolt('bolt-2')] };
  const document: AssemblyDocument = { ...createAssemblyDocument('parent'), components: [bolt('bolt-0'),
    component('A', { kind: 'subAssembly', assemblyRef: 'unit' }), component('B', { kind: 'subAssembly', assemblyRef: 'unit' })], ...change };
  useAppStore.getState().openAssembly(document, { ...EMPTY_PART_LIBRARY, assemblies: new Map([['unit', unit]]) });
  return document;
}
function mateOn(ref: SubShapeRef): Pick<AssemblyDocument, 'mates'> {
  return { mates: [{ id: 'mate-1', name: 'mate-1', kind: 'coincident', a: mateTargetForOccurrence(['A', 'bolt-1'], ref),
    b: { kind: 'origin', componentId: 'B', element: 'origin' }, flipped: false, suppressed: false }] };
}
function useBody(): ReturnType<typeof vi.fn> {
  const resolve = vi.fn(() => Promise.resolve([BODY]));
  useAppStore.setState({ assemblyReplacementRunner: { resolve } });
  return resolve;
}
/** 根のボルトと、unit の中のボルト 2 本の、今の表し方。 */
function representations(): readonly (string | null)[] {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  const inside = assemblyLibrary.assemblies?.get('unit')?.components ?? [];
  return [...(assembly?.components ?? []).slice(0, 1), ...inside].map((item) => componentRepresentation(item));
}

/** 形を待つ間に起きる文書の変化。 */
const CHANGES_WHILE_WAITING: readonly (readonly [string, (document: AssemblyDocument) => void])[] = [
  ['組立を編集した', (document) => { useAppStore.getState().applyAssembly({ ...document, name: 'renamed' }); }],
  ['組立を編集して元に戻した', (document) => {
    useAppStore.getState().applyAssembly({ ...document, name: 'renamed' });
    useAppStore.getState().undoAssembly();
  }],
  ['別の文書として開き直した', (document) => { useAppStore.getState().openAssembly(document, useAppStore.getState().assemblyLibrary); }],
  ['添付だけが替わった', () => { useAppStore.getState().addImportedAttachments(new Map([['shape', Uint8Array.of(1)]]), new Map()); }],
];

beforeEach(async () => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  await PRODUCT_CATALOG_REGISTRY.ensure([HEX]);
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('組立の全部の形の表し方の切り替え(部分組立の中も)', () => {
  it('根と部分組立の中のボルトを 1 回の Undo で替え、定義の写しは作らず、外側の合致を新しい形の面へ選び直す', async () => {
    const old = faceRef();
    open(mateOn({ ...old, bodyFeatureId: 'old-body' }));
    const resolve = useBody();
    expect(await startRepresentationChangeEverywhere('modeled')).toEqual({ result: 'applied', held: 0, kinds: [] });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(representations()).toEqual(['modeled', 'modeled', 'modeled']);
    const state = useAppStore.getState();
    expect(state.assemblyLibrary.assemblies?.size).toBe(1);
    expect(state.assembly?.mates[0]?.a).toMatchObject({ componentId: 'A', path: ['bolt-1'], ref: { bodyFeatureId: BODY.featureId, index: 0 } });
    expect(state.assemblyReplacementBusy).toBe(false);
    expect(state.assemblyUndoStack?.past).toHaveLength(1);
    state.undoAssembly();
    expect(representations()).toEqual(['simplified', 'simplified', 'simplified']);
  });

  it('外側の溶接が面を選んだ中の部品は替えずに残し、数と記録の種類を返す', async () => {
    const ref = faceRef();
    open({ jointOccurrenceConnections: [{ kind: 'weld', firstPath: ['A', 'bolt-1'], secondPath: ['bolt-0'], componentIds: [],
      bodyWeld: { shape: 'straight', firstFace: ref, edge: ref, secondFace: ref } }] });
    useBody();
    expect(await startRepresentationChangeEverywhere('modeled')).toEqual({ result: 'applied', held: 2, kinds: ['weld'] });
    expect(representations()).toEqual(['simplified', 'simplified', 'modeled']);
  });

  it('外側の合致を選び直せない時は、何も替えずに確かめを開き、確定で中の部品も替える', async () => {
    const plane = faceRef();
    const round: SubShapeRef = { ...plane, fingerprint: { kind: 'face', surfaceKind: 'cylinder', area: 1, position: [0, 0, 0],
      axis: [0, 0, 1], radius: 3 } };
    const document = open(mateOn(round));
    useBody();
    expect(await startRepresentationChangeEverywhere('modeled')).toEqual({ result: 'confirm', held: 0, kinds: [] });
    expect(useAppStore.getState().assembly).toBe(document);
    expect(representations()).toEqual(['simplified', 'simplified', 'simplified']);
    expect(useAppStore.getState().assemblyReplacementPreview?.prepared?.plan).toMatchObject({ affectedCount: 1, unmatchedCount: 1 });
    confirmReplacementPreview();
    expect(representations()).toEqual(['modeled', 'modeled', 'modeled']);
    expect(useAppStore.getState().assembly?.mates).toEqual(document.mates);
  });

  it.each(CHANGES_WHILE_WAITING)('形を待つ間に%sら、古い組立から作った結果を当てずに終える', async (_name, change) => {
    const document = open();
    const resolve = vi.fn(async () => {
      await Promise.resolve();
      change(document);
      return [BODY];
    });
    useAppStore.setState({ assemblyReplacementRunner: { resolve } });
    expect(await startRepresentationChangeEverywhere('modeled')).toEqual({ result: 'none', held: 0, kinds: [] });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(representations()).toEqual(['simplified', 'simplified', 'simplified']);
    expect(useAppStore.getState().assemblyReplacementPreview).toBeNull();
    expect(useAppStore.getState().assemblyReplacementBusy).toBe(false);
  });

  it('釦の前に、中の部品も替わる部分組立の名前を出し、部分組立の中の部品の節には全部の釦だけを出す', () => {
    open();
    const notice = t('assembly.representation.allPlacements').replace('{names}', ['A', 'B'].join(t('display.listSeparator')));
    const root = renderToStaticMarkup(<ComponentRepresentationControls component={bolt('bolt-0')} />);
    expect(root).toContain(notice);
    expect(root).toContain('data-testid="assembly-component-representation"');
    const inside = renderToStaticMarkup(<ComponentRepresentationControls component={bolt('bolt-1')} allOnly />);
    expect(inside).toContain(notice);
    expect(inside).toContain('data-testid="assembly-representation-all-modeled"');
    expect(inside).not.toContain('data-testid="assembly-component-representation"');
  });
});
