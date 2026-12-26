/**
 * 部分組立の中のフレームへ、端からの距離で部品を据え付ける(X-20)。同じ部分組立(長さ 500 のフレーム)を「左の組」(原点)と「右の組」
 * (0, 100, 50)に置き、右の組の面を実際の入力の聞き手で押す。固定の部品は中のフレームへの固定の記録で止め(組立の版 36)、
 * 足は相手の道を持つ合致で止めて後から距離を直せる(版 35)。どちらも開き直して同じ相手に戻る。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { readDocumentBundle, writeDocumentBundle } from '@pointercad/io';
import {
  buildStandardPartFromSource, createAssemblyDocument, createAssemblyDocumentBundle, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT,
  EMPTY_PART_LIBRARY, PRODUCT_CATALOG_REGISTRY, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type ComponentSource, type Placement, type SolidBody,
} from '@pointercad/model';
import React, { Children, isValidElement, type ReactElement, type ReactNode, type SetStateAction } from 'react';
import type * as ImportedReactTypes from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { attachAssemblyInteraction } from '../viewport/attachAssemblyInteraction.js';
import type { AssemblyMateFaceHit } from '../viewport/createAssemblyLayer.js';
import { SavedSideSeatControls } from './SavedSideSeatControls.js';

const LEFT = 'A', RIGHT = 'B', LEAF = 'frame';
const FRAME_FAMILY = 't-slot-frame-s6', FRAME_ITEM = 's6-25x25';
const FOOT_FAMILY = 't-slot-foot-base', FOOT_ITEM = 'foot-59x25x12-h2-d9-steel-130g';
const HOLDER_FAMILY = 'connector-box', HOLDER_ITEM = 'pipe-holder-55x37.4x30-al-fe-68g';
type Point = readonly [number, number, number];

interface HookState { readonly values: unknown[]; index: number }
const hooks = vi.hoisted(() => ({ current: null as HookState | null }));
vi.mock('react', async (importOriginal) => {
  const original = await importOriginal<typeof ImportedReactTypes>();
  return { ...original, useState: <S,>(initial: S | (() => S)) => {
    const state = hooks.current;
    if (state === null) return original.useState(initial);
    const index = state.index++;
    if (index === state.values.length) state.values.push(typeof initial === 'function' ? (initial as () => S)() : initial);
    return [state.values[index] as S, (next: SetStateAction<S>) => {
      state.values[index] = typeof next === 'function' ? (next as (previous: S) => S)(state.values[index] as S) : next;
    }];
  } };
});

type Element = ReactElement<Record<string, unknown>>;
function elements(node: ReactNode): Element[] {
  const found: Element[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    found.push(child, ...elements(child.props.children as ReactNode));
  });
  return found;
}
function renderComponent(state: HookState, component: () => ReactNode): Element[] {
  state.index = 0;
  let tree: ReactNode = null;
  function Probe(): null { tree = component(); return null; }
  hooks.current = state;
  try { renderToStaticMarkup(<Probe />); }
  finally { hooks.current = null; }
  return elements(tree);
}
function one(nodes: Element[], predicate: (element: Element) => boolean): Element {
  const matches = nodes.filter(predicate);
  expect(matches).toHaveLength(1);
  return matches[0];
}

function plane(index: number, area: number, centroid: Point, axis: Point, edges: readonly number[]): SolidBody['faces'][number] {
  return { index, surfaceKind: 'plane', area, centroid, axis, radius: null, triangleOffset: 0, triangleCount: 1, boundaryEdgeIndices: [...edges] };
}
/** フレーム: 側面 x=12.5(面 0)と端 z=500(面 1)が直線の辺を共有する。横の向きに直交する面は、溝の壁 y=6(面 2)と側面 y=12.5(面 3)。 */
const FRAME_SHAPE: Omit<SolidBody, 'featureId'> = { volume: 1, isValid: true, vertices: [], threadMarks: [],
  faces: [plane(0, 12500, [12.5, 0, 250], [1, 0, 0], [8]), plane(1, 625, [0, 0, 500], [0, 0, 1], [8]),
    plane(2, 2000, [9, 6, 250], [0, 1, 0], []), plane(3, 12500, [0, 12.5, 250], [0, 1, 0], [])],
  edges: [{ index: 8, curveKind: 'line', length: 25, start: [12.5, -12.5, 500], midpoint: [12.5, 0, 500], end: [12.5, 12.5, 500],
    axis: [0, 1, 0], radius: null, segmentOffset: 0, segmentCount: 1 }],
  mesh: { positions: new Float32Array([-12.5, -12.5, 0, 12.5, 12.5, 500]), normals: new Float32Array(), indices: new Uint32Array(),
    edgePositions: new Float32Array(), triangleCount: 0 } };

