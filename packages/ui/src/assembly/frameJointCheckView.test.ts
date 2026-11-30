/**
 * 接合チェック(E-09・N-27)の画面の純関数の検査: 部材の一覧は族の部材と規格の鋼材の部材で、組立の直のすみ肉溶接のビードが結ぶ 2 本は
 * 記録で留めた接続(溶接がまとめた剛体のまとまりより先)になり、鋼材の部材を含む接続の行は板で留める操作の印を持たない事。
 * 族の部材だけの判定は、鋼材の部材を足す前の組み方(族の部材だけで判定)と同じ結果のままである事。
 * 部材は一括配置の道(frameMembersDocument)で置く。平鋼 50×6 を上の向き +Z・90° 回しで置くと、線 (−60,0,0)→(60,0,0) の体は
 * x −60〜60・y −3〜3・z −25〜25、線 (0,−80,0)→(0,−3,0) の体は x −3〜3・y −80〜−3・z −25〜25 で、T に当たる(手で解いた値。
 * model の steelMembers.test.ts と同じ)。ビードは溶接の窓が置くのと同じ欄と剛体のまとまり(applyFilletWeld.ts:52-73)。
 */
import {
  addComponent, checkFrameJoints, classifyFrameJoints, createAssemblyDocument, createComponentFor, createFilletWeldSource,
  DEFAULT_COMPONENT_PLACEMENT, joinRigidGroup, placedFrameMembers, PRODUCT_CATALOG_REGISTRY, slotFastenerParts,
  type AssemblyDocument, type RigidPlacement,
} from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import type { AssemblyView } from '../store/assemblySlice.js';
import { frameJointCheckRows, frameJointCheckSummary, frameJointMarkers, runFrameJointCheck } from './frameJointCheckView.js';
import { frameMembersDocument, type FrameMemberChoice } from './frameMembersPlacement.js';

const FLAT: FrameMemberChoice = { kind: 'steel', choiceKey: 'steel:SS400:flatBar:FB 50×6' };
const SERIES: FrameMemberChoice = { kind: 'catalogItem', familyId: 't-slot-frame-series', itemKey: 's6-20x20', values: {} };
type Point = readonly [number, number, number];

/** 線の列を一括配置の道で置いた文書と、置いた部品の id。 */
function place(document: AssemblyDocument, member: FrameMemberChoice, lines: readonly (readonly [Point, Point])[],
  layout: { readonly quarterTurns: number; readonly corners: 'none' | 'butt' }): { readonly document: AssemblyDocument; readonly ids: readonly string[] } {
  const placed = frameMembersDocument(document, { member, lines: lines.map(([start, end]) => ({ start, end })), up: [0, 0, 1],
    quarterTurns: layout.quarterTurns, startExtension: 0, endExtension: 0, corners: layout.corners, swapThrough: [] });
  if (!placed.ok) throw new Error(placed.reason);
  return { document: placed.document, ids: placed.componentIds };
}

/** 平鋼の T(冒頭の 2 本)。 */
function flatT(): { readonly document: AssemblyDocument; readonly through: string; readonly butting: string } {
  const first = place(createAssemblyDocument('鋼材'), FLAT, [[[-60, 0, 0], [60, 0, 0]]], { quarterTurns: 1, corners: 'none' });
  const second = place(first.document, FLAT, [[[0, -80, 0], [0, -3, 0]]], { quarterTurns: 1, corners: 'none' });
  const [through] = first.ids, [butting] = second.ids;
  if (through === undefined || butting === undefined) throw new Error('flat bars');
  return { document: second.document, through, butting };
}

/** 溶接の窓が置く直線のビード 1 区間と、2 部品とビードの剛体のまとまり(applyFilletWeld.ts:52-73 と同じ)。 */
function welded(document: AssemblyDocument, first: string, second: string): AssemblyDocument {
  const source = createFilletWeldSource(4, 4, { weldId: 'weld-1', segment: 0, station: 5, length: 40, contactLength: 50, parts: [first, second] });
  const bead = createComponentFor(document, source, { partName: 'weld', placement: DEFAULT_COMPONENT_PLACEMENT });
  return joinRigidGroup(addComponent(document, bead), [first, second, bead.id]);
}

const placementsOf = (document: AssemblyDocument): ReadonlyMap<string, RigidPlacement> => new Map(document.components.map((component) => [
  component.id, { position: [component.placement.position[0].value, component.placement.position[1].value, component.placement.position[2].value],
    rotation: component.placement.rotation }]));

