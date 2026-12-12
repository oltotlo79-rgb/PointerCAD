/**
 * W-03 置いた部品の材質と色の欄: 材質を選ぶと部品表の材質と質量が替わり、色を選ぶと 3D に描く部品の外観の色が替わる。
 * どれも元に戻す 1 回で戻る。変わらない操作(同じ値・知らない材料・読めない色・部分組立の材質・途中の操作)は文書を入れない。
 * 族が 1 個の質量を持つ部品(質量は族の値で密度が効かない)は材質を選ばない。
 * 期待の質量は 体積 × 密度 を model の massFromVolume で出した値(部品表と同じ式。手で掛け算を写さない)。
 */
import {
  buildBom, catalogItemNominalMass, createAssemblyDocument, createCatalogItemSource, DEFAULT_APPEARANCE, DEFAULT_COMPONENT_PLACEMENT,
  findDensityMaterial, massFromVolume, PRODUCT_CATALOG_REGISTRY, resolveAssembly, type AssemblyComponent, type AssemblyDocument,
} from '@pointercad/model';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';
import { ComponentLookForm } from './ComponentLookForm.js';
import { applyComponentLook } from './componentLook.js';

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

const state = () => useAppStore.getState();
/** 部品の形の体積(mm³)。 */
const VOLUME = 1000;
const GREEN = '#9ece6a';
const part = (id: string, overrides: Partial<AssemblyComponent> = {}): AssemblyComponent => ({ id, name: `部品 ${id}`,
  source: { kind: 'part', partRef: `part-${id}` }, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false,
  ...overrides });

function open(...components: AssemblyComponent[]): AssemblyDocument {
  const document = { ...createAssemblyDocument('組立'), components };
  state().openAssembly(document);
  return document;
}

function current(): AssemblyDocument {
  const document = state().assembly;
  if (document === null) throw new Error('no assembly');
  return document;
}

/** 部品 comp-a の部品表の行(形の鍵 key-a、体積 VOLUME)。 */
function bomRow(): { readonly materialId: string; readonly massEach: number | null } {
  const row = buildBom(current(), { partKeys: new Map([['comp-a', 'key-a']]), bodies: new Map([['key-a', [{ volume: VOLUME }]]]) })[0];
  if (row === undefined) throw new Error('no row');
  return { materialId: row.materialId, massEach: row.massEach };
}

const massOf = (materialId: string): number => massFromVolume(VOLUME, findDensityMaterial(materialId)?.density ?? Number.NaN);

/** 3D に描く部品 comp-a の外観の色(指定が無ければ null)。 */
function drawnColor(): string | null {
  const document = current();
  const flattened = flattenAssemblyGeometry(document, { ...resolveAssembly(document), partKeys: new Map([['comp-a', 'key-a']]) });
  return flattened.components.find((component) => component.id === 'comp-a')?.appearance?.color ?? null;
}

