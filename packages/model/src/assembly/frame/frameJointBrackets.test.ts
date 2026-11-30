/**
 * 締結部品の自動判別(E-07)の検査: 資料の族の 20×20 を一括の配置で L・T・突き合わせに置き、接続に合う板の候補(L 形のブラケット・平板)が、
 * 溝幅の合う行だけ通り、確定すると板・溝用のナット・ボルトと接続の記録が 1 回の文書で足される事。ボルトの呼びの既定は、板の穴の径と
 * 通し穴の径の表から 1 つに決まる時だけ。斜めなど、扱わない形は候補が無い。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { beforeAll, describe, expect, it } from 'vitest';

import { T_SLOT_NUT_FAMILY } from '../catalog/families/framePartCatalog.js';
import { T_SLOT_NUT_RECORDS } from '../catalog/families/framePartRows.js';
import { T_SLOT_CATALOG_FAMILIES } from '../catalog/families/tSlotFrameCatalog.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createCatalogItemSource } from '../catalog/source.js';
import type { CatalogFamily, CatalogItemRow } from '../catalog/types.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { frameSlotCandidates } from '../fastening/frameSlotRequest.js';
import type { RigidPlacement } from '../placementMath.js';
import type { AssemblyComponent, AssemblyDocument } from '../types.js';
import type { FrameLine, FrameSectionBounds } from './frameMembers.js';
import { planFrameMembers } from './frameMembers.js';
import { applyJointBracket, jointBracketChoices, loadJointBracketRecords, type JointBracketInputs, type JointBracketRecords } from './frameJointBrackets.js';
import { classifyFrameJoints, placedFrameMembers, type FrameJoint } from './frameJoints.js';

const SERIES = T_SLOT_CATALOG_FAMILIES.s6;
const CHOICES = { nominal: null, nutEntry: '後入れ', nutMaterial: 'steel' };
let records: JointBracketRecords;
let families: JointBracketInputs['families'];

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(['t-slot-angle-bracket', 't-slot-flat-plate', 't-slot-block-bracket', 't-slot-nut', 'socket-head-cap-screw', SERIES.id, T_SLOT_CATALOG_FAMILIES.s10.id]);
  records = await loadJointBracketRecords();
  const loaded = (id: string): CatalogFamily => {
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    if (family === undefined) throw new Error(id);
    return family;
  };
  families = { angle: loaded('t-slot-angle-bracket'), plate: loaded('t-slot-flat-plate'), block: loaded('t-slot-block-bracket') };
});

/** 組立と、接続ごとの判別の入力と、接続の一覧。 */
interface Built { readonly document: AssemblyDocument; readonly inputs: (joint: FrameJoint) => JointBracketInputs; readonly joints: readonly FrameJoint[] }

/** 系列の行と、長さ 500 の時の断面の外形。 */
function frameRow(frameKey: string, series: CatalogFamily): { readonly row: CatalogItemRow; readonly bounds: FrameSectionBounds } {
  const row = series.rows.find((candidate) => candidate.key === frameKey);
  const bounds = row === undefined ? null : series.sectionBounds?.(row, { length: '500' }) ?? null;
  if (row === undefined || bounds === null) throw new Error('row');
  return { row, bounds };
}

/** 線に沿って 20×20 を置いた組立と、表示の配置・部材・接続・溝の候補。 */
function assemble(lines: readonly FrameLine[], corners: 'none' | 'butt', frameKey = 's6-20x20', series: CatalogFamily = SERIES): Built {
  const { row, bounds } = frameRow(frameKey, series);
  const plan = planFrameMembers(lines, { section: bounds, up: [0, 0, 1], startExtension: 0, endExtension: 0, corners });
  if (!plan.ok) throw new Error(plan.reason);
  return assemblyOf(plan.members.map(({ placement, lengthMm }) => ({ row, placement, lengthMm })), series);
}

/** 線ごとに断面の違う部材(資料の族の溝幅 6。線 1 本ずつ一括の配置と同じ置き方)の組立。突き合わせの面のそろい方を変えるのに使う。 */
function assembleMixed(members: readonly { readonly line: FrameLine; readonly frameKey: string }[]): Built {
  return assemblyOf(members.map(({ line, frameKey }) => {
    const { row, bounds } = frameRow(frameKey, SERIES);
    const plan = planFrameMembers([line], { section: bounds, up: [0, 0, 1], startExtension: 0, endExtension: 0, corners: 'none' });
    const planned = plan.ok ? plan.members[0] : undefined;
    if (planned === undefined) throw new Error(plan.ok ? 'member' : plan.reason);
    return { row, placement: planned.placement, lengthMm: planned.lengthMm };
  }), SERIES);
}