/** 表示(部品の形は無い。部品の箱は作らない)。 */
function viewOf(document: AssemblyDocument): AssemblyView {
  return { sourceDocument: document, resolved: { parts: new Map(), placements: placementsOf(document), partKeys: new Map(), errors: [] },
    bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
}

function check(document: AssemblyDocument): ReturnType<typeof runFrameJointCheck> {
  return runFrameJointCheck(document, viewOf(document), false, () => 0);
}

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure(['t-slot-frame-series']); });

describe('接合チェックの画面の純関数(鋼材の部材と組立の直の溶接)', () => {
  it('平鋼 2 本の T は留めていない 1 行で、板で留める操作の印は無く、3D の印が 1 つ。族の部材は無い', () => {
    const { document, through, butting } = flatT();
    const view = check(document);
    expect(view.frameMemberIds).toEqual(new Set());
    const rows = frameJointCheckRows(view, (id) => id);
    expect(rows.map((row) => [row.kind, row.fastening, row.memberIds, row.framesOnly])).toEqual([['T', 'none', [through, butting].sort(), false]]);
    expect(frameJointCheckSummary(view)).toEqual({ none: 1, oneSided: 0, rigidGroup: 0, unfastenedMembers: 2 });
    expect(frameJointMarkers(view, null)).toHaveLength(1);
  });

  it('すみ肉溶接のビードで結ぶと記録で留めた接続になり、行と 3D の印は無く、まとまりで固定の数は 0', () => {
    const { document, through, butting } = flatT();
    const view = check(welded(document, butting, through));
    expect(view.result.ok ? view.result.statuses.map((status) => status.fastening) : view.result.reason).toEqual(['recorded']);
    expect(frameJointCheckRows(view, (id) => id)).toEqual([]);
    expect(frameJointCheckSummary(view)).toEqual({ none: 0, oneSided: 0, rigidGroup: 0, unfastenedMembers: 0 });
    expect(frameJointMarkers(view, null)).toEqual([]);
  });

  it('族の部材(溝幅 6 20×20)と平鋼の T は、族の部材の印を持つが行は族の部材だけの接続でない。ビードで結ぶと記録で留めた', () => {
    const frame = place(createAssemblyDocument('混在'), SERIES, [[[-60, 0, 0], [60, 0, 0]]], { quarterTurns: 0, corners: 'none' });
    const flat = place(frame.document, FLAT, [[[0, -80, 0], [0, -10, 0]]], { quarterTurns: 1, corners: 'none' });
    const [frameId] = frame.ids, [flatId] = flat.ids;
    if (frameId === undefined || flatId === undefined) throw new Error('members');
    const view = check(flat.document);
    expect(view.frameMemberIds).toEqual(new Set([frameId]));
    expect(frameJointCheckRows(view, (id) => id).map((row) => [row.kind, row.fastening, row.framesOnly])).toEqual([['T', 'none', false]]);
    const fastened = check(welded(flat.document, flatId, frameId));
    expect(fastened.result.ok ? fastened.result.statuses.map((status) => status.fastening) : fastened.result.reason).toEqual(['recorded']);
  });

  it('族の部材の L(画面検査と同じ 2 本・突き当て)は、離れた平鋼を足しても族の部材だけで判定した結果と同じで、行は族の部材だけの接続', () => {
    const frames = place(createAssemblyDocument('L'), SERIES, [[[0, 0, 0], [500, 0, 0]], [[500, 0, 0], [500, 500, 0]]],
      { quarterTurns: 0, corners: 'butt' });
    const withSteel = place(frames.document, FLAT, [[[0, 1000, 0], [100, 1000, 0]]], { quarterTurns: 1, corners: 'none' }).document;
    const placements = placementsOf(withSteel);
    const members = placedFrameMembers(withSteel, placements);
    const framesOnly = checkFrameJoints({ document: withSteel, members, joints: classifyFrameJoints(members),
      fasteners: slotFastenerParts(withSteel, placements), partBoxes: new Map() });
    const view = check(withSteel);
    expect(view.result).toEqual(framesOnly);
    expect(view.frameMemberIds).toEqual(new Set(frames.ids));
    expect(frameJointCheckRows(view, (id) => id).map((row) => [row.kind, row.fastening, row.framesOnly])).toEqual([['L', 'none', true]]);
  });
});