describe('置いた部品の材質と色を替える(W-03)', () => {
  it('材質を選ぶと部品表の材質と質量が替わり、元に戻す 1 回で戻る', () => {
    open(part('comp-a'));
    expect(bomRow()).toEqual({ materialId: 'steel', massEach: massOf('steel') });
    expect(applyComponentLook(current(), 'comp-a', { kind: 'material', materialId: 'aluminum' })).toBe(true);
    expect(bomRow().materialId).toBe('aluminum');
    expect(bomRow().massEach).toBeCloseTo(massOf('aluminum'), 9);
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().undo();
    expect(bomRow()).toEqual({ materialId: 'steel', massEach: massOf('steel') });
  });

  it('「部品の材質のまま」を選ぶと指定が外れ、既定の材料に戻る', () => {
    open(part('comp-a', { materialId: 'aluminum' }));
    expect(applyComponentLook(current(), 'comp-a', { kind: 'material', materialId: null })).toBe(true);
    expect(current().components[0]?.materialId).toBeUndefined();
    expect(bomRow().materialId).toBe('steel');
  });

  it('色見本を押すと 3D の色が替わり(ほかの外観は既定のまま)、「部品の色に戻す」で指定が外れる。元に戻す 1 回ずつで戻る', () => {
    open(part('comp-a'));
    expect(drawnColor()).toBeNull();
    expect(applyComponentLook(current(), 'comp-a', { kind: 'color', color: GREEN })).toBe(true);
    expect(drawnColor()).toBe(GREEN);
    expect(current().components[0]?.appearance).toEqual({ ...DEFAULT_APPEARANCE, color: GREEN });
    expect(applyComponentLook(current(), 'comp-a', { kind: 'color', color: null })).toBe(true);
    expect(drawnColor()).toBeNull();
    state().undo();
    expect(drawnColor()).toBe(GREEN);
    state().undo();
    expect(drawnColor()).toBeNull();
  });

  it('変わらない操作・知らない材料・読めない色・部分組立の材質・途中の操作では、文書を入れない', () => {
    const before = open(part('comp-a', { materialId: 'aluminum' }),
      part('comp-sub', { source: { kind: 'subAssembly', assemblyRef: 'assembly-1' } }));
    expect(applyComponentLook(before, 'comp-a', { kind: 'material', materialId: 'aluminum' })).toBe(false);
    expect(applyComponentLook(before, 'comp-a', { kind: 'material', materialId: 'unknown-material' })).toBe(false);
    expect(applyComponentLook(before, 'comp-a', { kind: 'color', color: 'green' })).toBe(false);
    expect(applyComponentLook(before, 'comp-a', { kind: 'color', color: null })).toBe(false);
    expect(applyComponentLook(before, 'comp-sub', { kind: 'material', materialId: 'steel' })).toBe(false);
    expect(applyComponentLook(before, 'comp-missing', { kind: 'color', color: GREEN })).toBe(false);
    useAppStore.setState({ isComputing: true });
    expect(applyComponentLook(before, 'comp-a', { kind: 'color', color: GREEN })).toBe(false);
    expect(current()).toBe(before);
    expect(state().assemblyUndoStack?.past ?? []).toHaveLength(0);
  });

  it('欄は今の材質を選んだ状態で描き、部分組立では材質を出さない。色の指定が無い時は「部品の色に戻す」を押せない', () => {
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const document = open(part('comp-a', { materialId: 'aluminum', appearance: { ...DEFAULT_APPEARANCE, color: GREEN } }),
      part('comp-sub', { source: { kind: 'subAssembly', assemblyRef: 'assembly-1' } }));
    const [withMaterial, sub] = document.components;
    if (withMaterial === undefined || sub === undefined) throw new Error('components');
    const html = renderToStaticMarkup(<ComponentLookForm document={document} component={withMaterial} />);
    expect(html).toContain('data-testid="assembly-component-material"');
    expect(html).toMatch(/<option value="aluminum" selected="">/u);
    expect(html).toContain(`aria-pressed="true" aria-label="${GREEN}"`);
    expect(html).not.toMatch(/data-testid="assembly-component-color-clear" disabled=""/u);
    const subHtml = renderToStaticMarkup(<ComponentLookForm document={document} component={sub} />);
    expect(subHtml).not.toContain('data-testid="assembly-component-material"');
    expect(subHtml).toMatch(/data-testid="assembly-component-color-clear" disabled=""/u);
  });

  it('族が 1 個の質量を持つ部品は、材質の欄を出さず、材質を選んでも文書を入れない', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['cap-foot-box']);
    const family = PRODUCT_CATALOG_REGISTRY.loaded('cap-foot-box');
    const row = family?.rows.find((candidate) => candidate.key === 'caster-lock-105x118x97.5-fe');
    if (family === undefined || row === undefined) throw new Error('family');
    const source = createCatalogItemSource(family, row);
    expect(catalogItemNominalMass(source)).toBe(586);
    const document = open(part('comp-lock', { source }));
    const [lock] = document.components;
    if (lock === undefined) throw new Error('component');
    expect(applyComponentLook(document, 'comp-lock', { kind: 'material', materialId: 'aluminum' })).toBe(false);
    expect(current()).toBe(document);
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const html = renderToStaticMarkup(<ComponentLookForm document={document} component={lock} />);
    expect(html).not.toContain('data-testid="assembly-component-material"');
    expect(html).toContain('data-testid="assembly-component-color"');
  });
});
