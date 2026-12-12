/**
 * W-08 鋼材を部品にして直す: 置いた鋼材の source が 'part' になり(部品文書は寸法表から作り直した物で、id だけ新しい系譜)、
 * 鋼材の一覧(model の steelStockList.ts)と部品表の呼び・材質は替わらず、組立内で編集に入って穴を足せる。替えたのは元に戻す
 * 1 回で戻る。鋼材でない・付属の持ち主・ほかの操作の途中・抱き込む間に組立が替わった時は替えない。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  absoluteCoordinate, appendFeature, appendSolid, buildBom, buildStandardPartFromSource, buildSteelStockList, createAssemblyDocument,
  createPointFeature, DEFAULT_COMPONENT_PLACEMENT, replaceSketch, STEEL_PRODUCTS, type AccessorySetRecord, type AssemblyComponent,
  type AssemblyDocument, type PartDocument,
} from '@pointercad/model';
import type { StandardBeamDefinition } from '@pointercad/model/beam-analysis';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { commitStandardPartChoice } from './standardPartPicker.js';
import { SteelToPartButton } from './SteelToPartButton.js';
import { convertSteelComponentToPart, steelBeamInputCount } from './steelToPart.js';

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

const LINEAGE = 'part-uuid:6c0e2a7d-1b3f-4c5a-8d9e-2f4b6a8c0e1d';
const lineage = (): string => LINEAGE;
const state = () => useAppStore.getState();
const FLAT = STEEL_PRODUCTS.find((row) => row.catalog === 'flatBar');

/** 平鋼(長さ 1000)を、選ぶ窓と同じ source・名前・材質で 1 つ置いた組立を開く。 */
function openFlatBar(overrides: Partial<AssemblyDocument> = {}): AssemblyComponent {
  if (FLAT === undefined) throw new Error('no flat bar row');
  const committed = commitStandardPartChoice('structuralSection', `steel:${FLAT.key}`, '1000');
  if (!committed.ok) throw new Error('picker refused');
  const { source, name, materialId } = committed.value;
  const component: AssemblyComponent = { id: 'bar', name: `${name}:1`, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false,
    visible: true, suppressed: false, ...(materialId === undefined ? {} : { materialId }) };
  state().openAssembly({ ...createAssemblyDocument('組立'), components: [component], ...overrides });
  return component;
}

function current(): AssemblyDocument {
  const document = state().assembly;
  if (document === null) throw new Error('no assembly');
  return document;
}

/** 鋼材の一覧の行(鋼材の行の鍵・長さ・数)と、部品表の行(呼び・材質)。 */
function lists(): { readonly stock: readonly unknown[]; readonly bom: readonly unknown[] } {
  const library = state().assemblyLibrary;
  return {
    stock: buildSteelStockList(current(), library.assemblies, library.parts).rows.map((row) => [row.product.key, row.lengthMm, row.quantity]),
    bom: buildBom(current(), { partKeys: new Map(), bodies: new Map() }).map((row) => [row.name, row.materialId, row.quantity]),
  };
}

/** 部材 1 本が配置 componentId を指す、保存した梁の解析の入力 1 件。 */
function beamInputsFor(componentId: string): AssemblyDocument['beamAnalysisInputs'] {
  const definition: StandardBeamDefinition = { schema: 'pointercad-standard-beam/1', id: 'beam-1', revision: 1, units: 'N-mm',
    source: { documentId: 'document-1', documentRevision: 1, geometryRevision: 'saved' },
    members: [{ id: 'member-1', occurrencePath: [componentId], expectedPartKey: 'key', startNodeId: 'node-1', endNodeId: 'node-2',
      materialId: 'material-1', sectionId: 'section-1', sectionFrame: { centroidMm: [0, 0, 0], principalY: [0, 1, 0], confirmed: true,
        shearCenterModel: 'coincident-with-centroid', source: { kind: 'user-supplied', reference: 'test', condition: 'test' } } }],
    materials: [], sections: [], constraints: [], loads: [] };
  return { schema: 'pointercad-beam-inputs/1', analyses: [{ kind: 'standard-members', definition }] };
}

/** 部品の作図の点を中心に、直径 6 の貫通穴を 1 つ足した部品文書。 */
function withHole(part: PartDocument): PartDocument {
  const sketch = part.sketches[0], target = part.solids.at(-1);
  if (sketch === undefined || target === undefined) throw new Error('sketch or solid');
  const center = createPointFeature(sketch, absoluteCoordinate(0, 0, 0));
  return appendSolid(replaceSketch(part, appendFeature(sketch, center)), {
    id: 'hole-1', name: '貫通穴', kind: 'hole', suppressed: false, targetFeatureId: target.id,
    face: { bodyFeatureId: target.id, index: 0, fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0],
      axis: [0, 0, 1], radius: null } },
    centers: [{ sketchId: sketch.id, pointFeatureId: center.id }], diameter: expressionValueFromNumber(6), depth: { kind: 'through' },
    tiltAngle: expressionValueFromNumber(0), tiltAzimuth: expressionValueFromNumber(0),
  });
}

