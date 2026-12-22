import { expressionValueFromNumber } from '@pointercad/expression';
import {
  absoluteCoordinate, appendFeature, appendSolid, createAssemblyDocument, createEmptyPartDocument,
  createPointFeature, createSubShapeReference, DEFAULT_COMPONENT_PLACEMENT, embedPart, EMPTY_PART_LIBRARY,
  partKeyOf, replaceSketch, resolveAssembly,
  type AssemblyComponent, type AssemblyDocument, type HoleFeature, type HoleFaceOrigin,
  type JointOccurrencePath, type Mate, type Placement, type PrimitiveFeature, type SolidBody, type SubShapeRef,
} from '@pointercad/model';
import React, { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { jointOccurrenceInputsOf } from '../viewport/pickJointOccurrence.js';
import { BoltedJointPopover } from './BoltedJointPopover.js';
import { BOLTED_JOINT_PICK_GUIDE_KEYS } from './boltedJointDraft.js';
import type { NestedBoltedJointPick } from './nestedBoltedJointDraft.js';
import { WeldConstraintConflictFields } from './WeldConstraintConflictFields.js';
import { WeldConstraintSelection } from './weldConstraintWorkflow.js';

interface ControlProps {
  readonly children?: React.ReactNode;
  readonly 'data-testid'?: string;
  readonly onSubmit?: (event: { readonly preventDefault: () => void }) => void;
  readonly type?: string;
  readonly title?: string;
  readonly onChange?: (event: { readonly currentTarget: { readonly checked: boolean } }) => void;
}

interface Toggle {
  readonly title: string;
  readonly onChange: NonNullable<ControlProps['onChange']>;
}

/** 止める拘束の欄(本物の部品)を、その場で描いた中身に置き換える。ほかの要素はそのまま返す。 */
function expanded(node: React.ReactNode): React.ReactNode {
  if (isValidElement<React.ComponentProps<typeof WeldConstraintSelection>>(node) && node.type === WeldConstraintSelection) {
    return expanded(WeldConstraintSelection(node.props));
  }
  if (isValidElement<React.ComponentProps<typeof WeldConstraintConflictFields>>(node) && node.type === WeldConstraintConflictFields) {
    return WeldConstraintConflictFields(node.props);
  }
  return node;
}

/** 本物の締結の窓を描き、送信の処理・止める拘束の欄の印・表示の文を取り出す(予告・確定・命令は置き換えない)。 */
function popover() {
  let submit: ControlProps['onSubmit'];
  const toggles: Toggle[] = [];
  function collect(raw: React.ReactNode): void {
    const node = expanded(raw);
    if (!isValidElement<ControlProps>(node)) return;
    if (node.props.onSubmit !== undefined) submit = node.props.onSubmit;
    if (node.props.type === 'checkbox' && node.props.onChange !== undefined) {
      toggles.push({ title: node.props.title ?? '', onChange: node.props.onChange });
    }
    React.Children.forEach(node.props.children, collect);
  }
  function Probe(): React.JSX.Element | null {
    const tree = BoltedJointPopover();
    collect(tree);
    return tree;
  }
  const markup = renderToStaticMarkup(<Probe />);
  if (submit === undefined) throw new Error('Real bolt form missing');
  return { markup, submit, toggles };
}

const A = 'A/\u5b50,"α', B = 'B/\u5b50,"β';
const value = expressionValueFromNumber;
const flipped: Placement = { position: [value(0), value(20), value(0)], rotation: [1, 0, 0, 0] };

/** 根の固定の板 frame と持ち主 A の原点を合わせる合致(今の配置のままで満たされている)。X-07 で止める拘束。 */
const FRAME_MATE: Mate = { id: 'mate-1', name: 'frame mate', kind: 'coincident', flipped: false, suppressed: false,
  a: { kind: 'origin', componentId: A, element: 'origin' }, b: { kind: 'origin', componentId: 'frame', element: 'origin' } };

/**
 * 厚さ10の板の通し穴 9 を2枚、入れ子の組の葉として向かい合わせる(M8 長さ30・掴み20 の既知の組)。
 * `withFrameMate` の時は、根に固定の板 frame を足し、持ち主 A と frame を FRAME_MATE で結ぶ。
 */
async function openFixture(withFrameMate = false) {
  let part = createEmptyPartDocument();
  const sketch = part.sketches[0];
  if (sketch === undefined) throw new Error('initial sketch');
  const point = createPointFeature(sketch, absoluteCoordinate(20, 10, 0));
  part = replaceSketch(part, appendFeature(sketch, point));
  const base: PrimitiveFeature = { id: 'base-1', name: 'plate', kind: 'primitive', suppressed: false,
    origin: { kind: 'coordinate', value: absoluteCoordinate(0, 0, -10) }, axis: { kind: 'world', axis: 'z' },
    shape: { kind: 'box', sizeX: value(40), sizeY: value(20), sizeZ: value(10) } };
  const entry: SubShapeRef = { bodyFeatureId: base.id, index: 0,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 800, position: [20, 10, 0], axis: [0, 0, 1], radius: null } };
  const hole: HoleFeature = { id: 'hole-1', name: 'clearance', kind: 'hole', suppressed: false,
    targetFeatureId: base.id, face: entry, centers: [{ sketchId: sketch.id, pointFeatureId: point.id }],
    diameter: value(9), depth: { kind: 'through' }, tiltAngle: value(0), tiltAzimuth: value(0) };
  part = appendSolid(appendSolid(part, base), hole);
  const embedded = await embedPart(EMPTY_PART_LIBRARY, part, 'plate.pcad', 'plate.pcad');
  const leaf: AssemblyComponent = { id: 'plate', name: 'plate', placement: DEFAULT_COMPONENT_PLACEMENT,
    source: { kind: 'part', partRef: embedded.partRef }, fixed: false, visible: true, suppressed: false };
  const child: AssemblyDocument = { ...createAssemblyDocument('child'), components: [leaf] };
  const owner = (id: string, placement: Placement): AssemblyComponent => ({ id, name: id, placement,
    source: { kind: 'subAssembly', assemblyRef: 'child' }, fixed: false, visible: true, suppressed: false });
  const root: AssemblyDocument = { ...createAssemblyDocument('root'),
    components: [owner(A, DEFAULT_COMPONENT_PLACEMENT), owner(B, flipped)] };
  const document: AssemblyDocument = withFrameMate ? { ...root, mates: [FRAME_MATE],
    components: [...root.components, { ...leaf, id: 'frame', name: 'frame', fixed: true }] } : root;
  useAppStore.getState().openAssembly(document, { ...embedded.library, assemblies: new Map([['child', child]]) });
  const opened = useAppStore.getState().assembly;
  if (opened === null) throw new Error('Opened assembly missing');
  const library = useAppStore.getState().assemblyLibrary;
  const origin: HoleFaceOrigin = { kind: 'hole-face', featureId: hole.id,
    center: { sketchId: sketch.id, producer: { kind: 'point', featureId: point.id } },
    placement: { kind: 'original' }, stage: 'bore', role: 'wall' };
  const body: SolidBody = { featureId: hole.id, bodyKind: 'solid', isValid: true, volume: 8000 - 202.5 * Math.PI,
    faces: [
      { index: 0, surfaceKind: 'plane', area: 800, centroid: [20, 10, -10], axis: [0, 0, -1], radius: null,
        triangleOffset: 0, triangleCount: 0 },
      { index: 1, surfaceKind: 'cylinder', area: 90 * Math.PI, centroid: [20, 10, -5], axis: [0, 0, 1],
        axisOrigin: [20, 10, -5], cylinderSpan: [-5, 5], cylinderExterior: false, radius: 4.5,
        triangleOffset: 0, triangleCount: 0 },
      { index: 2, surfaceKind: 'plane', area: 800, centroid: [20, 10, 0], axis: [0, 0, 1], radius: null,
        triangleOffset: 0, triangleCount: 0 },
    ], edges: [], vertices: [], threadMarks: [],
    mesh: { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0),
      edgePositions: new Float32Array(0), triangleCount: 0 },
    origins: { version: 1, state: 'tracked', bindings: [
      { state: 'unique', current: { kind: 'face', index: 1 }, origin: { version: 1, shapeKind: 'face', identity: origin } },
      { state: 'unique', current: { kind: 'face', index: 2 }, origin: { version: 1, shapeKind: 'face',
        identity: { kind: 'box-face', featureId: base.id, role: 'top' } } },
    ] } };
  const key = partKeyOf({ kind: 'part', partRef: embedded.partRef });
  const source = jointOccurrenceInputsOf(opened, library);
  useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: opened, source,
    resolved: resolveAssembly(opened, { library, subAssemblies: source.subAssemblies }), bodies: new Map([[key, [body]]]),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
  const ref = (index: number): SubShapeRef => {
    const result = createSubShapeReference(body, 'face', index);
    if (result === null) throw new Error('face reference');
    return result;
  };
  const pick = (path: JointOccurrencePath, index: number): NestedBoltedJointPick =>
    ({ kind: 'jointOccurrence', path, partKey: key, ref: ref(index) });
  const first: JointOccurrencePath = [A, 'plate'], second: JointOccurrencePath = [B, 'plate'];
  return { opened, child, part, library, picks: [pick(first, 1), pick(first, 2), pick(second, 1), pick(second, 2)], first, second };
}

