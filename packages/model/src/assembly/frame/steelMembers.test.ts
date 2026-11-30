/**
 * 置いた規格の鋼材の直線の部材(N-27)の検査。部材は一括配置の計画(planFrameMembers。断面の外形の中心を線に乗せる)で置き、期待は手で解いた値。
 * 平鋼 50×6(断面の外形 x 0〜50・y 0〜6。steelSectionBounds の平鋼)を、上の向き +Z・断面を 90° 回して(幅が上下)置く:
 * - 線 a (−60,0,0)→(60,0,0): 局所 Z = (1,0,0)、回す前の Y = (0,0,1)・X = Y × Z = (0,1,0)。90° 回すと X = (0,0,1)・Y = (0,−1,0)。
 *   原点 = 始点 − 25 X − 3 Y = (−60,3,−25)。始点 (−60,3,−25)・終点 (60,3,−25)。体は x −60〜60・y −3〜3・z −25〜25。
 * - 線 b (0,−80,0)→(0,−3,0): 局所 Z = (0,1,0)、回す前の Y = (0,0,1)・X = (−1,0,0)。90° 回すと X = (0,0,1)・Y = (1,0,0)。
 *   原点 = (0,−80,0) − 25 X − 3 Y = (−3,−80,−25)。終点 = 原点 + 77 Z = (−3,−3,−25)。体は x −3〜3・y −80〜−3・z −25〜25。
 * b の端の面(y = −3)が a の横の面(y = −3)に当たるので、接続は T(a は途中・b は終点の端)。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { T_SLOT_CATALOG_FAMILIES } from '../catalog/families/tSlotFrameCatalog.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createCatalogItemSource } from '../catalog/source.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from '../createAssemblyDocument.js';
import type { RigidPlacement } from '../placementMath.js';
import { createStandardPartSource } from '../standard/buildStandardPart.js';
import { ALL_STEEL_PRODUCTS, steelProductOptions } from '../standard/steelCatalog.js';
import { steelSectionBounds } from '../standard/steelSectionBounds.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource } from '../types.js';
import { createFilletWeldSource } from '../welding/filletWeldPart.js';
import type { Vec3 } from '../../sketch/vec3.js';
import { classifyFrameJoints, placedFrameMembers } from './frameJoints.js';
import { planFrameMembers, type FrameLine, type FrameSectionBounds } from './frameMembers.js';
import { placedSteelMembers } from './steelMembers.js';

const FLAT = ALL_STEEL_PRODUCTS.find((row) => row.key === 'SS400:flatBar:FB 50×6');
const SERIES = T_SLOT_CATALOG_FAMILIES.s6;

function flatSource(length: string): ComponentSource {
  if (FLAT === undefined) throw new Error('flat bar');
  return createStandardPartSource(FLAT.catalog, FLAT.size, { ...steelProductOptions(FLAT), length });
}

function flatSection(): FrameSectionBounds {
  const bounds = FLAT === undefined ? null : steelSectionBounds(FLAT);
  if (bounds === null) throw new Error('flat bar section');
  return bounds;
}

function component(id: string, source: ComponentSource, extra: Partial<AssemblyComponent> = {}): AssemblyComponent {
  return { id, name: id, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false, ...extra };
}

/** 線ごとの計画(角の扱いなし・伸ばす量 0・上の向き +Z)。 */
function planned(lines: readonly FrameLine[], section: FrameSectionBounds, quarterTurns: number):
readonly { readonly placement: RigidPlacement; readonly lengthMm: number }[] {
  const plan = planFrameMembers(lines, { section, up: [0, 0, 1], quarterTurns, startExtension: 0, endExtension: 0, corners: 'none' });
  if (!plan.ok) throw new Error(plan.reason);
  return plan.members;
}

function expectNear(actual: Vec3, expected: Vec3): void {
  actual.forEach((value, index) => { expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 9); });
}

/** 平鋼 2 本の T(冒頭の線 a・b)の文書と、表示中の配置。 */
function flatT(): { readonly document: AssemblyDocument; readonly placements: Map<string, RigidPlacement> } {
  const [a, b] = planned([{ start: [-60, 0, 0], end: [60, 0, 0] }, { start: [0, -80, 0], end: [0, -3, 0] }], flatSection(), 1);
  if (a === undefined || b === undefined) throw new Error('plan');
  const document: AssemblyDocument = { ...createAssemblyDocument('鋼材'), components: [component('a', flatSource(String(a.lengthMm))),
    component('b', flatSource(String(b.lengthMm)))] };
  return { document, placements: new Map([['a', a.placement], ['b', b.placement]]) };
}

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure([SERIES.id]); });

