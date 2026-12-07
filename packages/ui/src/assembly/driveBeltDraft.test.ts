/**
 * ベルト・チェーンを掛ける(Q-04)の打ちかけの純関数と窓の文の検査。呼びの表は検査だけの仮の値(規格の表から取った値ではない)。
 * - 初めの欄・表への寄せ方・種類を替えた時に空にする欄・選んだ部品 2 つの組。
 * - 予告: 表示が古い・呼びが無い・欄が読めない時の理由、命令の理由の文(輪は 1 から、角は度)、長さを選ぶ前の候補、合わない時に動かす輪を求める事。
 * 部品と記録を足す道(確定)は model の applyDrive.test.ts と、族の部品の組み直しは driveFamilies.test.ts が確かめる。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT, type AssemblyComponent, type AssemblyDocument, type DriveCatalog, type DriveProfile,
  type Placement, type RigidPlacement,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import type { AssemblyView } from '../store/assemblySlice.js';
import {
  createDriveBeltDraft, driveBeltCandidate, driveBeltComponentPair, driveBeltReady, patchDriveBeltDraft, previewDriveBelt, withDriveBeltWheel,
  type DriveBeltDraft,
} from './driveBeltDraft.js';
import { driveBeltPreviewText, driveBeltRefused } from './driveBeltText.js';

type Row = DriveProfile['row'];
const EVIDENCE = { title: '仮の値(検査だけ)', edition: null, locator: '—', reference: 'test' } as const;
const row = (key: string, dims: Readonly<Record<string, number>>): Row => ({
  key, size: key.toUpperCase(), standardLabel: '仮', dims, evidence: EVIDENCE, verification: 'unverified', verified: false, note: '仮の値',
});
/** 族は、長さを選ぶ前と動かす輪を選ぶ前の予告では読まない(部品を作る時だけ読む。その道は model の単体が確かめる)。 */
const UNREAD_FAMILY = {} as DriveProfile['family'];
const TIMING_DIMS = { pitch: 5, backOffset: 1, landOffset: 0, toothBaseWidth: 2, toothHeight: 1, toothAngle: 40 };
const V_DIMS = { topWidth: 11, height: 7, angle: 30, lineDepth: 2.5 };

const CATALOG: DriveCatalog = {
  profiles: [
    { kind: 'timingBelt', family: UNREAD_FAMILY, row: row('t-a', TIMING_DIMS), widths: [{ key: 'w10', width: 10 }, { key: 'w15', width: 15 }] },
    { kind: 'vBelt', family: UNREAD_FAMILY, row: row('v-a', V_DIMS), series: [800, 900, 1000] },
    { kind: 'vBelt', family: UNREAD_FAMILY, row: row('v-b', V_DIMS) },
    { kind: 'vRibbedBelt', family: UNREAD_FAMILY, row: row('r-a', { ribPitch: 4, ribHeight: 2, backThickness: 2, angle: 40, lineDepth: 1 }) },
  ],
  wheel: () => null,
};
const EMPTY: DriveCatalog = { profiles: [], wheel: () => null };
/** ピッチの無い歯付きベルトの呼び(表の誤り)。 */
const NO_PITCH: DriveCatalog = {
  profiles: [{ kind: 'timingBelt', family: UNREAD_FAMILY, row: row('t-x', { ...TIMING_DIMS, pitch: Number.NaN }), widths: [{ key: 'w', width: 9 }] }],
  wheel: () => null,
};

const placed = (x: number): Placement => ({ ...DEFAULT_COMPONENT_PLACEMENT,
  position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)] });
const part = (id: string, x: number, overrides: Partial<AssemblyComponent> = {}): AssemblyComponent => ({ id, name: `輪 ${id}`,
  source: { kind: 'part', partRef: `part-${id}` }, placement: placed(x), fixed: false, visible: true, suppressed: false, ...overrides });

/** 部品の原点が x = 0 と x = 300 にある 2 つの部品(と抑制した部品)。 */
function wheelsDocument(): AssemblyDocument {
  return { ...createAssemblyDocument('組立'), components: [part('a', 0), part('b', 300), part('c', 600, { suppressed: true })] };
}