/** 部材ごとの行・配置・長さから、組立と表示の配置・部材・接続・溝の候補を作る(部材の id は並びの順に m0, m1, …)。 */
function assemblyOf(planned: readonly { readonly row: CatalogItemRow; readonly placement: RigidPlacement; readonly lengthMm: number }[],
  series: CatalogFamily): Built {
  const placements = new Map<string, RigidPlacement>();
  const components: AssemblyComponent[] = planned.map(({ row, placement, lengthMm }, index) => {
    const id = `m${String(index)}`;
    placements.set(id, placement);
    const [x, y, z] = placement.position;
    return { id, name: id, source: createCatalogItemSource(series, row, { length: String(lengthMm) }), fixed: true, visible: true,
      suppressed: false, placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(y), expressionValueFromNumber(z)],
        rotation: placement.rotation } };
  });
  const document: AssemblyDocument = { ...createAssemblyDocument('接続'), components };
  const members = placedFrameMembers(document, placements);
  const byId = new Map(members.map((member) => [member.componentId, member]));
  const frames = frameSlotCandidates(document, placements);
  return { document, joints: classifyFrameJoints(members), inputs: (joint) => ({ joint, members: byId, frames, records, families, choices: CHOICES,
    nutFamily: T_SLOT_NUT_FAMILY, nutRecords: T_SLOT_NUT_RECORDS, partRevisions: new Map() }) };
}

/**
 * 突き合わせの平板の候補(鍵 `key`。省くと全部の行)の表: 「当てる部材:面|当たられる部材:面」(ずらした候補は末尾に |offset)から
 * 置く点へ。点は 1e-6 mm で丸め、-0 は 0 にする(toEqual は数を Object.is で比べる)。
 */
function buttPlates(assembly: Built, key?: string): Readonly<Record<string, readonly number[]>> {
  const joint = assembly.joints.find((candidate) => candidate.kind === 'butt');
  if (joint === undefined) throw new Error('Expected the butt joint');
  return Object.fromEntries(jointBracketChoices(assembly.document, assembly.inputs(joint))
    .filter(({ bracket }) => bracket.familyId === 't-slot-flat-plate' && (key === undefined || bracket.key === key))
    .map(({ bracket }) => [`${bracket.faces.map(({ componentId, face }) => `${componentId}:${face}`).join('|')}${bracket.offset === true ? '|offset' : ''}`,
      bracket.placement.position.map((value) => Math.round(value * 1e6) / 1e6 + 0)]));
}