function component(id: string, name: string, source: ComponentSource, placement: Placement, fixed = false): AssemblyComponent {
  return { id, name, source, placement, fixed, visible: true, suppressed: false };
}

/** 今の組立の、形の計算が終わった表示を出す。フレームのボディの番号は、押し出しから穴を引いた後に残る立体の物を使う。 */
function publish() {
  const { assembly: document, assemblyLibrary: library } = useAppStore.getState();
  if (document === null) throw new Error('組立が必要');
  const resolved = resolveAssembly(document, { library, subAssemblies: library.assemblies, standardPart: buildStandardPartFromSource });
  const unit = resolved.subAssemblies?.get(RIGHT)?.resolved, partKey = unit?.partKeys.get(LEAF);
  const live = partKey === undefined ? undefined : unit?.parts.get(partKey)?.liveBodyIds;
  if (partKey === undefined || live === undefined) throw new Error('フレームの形が必要');
  expect(live).toHaveLength(1);
  const [bodyId] = live;
  const view = { sourceDocument: document, resolved, bodies: new Map([[partKey, [{ ...FRAME_SHAPE, featureId: bodyId }]]]), appearances: new Map(), diagnosis: null,
    mateTargetErrors: new Map() };
  useAppStore.setState({ assemblyView: view, isComputing: false, selectionKind: 'body' });
  return { document, view, frame: { partKey, bodyId } };
}

function open() {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(FRAME_FAMILY), row = family?.rows.find(({ key }) => key === FRAME_ITEM);
  if (family === undefined || row === undefined) throw new Error('フレームの行が必要');
  const unit: AssemblyDocument = { ...createAssemblyDocument('unit'),
    components: [component(LEAF, '柱', createCatalogItemSource(family, row, { length: '500' }), DEFAULT_COMPONENT_PLACEMENT)] };
  const owner: ComponentSource = { kind: 'subAssembly', assemblyRef: 'unit' };
  const right: Placement = { position: [expressionValueFromNumber(0), expressionValueFromNumber(100), expressionValueFromNumber(50)],
    rotation: [0, 0, 0, 1] };
  useAppStore.getState().openAssembly({ ...createAssemblyDocument('据え付け'), components: [
    component(LEFT, '左の組', owner, DEFAULT_COMPONENT_PLACEMENT), component(RIGHT, '右の組', owner, right, true)] },
  { ...EMPTY_PART_LIBRARY, assemblies: new Map([['unit', unit]]) });
  return publish();
}

/** 部品を選ぶ窓から据え付けを頼み、右の組の側面と端の面を押して、確定の釦と同じ命令を呼ぶ。 */
function mount({ partKey, bodyId }: ReturnType<typeof publish>['frame'], familyId: string, itemKey: string): void {
  expect(useAppStore.getState().openStandardPartPicker()).toBe(true);
  useAppStore.getState().toggleComponentPick('placementMount', [], { kind: 'catalogItem', familyId, itemKey, values: undefined,
    accessory: undefined, mountSideDistance: 25,
    recent: { kind: 'family', group: 'aluminumFrame', start: { familyId, itemKey, material: '', values: {} } } });
  const canvas = Object.assign(new EventTarget(), { focus: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }),
    ownerDocument: { defaultView: null } });
  const hit = (faceIndex: number): AssemblyMateFaceHit => ({ componentId: `${RIGHT}/${LEAF}`, occurrencePath: [RIGHT, LEAF], partKey,
    bodyFeatureId: bodyId, faceIndex });
  const interaction = attachAssemblyInteraction(canvas, { pickAssemblyFace: vi.fn((x: number) => hit(x)),
    pickComponent: vi.fn(() => null), worldToScreen: (point: Point): readonly [number, number] => [point[0], point[1]] });
  try {
    for (const faceIndex of [0, 1]) {
      canvas.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true, cancelable: true }),
        { button: 0, buttons: 1, altKey: false, clientX: faceIndex, clientY: 0 }));
    }
  } finally { interaction.detach(); }
  expect(useAppStore.getState().confirmSideSeatMount()).toBe(true);
}