describe('鋼材を部品にして直す(W-08)', () => {
  it('source が part になり、鋼材の一覧と部品表の呼び・材質は替わらず、組立内で編集に入る。元に戻す 1 回で戻る', async () => {
    const placed = openFlatBar();
    const before = lists();
    expect(before.stock).toEqual([[FLAT?.key, 1000, 1]]);
    expect(await convertSteelComponentToPart('bar', lineage)).toBe('editing');
    expect(state().partEdit).toMatchObject({ componentId: 'bar', partRef: 'part-1' });
    const converted = current().components[0];
    expect(converted).toEqual({ ...placed, source: { kind: 'part', partRef: 'part-1' } });
    if (placed.source.kind !== 'standardPart') throw new Error('source');
    expect(state().assemblyLibrary.parts.get('part-1')).toEqual({ ...buildStandardPartFromSource(placed.source), id: LINEAGE });
    expect(state().assemblyLibrary.parts.get('part-1')?.steelStockSource).toEqual(placed.source);
    expect(lists()).toEqual(before);
    expect(state().assemblyUndoStack?.past).toHaveLength(1);
    state().endAssemblyPartEdit();
    state().undo();
    expect(current().components).toEqual([placed]);
    expect(lists()).toEqual(before);
  });

  it('部品に替えた鋼材は、組立内で編集の確定で穴を足せ、鋼材の一覧の行はそのまま', async () => {
    openFlatBar();
    expect(await convertSteelComponentToPart('bar', lineage)).toBe('editing');
    state().endAssemblyPartEdit();
    const before = lists();
    const captured = state().captureEditableAssemblyPart('bar');
    if (!captured.ok) throw new Error(captured.reason);
    expect(await state().commitEditedAssemblyPart(captured.target, withHole(captured.target.part))).toBe('applied');
    const edited = state().assemblyLibrary.parts.get('part-1');
    expect(edited?.solids.filter((feature) => feature.kind === 'hole').map((feature) => feature.id)).toEqual(['hole-1']);
    expect(edited?.steelStockSource).toEqual(captured.target.part.steelStockSource);
    expect(lists()).toEqual(before);
  });

  it('鋼材でない・付属の持ち主・ほかの操作の途中・抱き込む間に組立が替わった時は、何も変えない', async () => {
    const plain: AssemblyComponent = { id: 'plain', name: '部品', source: { kind: 'part', partRef: 'part-x' },
      placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
    // 付属の組の持ち主かだけを照らすので、付属の部品の配置は持たない記録で足りる。
    const host: AccessorySetRecord = { id: 'accessory-1', setId: 'pipe-end-fittings', hostComponentId: 'bar', accessories: [],
      choices: { ends: 'both', endReference: 'overall', itemKey: 'fitting' } };
    openFlatBar({ accessorySets: [host] });
    const withAccessory = current();
    expect(await convertSteelComponentToPart('bar', lineage)).toBe('accessories');
    expect(current()).toBe(withAccessory);
    openFlatBar({ components: [plain] });
    expect(await convertSteelComponentToPart('plain', lineage)).toBe('notSteel');
    openFlatBar();
    const document = current();
    useAppStore.setState({ isComputing: true });
    expect(await convertSteelComponentToPart('bar', lineage)).toBe('busy');
    useAppStore.setState({ isComputing: false });
    expect(await convertSteelComponentToPart('bar', () => { throw new Error('no entropy'); })).toBe('failed');
    const pending = convertSteelComponentToPart('bar', lineage);
    state().applyAssembly({ ...document, name: '替えた組立' });
    expect(await pending).toBe('stale');
    expect(current().components[0]?.source.kind).toBe('standardPart');
    expect(state().assemblyLibrary.partFiles).toEqual([]);
  });

  it('梁の解析の入力が指す鋼材だけ、押す前に釦の下で、替えるとその解析が解けなくなる事を知らせる', () => {
    const component = openFlatBar({ beamAnalysisInputs: beamInputsFor('bar') });
    if (component.source.kind !== 'standardPart') throw new Error('source');
    const source = component.source;
    expect(steelBeamInputCount(current(), 'bar')).toBe(1);
    expect(steelBeamInputCount(current(), 'ba')).toBe(0);
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const markup = (): string => renderToStaticMarkup(React.createElement(SteelToPartButton, { componentId: 'bar', source }));
    expect(markup()).toContain('data-testid="assembly-steel-to-part-beam"');
    openFlatBar();
    expect(markup()).toContain('data-testid="assembly-steel-to-part"');
    expect(markup()).not.toContain('data-testid="assembly-steel-to-part-beam"');
  });
});