describe('置いた鋼材の直線の部材', () => {
  it('平鋼 2 本の T: 始点・終点・断面の向き・外形が手で解いた値で、溝は無く、接続は T(a は途中・b は終点の端)', () => {
    const { document, placements } = flatT();
    const members = placedSteelMembers(document, placements);
    expect(members.map((member) => member.componentId)).toEqual(['a', 'b']);
    const [a, b] = members;
    if (a === undefined || b === undefined) throw new Error('members');
    expectNear(a.start, [-60, 3, -25]);
    expectNear(a.end, [60, 3, -25]);
    expectNear(a.xAxis, [0, 0, 1]);
    expectNear(a.yAxis, [0, -1, 0]);
    expectNear(b.start, [-3, -80, -25]);
    expectNear(b.end, [-3, -3, -25]);
    expectNear(b.xAxis, [0, 0, 1]);
    expectNear(b.yAxis, [1, 0, 0]);
    expect(members.map((member) => [member.bounds, member.slotLines, member.slotSpec])).toEqual([
      [{ minX: 0, minY: 0, maxX: 50, maxY: 6 }, [], null], [{ minX: 0, minY: 0, maxX: 50, maxY: 6 }, [], null]]);
    expect(classifyFrameJoints(members).map((joint) => [joint.kind, joint.members.map((member) => [member.componentId, member.part])]))
      .toEqual([['T', [['a', 'side'], ['b', 'end']]]]);
  });

  it('隠した・抑制した・配置の無い部品、読めない長さと扱える長さの外の鋼材、機械要素・溶接のビード・族の部品は入れない', () => {
    const { document, placements } = flatT();
    const series = SERIES.rows.find((row) => row.key === 's6-20x20');
    if (series === undefined) throw new Error('series row');
    const others = [component('hidden', flatSource('100'), { visible: false }), component('suppressed', flatSource('100'), { suppressed: true }),
      component('unplaced', flatSource('100')), component('zero', flatSource('0')), component('unread', flatSource('1/')),
      component('tooLong', flatSource('12001')),
      component('bolt', createStandardPartSource('hexBolt', 'M8', { length: '40', dimensionSeries: 'annexJA', threadSeries: 'coarse' })),
      component('weld', createFilletWeldSource(4, 4, { weldId: 'weld-1', segment: 0, station: 5, length: 40, contactLength: 50, parts: ['a', 'b'] })),
      component('frame', createCatalogItemSource(SERIES, series, { length: '100' }))];
    const all: AssemblyDocument = { ...document, components: [...document.components, ...others] };
    const origin: RigidPlacement = { position: [0, 500, 0], rotation: [0, 0, 0, 1] };
    const placed = new Map([...placements, ...others.filter((entry) => entry.id !== 'unplaced').map((entry) => [entry.id, origin] as const)]);
    expect(placedSteelMembers(all, placed).map((member) => member.componentId)).toEqual(['a', 'b']);
    // 族の部品は族の部材の一覧にだけ出る(鋼材の部材と重ならない)。
    expect(placedFrameMembers(all, placed).map((member) => member.componentId)).toEqual(['frame']);
  });

  it('族の部材(溝幅 6 20×20、x −60〜60)の横の面 y = −10 に平鋼の端が当たると、族と鋼材の部材の接続は T', () => {
    const series = SERIES.rows.find((row) => row.key === 's6-20x20');
    const section = series === undefined ? null : SERIES.sectionBounds?.(series, { length: '120' }) ?? null;
    if (series === undefined || section === null) throw new Error('series row');
    const [frame] = planned([{ start: [-60, 0, 0], end: [60, 0, 0] }], section, 0);
    const [flat] = planned([{ start: [0, -80, 0], end: [0, -10, 0] }], flatSection(), 1);
    if (frame === undefined || flat === undefined) throw new Error('plan');
    const document: AssemblyDocument = { ...createAssemblyDocument('混在'), components: [
      component('a', createCatalogItemSource(SERIES, series, { length: String(frame.lengthMm) })), component('b', flatSource(String(flat.lengthMm)))] };
    const placements = new Map([['a', frame.placement], ['b', flat.placement]]);
    const members = [...placedFrameMembers(document, placements), ...placedSteelMembers(document, placements)];
    expect(members.map((member) => member.componentId)).toEqual(['a', 'b']);
    expect(classifyFrameJoints(members).map((joint) => [joint.kind, joint.members.map((member) => [member.componentId, member.part])]))
      .toEqual([['T', [['a', 'side'], ['b', 'end']]]]);
  });
});
