// 規格資料の出典は規格番号と一般名で照合する。
/**
 * 資料 1 のフレームの部品の 4 族(T 溝用ナットの素材・T 溝用ナット・丸ナット・端のキャップ)の検査: 族の版・欄・線図・数え方、
 * 行の名乗り(規格の欄・出どころ・note・簡略の印)、全部の行で形が作れる事、質量が資料の値(素材は単位質量 × 長さ、ほかは 1 個の値)である事、
 * 体積が形の式と合う事、素材の断面の外形、登録口を通した保存の形と切断の一覧。製品が使う口(族の書き出しと行の表)を通して確かめる。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { withinMagnitude } from '../../../numericTolerance.js';
import { createEmptyPartDocument } from '../../../part/createPartDocument.js';
import { findMetricThread, metricThreadPitch, threadMinorDiameter } from '../../../thread/metricThread.js';
import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from '../../createAssemblyDocument.js';
import { appendBoolean, appendCylinder, withName } from '../../standard/partPrimitives.js';
import { buildSteelStockList } from '../../standard/steelStockList.js';
import type { AssemblyComponent } from '../../types.js';
import { buildSlotNutPart, slotNutVolume } from '../profiles/frameParts.js';
import {
  adjusterVolume, angleBracketCatalogVolume, flatPlateProfile, footBaseProfile, frameCapProfile, roundNutVolume, shapedPlateProfile,
  tSlotNutBarProfile,
} from '../profiles/framePartShapes.js';
import { createCatalogRegistry } from '../registry.js';
import { buildCatalogItemPart, catalogItemNominalMass, catalogItemRejection, createCatalogItemSource } from '../source.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { BOSS_FOOT_RECORDS } from './bossFootRows.js';
import { CHAMFERED_FOOT_BASE_RECORDS } from './chamferedFootBaseRows.js';
import { D_BRACKET_RECORDS } from './dBracketRows.js';
import { EXTRA_ADJUSTER_RECORDS } from './extraAdjusterRows.js';
import { EXTRA_FOOT_BASE_RECORDS } from './extraFootBaseRows.js';
import { EXTRA_ANGLE_BRACKET_RECORDS } from './extraAngleBracketRows.js';
import * as framePartCatalog from './framePartCatalog.js';
import {
  ADJUSTER_RECORDS, ANGLE_BRACKET_RECORDS, FLAT_PLATE_RECORDS, FOOT_BASE_RECORDS, FRAME_CAP_RECORDS, ROUND_NUT_RECORDS, SHAPED_PLATE_RECORDS,
  T_SLOT_NUT_BAR_RECORDS, T_SLOT_NUT_RECORDS,
} from './framePartRows.js';
import { HARD_BRACKET_RECORDS } from './hardBracketRows.js';
import { ROUND_CORNER_CAP_RECORDS } from './roundCornerCapRows.js';

const {
  ADJUSTER_FAMILY, ANGLE_BRACKET_CATALOG_FAMILY, FLAT_PLATE_FAMILY, FOOT_BASE_FAMILY, FRAME_CAP_FAMILY, ROUND_NUT_FAMILY, SHAPED_PLATE_FAMILY,
  T_SLOT_NUT_BAR_FAMILY, T_SLOT_NUT_FAMILY,
} = framePartCatalog;
const FAMILIES = Object.values(framePartCatalog)
  .filter((value: unknown): value is CatalogFamily => typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string' && 'rows' in value && Array.isArray(value.rows))
  .sort((left, right) => left.id.localeCompare(right.id));
const values = (length: number): Readonly<Record<string, string>> => ({ length: String(length) });
const FOOT_BASE_RECESS_CASES = [
  { key: 'foot-59x25x12-h2-d9-stainless-130g', label: 'ステンレス', material: 'stainless', mass: 130, width: 59, depth: 25, thickness: 12,
    through: 9, diameter: 14, recess: 8.5, centers: [[-15, 0], [15, 0]], massInName: true },
  // 鋼の 2 行は、資料に記されたアジャスターのめねじの呼びを呼びに添える(framePartCatalog.ts の FOOT_BASE_COUNTERBORES)。
  { key: 'foot-59x25x12-h2-d9-steel-130g', label: '鋼', material: 'steel', mass: 130, width: 59, depth: 25, thickness: 12,
    through: 9, diameter: 14, recess: 8.5, centers: [[-15, 0], [15, 0]], massInName: true, adjusterThread: 12 },
  { key: 'foot-59x25x12-h2-d9-steel-137g', label: '鋼', material: 'steel', mass: 137, width: 59, depth: 25, thickness: 12,
    through: 9, diameter: 14, recess: 8.5, centers: [[-15, 0], [15, 0]], massInName: true, adjusterThread: 8 },
  { key: 'foot-78x38x16-h2-d14-stainless', label: 'ステンレス', material: 'stainless', mass: 330, width: 78, depth: 38, thickness: 16,
    through: 14, diameter: 20, recess: 12.5, centers: [[-20, 0], [20, 0]], massInName: false },
  { key: 'foot-78x38x16-h2-d14-steel', label: '鋼', material: 'steel', mass: 328, width: 78, depth: 38, thickness: 16,
    through: 14, diameter: 20, recess: 12.5, centers: [[-20, 0], [20, 0]], massInName: false },
  { key: 'foot-79x75x16-h4-d9-stainless-729g', label: 'ステンレス', material: 'stainless', mass: 729, width: 79, depth: 75, thickness: 16,
    through: 9, diameter: 14, recess: 8.5, centers: [[-20, -20], [-20, 20], [20, -20], [20, 20]], massInName: true },
  { key: 'foot-79x75x16-h4-d9-steel-723g', label: '鋼', material: 'steel', mass: 723, width: 79, depth: 75, thickness: 16,
    through: 9, diameter: 14, recess: 8.5, centers: [[-20, -20], [-20, 20], [20, -20], [20, 20]], massInName: true },
] as const;

function rowOf(family: CatalogFamily, key: string): CatalogItemRow {
  const row = family.rows.find((candidate) => candidate.key === key);
  if (row === undefined) throw new Error(`${family.id} の行 ${key} が無い`);
  return row;
}

describe('資料 1 のフレームの部品の 9 族', () => {
  it('族の id・群・種類の鍵・版・線図・数え方・欄を凍結し、行は行の表の行を同じ順で持つ', () => {
    expect(FAMILIES.map((family) => [family.id, family.group, family.kindKey, family.catalogRevision, family.generatorRevision, family.diagram,
      family.stock, family.options.map((spec) => [spec.key, spec.defaultValue])])).toEqual([
      ['t-slot-adjuster', 'aluminumFrame', 'catalog.frame.kind.adjuster', 't-slot-adjuster-2026-11-r1', 'frame-part-1', 'adjuster', 'count',
        [['representation', 'simplified']]],
      ['t-slot-angle-bracket', 'aluminumFrame', 'catalog.frame.kind.angleBracketCatalog', 't-slot-angle-bracket-2026-11-r1', 'frame-part-1',
        'angleBracketCatalog', 'count', []],
      ['t-slot-flat-plate', 'aluminumFrame', 'catalog.frame.kind.flatPlate', 't-slot-flat-plate-2026-11-r1', 'frame-part-1', 'flatPlate', 'count',
        []],
      ['t-slot-foot-base', 'aluminumFrame', 'catalog.frame.kind.footBase', 't-slot-foot-base-2026-11-r1', 'frame-part-1', 'footBase', 'count', []],
      ['t-slot-frame-cap', 'aluminumFrame', 'catalog.frame.kind.cap', 't-slot-frame-cap-2026-11-r1', 'frame-part-1', 'frameCap', 'count', []],
      ['t-slot-nut', 'aluminumFrame', 'catalog.frame.kind.catalogNut', 't-slot-nut-2026-11-r1', 'frame-part-1', 'tSlotNut', 'count',
        [['representation', 'simplified']]],
      ['t-slot-nut-bar', 'aluminumFrame', 'catalog.frame.kind.nutBar', 't-slot-nut-bar-2026-11-r1', 'frame-part-1', 'tSlotNutBar', 'linear',
        [['length', '1000']]],
      ['t-slot-round-nut', 'aluminumFrame', 'catalog.frame.kind.roundNut', 't-slot-round-nut-2026-11-r1', 'frame-part-1', 'roundNut', 'count', []],
      ['t-slot-shaped-plate', 'aluminumFrame', 'catalog.frame.kind.shapedPlate', 't-slot-shaped-plate-2026-11-r1', 'frame-part-1', 'shapedPlate',
        'count', []],
    ]);
    // L 形のブラケットの族は、両脚の穴が決まった行の後に、寝た脚の穴を作らない行(統括の決定 2026-11-18 08:4x の (B))と、
    // ダイカストの本体の同じ形の行を持つ。
    // ベースの板の族は、穴の決まった板の後に、ボス付きの板(取付け穴は作らず印。統括の決定 2026-11-18 13:4x の (1))、39 回目の 2 本の読みで
    // 揃った長方形の板、上の角を 45° に斜めに切った板を持つ。
    // 端のキャップの族は、長方形と L 形の行の後に、1 つの角が R のフレームに合うキャップの行(14f)を持つ。
    // アジャスターの族は、今の行の後に、39 回目の 2 本の読みで揃った型番の行を持つ。
    const footBaseRecords = FOOT_BASE_RECORDS.flatMap((record): readonly { key: string; size: string }[] => {
      const seat = FOOT_BASE_RECESS_CASES.find(({ key }) => key === record.key);
      if (seat === undefined) return [record];
      const { diameter, recess, width, depth, thickness, through, label, centers } = seat;
      const labelPrefix = `フットベース ${width}×${depth}×${thickness}（取付け穴 ${centers.length}・φ${through}・${label}）`;
      const thread = 'adjusterThread' in seat ? `（アジャスターのめねじ M${seat.adjusterThread}）` : '';
      return [record, { key: `${record.key}-cb${diameter}x${recess}`, size: `${labelPrefix}（座ぐり φ${diameter}・深さ ${recess}）${thread}` }];
    });
    const bossFootRows = BOSS_FOOT_RECORDS.flatMap((record) => [record, { key: record.key + '-black-electrocoat', size: record.size + '（黒色電着塗装）' }]);
    const recordsById = {
      [T_SLOT_NUT_BAR_FAMILY.id]: T_SLOT_NUT_BAR_RECORDS,
      [T_SLOT_NUT_FAMILY.id]: T_SLOT_NUT_RECORDS,
      [ROUND_NUT_FAMILY.id]: ROUND_NUT_RECORDS,
      [FRAME_CAP_FAMILY.id]: [...FRAME_CAP_RECORDS, ...ROUND_CORNER_CAP_RECORDS],
      [FLAT_PLATE_FAMILY.id]: FLAT_PLATE_RECORDS,
      [SHAPED_PLATE_FAMILY.id]: SHAPED_PLATE_RECORDS,
      [ANGLE_BRACKET_CATALOG_FAMILY.id]: [...ANGLE_BRACKET_RECORDS, ...HARD_BRACKET_RECORDS, ...D_BRACKET_RECORDS, ...EXTRA_ANGLE_BRACKET_RECORDS],
      [FOOT_BASE_FAMILY.id]: [...footBaseRecords, ...bossFootRows, ...EXTRA_FOOT_BASE_RECORDS, ...CHAMFERED_FOOT_BASE_RECORDS],
      [ADJUSTER_FAMILY.id]: [...ADJUSTER_RECORDS, ...EXTRA_ADJUSTER_RECORDS],
    };
    expect(FAMILIES.map((family) => family.id).sort()).toEqual(Object.keys(recordsById).sort());
    for (const family of FAMILIES) {
      expect(family.rows.map((row) => [row.key, row.size]), family.id).toEqual(recordsById[family.id].map((record) => [record.key, record.size]));
    }
  });

  it('builds the three angled caps as distinct standalone plates and offers no automatic attachment', () => {
    const capFamily = FRAME_CAP_FAMILY;
    const cases = [
      { angle: 30, projectedSideX: 33.75, projectedSideY: 41.99, apexX: -8.235571585 },
      { angle: 45, projectedSideX: 38.41, projectedSideY: 38.41, apexX: 0 },
      { angle: 60, projectedSideX: 41.99, projectedSideY: 33.75, apexX: 8.235571585 },
    ] as const;
    for (const { angle, projectedSideX, projectedSideY, apexX } of cases) {
      const row = rowOf(capFamily, `s10-angled45-${angle}`);
      expect([row.dims.capHostNominalWidth, row.dims.capHostSectionAngle]).toEqual([45, angle]);
      const profile = frameCapProfile({ shape: 'angled', width: 45, height: 45, thickness: 3, armWidth: NaN,
        cornerRadius: 0, angleDegrees: angle });
      if (profile === null) throw new Error(row.key);
      expect(profile.segments.map((segment) => segment.kind)).toEqual(Array(6).fill('line'));
      const bottom = profile.segments[0];
      const slope = profile.segments[3];
      if (bottom === undefined || slope === undefined) throw new Error(row.key);
      expect([bottom.from, bottom.to]).toEqual([[-22.5, -22.5], [22.5, -22.5]]);
      expect(slope.to[0]).toBeCloseTo(apexX, 8);
      expect(22.5 + (slope.from[0] + slope.to[0]) / 2).toBeCloseTo(projectedSideX, 2);
      expect(22.5 + (slope.from[1] + slope.to[1]) / 2).toBeCloseTo(projectedSideY, 2);
      expect(capFamily.build(row, {})?.solids[0]).toMatchObject({ kind: 'extrude', distance: { value: 3 } });
      expect(capFamily.nominalVolume(row, {})).toBeCloseTo(profile.areaMm2 * 3, 9);
      expect(capFamily.nominalMassG?.(row, {})).toBe(7.5);
      expect(row.fitsFrameKeys).toEqual([]);
    }
  });

  it('rebuilds nine nominal DE plates from saved keys at their own angle, width, thickness and mass', async () => {
    const family = FRAME_CAP_FAMILY;
    const registry = createCatalogRegistry([{ id: family.id, group: family.group, kindKey: family.kindKey,
      load: () => Promise.resolve(family) }]);
    await registry.ensure([family.id]);
    const sizes = [[20, 6, 1.5], [30, 8, 3.2], [40, 10, 5.8]] as const;
    for (const [width, slot, mass] of sizes) {
      for (const angle of [30, 45, 60] as const) {
        const key = `s${slot}-angled${width}-${angle}`;
        const row = rowOf(family, key);
        const profile = frameCapProfile({ shape: 'angled', width, height: width, thickness: 3, angleDegrees: angle,
          armWidth: NaN, cornerRadius: 0 });
        if (profile === null) throw new Error(key);
        expect(profile.segments.map((segment) => segment.kind), key).toEqual(Array(6).fill('line'));
        expect(profile.holes, key).toEqual([]);
        const bottom = profile.segments[0];
        const slope = profile.segments[3];
        if (bottom === undefined || slope === undefined) throw new Error(key);
        expect([bottom.from, bottom.to], key).toEqual([[-width / 2, -width / 2], [width / 2, -width / 2]]);
        const dx = slope.from[0] - slope.to[0];
        const dy = slope.to[1] - slope.from[1];
        expect(Math.hypot(dx, dy), key).toBeCloseTo(width, 9);
        expect(Math.atan2(dy, dx) * 180 / Math.PI, key).toBeCloseTo(angle, 9);
        const source = createCatalogItemSource(family, row, {});
        const saved = { ...source, options: { ...source.options } };
        expect(saved.options, key).toEqual({ family: family.id, item: key });
        expect(catalogItemRejection(saved, registry), key).toBeNull();
        const solids = buildCatalogItemPart(saved, registry)?.solids;
        expect(solids, key).toHaveLength(1);
        expect(solids?.[0], key).toMatchObject({ kind: 'extrude', distance: { value: 3 } });
        expect(catalogItemNominalMass(saved, registry), key).toBe(mass);
        expect(row.fitsFrameKeys, key).toEqual([]);
      }
    }
  });

  it('行は規格の行を名乗らず、出どころは資料の番号と頁だけで、note と簡略の印は行の表の印から作る', () => {
    const cases: readonly (readonly [CatalogFamily, string, string, string, readonly string[], string])[] = [
      [T_SLOT_NUT_BAR_FAMILY, 's8-pre-steel', '鋼', 'steel', ['頭の斜面'], '形は簡略(頭の斜面)。質量は単位質量の値'],
      [T_SLOT_NUT_FAMILY, 's10-m8-pre-stainless', 'ステンレス', 'stainless', ['頭の斜面', '首の長さ'], '形は簡略(頭の斜面・首の長さ)。質量は資料の 1 個の値'],
      [ROUND_NUT_FAMILY, 's10-d13-l39', 'ステンレス', 'stainless', ['穴の位置'], '形は簡略(穴の位置)。質量は資料の 1 個の値'],
      [FRAME_CAP_FAMILY, 's6-20x20', '樹脂(ナイロン)', 'nylon', ['取付けの脚と穴', '角の形'], '形は簡略(取付けの脚と穴・角の形)。質量は資料の 1 個の値'],
      [FLAT_PLATE_FAMILY, 's6-50x40x3-h4', 'ステンレス', 'stainless', [], '質量は資料の 1 個の値'],
    ];
    for (const [family, key, materialLabel, density, simplified, note] of cases) {
      const row = rowOf(family, key);
      expect([row.standardLabel, row.materialLabel, row.densityMaterialId, row.verification, row.verified, row.simplified, row.note])
        .toEqual(['製造元の寸法に合わせた物', materialLabel, density, 'manufacturer-catalog', true, simplified, note]);
      expect([row.evidence.title, row.evidence.edition, row.evidence.reference]).toEqual([
        'アルミ構造材の寸法・断面性能表', null, '']);
      expect(row.evidence.locator).toMatch(/^PDF [0-9]+ 頁 部品の図\(寸法\)と質量の記入$/u);
    }
  });

  it('全部の行で形が作れ、名前は呼び(素材は呼び × 長さ)、鍵と呼びは族の中で重ならない', () => {
    for (const family of FAMILIES) {
      expect(new Set(family.rows.map((row) => row.key)).size).toBe(family.rows.length);
      expect(new Set(family.rows.map((row) => row.size)).size).toBe(family.rows.length);
      for (const row of family.rows) {
        const part = family.build(row, values(250));
        expect(part, `${family.id}/${row.key}`).not.toBeNull();
        expect(part?.name).toBe(family === T_SLOT_NUT_BAR_FAMILY ? `${row.size}×250` : row.size);
      }
    }
    expect(T_SLOT_NUT_BAR_FAMILY.build(rowOf(T_SLOT_NUT_BAR_FAMILY, 's6-pre-steel'), values(0))).toBeNull();
  });

  it('質量は資料の値: 素材は単位質量(kg/m)× 長さ(mm)、ほかは行の 1 個の質量(長さに依らない)', () => {
    for (const record of T_SLOT_NUT_BAR_RECORDS) {
      const row = rowOf(T_SLOT_NUT_BAR_FAMILY, record.key);
      expect(T_SLOT_NUT_BAR_FAMILY.nominalMassG?.(row, values(450))).toBeCloseTo(record.unitMassKgPerM * 450, 9);
      expect(T_SLOT_NUT_BAR_FAMILY.nominalMassG?.(row, values(-1))).toBeNull();
    }
    for (const [family, records] of [[T_SLOT_NUT_FAMILY, T_SLOT_NUT_RECORDS], [ROUND_NUT_FAMILY, ROUND_NUT_RECORDS],
      [FRAME_CAP_FAMILY, FRAME_CAP_RECORDS]] as const) {
      for (const record of records) expect(family.nominalMassG?.(rowOf(family, record.key), {})).toBe(record.massG);
    }
    // 平板は、資料の質量が検算(形の体積 × 密度)と合う行だけ質量を持つ。持たない行は部品表が形 × 密度で出す。
    for (const record of FLAT_PLATE_RECORDS) {
      expect(FLAT_PLATE_FAMILY.nominalMassG?.(rowOf(FLAT_PLATE_FAMILY, record.key), {})).toBe(record.massG);
      if (record.massG !== null) {
        const computed = (flatPlateProfile(record)?.areaMm2 ?? NaN) * record.thickness * 7.93 / 1000;
        expect(withinMagnitude(record.massG - computed, 0.1 * computed), record.key).toBe(true);
      }
    }
  });

  it('体積は形の式(素材は断面積 × 長さ、ナットは今の汎用の形の式、丸ナット・キャップは形の式)と合い、素材の外形は原点が中心', () => {
    for (const record of T_SLOT_NUT_BAR_RECORDS) {
      const row = rowOf(T_SLOT_NUT_BAR_FAMILY, record.key);
      const area = record.headWidth * (record.totalHeight - record.neckHeight) + record.neckWidth * record.neckHeight;
      expect(T_SLOT_NUT_BAR_FAMILY.nominalVolume(row, values(300))).toBeCloseTo(area * 300, 6);
      expect(tSlotNutBarProfile(record)?.areaMm2).toBeCloseTo(area, 9);
      expect(T_SLOT_NUT_BAR_FAMILY.sectionBounds?.(row, values(300))).toEqual({ minX: -record.headWidth / 2, minY: -record.totalHeight / 2,
        maxX: record.headWidth / 2, maxY: record.totalHeight / 2 });
    }
    for (const record of T_SLOT_NUT_RECORDS) {
      // 主のねじ穴の位置は体積を変えない。止めねじの穴は、並目の谷の径の円柱 × 全高だけ体積を減らす。
      const plain = slotNutVolume({ thread: record.thread, flangeWidth: record.headWidth, length: record.length,
        flangeThickness: record.totalHeight - record.neckHeight, neckWidth: record.neckWidth, neckHeight: record.neckHeight }) ?? NaN;
      const screwSize = record.setScrewThread === undefined ? undefined : findMetricThread(record.setScrewThread);
      const screwMinor = screwSize === undefined ? 0 : threadMinorDiameter(screwSize.diameter, metricThreadPitch(screwSize, 'coarse'));
      expect(T_SLOT_NUT_FAMILY.nominalVolume(rowOf(T_SLOT_NUT_FAMILY, record.key), {}), record.key)
        .toBeCloseTo(plain - Math.PI * (screwMinor / 2) ** 2 * record.totalHeight, 9);
    }
    for (const record of ROUND_NUT_RECORDS) {
      expect(ROUND_NUT_FAMILY.nominalVolume(rowOf(ROUND_NUT_FAMILY, record.key), {})).toBeCloseTo(roundNutVolume(record) ?? NaN, 9);
      // 端から穴までの記入が無い行は、全長の中央に対して対称(簡略の印「穴の位置」)。
      if (record.simplified.includes('穴の位置')) expect(record.holeOffset * 2 + record.holePitch).toBeCloseTo(record.length, 9);
    }
    for (const record of FRAME_CAP_RECORDS) {
      const profile = frameCapProfile({ ...record, armWidth: record.armWidth ?? NaN });
      expect(FRAME_CAP_FAMILY.nominalVolume(rowOf(FRAME_CAP_FAMILY, record.key), {})).toBeCloseTo((profile?.areaMm2 ?? NaN) * record.thickness, 9);
    }
    // 平板: L·W − 2C² − 穴の数·π·d²/4 に厚さを掛けた値。
    for (const record of FLAT_PLATE_RECORDS) {
      const holes = record.holesX.length * record.holesY.length;
      const area = record.length * record.width - 2 * record.chamfer ** 2 - holes * Math.PI * record.holeDiameter ** 2 / 4;
      expect(FLAT_PLATE_FAMILY.nominalVolume(rowOf(FLAT_PLATE_FAMILY, record.key), {})).toBeCloseTo(area * record.thickness, 9);
    }
  });

  it('保存の形は登録口を通して組め、1 個の質量は資料の値。切断の一覧には長さを持つ素材だけが出る', async () => {
    const registry = createCatalogRegistry(FAMILIES.map((family) => ({ id: family.id, group: family.group, kindKey: family.kindKey,
      load: () => Promise.resolve(family) })));
    await registry.ensure(FAMILIES.map((family) => family.id));
    const nut = createCatalogItemSource(T_SLOT_NUT_FAMILY, rowOf(T_SLOT_NUT_FAMILY, 's8-m6-pre-steel'), {});
    const bar = createCatalogItemSource(T_SLOT_NUT_BAR_FAMILY, rowOf(T_SLOT_NUT_BAR_FAMILY, 's8-pre-steel'), values(450));
    expect([nut.size, nut.options, nut.catalogRevision, nut.generatorRevision]).toEqual(['T 溝用ナット 溝幅 8 M6（先入れ・鋼）',
      { family: 't-slot-nut', item: 's8-m6-pre-steel' }, 't-slot-nut-2026-11-r1', 'frame-part-1']);
    expect(catalogItemRejection(nut, registry)).toBeNull();
    expect(catalogItemNominalMass(nut, registry)).toBe(8);
    expect(catalogItemNominalMass(bar, registry)).toBeCloseTo(0.653 * 450, 9);
    const placed = (id: string, source: AssemblyComponent['source']): AssemblyComponent => ({ id, name: id, source,
      placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false });
    const list = buildSteelStockList({ ...createAssemblyDocument('部品'), components: [placed('a', nut), placed('b', bar)] }, new Map(),
      new Map(), registry);
    expect(list.catalogRows.map((row) => [row.familyId, row.size, row.lengthMm, row.quantity, row.unitMassKgPerM]))
      .toEqual([['t-slot-nut-bar', 'T 溝用ナットの素材 溝幅 8（先入れ・鋼）', 450, 1, 0.653]]);
  });
});

describe('資料 1 の部品の読み直しで足した 4 族(平板の L・T・十字、L 形のブラケット、ベースの板、アジャスター)', () => {
  it('座ぐり付きは選択と保存の新しい行になり、以前のキーは通し穴だけの板として再開する', async () => {
    const family = FOOT_BASE_FAMILY;
    const registry = createCatalogRegistry([{ id: family.id, group: family.group, kindKey: family.kindKey,
      load: () => Promise.resolve(family) }]);
    await registry.ensure([family.id]);
    for (const { key, label, mass, width, depth, thickness, through, diameter, recess, centers, massInName } of FOOT_BASE_RECESS_CASES) {
      const oldSize = `フットベース ${width}×${depth}×${thickness}（取付け穴 ${centers.length}・φ${through}・${label}）`
        + (massInName ? `（質量 ${mass} g）` : '');
      const legacy = { kind: 'standardPart', catalog: 'catalogItem', size: oldSize,
        options: { family: 't-slot-foot-base', item: key }, catalogRevision: 't-slot-foot-base-2026-11-r1',
        generatorRevision: 'frame-part-1' } as const;
      const oldRow = rowOf(family, key);
      const newKey = `${key}-cb${diameter}x${recess}`;
      const detailed = rowOf(family, newKey);
      expect(oldRow.listed).toBe(false);
      expect(detailed.listed).toBeUndefined();
      expect(detailed.dims).toMatchObject({ width, depth, thickness, holeCount: centers.length,
        counterboreDiameter: diameter, counterboreDepth: recess });
      const reopened = buildCatalogItemPart(legacy, registry);
      const placedSource = createCatalogItemSource(family, detailed);
      const placed = buildCatalogItemPart(placedSource, registry);
      expect(placedSource.options.item).toBe(newKey);
      expect([oldRow.size, reopened?.name]).toEqual([oldSize, oldSize]);
      const oldSolidCount = 1 + 2 * centers.length;
      expect(reopened?.solids).toHaveLength(oldSolidCount);
      expect(placed?.solids.slice(0, oldSolidCount)).toEqual(reopened?.solids);
      const bores = placed?.solids.filter((feature) => feature.kind === 'primitive' && feature.shape.kind === 'cylinder') ?? [];
      expect(bores).toHaveLength(centers.length);
      expect(bores).toMatchObject(centers.map(([x, y]) => ({
        origin: { kind: 'coordinate', value: { x: { value: x }, y: { value: y }, z: { value: thickness - recess } } },
        shape: { radius: { value: diameter / 2 }, height: { value: recess } },
      })));
      expect(placed?.solids.filter((feature) => feature.kind === 'boolean')).toHaveLength(2 * centers.length);
      const oldVolume = (width * depth - centers.length * Math.PI * through ** 2 / 4) * thickness;
      const removed = centers.length * Math.PI * (diameter ** 2 - through ** 2) / 4 * recess;
      expect(family.nominalVolume(detailed, {})).toBeCloseTo(oldVolume - removed, 9);
      expect(family.nominalVolume(oldRow, {})).toBeCloseTo(oldVolume, 9);
      expect(catalogItemNominalMass(legacy, registry)).toBe(mass);
      expect(catalogItemNominalMass(placedSource, registry)).toBeNull();
    }
  });

  it('体積は形の関数と同じ式、質量は持つ行だけ資料の値で、簡略の印は族ごとの決まりどおり', () => {
    for (const record of SHAPED_PLATE_RECORDS) {
      const row = rowOf(SHAPED_PLATE_FAMILY, record.key);
      expect(SHAPED_PLATE_FAMILY.nominalVolume(row, {})).toBeCloseTo((shapedPlateProfile(record)?.areaMm2 ?? NaN) * record.thickness, 9);
      expect([SHAPED_PLATE_FAMILY.nominalMassG?.(row, {}) ?? null, row.simplified]).toEqual([record.massG, ['角の形']]);
    }
    // 厚さの印は、どちらの脚の厚さの記入が無く、どう作ったかの文(統括の決定 2026-11-18 09:0x の (a))。V の形の図の 5 行は、厚さの寸法線が
    // 立つ脚にだけあった(行の出どころの記録 thickness-mark-audit で確かめた)ので寝た脚の文、ほかの行は立つ脚の文。
    const lowerMissing = ['s6-20x20x50-t3-h4-aluminum', 's8-30x30x50-t5-h3-aluminum', 's8-30x30x60-t5-h4-aluminum',
      's10-40x40x70-t5-h4-aluminum-67g-a20', 's10-40x40x70-t5-h4-aluminum-67g-a22.5'];
    for (const record of ANGLE_BRACKET_RECORDS) {
      const row = rowOf(ANGLE_BRACKET_CATALOG_FAMILY, record.key);
      expect(ANGLE_BRACKET_CATALOG_FAMILY.nominalVolume(row, {})).toBeCloseTo(angleBracketCatalogVolume(record) ?? NaN, 9);
      const thickness = lowerMissing.includes(record.key) ? '寝た脚の厚さは記入が無いので、立つ脚の厚さで作った'
        : '立つ脚の厚さは記入が無いので、寝た脚の厚さで作った';
      expect([ANGLE_BRACKET_CATALOG_FAMILY.nominalMassG?.(row, {}) ?? null, row.simplified], record.key).toEqual([record.massG,
        record.ribbed ? [thickness, 'リブ'] : [thickness]]);
      // リブつきの形はリブを省くので、質量は必ず資料の値を持つ。
      if (record.ribbed) expect(record.massG, record.key).not.toBeNull();
    }
    for (const record of FOOT_BASE_RECORDS) {
      const row = rowOf(FOOT_BASE_FAMILY, record.key);
      expect(FOOT_BASE_FAMILY.nominalVolume(row, {})).toBeCloseTo((footBaseProfile(record)?.areaMm2 ?? NaN) * record.thickness, 9);
      expect(FOOT_BASE_FAMILY.nominalMassG?.(row, {}) ?? null).toBe(record.massG);
    }
    for (const record of ADJUSTER_RECORDS) {
      const row = rowOf(ADJUSTER_FAMILY, record.key);
      expect(ADJUSTER_FAMILY.nominalVolume(row, {})).toBeCloseTo(adjusterVolume(record) ?? NaN, 9);
      // 六角部の有る行は、六角部をねじの径の円柱で表した印も持つ(対辺の記入が無い)。体積は皿 + 呼びの径の円柱 ×(六角部 + ねじの長さ)。
      const hex = record.hexHeight === undefined ? [] : ['六角部(対辺の記入が無いので、ねじの径の円柱で表した)'];
      expect([ADJUSTER_FAMILY.nominalMassG?.(row, {}), row.simplified], record.key).toEqual([record.massG, ['ねじの山', ...hex]]);
    }
  });

  it('既存の両方の表の丸皿は、鍵・呼び・全寸法・体積と、円柱二つを結合した部品文書が従来どおり', () => {
    for (const record of [...ADJUSTER_RECORDS, ...EXTRA_ADJUSTER_RECORDS]) {
      if (record.padDiameter === undefined) continue;
      const row = rowOf(ADJUSTER_FAMILY, record.key);
      // おねじの呼び径は、ねじの長さの後に、形と同じ findMetricThread(record.thread) の径で持つ。
      const dims = { padDiameter: record.padDiameter, padThickness: record.padThickness, threadLength: record.threadLength,
        nominalDiameter: findMetricThread(record.thread)?.diameter,
        ...(record.hexHeight === undefined ? {} : { hexHeight: record.hexHeight }), massG: record.massG };
      expect([row.key, row.size, Object.entries(row.dims)], record.key).toEqual([record.key, record.size, Object.entries(dims)]);
      const radius = (findMetricThread(record.thread)?.diameter ?? NaN) / 2;
      const height = (record.hexHeight ?? 0) + record.threadLength;
      const volume = Math.PI * (record.padDiameter / 2) ** 2 * record.padThickness + Math.PI * radius ** 2 * height;
      expect(adjusterVolume(record), record.key).toBe(volume);
      expect(ADJUSTER_FAMILY.nominalVolume(row, {}), record.key).toBe(volume);
      const pad = appendCylinder(createEmptyPartDocument(), record.padDiameter / 2, expressionValueFromNumber(record.padThickness));
      const rod = appendCylinder(pad.document, radius, expressionValueFromNumber(height), record.padThickness);
      const previous = appendBoolean(rod.document, 'union', pad.feature.id, rod.feature.id).document;
      expect(ADJUSTER_FAMILY.build(row, {}), record.key).toEqual(withName(previous, record.size));
    }
  });

  it('資料の質量が形の体積 × 密度と 10% を超えて合わない、または読みで確かでない行は質量を持たない(持つ行は 10% 以内)', () => {
    const density: Readonly<Record<string, number>> = { steel: 7.85, stainless: 7.93, aluminum: 2.68 };
    const checks: readonly (readonly [number | null, number, string])[] = [
      ...SHAPED_PLATE_RECORDS.map((record): readonly [number | null, number, string] => [record.massG,
        (shapedPlateProfile(record)?.areaMm2 ?? NaN) * record.thickness * (density[record.material] ?? NaN) / 1000, record.key]),
      ...ANGLE_BRACKET_RECORDS.filter((record) => !record.ribbed).map((record): readonly [number | null, number, string] => [record.massG,
        (angleBracketCatalogVolume(record) ?? NaN) * (density[record.material] ?? NaN) / 1000, record.key]),
      ...FOOT_BASE_RECORDS.filter((record) => record.outline === undefined).map((record): readonly [number | null, number, string] => [record.massG,
        (footBaseProfile(record)?.areaMm2 ?? NaN) * record.thickness * (density[record.material] ?? NaN) / 1000, record.key]),
    ];
    for (const [mass, computed, key] of checks) {
      if (mass !== null) expect(withinMagnitude(mass - computed, 0.1 * computed), key).toBe(true);
    }
    expect(checks.filter(([mass]) => mass === null).length).toBeGreaterThan(0);
    // L の外形の板は、作っていない所(めねじ・座ぐり)の印があり、資料の質量が形 × 密度より軽い向きなので資料の値(07:2x の決まり。統括 09:5x の 3)。
    for (const record of FOOT_BASE_RECORDS.filter((candidate) => candidate.outline !== undefined)) {
      const computed = (footBaseProfile(record)?.areaMm2 ?? NaN) * record.thickness * (density[record.material] ?? NaN) / 1000;
      expect(record.simplified.filter((mark) => mark === 'アジャスターのめねじ' || mark === '取付け穴の座ぐり').length, record.key).toBeGreaterThan(0);
      expect(record.massG ?? NaN, record.key).toBeLessThan(computed);
    }
  });
});

describe('1 個のナットの形の拡張(穴の位置・ボールとストッパーを包む・ロック付きの止めねじの穴)', () => {
  it('締結が読む dims の鍵: holeOffset は穴が中央でない行だけ、slotPartHeightUnknown = 1 はボール付き・ストッパー付きの行だけ、止めねじはロック付きだけ', () => {
    for (const record of T_SLOT_NUT_RECORDS) {
      const dims = rowOf(T_SLOT_NUT_FAMILY, record.key).dims;
      expect(dims.holeOffset, record.key).toBe(record.holeOffset);
      expect(dims.slotPartHeightUnknown, record.key).toBe(/ボール付き|ストッパー付き/u.test(record.entry) ? 1 : undefined);
      expect(dims.setScrewOffset, record.key).toBe(record.setScrewOffset);
      if (record.setScrewThread !== undefined) expect(record.entry, record.key).toContain('ロック付き');
    }
  });

  it('穴が中央で止めねじもボールも無い行は、今までの形の欄とねじ穴の呼び径だけを持つ(今の 50 行の欄の後に呼び径)', () => {
    const plain = T_SLOT_NUT_RECORDS.filter((record) => record.holeOffset === undefined && record.setScrewThread === undefined
      && record.slotPartHeightUnknown === undefined);
    expect(plain.length).toBeGreaterThanOrEqual(50);
    for (const record of plain) {
      expect(Object.keys(rowOf(T_SLOT_NUT_FAMILY, record.key).dims), record.key)
        .toEqual(['slot', 'headWidth', 'neckWidth', 'neckHeight', 'totalHeight', 'length', 'massG', 'nominalDiameter']);
    }
  });

  it('形の関数は、主のねじ穴と止めねじの穴が長さの内に収まり重ならない時だけ形を作る(汎用の寸法で確かめる)', () => {
    const base = { thread: 'M5', flangeWidth: 16, length: 20, flangeThickness: 4, neckWidth: 8, neckHeight: 2 };
    expect(buildSlotNutPart({ ...base, holeOffset: 6 })).not.toBeNull();
    expect(buildSlotNutPart({ ...base, holeOffset: 1 })).toBeNull();
    expect(buildSlotNutPart({ ...base, holeOffset: 6, setScrew: { thread: 'M4', offset: 14 } })).not.toBeNull();
    expect(buildSlotNutPart({ ...base, holeOffset: 6, setScrew: { thread: 'M4', offset: 9 } })).toBeNull();
    expect(buildSlotNutPart({ ...base, holeOffset: 6, setScrew: { thread: 'M4', offset: 19 } })).toBeNull();
    // 主のねじ穴の位置は体積を変えず、止めねじの穴は谷の径の円柱 × 全高だけ減らす。
    const plain = slotNutVolume(base) ?? NaN;
    expect(slotNutVolume({ ...base, holeOffset: 6 })).toBeCloseTo(plain, 9);
    const size = findMetricThread('M4');
    const minor = size === undefined ? NaN : threadMinorDiameter(size.diameter, metricThreadPitch(size, 'coarse'));
    const withScrew = slotNutVolume({ ...base, holeOffset: 6, setScrew: { thread: 'M4', offset: 14 } });
    expect(withScrew).toBeCloseTo(plain - Math.PI * (minor / 2) ** 2 * 6, 9);
  });
});

describe('部位ごとに材料の違う行(密度なし。統括の決定 2026-11-18 08:1x)', () => {
  it('材料が mixed の行は密度を持たず、部品表の材質は資料の材質の文字、質量は資料の 1 個の値。ほかの行は今までどおり材料の密度を持つ', () => {
    const records = [...ANGLE_BRACKET_RECORDS, ...HARD_BRACKET_RECORDS, ...D_BRACKET_RECORDS, ...EXTRA_ANGLE_BRACKET_RECORDS, ...FOOT_BASE_RECORDS,
      ...BOSS_FOOT_RECORDS, ...EXTRA_FOOT_BASE_RECORDS, ...CHAMFERED_FOOT_BASE_RECORDS,
      ...ADJUSTER_RECORDS, ...EXTRA_ADJUSTER_RECORDS];
    const mixed = records.filter((record) => record.material === 'mixed');
    // 今の製品の 2 行(座が樹脂でねじが鋼)も部位ごとに材料の違う行に直した(統括の決定 2026-11-18 08:1x。鍵は変えない)。
    // 39 回目で足したアジャスターのうち、底部がゴムの型番(A・D)と底部が樹脂のフットも部位ごとに材料の違う行。
    expect(mixed.map((record) => record.key)).toEqual(['m8-d20-l15-nylon', 'm8-d30-l34-mixed', 'm8-d40-l24-nylon',
      'm16-d60-l140-b27-steel-rubber', 'm20-d60-l130-b30-steel-rubber', 'm12-d50-l70-b23-steel-rubber', 'm16-d60-l143-b27-steel-rubber',
      'm16-d60-l70-b27-steel-rubber', 'm20-d60-l130-b30-steel-rubber-540g', 'm12-d63-l100-h8-steel-rubber', 'm12-d63-l100-h8-stainless-rubber',
      'm12-d63-l150-h8-steel-rubber', 'm12-d63-l150-h8-stainless-rubber', 'm16-d63-l150-h10-steel-rubber', 'm16-d63-l150-h10-stainless-rubber',
      'm16-d63-l200-h10-steel-rubber', 'm16-d63-l200-h10-stainless-rubber', 'm20-d63-l150-h13-steel-rubber', 'm20-d63-l150-h13-stainless-rubber',
      'm20-d63-l200-h13-steel-rubber', 'm20-d63-l200-h13-stainless-rubber', 'm12-d50-l25-b26-steel-pa']);
    for (const family of [ANGLE_BRACKET_CATALOG_FAMILY, FOOT_BASE_FAMILY, ADJUSTER_FAMILY]) {
      for (const row of family.rows) {
        const record = records.find((candidate) => candidate.key === row.key);
        const counterbore = family === FOOT_BASE_FAMILY && FOOT_BASE_RECESS_CASES.find(
          (item) => `${item.key}-cb${item.diameter}x${item.recess}` === row.key);
        if (family === FOOT_BASE_FAMILY && row.key === 'base-75x75x10-boss25-aluminum-black-electrocoat') {
          const plain = rowOf(family, 'base-75x75x10-boss25-aluminum');
          expect(row.materialLabel).toContain('黒色電着塗装');
          expect(row.placementColor).toMatch(/^#[0-9a-f]{6}$/u);
          expect(row.densityMaterialId).toBe(plain.densityMaterialId);
          expect(family.nominalMassG?.(row, {})).toBe(120);
          expect(family.nominalVolume(row, {})).toBe(family.nominalVolume(plain, {}));
          expect(family.build(row, {})).not.toBeNull();
        } else if (counterbore) {
          expect([row.densityMaterialId, row.materialLabel], row.key).toEqual([counterbore.material, counterbore.label]);
        } else if (record?.material === 'mixed') {
          expect([row.densityMaterialId, row.materialLabel], row.key).toEqual([undefined, record.materialText]);
          expect(record.materialText?.length ?? 0, row.key).toBeGreaterThan(0);
          expect(family.nominalMassG?.(row, {}), row.key).toBe(record.massG);
        } else {
          expect(row.densityMaterialId, row.key).toBe(record?.material);
          if (family === FOOT_BASE_FAMILY && row.key === 'base-75x75x10-boss25-aluminum') {
            expect([record?.materialText, row.materialLabel, row.densityMaterialId, family.nominalMassG?.(row, {})], row.key)
              .toEqual(['アルミダイカスト', 'アルミダイカスト', 'aluminum', 120]);
          } else {
            expect(record?.materialText, row.key).toBeUndefined();
          }
        }
      }
    }
  });
});

describe('今の製品のアジャスター 2 行を、部位ごとに材料の違う行に直した(統括の決定 2026-11-18 08:1x)', () => {
  it('鍵は今のまま、部品表の材質は資料の材質の文字、密度を持たず、質量は今と同じ資料の値(11 g・35 g)', () => {
    const cases = [['m8-d20-l15-nylon', 'PA(座)・鋼(SWCH, ねじ)', 11], ['m8-d40-l24-nylon', '軟鋼(線材)・PA(底部)', 35]] as const;
    for (const [key, label, mass] of cases) {
      const row = ADJUSTER_FAMILY.rows.find((candidate) => candidate.key === key);
      expect([row?.materialLabel, row?.densityMaterialId], key).toEqual([label, undefined]);
      expect(row === undefined ? null : ADJUSTER_FAMILY.nominalMassG?.(row, {}), key).toBe(mass);
      expect(row?.size, key).not.toContain('ナイロン');
    }
  });
});

describe('L の外形のベースの板(統括の決定 2026-11-18 09:3x の 3)', () => {
  it('外形の頂点を持つ行は、頂点は直角の 6 つ、外接の長方形が幅 × 奥行、体積は多角形の面積 − 穴の面積 × 厚さ、呼びに「L 形」', () => {
    const shaped = FOOT_BASE_RECORDS.filter((record) => record.outline !== undefined);
    expect(shaped.length).toBeGreaterThan(0);
    for (const record of shaped) {
      const outline = record.outline ?? [];
      const area = outline.reduce((sum, [x1, y1], index) => {
        const [x2, y2] = outline[(index + 1) % outline.length] ?? [x1, y1];
        return sum + (x1 * y2 - x2 * y1) / 2;
      }, 0);
      expect([outline.length, Math.max(...outline.map(([x]) => x)), Math.max(...outline.map(([, y]) => y)), record.key.includes('-l'),
        record.size.includes('L 形')], record.key).toEqual([6, record.width, record.depth, true, true]);
      const holes = record.holes.reduce((sum, [, , size]) => sum + Math.PI * size ** 2 / 4, 0);
      const row = rowOf(FOOT_BASE_FAMILY, record.key);
      expect(FOOT_BASE_FAMILY.nominalVolume(row, {}), record.key).toBeCloseTo((area - holes) * record.thickness, 9);
      expect(FOOT_BASE_FAMILY.build(row, {}), record.key).not.toBeNull();
    }
  });
});
