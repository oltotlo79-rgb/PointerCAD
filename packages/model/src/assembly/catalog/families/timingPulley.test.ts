// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-07 歯付きプーリー(台形歯形)の族: 版・欄・行の並びの凍結、既定の値で全部の行が組める事、形(表の外径の円弧と直線の溝の輪・穴・
 * 両側への押し出し)と体積、形が成り立たない組を組まない事、輪の約束(ベルトの命令の口が族のプーリーの輪を返す)を確かめる。
 * 規格の読みとの照合(行の歯数・ピッチ円の径・外径と、入れない行)は timingPulleyOracle.test.ts。
 */
import { describe, expect, it } from 'vitest';

import type { CoordinateInput, SketchFeature } from '../../../sketch/types.js';
import { PRODUCT_DRIVE_CATALOG } from '../../drive/driveCatalog.js';
import { activeSketch } from '../../standard/partPrimitives.js';
import { buildTimingPulleyPart, type TimingPulleyDimensions } from '../profiles/timingPulley.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from '../source.js';
import type { CatalogItemRow } from '../types.js';
import { COMPRESSION_SPRING_FAMILY } from './compressionSpring.js';
import { TIMING_PULLEY_FAMILY } from './timingPulley.js';
import { TIMING_PULLEY_FAMILY_ID, timingPulleyToothCount } from './timingPulleyWheel.js';

const ROWS = TIMING_PULLEY_FAMILY.rows;
const DEFAULTS = { bore: '4' };

function rowOf(key: string): CatalogItemRow {
  const row = ROWS.find((candidate) => candidate.key === key);
  if (row === undefined) throw new Error(key);
  return row;
}

function point(coordinate: CoordinateInput): readonly [number, number] {
  if (coordinate.mode !== 'absolute') throw new Error('absolute でない座標');
  return [coordinate.x.value, coordinate.y.value];
}

/** 行の歯数(整数でない行は検査の誤り)。 */
function teethOf(row: CatalogItemRow): number {
  const teeth = timingPulleyToothCount(row);
  if (teeth === null) throw new Error(row.key);
  return teeth;
}

/** 外の輪(最初の面より前の線と円弧)を点で辿った多角形の面積。円弧は steps 等分(靴ひもの式)。 */
function outlineArea(features: readonly SketchFeature[], steps: number): number {
  const points: (readonly [number, number])[] = [];
  for (const feature of features) {
    if (feature.kind === 'face') break;
    if (feature.kind === 'line') points.push(point(feature.from));
    if (feature.kind !== 'arc') continue;
    const [cx, cy] = point(feature.center);
    const start = feature.startAngle.value * Math.PI / 180;
    const end = feature.endAngle.value * Math.PI / 180;
    for (let index = 0; index < steps; index += 1) {
      const angle = start + (end - start) * index / steps;
      points.push([cx + feature.radius.value * Math.cos(angle), cy + feature.radius.value * Math.sin(angle)]);
    }
  }
  return points.reduce((sum, [x0, y0], index) => {
    const [x1, y1] = points[(index + 1) % points.length] ?? [x0, y0];
    return sum + (x0 * y1 - x1 * y0) / 2;
  }, 0);
}

