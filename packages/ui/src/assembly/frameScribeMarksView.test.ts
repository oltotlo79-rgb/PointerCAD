/**
 * ケガキの位置(E-14)の窓の文字と CSV: 部材ごとの 1 行は面ごとにまとめた距離(0.1 mm の桁)、CSV は 1 行 = 1 つの位置で、
 * 部品名(置いた時の一般の語と寸法)と取り付く物の種類・その部品名を持つ事。
 * 鋼材の部材(N-29): 一括配置の道(frameMembersDocument)で置いた平鋼 50×6 にも、族の部材と同じ決まり(面は断面の局所の軸、
 * 始点の端は局所 z = 0)で位置が出る事と、族の部材だけの位置は鋼材の部材を足す前の求め方と同じ事。期待は手で解いた値:
 * 上の向き +Z・回しなしで線 (0,0,0)→(1000,0,0) に置いた平鋼は、局所 X(幅 50)= 世界 +Y・局所 Y(厚さ 6)= 世界 +Z で、体は
 * y −25〜25・z −3〜3。線 (500,25,0)→(500,300,0) の平鋼は局所 X = 世界 −X で体は x 475〜525・y 25〜300。2 本目の始点の面(y = 25)が
 * 1 本目の +Y の面に当たる T で、1 本目の局所 +X の側(右の面)に、相手の両側の 475.0 と 525.0 が出る。
 */
import {
  classifyFrameJoints, createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT, frameScribeMarks, placedFrameMembers, PRODUCT_CATALOG_REGISTRY,
  slotFastenerParts, type AssemblyComponent, type AssemblyDocument, type FrameScribeMember, type RigidPlacement,
} from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { frameMembersDocument, type FrameMemberChoice } from './frameMembersPlacement.js';
import { scribeMarksOf, scribeMemberText, serializeScribeMarksCsv } from './frameScribeMarksView.js';

const BOM = String.fromCharCode(0xfeff);
const part = (id: string, name: string): AssemblyComponent => ({ id, name, source: { kind: 'part', partRef: 'p' },
  placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false });
const ASSEMBLY = { ...createAssemblyDocument('ケガキ'), components: [part('base', '溝幅 6 20×20:1'), part('post', '溝幅 6 20×20:2'),
  part('nut', '溝用のナット M5:1')] };
const ENTRY: FrameScribeMember = { componentId: 'base', lengthMm: 1000, marks: [
  { face: 'top', positionMm: 250, kind: 'nut', otherComponentId: 'nut' },
  { face: 'right', positionMm: 490, kind: 'member', otherComponentId: 'post' },
  { face: 'right', positionMm: 510, kind: 'member', otherComponentId: 'post' }] };

describe('ケガキの位置の文字と CSV', () => {
  it('部材の 1 行は、部品名・長さと、面ごとにまとめた距離', () => {
    const marks = `${t('catalog.scribe.face.top')} 250.0 / ${t('catalog.scribe.face.right')} 490.0, 510.0`;
    expect(scribeMemberText(ASSEMBLY, ENTRY)).toBe(t('catalog.scribe.row').replace('{name}', '溝幅 6 20×20:1')
      .replace('{length}', '1000.0').replace('{marks}', marks));
  });

  it('CSV は BOM つきで、見出しの後に 1 行 = 1 つの位置(面・距離・種類・相手の部品名)', () => {
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(serializeScribeMarksCsv(ASSEMBLY, [ENTRY]));
    expect(text.startsWith(BOM)).toBe(true);
    const lines = text.slice(BOM.length).trim().split(/\r?\n/u);
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(['溝幅 6 20×20:1', 'base', '1000.0', t('catalog.scribe.face.top'), '250.0', t('catalog.scribe.kind.nut'),
      '溝用のナット M5:1'].join(','));
    expect(lines[3]?.split(',').slice(3, 7)).toEqual([t('catalog.scribe.face.right'), '510.0', t('catalog.scribe.kind.member'), '溝幅 6 20×20:2']);
  });
});

const FLAT: FrameMemberChoice = { kind: 'steel', choiceKey: 'steel:SS400:flatBar:FB 50×6' };
const SERIES: FrameMemberChoice = { kind: 'catalogItem', familyId: 't-slot-frame-series', itemKey: 's6-20x20', values: {} };
type Point = readonly [number, number, number];

/** 線 1 本を一括配置の道で置いた文書と、置いた部品の id(上の向き +Z・回しなし・角の扱いなし)。 */
function place(document: AssemblyDocument, member: FrameMemberChoice, start: Point, end: Point):
{ readonly document: AssemblyDocument; readonly id: string } {
  const placed = frameMembersDocument(document, { member, lines: [{ start, end }], up: [0, 0, 1], quarterTurns: 0, startExtension: 0,
    endExtension: 0, corners: 'none', swapThrough: [] });
  const [id] = placed.ok ? placed.componentIds : [];
  if (!placed.ok || id === undefined) throw new Error(placed.ok ? 'no component' : placed.reason);
  return { document: placed.document, id };
}

const placementsOf = (document: AssemblyDocument): ReadonlyMap<string, RigidPlacement> => new Map(document.components.map((component) => [
  component.id, { position: [component.placement.position[0].value, component.placement.position[1].value, component.placement.position[2].value],
    rotation: component.placement.rotation }]));

/** 1 本目の右の面に、相手の両側の位置 2 つ。 */
function rightPair(componentId: string, other: string, low: number, high: number): FrameScribeMember {
  return { componentId, lengthMm: 1000, marks: [{ face: 'right', positionMm: low, kind: 'member', otherComponentId: other },
    { face: 'right', positionMm: high, kind: 'member', otherComponentId: other }] };
}

beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure(['t-slot-frame-series']); });

describe('ケガキの位置(鋼材の部材。N-29)', () => {
  it('平鋼 2 本の T: 1 本目の右の面に 475.0 と 525.0(当てた 2 本目には位置が無い)', () => {
    const first = place(createAssemblyDocument('鋼材'), FLAT, [0, 0, 0], [1000, 0, 0]);
    const second = place(first.document, FLAT, [500, 25, 0], [500, 300, 0]);
    expect(scribeMarksOf(second.document, placementsOf(second.document))).toEqual([rightPair(first.id, second.id, 475, 525)]);
  });

  it('族の部材の T(画面検査と同じ 490.0 と 510.0)は、離れた平鋼を足しても、族の部材だけで求めた位置と同じ', () => {
    const first = place(createAssemblyDocument('族'), SERIES, [0, 0, 0], [1000, 0, 0]);
    const second = place(first.document, SERIES, [500, 10, 0], [500, 300, 0]);
    const document = place(second.document, FLAT, [0, 2000, 0], [100, 2000, 0]).document;
    const placements = placementsOf(document);
    const frames = placedFrameMembers(document, placements);
    const framesOnly = frameScribeMarks(frames, classifyFrameJoints(frames),
      slotFastenerParts(document, placements).filter((part) => part.kind === 'nut'));
    expect(scribeMarksOf(document, placements)).toEqual(framesOnly);
    expect(framesOnly).toEqual([rightPair(first.id, second.id, 490, 510)]);
  });

  it('族の部材の途中に平鋼を T で当てると、族の部材の右の面に平鋼の両側の 475.0 と 525.0 が出る', () => {
    const frame = place(createAssemblyDocument('混在'), SERIES, [0, 0, 0], [1000, 0, 0]);
    const flat = place(frame.document, FLAT, [500, 10, 0], [500, 300, 0]);
    expect(scribeMarksOf(flat.document, placementsOf(flat.document))).toEqual([rightPair(frame.id, flat.id, 475, 525)]);
  });
});