/** 表示(形は無い。解いた配置は部品の配置のまま)。 */
function viewOf(document: AssemblyDocument): AssemblyView {
  const placements = new Map(document.components.map((component): readonly [string, RigidPlacement] => [component.id, {
    position: [component.placement.position[0].value, component.placement.position[1].value, component.placement.position[2].value],
    rotation: component.placement.rotation }]));
  return { sourceDocument: document, resolved: { parts: new Map(), placements, partKeys: new Map(), errors: [] }, bodies: new Map(),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
}

/** V ベルトの呼び v-a で、2 つの輪の軸を部品の Z 軸、基準の径を 100 にした打ちかけ。 */
function vDraft(overrides: Partial<DriveBeltDraft> = {}): DriveBeltDraft {
  const draft = patchDriveBeltDraft(createDriveBeltDraft('doc-1', ['a', 'b'], CATALOG), { kind: 'vBelt' }, CATALOG);
  return { ...draft, wheels: [{ axis: 'z', size: '100' }, { axis: 'z', size: '50 * 2' }], ...overrides };
}

describe('ベルト・チェーンの打ちかけ', () => {
  it('初めは表の最初の種類・呼び・幅で、輪は族の決めた軸、大きさ・長さは空、動かさない', () => {
    expect(createDriveBeltDraft('doc-1', ['a', 'b'], CATALOG)).toEqual({ documentId: 'doc-1', componentIds: ['a', 'b'], kind: 'timingBelt',
      profileKey: 't-a', widthKey: 'w10', ribCount: '', wheels: [{ axis: 'catalog', size: '' }, { axis: 'catalog', size: '' }], selection: '',
      move: 'none' });
    expect(createDriveBeltDraft('doc-1', ['a', 'b'], EMPTY)).toMatchObject({ kind: 'timingBelt', profileKey: '', widthKey: '' });
  });

  it('種類を替えると長さと輪の大きさを空にして表に寄せる。呼びを替えても長さは残す。表に無い幅は最初の幅にする', () => {
    const typed = { ...createDriveBeltDraft('doc-1', ['a', 'b'], CATALOG), selection: '120',
      wheels: withDriveBeltWheel(withDriveBeltWheel([{ axis: 'catalog', size: '' }, { axis: 'catalog', size: '' }], 0, { axis: 'x', size: '20' }),
        1, { size: '40' }) };
    expect(typed.wheels).toEqual([{ axis: 'x', size: '20' }, { axis: 'catalog', size: '40' }]);
    const switched = patchDriveBeltDraft(typed, { kind: 'vBelt' }, CATALOG);
    expect(switched).toMatchObject({ kind: 'vBelt', profileKey: 'v-a', widthKey: '', selection: '',
      wheels: [{ axis: 'x', size: '' }, { axis: 'catalog', size: '' }] });
    expect(patchDriveBeltDraft({ ...switched, selection: '900' }, { profileKey: 'v-b' }, CATALOG)).toMatchObject({ profileKey: 'v-b', selection: '900' });
    expect(patchDriveBeltDraft(typed, { widthKey: 'w99' }, CATALOG)).toMatchObject({ widthKey: 'w10', selection: '120' });
    expect(patchDriveBeltDraft(typed, { widthKey: 'w15' }, CATALOG)).toMatchObject({ widthKey: 'w15' });
  });

  it('選んでいる部品がちょうど 2 つで、在って抑制していない時だけ組にする', () => {
    const document = wheelsDocument();
    expect(driveBeltComponentPair(document, ['b', 'a'])).toEqual(['b', 'a']);
    expect(driveBeltComponentPair(document, ['a'])).toBeNull();
    expect(driveBeltComponentPair(document, ['a', 'b', 'c'])).toBeNull();
    expect(driveBeltComponentPair(document, ['a', 'c'])).toBeNull();
    expect(driveBeltComponentPair(document, ['a', 'a'])).toBeNull();
    expect(driveBeltComponentPair(document, ['a', 'missing'])).toBeNull();
  });
});

describe('ベルト・チェーンの予告', () => {
  const document = wheelsDocument();
  const view = viewOf(document);

  it('表示が古い・呼びが無い・欄が読めない時は理由(輪の番号は 1 から)', () => {
    expect(previewDriveBelt(document, viewOf(createAssemblyDocument('別')), CATALOG, vDraft())).toEqual({ kind: 'issue', issue: 'stale' });
    expect(previewDriveBelt(document, view, EMPTY, vDraft())).toEqual({ kind: 'issue', issue: 'noProfile' });
    const ribbed = patchDriveBeltDraft(vDraft(), { kind: 'vRibbedBelt' }, CATALOG);
    expect(previewDriveBelt(document, view, CATALOG, ribbed)).toEqual({ kind: 'issue', issue: 'ribCount' });
    const unreadable = previewDriveBelt(document, view, CATALOG, vDraft({ wheels: [{ axis: 'z', size: '100' }, { axis: 'z', size: '1 +' }] }));
    expect(unreadable).toEqual({ kind: 'issue', issue: 'wheelSize', wheel: 1 });
    expect(driveBeltPreviewText(unreadable)).toBe('輪 2 の大きさが読めません（数か式で入れてください）。');
    expect(driveBeltRefused(unreadable)).toBe(true);
    expect(previewDriveBelt(document, view, CATALOG, vDraft({ selection: '9 *' }))).toEqual({ kind: 'issue', issue: 'selection' });
  });

  it('歯で数える種類で呼びにピッチが無い時は、命令が呼びを断る時と同じ理由', () => {
    const draft: DriveBeltDraft = { ...createDriveBeltDraft('doc-1', ['a', 'b'], NO_PITCH),
      wheels: [{ axis: 'z', size: '20' }, { axis: 'z', size: '40' }] };
    const preview = previewDriveBelt(document, view, NO_PITCH, draft);
    expect(preview).toEqual({ kind: 'command', result: { ok: false, failure: { code: 'invalidProfile', detail: {} } } });
    expect(driveBeltPreviewText(preview)).toBe('呼びの寸法が規格の表で足りないため、形を作れません。');
  });

  it('命令が断る時は理由の文(輪は 1 から数え、角は度で見せる)', () => {
    const preview = previewDriveBelt(document, view, CATALOG, vDraft({ wheels: [{ axis: 'catalog', size: '' }, { axis: 'z', size: '100' }] }));
    expect(preview).toEqual({ kind: 'command', result: { ok: false, failure: { code: 'notCatalogWheel', detail: { wheel: 0 } } } });
    expect(driveBeltPreviewText(preview)).toBe('輪 1 はプーリー・スプロケットの規格部品ではありません。軸を部品の原点の軸にし、大きさを入れてください。');
    expect(driveBeltReady(preview)).toBe(false);
    // 輪 1 の軸を部品の Z 軸、輪 2 の軸を部品の X 軸にすると、軸が 90° ずれる(計算 Q-01 の axesNotParallel。差し込みはラジアン)。
    const crossed = previewDriveBelt(document, view, CATALOG, vDraft({ wheels: [{ axis: 'z', size: '100' }, { axis: 'x', size: '100' }] }));
    expect(crossed.kind === 'command' && !crossed.result.ok ? crossed.result.failure.code : null).toBe('axesNotParallel');
    expect(driveBeltPreviewText(crossed)).toBe('2 つの輪の軸が平行ではありません（90° ずれています）。');
  });

  it('長さを選ぶ前は、今の中心距離と長さ、系列の候補(短い方・長い方)を見せ、確定は押せない', () => {
    // 半径 50 の輪 2 つ、中心距離 300: 長さ = 2 × 300 + 2π × 50 = 914.159…(系列 800・900・1000 の 900 と 1000 の間)。
    const preview = previewDriveBelt(document, view, CATALOG, vDraft());
    if (preview.kind !== 'command' || !preview.result.ok) throw new Error('予告が通らない');
    expect(preview.result.document).toBeNull();
    expect(preview.result.centerShift).toBeNull();
    expect(driveBeltCandidate(preview, 'shorter')).toBe(900);
    expect(driveBeltCandidate(preview, 'longer')).toBe(1000);
    expect(driveBeltReady(preview)).toBe(false);
    expect(driveBeltRefused(preview)).toBe(false);
    expect(driveBeltPreviewText(preview)).toBe('今の中心距離は 300 mm で、長さにすると 914.159 mm です。 長さを入れるか、候補の釦を押してください。');
    expect(driveBeltCandidate(null, 'shorter')).toBeNull();
  });

  it('選んだ長さが今の中心距離に合わない時は、合う中心距離と差を見せ、動かす輪を選ぶまで確定は押せない', () => {
    // 長さ 900 に合う中心距離 = (900 − 100π) / 2 = 292.920…、差 = 292.920… − 300 = −7.07963…。
    const preview = previewDriveBelt(document, view, CATALOG, vDraft({ selection: '900' }));
    if (preview.kind !== 'command' || !preview.result.ok) throw new Error('予告が通らない');
    expect(preview.result.centerShift).toBeCloseTo(150 - 50 * Math.PI, 6);
    expect(preview.result.document).toBeNull();
    expect(driveBeltReady(preview)).toBe(false);
    expect(driveBeltPreviewText(preview)).toBe('今の中心距離は 300 mm で、長さにすると 914.159 mm です。 '
      + '選んだ長さに合う中心距離は 292.92 mm です（今との差 -7.07963 mm）。 中心距離を合わせるため、動かす輪を選んでください。');
  });
});