function mounted(): { readonly assembly: AssemblyDocument; readonly part: AssemblyComponent } {
  const { assembly } = useAppStore.getState();
  const part = assembly?.components[2];
  if (assembly === null || part === undefined) throw new Error('据え付けた部品が必要');
  return { assembly, part };
}
function expectAt(part: AssemblyComponent, expected: Point): void {
  expected.forEach((value, index) => { expect(part.placement.position[index]?.value).toBeCloseTo(value, 9); });
}

/** 今の組立をファイルに書いて読み戻す。 */
async function reopened(): Promise<AssemblyDocument> {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  if (assembly === null) throw new Error('組立が必要');
  const restored = await readDocumentBundle(await writeDocumentBundle(createAssemblyDocumentBundle(assembly, assemblyLibrary)), 'assembly');
  if (!restored.ok || restored.bundle.kind !== 'assembly') throw new Error('読み戻せない');
  return restored.bundle.document;
}

beforeEach(async () => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  await PRODUCT_CATALOG_REGISTRY.ensure([FRAME_FAMILY, FOOT_FAMILY, HOLDER_FAMILY]);
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('部分組立の中のフレームへの、端からの距離の据え付け', () => {
  it('固定の部品は、右の組のフレームから見た位置の固定で止め、版 36 の保存と読み戻しで同じ相手に戻る', async () => {
    const f = open();
    mount(f.frame, HOLDER_FAMILY, HOLDER_ITEM);
    const { assembly, part } = mounted();
    expectAt(part, [12.5, 100, 525]);
    // 固定の組は根の部品しか指せないので作らない。合致も作らず、フレームの原点(0, 100, 50)から見た位置だけを持つ。
    expect(assembly.components.map(({ rigidGroupId }) => rigidGroupId)).toEqual([undefined, undefined, undefined]);
    expect(assembly.mates).toEqual([]);
    const document = await reopened();
    expect(document.schemaVersion).toBe(36);
    expect(document.mates).toEqual([]);
    for (const attached of [part.attachedTo, document.components[2]?.attachedTo]) {
      expect(attached?.path).toEqual([RIGHT, LEAF]);
      [12.5, 0, 475].forEach((value, index) => { expect(attached?.placement.position[index]?.value).toBeCloseTo(value, 9); });
      part.placement.rotation.forEach((value, index) => { expect(attached?.placement.rotation[index]).toBeCloseTo(value, 9); });
    }
    useAppStore.getState().undoAssembly();
    expect(useAppStore.getState().assembly).toEqual(f.document);
  });

  it('足の「端からの距離」の欄に中の部品の名を出し、直した距離も版 35 の保存と読み戻しで同じ相手と値に戻る', async () => {
    mount(open().frame, FOOT_FAMILY, FOOT_ITEM);
    const { document, view } = publish();
    const part = mounted().part;
    useAppStore.getState().setSelection([part.id]);
    const form = one(renderComponent({ values: [], index: 0 }, () => SavedSideSeatControls({ document, view, component: part })),
      ({ props }) => props.hostName !== undefined);
    expect(form.props).toMatchObject({ hostName: '右の組 / 柱', distance: 25, length: 500, fromFirstEnd: false });
    const state: HookState = { values: [], index: 0 };
    const render = (): Element[] => renderComponent(state, () => (form.type as (props: Record<string, unknown>) => ReactNode)(form.props));
    const input = one(render(), ({ type, props }) => type === 'input' && props.title === t('assembly.sideSeat.distance'));
    (input.props.onChange as (event: { currentTarget: { value: string } }) => void)({ currentTarget: { value: '40' } });
    const edited = one(render(), ({ type }) => type === 'form');
    (edited.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: () => undefined });
    const { assembly } = mounted();
    expect(assembly).not.toBe(document);
    expect(assembly.mates).toMatchObject([{ b: { componentId: RIGHT, path: [LEAF], ref: { index: 0 } } },
      { b: { componentId: RIGHT, path: [LEAF], ref: { index: 1 } }, value: { value: -40 }, alignmentSign: -1 }]);
    const restored = await reopened();
    expect(restored.schemaVersion).toBe(35);
    expect(restored.mates).toEqual(assembly.mates);
  });
});