function prompt(markup: string): boolean[] {
  return BOLTED_JOINT_PICK_GUIDE_KEYS.map((key) => markup.includes(t(key)));
}

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('public nested bolted joint: real store, real popover submit', () => {
  it('advances the rendered prompt per nested pick and commits M8 length 30 with one Undo/Redo', async () => {
    const f = await openFixture();
    const before = JSON.stringify([f.opened, f.child, f.part]);
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ dimensionSeries: 'annexJA', nominal: 'M8',
      engagementSource: '12', bottomClearanceSource: '2', protrusionSource: '2' });
    f.picks.forEach((selected, index) => {
      // 旧来の誤り: 入れ子を選んでも平らな picks の数(0)で案内し、いつも1つ目の穴を求めていた。
      const shown = prompt(popover().markup);
      expect(shown.indexOf(true)).toBe(index);
      expect(useAppStore.getState().pickNestedBoltedJointTarget(selected)).toBe(true);
    });
    const ready = useAppStore.getState().assemblyNestedBoltPreview;
    if (ready?.kind !== 'plan' || !ready.result.ok) throw new Error(JSON.stringify(ready));
    expect([ready.result.plan.nominal, ready.result.plan.boltLength, ready.result.plan.gripLength]).toEqual(['M8', 30, 20]);
    expect(useAppStore.getState().assembly).toBe(f.opened);
    const preventDefault = vi.fn();
    popover().submit({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    const after = useAppStore.getState().assembly;
    if (after === null || after === f.opened) throw new Error('commit did not change the assembly');
    const added = after.components.filter((component) => !f.opened.components.some((old) => old.id === component.id));
    expect(added.map((component) => component.placement.position.map((entry) => entry.value))).toEqual([[20, 10, -10], [20, 10, 10]]);
    expect(after.jointOccurrenceConnections).toEqual([{ kind: 'bolt', firstPath: f.first, secondPath: f.second,
      componentIds: added.map((component) => component.id) }]);
    expect(after.components.slice(0, 2).map((component) => component.placement)).toEqual(f.opened.components.map((component) => component.placement));
    expect(useAppStore.getState().assemblyNestedBoltDraft).toBeNull();
    expect(JSON.stringify([f.opened, f.child, f.part])).toBe(before);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(f.opened);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly).toBe(after);
  });

  // W-05(利用者の指示 2026-12-07「アセンブリ内の部品で溶接できないなどの制限を私は許容してない」で「断る」から「通る」へ替えた)。
  it('W-05: writes solved owner poses that differ from the saved ones together with the bolt; one Undo restores both', async () => {
    const f = await openFixture();
    const view = useAppStore.getState().assemblyView;
    const subAssemblies = view?.source?.subAssemblies;
    if (view === null || subAssemblies === undefined) throw new Error('view');
    // 両方の持ち主を +5 mm(x)動かした解(子の組の解も合わせる)。保存した文書は動かす前のまま。
    const shift = (placement: Placement): Placement => ({ ...placement,
      position: [value(placement.position[0].value + 5), placement.position[1], placement.position[2]] });
    const solved = { ...f.opened, components: f.opened.components.map((component) => ({ ...component, placement: shift(component.placement) })) };
    useAppStore.setState({ assemblyView: { ...view, resolved: resolveAssembly(solved, { library: f.library, subAssemblies }) } });
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ dimensionSeries: 'annexJA', nominal: 'M8',
      engagementSource: '12', bottomClearanceSource: '2', protrusionSource: '2' });
    for (const selected of f.picks) expect(useAppStore.getState().pickNestedBoltedJointTarget(selected)).toBe(true);
    const ready = useAppStore.getState().assemblyNestedBoltPreview;
    if (ready?.kind !== 'plan' || !ready.result.ok) throw new Error(JSON.stringify(ready));
    expect([ready.result.plan.nominal, ready.result.plan.boltLength, ready.result.plan.gripLength]).toEqual(['M8', 30, 20]);
    popover().submit({ preventDefault: vi.fn() });
    const after = useAppStore.getState().assembly;
    if (after === null || after === f.opened) throw new Error('commit did not change the assembly');
    expect(after.components.slice(0, 2).map((component) => component.placement.position.map((entry) => entry.value)))
      .toEqual([[5, 0, 0], [5, 20, 0]]);
    expect(after.components.slice(0, 2).map((component) => component.placement.rotation))
      .toEqual(f.opened.components.map((component) => component.placement.rotation));
    const added = after.components.filter((component) => !f.opened.components.some((old) => old.id === component.id));
    expect(added.map((component) => component.placement.position.map((entry) => entry.value))).toEqual([[25, 10, -10], [25, 10, 10]]);
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(f.opened);
    useAppStore.getState().redo();
    expect(useAppStore.getState().assembly).toBe(after);
  });

  it('refuses a stale view at confirm without changing the document or history, and explains it', async () => {
    const f = await openFixture();
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ dimensionSeries: 'annexJA', nominal: 'M8',
      engagementSource: '12', bottomClearanceSource: '2', protrusionSource: '2' });
    for (const selected of f.picks) expect(useAppStore.getState().pickNestedBoltedJointTarget(selected)).toBe(true);
    const view = useAppStore.getState().assemblyView;
    if (view === null) throw new Error('view');
    // 表示の元を別の部品の版にする(取り込みの版の変化)。確定は文書を変えずに断る。
    const changed = { ...f.library, partFiles: f.library.partFiles.map((file) => ({ ...file, attachmentsDigest: 'changed' })) };
    useAppStore.setState({ assemblyView: { ...view, source: jointOccurrenceInputsOf(f.opened, changed) } });
    popover().submit({ preventDefault: vi.fn() });
    expect(useAppStore.getState().assembly).toBe(f.opened);
    expect(useAppStore.getState().assembly?.jointOccurrenceConnections).toBeUndefined();
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(f.opened);
  });

  // X-07(利用者の回答 2026-12-20「止める合致を選んで進める」): 溶接と同じく、止める拘束を選ぶと、消さずに抑制して締結する。
  it('X-07: lists the owner mate in the real popover and bolts only after it is checked; the mate is suppressed, not deleted', async () => {
    const f = await openFixture(true);
    const mate = f.opened.mates[0];
    if (mate === undefined) throw new Error('frame mate missing');
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ dimensionSeries: 'annexJA', nominal: 'M8',
      engagementSource: '12', bottomClearanceSource: '2', protrusionSource: '2' });
    for (const selected of f.picks) expect(useAppStore.getState().pickNestedBoltedJointTarget(selected)).toBe(true);
    const refused = useAppStore.getState().assemblyNestedBoltPreview;
    if (refused?.kind !== 'plan' || refused.result.ok) throw new Error('the mate must refuse the bolt until it is chosen');
    expect(refused.result.reason).toBe('owner-constrained');
    expect(refused.result.conflictPlan?.conflicts).toEqual([{ kind: 'mate', id: 'mate-1', names: ['frame mate'] }]);
    const shown = popover();
    expect(shown.markup).toContain(t('assembly.boltedJoint.constraints.conflicts'));
    expect(shown.markup).toContain(t('assembly.boltedJoint.constraints.choose'));
    expect(shown.toggles).toHaveLength(1);
    expect(shown.toggles[0]?.title).toContain('frame mate');
    // 選ぶ前の確定は、文書も履歴も変えない。
    shown.submit({ preventDefault: vi.fn() });
    expect(useAppStore.getState().assembly).toBe(f.opened);
    expect(useAppStore.getState().assemblyUndoStack?.past ?? []).toHaveLength(0);
    shown.toggles[0]?.onChange({ currentTarget: { checked: true } });
    expect(useAppStore.getState().assemblyWeldConstraintChoice?.selected).toEqual([{ kind: 'mate', id: 'mate-1' }]);
    const ready = useAppStore.getState().assemblyNestedBoltPreview;
    if (ready?.kind !== 'plan' || !ready.result.ok) throw new Error('the checked mate must let the bolt through');
    expect(ready.result.plan.boltLength).toBe(30);
    popover().submit({ preventDefault: vi.fn() });
    const after = useAppStore.getState().assembly;
    if (after === null || after === f.opened) throw new Error('commit did not change the assembly');
    expect(after.mates).toEqual([{ ...mate, suppressed: true }]);
    expect(mate.suppressed).toBe(false);
    const added = after.components.filter((component) => !f.opened.components.some((old) => old.id === component.id));
    expect(added).toHaveLength(2);
    expect(after.jointOccurrenceConnections).toEqual([{ kind: 'bolt', firstPath: f.first, secondPath: f.second,
      componentIds: added.map((component) => component.id) }]);
    expect(useAppStore.getState().assemblyWeldConstraintChoice).toBeNull();
    expect(useAppStore.getState().assemblyNestedBoltDraft).toBeNull();
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    // 元に戻す 1 回で、締結の部品と合致の抑制がいっしょに戻る(合致は消えていない)。
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(f.opened);
    expect(useAppStore.getState().assembly?.mates).toEqual([mate]);
  });

  // 上の X-07 の試験は根の合致を止める。ここは、同じ部分組立の中の 2 部品を締結し、その部分組立の中の合致を止める。
  it('X-07: bolts two parts of one subassembly after its own mate is checked; the mate is suppressed inside that subassembly', async () => {
    const f = await openFixture();
    const leaf = f.child.components[0], owner = f.opened.components[0];
    const bodies = useAppStore.getState().assemblyView?.bodies;
    if (leaf === undefined || owner === undefined || bodies === undefined) throw new Error('fixture');
    // 部分組立 pair: 板 plate と、向かい合わせの板 other と、固定の板 frame。合致は plate と frame の原点(今の配置のままで満たされている)。
    const mate: Mate = { id: 'mate-1', name: 'frame mate', kind: 'coincident', flipped: false, suppressed: false,
      a: { kind: 'origin', componentId: 'plate', element: 'origin' }, b: { kind: 'origin', componentId: 'frame', element: 'origin' } };
    const pair: AssemblyDocument = { ...createAssemblyDocument('pair'), mates: [mate], components: [leaf,
      { ...leaf, id: 'other', name: 'other', placement: flipped }, { ...leaf, id: 'frame', name: 'frame', fixed: true }] };
    const root: AssemblyDocument = { ...f.opened, components: [{ ...owner, source: { kind: 'subAssembly', assemblyRef: 'pair' } }] };
    useAppStore.getState().openAssembly(root, { ...f.library, assemblies: new Map([['pair', pair]]) });
    const opened = useAppStore.getState().assembly, library = useAppStore.getState().assemblyLibrary;
    if (opened === null) throw new Error('Opened assembly missing');
    const source = jointOccurrenceInputsOf(opened, library);
    useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: opened, source,
      resolved: resolveAssembly(opened, { library, subAssemblies: source.subAssemblies }), bodies,
      appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    const plate: JointOccurrencePath = [A, 'plate'], other: JointOccurrencePath = [A, 'other'];
    const picks = f.picks.map((pick, index): NestedBoltedJointPick => ({ ...pick, path: index < 2 ? plate : other }));
    expect(useAppStore.getState().beginBoltedJoint()).toBe(true);
    useAppStore.getState().updateBoltedJointDraft({ dimensionSeries: 'annexJA', nominal: 'M8',
      engagementSource: '12', bottomClearanceSource: '2', protrusionSource: '2' });
    for (const selected of picks) expect(useAppStore.getState().pickNestedBoltedJointTarget(selected)).toBe(true);
    const refused = useAppStore.getState().assemblyNestedBoltPreview;
    if (refused?.kind !== 'plan' || refused.result.ok) throw new Error('the mate must refuse the bolt until it is chosen');
    expect(refused.result.reason).toBe('owner-constrained');
    expect(refused.result.conflictPlan?.document).toBe(pair);
    expect(refused.result.conflictPlan?.conflicts).toEqual([{ kind: 'mate', id: 'mate-1', names: ['frame mate'] }]);
    const shown = popover();
    expect(shown.toggles).toHaveLength(1);
    shown.toggles[0]?.onChange({ currentTarget: { checked: true } });
    const ready = useAppStore.getState().assemblyNestedBoltPreview;
    if (ready?.kind !== 'plan' || !ready.result.ok) throw new Error('the checked mate must let the bolt through');
    expect(ready.result.plan.boltLength).toBe(30);
    popover().submit({ preventDefault: vi.fn() });
    // pair を指すのは 1 か所だけなので、根の文書は変わらず、同じ名の部分組立の定義だけが書き換わる。
    expect(useAppStore.getState().assembly).toBe(opened);
    const assemblies = useAppStore.getState().assemblyLibrary.assemblies;
    expect([...assemblies?.keys() ?? []]).toEqual(['pair']);
    const after = assemblies?.get('pair');
    if (after === undefined || after === pair) throw new Error('commit did not change the subassembly');
    expect(after.mates).toEqual([{ ...mate, suppressed: true }]);
    const added = after.components.filter((component) => !pair.components.some((old) => old.id === component.id));
    expect(added.map((component) => component.placement.position.map((entry) => entry.value))).toEqual([[20, 10, -10], [20, 10, 10]]);
    expect(after.boltedJoints?.map((record) => record.componentIds)).toEqual([added.map((component) => component.id)]);
    expect(useAppStore.getState().assemblyWeldConstraintChoice).toBeNull();
    expect(useAppStore.getState().assemblyNestedBoltDraft).toBeNull();
    expect(useAppStore.getState().assemblyUndoStack?.past).toHaveLength(1);
    // 元に戻す 1 回で、締結の部品と合致の抑制がいっしょに戻る。
    useAppStore.getState().undo();
    expect(useAppStore.getState().assembly).toBe(opened);
    expect(useAppStore.getState().assemblyLibrary.assemblies?.get('pair')).toBe(pair);
    expect(pair.mates).toEqual([mate]);
  });
});