describe('締結部品の自動判別', () => {
  it('selects each catalogued block and seats the two counterbores on their respective members', () => {
    const frames = [{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [250, 20, 0], end: [250, 500, 0] }] as const;
    const assembly = assemble(frames, 'none', 's10-40x40', T_SLOT_CATALOG_FAMILIES.s10);
    const joint = assembly.joints.find((value) => value.kind === 'T');
    if (joint === undefined) throw new Error('Expected the two seated members');
    const inputs = assembly.inputs(joint);
    const choices = jointBracketChoices(assembly.document, inputs).filter(({ bracket }) => bracket.familyId === 't-slot-block-bracket');
    expect(new Set(choices.map(({ bracket }) => bracket.key))).toEqual(new Set(records.blocks?.map(({ key }) => key)));
    const complete = choices.find((choice) => choice.bracket.key === 's10-30x40x40-h2-aluminum' && choice.result.ok);
    if (complete === undefined || !complete.result.ok) throw new Error('Expected the two recorded seats to fit');
    expect(complete.nominal).toBe('M8');
    expect(complete.result.entries.map((entry) => entry.frameComponentId).sort()).toEqual(['m0', 'm1']);
    const applied = applyJointBracket(assembly.document, inputs, complete);
    if (!applied.ok) throw new Error('Expected both normal fasteners');
    expect(applied.record.fastenerIds).toHaveLength(4);
    expect(applied.record.bracket.faces).toEqual(complete.bracket.faces);
    expect(applied.document.components.find(({ id }) => id === applied.record.bracket.componentId)?.source)
      .toMatchObject({ kind: 'standardPart', options: { family: 't-slot-block-bracket', item: 's10-30x40x40-h2-aluminum' } });
    const noSlot = { ...inputs, frames: inputs.frames.filter((frame) => frame.componentId !== 'm1') };
    expect(jointBracketChoices(assembly.document, noSlot).some((choice) => choice.bracket.familyId === 't-slot-block-bracket'
      && choice.result.ok)).toBe(false);
  });

  it('L 字: 当てる部材の内側の角(当たられる面の上に脚が乗る所)の候補だけを作り、通る候補は溝幅 6 の L 形のブラケット。確定すると板・ナット・ボルトと記録が 1 回で足される', () => {
    const built = assemble([{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [500, 0, 0], end: [500, 500, 0] }], 'butt');
    const joint = built.joints[0];
    if (joint === undefined) throw new Error('joint');
    const choices = jointBracketChoices(built.document, built.inputs(joint));
    const passing = choices.filter((choice) => choice.result.ok);
    expect(passing.length).toBeGreaterThan(0);
    expect(new Set(passing.map((choice) => choice.bracket.faces.map((face) => `${face.componentId}:${face.face}`).sort().join('|'))).size).toBe(1);
    for (const choice of passing) {
      const record = records.angles.find((candidate) => candidate.key === choice.bracket.key);
      expect([choice.bracket.familyId, record?.slot, choice.nominal]).toEqual(['t-slot-angle-bracket', 6, 'M5']);
    }
    const first = passing[0];
    if (first === undefined || !first.result.ok) throw new Error('first');
    const holes = first.bracket.holes.length;
    const applied = applyJointBracket(built.document, built.inputs(joint), first);
    if (!applied.ok) throw new Error(JSON.stringify(applied.result));
    expect(applied.document.components).toHaveLength(2 + 1 + 2 * holes);
    expect(applied.document.schemaVersion).toBe(23);
    expect(applied.document.frameJoints?.map((record) => [record.kind, record.bracket.componentId, record.fastenerIds.length]))
      .toEqual([['L', applied.componentIds[0], 2 * holes]]);
  });

  it('fits all four offset holes to the two measured groove lattices only when both faces fit', () => {
    const key = 's6-20x20x50-t3-h4-aluminum';
    const build = (offset: number) => assemble([
      { start: [0, 0, 0], end: [500, 0, 0] },
      { start: [250, 10, offset], end: [250, 500, offset] },
    ], 'none', 's6-20x60');
    const fit = (offset: number) => {
      const built = build(offset);
      const joint = built.joints.find((candidate) => candidate.kind === 'T');
      if (joint === undefined) throw new Error('T');
      const inputs = built.inputs(joint);
      const choices = jointBracketChoices(built.document, inputs).filter((choice) => choice.bracket.key === key && choice.result.ok);
      return { built, inputs, choices };
    };
    const { built, inputs, choices } = fit(10);
    expect(choices.length).toBeGreaterThan(0);
    const choice = choices[0];
    if (choice === undefined || !choice.result.ok) throw new Error(key);
    expect(choice.result.entries.map((entry) => entry.frameComponentId).sort()).toEqual(['m0', 'm0', 'm1', 'm1']);
    expect(Math.abs(choice.bracket.placement.position[2] - 5)).toBeCloseTo(25);
    const applied = applyJointBracket(built.document, inputs, choice);
    if (!applied.ok) throw new Error(key);
    expect(applied.record.fastenerIds).toHaveLength(8);
    expect(applied.record.bracket.faces).toEqual(choice.bracket.faces);
    expect(fit(8).choices).toEqual([]);
  });

  it('T 字: 通す部材の両側(当てる部材の 2 つの面)に内側の角がある', () => {
    const built = assemble([{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [250, 10, 0], end: [250, 500, 0] }], 'none');
    const joint = built.joints.find((candidate) => candidate.kind === 'T');
    if (joint === undefined) throw new Error('T');
    const faces = new Set(jointBracketChoices(built.document, built.inputs(joint)).filter((choice) => choice.result.ok)
      .map((choice) => choice.bracket.faces.map((face) => `${face.componentId}:${face.face}`).sort().join('|')));
    expect(faces.size).toBe(2);
  });

  it('突き合わせ: 同じ直線の 2 本の同じ向きの面に平板を置き、溝幅 6 の平板が通る', () => {
    const built = assemble([{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [500, 0, 0], end: [1000, 0, 0] }], 'none');
    const joint = built.joints.find((candidate) => candidate.kind === 'butt');
    if (joint === undefined) throw new Error('butt');
    const passing = jointBracketChoices(built.document, built.inputs(joint)).filter((choice) => choice.result.ok);
    expect(passing.length).toBeGreaterThan(0);
    expect(new Set(passing.map((choice) => [choice.bracket.familyId, records.plates.find((plate) => plate.key === choice.bracket.key)?.slot].join(':'))))
      .toEqual(new Set(['t-slot-flat-plate:6']));
  });

  it('fits a splice plate only to a shared real groove and keeps the two member assignments', () => {
    const built = assemble([{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [500, 0, 0], end: [1000, 0, 0] }], 'none', 's6-20x40-tl');
    const joint = built.joints.find((candidate) => candidate.kind === 'butt');
    if (joint === undefined) throw new Error('Expected the butt joint');
    const inputs = built.inputs(joint);
    const plateKey = 's6-36x16x2-h2';
    const onLeft = (source: JointBracketInputs) => jointBracketChoices(built.document, source).find(({ bracket }) =>
      bracket.key === plateKey && bracket.faces.every(({ face }) => face === 'left'));
    expect(onLeft(inputs)?.result).toEqual({ ok: false, reason: 'ambiguousOffset' });
    const frames = inputs.frames.map((frame) => {
      const left = frame.lines.filter((line) => line.face === 'left').sort((a, b) => a.start[2] - b.start[2]);
      return { ...frame, lines: left.slice(0, 1) };
    });
    const narrowed = { ...inputs, frames };
    const chosen = onLeft(narrowed);
    if (chosen === undefined || !chosen.result.ok) throw new Error('Expected one shared real lateral groove');
    expect(chosen.result.entries.map(({ frameComponentId }) => frameComponentId).sort()).toEqual(['m0', 'm1']);
    expect(Math.abs(chosen.bracket.placement.position[2])).toBeCloseTo(10);
    const applied = applyJointBracket(built.document, narrowed, chosen);
    if (!applied.ok) throw new Error('Expected one ordinary change');
    expect(applied.record.fastenerIds).toHaveLength(4);
    expect(applied.record.bracket.orientation).toBe('plate');
  });

  it('突き合わせ: 面がそろわない時(20×20 を 20×40 の端に当て、上下の面が軸から 10 と 20)は上下に平板を出さず、そろう左右の面の真ん中だけに出す', () => {
    const built = assembleMixed([{ line: { start: [0, 0, 0], end: [500, 0, 0] }, frameKey: 's6-20x20' },
      { line: { start: [500, 0, 0], end: [1000, 0, 0] }, frameKey: 's6-20x40-tl' }]);
    expect(buttPlates(built, 's6-36x16x2-h2')).toEqual({ 'm0:left|m1:left': [500, -10, 0], 'm0:right|m1:right': [500, 10, 0] });
    expect(Object.keys(buttPlates(built)).sort()).toEqual(['m0:left|m1:left', 'm0:right|m1:right']);
  });

  it('突き合わせ: 当たられる部材の面が平板より狭い時(20×40 を 20×20 に当て、幅 40 の平板)は、その平板の候補を出さない', () => {
    const built = assembleMixed([{ line: { start: [0, 0, 0], end: [500, 0, 0] }, frameKey: 's6-20x40-tl' },
      { line: { start: [500, 0, 0], end: [1000, 0, 0] }, frameKey: 's6-20x20' }]);
    expect(buttPlates(built, 's6-50x40x3-h4')).toEqual({});
    expect(buttPlates(built, 's6-36x16x2-h2')).toEqual({ 'm0:left|m1:left': [500, -10, 0], 'm0:right|m1:right': [500, 10, 0] });
    expect(Object.keys(buttPlates(built)).sort()).toEqual(['m0:left|m1:left', 'm0:right|m1:right']);
  });

  it('突き合わせ: 同じ断面のまっすぐな突き合わせは、4 つの面の真ん中に平板を出し、ずらした候補は無い', () => {
    const built = assemble([{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [500, 0, 0], end: [1000, 0, 0] }], 'none');
    expect(buttPlates(built, 's6-36x16x2-h2')).toEqual({ 'm0:top|m1:top': [500, 0, 10], 'm0:left|m1:left': [500, -10, 0],
      'm0:bottom|m1:bottom': [500, 0, -10], 'm0:right|m1:right': [500, 10, 0] });
  });

  it('斜め・並びなど扱わない形の接続は、候補が無い', () => {
    const built = assemble([{ start: [0, 0, 0], end: [500, 0, 0] }, { start: [0, 20, 0], end: [500, 20, 0] }], 'none');
    const joint = built.joints[0];
    if (joint === undefined) throw new Error('joint');
    expect(joint.kind).toBe('parallel');
    expect(jointBracketChoices(built.document, built.inputs(joint))).toEqual([]);
  });
});