describe('P-07 歯付きプーリー(台形歯形)', () => {
  it('族の版・欄・行の並び・出どころを凍結する(行は 歯形 × 幅の呼び × 表の歯数。XL 025 は入れない)', () => {
    expect([TIMING_PULLEY_FAMILY.id, TIMING_PULLEY_FAMILY.catalogRevision, TIMING_PULLEY_FAMILY.generatorRevision,
      TIMING_PULLEY_FAMILY.diagram, TIMING_PULLEY_FAMILY.stock, TIMING_PULLEY_FAMILY.group])
      .toEqual([TIMING_PULLEY_FAMILY_ID, 'timing-pulley-trapezoidal-2026-12-r1', 'timing-pulley-1', 'toothedPulley', 'count', 'mechanical']);
    expect(TIMING_PULLEY_FAMILY.options.map((spec) => [spec.key, spec.kind, spec.min, spec.max, spec.defaultValue]))
      // 形の表し方(X-15g。2026-12-19 の利用者の回答「9か所に欄を書き足す」。欄が無い時は実際の形)。
      .toEqual([['bore', 'lengthExpression', undefined, undefined, '4'], ['representation', 'choice', undefined, undefined, 'modeled']]);
    const groups = new Map<string, number[]>();
    for (const row of ROWS) {
      const [profile = '', code = ''] = row.key.split('-');
      const teeth = teethOf(row);
      expect([row.key, row.size]).toEqual([`${profile}-${code}-${teeth}`, `${profile} ${code} 歯数${teeth}`]);
      groups.set(`${profile} ${code}`, [...groups.get(`${profile} ${code}`) ?? [], teeth]);
    }
    expect([...groups].map(([group, teeth]) => [group, teeth.length])).toEqual([['MXL 012', 17], ['MXL 019', 17], ['MXL 025', 17],
      ['XL 031', 19], ['XL 037', 19], ['L 050', 18], ['L 075', 18], ['L 100', 18],
      ['H 075', 17], ['H 100', 17], ['H 150', 17], ['H 200', 17], ['H 300', 17]]);
    expect(ROWS).toHaveLength(228);
    for (const teeth of groups.values()) {
      expect(teeth).toEqual([...new Set(teeth)].sort((a, b) => a - b));
    }
    const evidence = ROWS[0]?.evidence;
    expect(ROWS.every((row) => row.evidence === evidence && row.standardLabel === 'ISO 5294' && row.verified && row.note === ''
      && row.omitDefaultDensity === true && row.densityMaterialId === undefined)).toBe(true);
    expect(ROWS.every((row) => JSON.stringify(row.simplified) === JSON.stringify(['溝の底と縁の丸み', 'フランジ']))).toBe(true);
    expect([evidence?.reference, evidence?.edition]).toEqual(['ISO 5294:1989・ISO 5296:2012', null]);
    expect(evidence?.locator).toContain('表 5(プーリーの径)');
    expect(evidence).not.toHaveProperty('url');
    expect(TIMING_PULLEY_FAMILY.filterFields).toEqual([
      { key: 'pitch', labelKey: 'catalog.dimension.pitch', unit: 'mm', kind: 'exact' },
      { key: 'nominalWidth', labelKey: 'catalog.dimension.nominalWidth', unit: 'mm', kind: 'exact' },
      { key: 'faceWidthMin', labelKey: 'catalog.dimension.faceWidthMin', unit: 'mm', kind: 'range' },
      { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' }]);
    // 面の幅を「幅」の鍵で持たない(寸法の表と絞りで、ベルトの幅と取り違えない)。幅の呼び 6.4 で絞ると MXL 025 の行だけが出る
    // (XL 025 は行に無い)。
    expect(ROWS.filter((row) => 'width' in row.dims)).toEqual([]);
    expect([...new Set(ROWS.filter((row) => row.dims.nominalWidth === 6.4).map((row) => row.key.split('-').slice(0, 2).join(' ')))])
      .toEqual(['MXL 025']);
  });

  it('既定の値(穴の径 4)で全部の行が組め、本体は面の幅を両側へ、穴の工具は 2 倍の長さを両側へ押し出して引く', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([TIMING_PULLEY_FAMILY_ID]);
    for (const row of ROWS) {
      const source = createCatalogItemSource(TIMING_PULLEY_FAMILY, row);
      expect(source.options).toEqual({ family: TIMING_PULLEY_FAMILY_ID, item: row.key, ...DEFAULTS });
      expect(catalogItemRejection(source), row.key).toBeNull();
      const part = buildCatalogItemPart(source);
      if (part === null) throw new Error(row.key);
      expect(part.name).toBe(`歯付きプーリー ${row.size} 穴径4`);
      const width = row.dims.faceWidthMin ?? NaN;
      expect(part.solids.map((feature) => {
        if (feature.kind === 'extrude') return [feature.distance.value, feature.symmetric];
        return feature.kind === 'boolean' ? [feature.operation, feature.requireRemoval] : [feature.kind];
      }), row.key).toEqual([[width, true], [2 * width, true], ['subtract', true]]);
      const kinds = activeSketch(part).features.map((feature) => feature.kind);
      const teeth = teethOf(row);
      expect([kinds.filter((kind) => kind === 'line').length, kinds.filter((kind) => kind === 'arc').length,
        kinds.filter((kind) => kind === 'face').length], row.key).toEqual([3 * teeth, teeth + 2, 2]);
    }
  });

  it('外径の円弧の半径は 表の外径の半分、溝の底の線は中心から 外径の半径 − hg で長さ bw、側面は溝の中心の線と φ、穴の円弧は穴の径の半分', () => {
    for (const row of ROWS) {
      const part = TIMING_PULLEY_FAMILY.build(row, DEFAULTS);
      if (part === null) throw new Error(row.key);
      const { outsideDiameter = NaN, grooveDepth = NaN, grooveBottomWidth = NaN, grooveFlankAngle = NaN } = row.dims;
      const teeth = teethOf(row);
      const outer = outsideDiameter / 2;
      const features = activeSketch(part).features;
      const radii = features.flatMap((feature) => feature.kind === 'arc' ? [feature.radius.value] : []);
      radii.slice(0, teeth).forEach((radius) => { expect(radius, row.key).toBeCloseTo(outer, 9); });
      expect(radii.slice(teeth)).toEqual([2, 2]);
      const lines = features.flatMap((feature) => feature.kind === 'line' ? [[point(feature.from), point(feature.to)] as const] : []);
      for (let groove = 0; groove < teeth; groove += 1) {
        const middle = groove * 2 * Math.PI / teeth;
        const [flank, bottom] = [lines[3 * groove], lines[3 * groove + 1]];
        if (flank === undefined || bottom === undefined) throw new Error(`${row.key} の溝 ${groove}`);
        const [[bx0, by0], [bx1, by1]] = bottom;
        expect(Math.hypot(bx1 - bx0, by1 - by0), row.key).toBeCloseTo(grooveBottomWidth, 9);
        expect(Math.hypot((bx0 + bx1) / 2, (by0 + by1) / 2), row.key).toBeCloseTo(outer - grooveDepth, 9);
        const [[tx, ty], [cx, cy]] = flank;
        const along = ((tx - cx) * Math.cos(middle) + (ty - cy) * Math.sin(middle)) / Math.hypot(tx - cx, ty - cy);
        expect(Math.acos(along) * 180 / Math.PI, row.key).toBeCloseTo(grooveFlankAngle, 9);
        expect(Math.hypot(tx, ty), row.key).toBeCloseTo(outer, 9);
      }
    }
  });

  it('体積は 輪を点で細かく辿った多角形の面積 − 穴 に面の幅を掛けた物と合う', () => {
    for (const row of ROWS) {
      for (const values of [DEFAULTS, { bore: '1' }]) {
        const part = TIMING_PULLEY_FAMILY.build(row, values);
        if (part === null) throw new Error(`${row.key} ${values.bore}`);
        const bore = Number(values.bore) / 2;
        const sampled = (outlineArea(activeSketch(part).features, 400) - Math.PI * bore ** 2) * (row.dims.faceWidthMin ?? NaN);
        expect((TIMING_PULLEY_FAMILY.nominalVolume(row, values) ?? NaN) / sampled, `${row.key} ${values.bore}`).toBeCloseTo(1, 6);
      }
    }
  });

  it('形が成り立たない組(穴が溝の底に届く・溝が隣と重なる・歯数が整数でない)は組まず、穴の径が 0 は欄の範囲で断る', () => {
    const row = rowOf('MXL-012-11');
    const { outsideDiameter = NaN, grooveDepth = NaN, grooveBottomWidth = NaN, grooveFlankAngle = NaN, faceWidthMin = NaN } = row.dims;
    const bottom = outsideDiameter / 2 - grooveDepth;
    const reaching = { bore: String(2 * bottom + 0.01) };
    expect(catalogItemRejection(createCatalogItemSource(TIMING_PULLEY_FAMILY, row, reaching))).toBeNull();
    expect(buildCatalogItemPart(createCatalogItemSource(TIMING_PULLEY_FAMILY, row, reaching))).toBeNull();
    expect(TIMING_PULLEY_FAMILY.nominalVolume(row, reaching)).toBeNull();
    expect(TIMING_PULLEY_FAMILY.build(row, { bore: String(2 * bottom - 0.01) })).not.toBeNull();
    expect(catalogItemRejection(createCatalogItemSource(TIMING_PULLEY_FAMILY, row, { bore: '0' }))?.code).toBe('invalid-option-value');
    const dims: TimingPulleyDimensions = { toothCount: 11, outsideDiameter, flankAngleDegrees: grooveFlankAngle, bottomWidth: grooveBottomWidth,
      depth: grooveDepth, faceWidth: faceWidthMin, boreDiameter: 4 };
    expect(buildTimingPulleyPart(dims, 'p')).not.toBeNull();
    expect([buildTimingPulleyPart({ ...dims, toothCount: 40 }, 'p'), buildTimingPulleyPart({ ...dims, toothCount: 10.5 }, 'p')]).toEqual([null, null]);
    expect([timingPulleyToothCount(row), timingPulleyToothCount({ ...row, dims: { ...row.dims, teeth: 24.5 } }),
      timingPulleyToothCount({ ...row, dims: { ...row.dims, teeth: 0 } }), timingPulleyToothCount({ ...row, dims: { faceWidthMin } })])
      .toEqual([11, null, null, null]);
  });

  it('ベルトの命令の口は、族のプーリーの部品に 歯数とピッチ(どちらも行)の輪と 部品の原点・+Z・面の幅(行の最小)を返し、ほかの部品は null', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure([TIMING_PULLEY_FAMILY_ID, COMPRESSION_SPRING_FAMILY.id]);
    // 面の幅は Q-05(ベルトがプーリーの面より広い時は形を作らず理由を出す。applyDrive.ts:166-168)のための欄で、
    // 行の faceWidthMin(timingPulley.ts:138・:145 の 12.2・57.3)をそのまま返す(driveCatalog.ts:73-75)。
    expect(PRODUCT_DRIVE_CATALOG.wheel(createCatalogItemSource(TIMING_PULLEY_FAMILY, rowOf('XL-037-20'), { bore: '8' })))
      .toEqual({ size: { type: 'toothedPulley', toothCount: 20, pitch: 5.08 }, center: [0, 0, 0], axis: [0, 0, 1], catalogFaceWidthMm: 12.2 });
    expect(PRODUCT_DRIVE_CATALOG.wheel(createCatalogItemSource(TIMING_PULLEY_FAMILY, rowOf('H-200-72'))))
      .toEqual({ size: { type: 'toothedPulley', toothCount: 72, pitch: 12.7 }, center: [0, 0, 0], axis: [0, 0, 1], catalogFaceWidthMm: 57.3 });
    const spring = COMPRESSION_SPRING_FAMILY.rows[0];
    if (spring === undefined) throw new Error('spring');
    expect(PRODUCT_DRIVE_CATALOG.wheel(createCatalogItemSource(COMPRESSION_SPRING_FAMILY, spring))).toBeNull();
    expect(PRODUCT_DRIVE_CATALOG.wheel({ kind: 'part', partRef: 'p.pcad' })).toBeNull();
  });
});
