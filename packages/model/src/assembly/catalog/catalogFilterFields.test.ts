/**
 * 選ぶ画面の寸法の欄の宣言(族の `filterFields`。P-01・P-03)。登録の表の全部の族を読み、宣言を持つ族ごとに、欄が行の寸法で絞れる形かを
 * 確かめる(鍵が重ならない・選ぶ画面に出す行が全部その鍵の有限の値を持つ・値が 2 つ以上に散る)。族の一覧は手で持たず登録の表から回す。
 * 宣言の中身(鍵・比べ方・名前の鍵)は族の id ごとにそのまま照らす(族を足す時はここにも足す)。機械要素と配管の族は、出す行が 2 つ以上なら
 * 全部が宣言を持つ事を、分類の性質で確かめる(P-03。行が 1 つの寸法指定の族と、部位を行に持つ寸法指定の軸継手 2 族は絞れないので宣言しない)。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from './registry.js';

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
});

type LoadedFamily = NonNullable<ReturnType<typeof PRODUCT_CATALOG_REGISTRY.loaded>>;

function loadedFamilies(): LoadedFamily[] {
  return PRODUCT_CATALOG_REGISTRY.entries.map((entry) => {
    const family = PRODUCT_CATALOG_REGISTRY.loaded(entry.id);
    if (family === undefined) throw new Error(`${entry.id} を読み込めない`);
    return family;
  });
}

function declaredFamilies(): LoadedFamily[] {
  return loadedFamilies().filter((family) => family.filterFields !== undefined);
}

/** 欄 1 つの照らしの形: [鍵, 比べ方, 名前の鍵, 単位]。 */
type FieldRow = readonly [string, 'range' | 'exact', string, 'mm'];
const range = (key: string, name: string): FieldRow => [key, 'range', `catalog.dimension.${name}`, 'mm'];
const exact = (key: string, name: string): FieldRow => [key, 'exact', `catalog.dimension.${name}`, 'mm'];

/** 同じ欄を宣言する族どうしの欄の並び。 */
const BEARING = [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'), range('width', 'width')];
const SCREW = [exact('nominalDiameter', 'nominalDiameter'), exact('pitch', 'pitch')];
const NUT = [exact('nominalDiameter', 'nominalDiameter'), exact('acrossFlats', 'acrossFlats'), range('heightMax', 'height')];
const WASHER = [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter')];
const O_RING = [range('innerDiameter', 'innerDiameter'), exact('crossSection', 'crossSection')];
const FITTING = [range('boreDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('length', 'length')];
const FLANGE = [range('boreDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter')];
const PIN = [exact('diameter', 'nominalDiameter')];
const HEIGHT = [range('height', 'height')];
const GEAR = [exact('normalModule', 'gearNormalModule')];
const RIVET = [exact('nominalDiameter', 'nominalDiameter'), range('headDiameter', 'headDiameter')];
const STEEL_FLAT = [range('width', 'width'), range('thickness', 'thickness')];
const STEEL_SECTION = [range('width', 'width'), range('height', 'height')];
const STEEL_TUBE = [...STEEL_SECTION, range('wallThickness', 'wallThickness')];

/** 宣言を持つ族の全部(族の id ごと)。機械要素と配管 74・アルミフレームの付属 2・X-14 の鋼材 12 の、合わせて 88 族。 */
const EXPECTED = {
  'sintered-bush-flanged-metric': [range('length', 'length')],
  'spherical-thrust-roller-bearing-envelope': [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'), range('height', 'height')],
  'tapered-roller-bearing': [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'), range('width', 'width')],
  'linear-bush-open-metric': [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('length', 'length')],
  // k4a・k4b(camFollower.ts・wrappedBush.ts・parallelPin.ts・hexNutExtended.ts)。
  'cam-follower-stud-metric': [range('outsideDiameter', 'outerDiameter'), exact('studDiameter', 'nominalDiameter'),
    range('ringWidth', 'width'), range('overallLength', 'length'), exact('threadPitch', 'pitch')],
  'sintered-bush-straight-metric': [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('length', 'length')],
  'linear-bush-closed-metric': [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('length', 'length')],
  'cylindrical-thrust-roller-bearing-envelope': [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'), range('height', 'height')],
  'woodruff-key-round-bottom': [range('width', 'width'), range('diameter', 'diameter'), range('height', 'height')],
  'woodruff-key-flat-bottom': [range('width', 'width'), range('diameter', 'diameter'), range('height', 'height')],
  'headless-taper-key': [range('width', 'width'), range('height', 'height')],
  'self-aligning-ball-bearing-tapered-1-12': BEARING,
  'self-aligning-roller-bearing-tapered-1-12': BEARING,
  'wrapped-bush': [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('length', 'length')],
  'parallel-pin': PIN,
  'hex-nut-style1-extended': NUT,
  'hex-nut-style2': NUT,
  'hex-nut-thin': NUT,
  // k5 の軸受(rollerFollower.ts・angularContactBallBearing.ts・thrustBallBearing.ts・cylindricalRollerBearing.ts・needleRollerBearing.ts)。
  'roller-follower-yoke-metric': [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'),
    range('innerRingWidth', 'width')],
  'self-aligning-ball-bearing-cylindrical': BEARING,
  'self-aligning-roller-bearing-cylindrical': BEARING,
  'thin-open-deep-groove-bearing': BEARING,
  'angular-contact-ball-bearing': BEARING,
  'thrust-ball-bearing-flat-seat': [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'), range('height', 'height')],
  'cylindrical-roller-bearing-nu': BEARING,
  'cylindrical-roller-bearing-nj': BEARING,
  'cylindrical-roller-bearing-nup': BEARING,
  'cylindrical-roller-bearing-n': BEARING,
  'cylindrical-roller-bearing-nf': BEARING,
  'needle-roller-bearing-rna': [range('rollerInscribedDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'),
    range('width', 'width')],
  // k5 のねじ・座金・ピン・止め輪・O リング。
  'cross-recessed-pan-head-screw': SCREW,
  'cross-recessed-countersunk-screw': SCREW,
  'cross-recessed-cheese-head-screw': SCREW,
  'plain-washer-normal': [exact('nominalDiameter', 'nominalDiameter'), ...WASHER],
  'plain-washer-small': WASHER,
  'plain-washer-large': WASHER,
  'spring-washer-number2': WASHER,
  'spring-washer-number3': WASHER,
  'socket-head-cap-screw': SCREW,
  'countersunk-socket-screw': SCREW,
  'hex-bolt-main': [...SCREW, exact('acrossFlats', 'acrossFlats')],
  'button-head-socket-screw': SCREW,
  'e-ring': WASHER,
  'parallel-key-square': [range('width', 'width'), range('height', 'height')],
  'taper-pin': PIN,
  'split-pin': [range('diameter', 'straightDiameter')],
  'flange-nut': NUT,
  'square-nut-jis-b1163': [exact('nominalDiameter', 'nominalDiameter'), exact('acrossFlats', 'acrossFlats'), range('height', 'height')],
  'set-screw-cup-point': SCREW,
  'set-screw-flat-point': SCREW,
  'set-screw-dog-point': SCREW,
  'set-screw-cone-point': SCREW,
  'o-ring-p': O_RING,
  'o-ring-g': O_RING,
  // cRing.ts: 行の d3 は軸用が内径・穴用が外径の鍵(:89)。
  'c-ring-shaft': [range('appliedDiameter', 'nominalDiameter'), range('innerDiameter', 'innerDiameter')],
  'c-ring-bore': [range('appliedDiameter', 'nominalDiameter'), range('outerDiameter', 'outerDiameter')],
  // P-07 の歯付きプーリー(timingPulley.ts の filterFields)。ピッチと幅の呼び(ベルトの幅)は段の値、面の幅はフランジなしの最小、
  // 外径は表 5 の値。面の幅はベルトの幅と取り違えないよう「幅」でなく「面の幅（最小）」の名前。
  'timing-pulley-trapezoidal': [exact('pitch', 'pitch'), exact('nominalWidth', 'nominalWidth'), range('faceWidthMin', 'faceWidthMin'),
    range('outsideDiameter', 'outerDiameter')],
  // アルミフレームの付属(casterCatalog.ts・blockBracketCatalog.ts)。呼びの「高さ N」と同じ値。
  't-slot-caster': HEIGHT,
  't-slot-block-bracket': HEIGHT,
  // P-06・P-07・P-11(involuteGear.ts の標準モジュール・curvedTimingPulley.ts・coldCountersunkRivet.ts)。
  'spur-gear-jis-normal': GEAR,
  'helical-gear-jis-normal': GEAR,
  'rack-gear-jis-normal': GEAR,
  'v-pulley-jis-b1854-rim': [range('faceWidth', 'faceWidth')],
  'disc-spring-catalog': [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'),
    range('thickness', 'thickness'), range('freeHeight', 'springFreeHeight'),
    range('effectiveHeight', 'springEffectiveHeight')],
  'timing-pulley-jis-h': [exact('pitch', 'pitch'), range('outsideDiameter', 'outerDiameter')],
  'cold-countersunk-rivet-90': RIVET,
  'cold-countersunk-rivet-75': RIVET,
  // k28 の配管(pipeFittings.ts・pipeFittingParts.ts の FILTER_FIELDS・pipeFlanges.ts)。
  'pipe-fitting-elbow': FITTING,
  'pipe-fitting-tee': FITTING,
  'pipe-fitting-socket': FITTING,
  'pipe-fitting-cap': [range('boreDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('height', 'height')],
  'pipe-fitting-plug': [exact('acrossFlats', 'acrossFlats'), range('headHeight', 'height')],
  'pipe-fitting-nipple': [exact('acrossFlats', 'acrossFlats'), range('overallLength', 'length')],
  'pipe-fitting-bushing': [range('boreDiameter', 'innerDiameter'), exact('acrossFlats', 'acrossFlats'), range('overallLength', 'length')],
  'pipe-flange-5k': FLANGE,
  'pipe-flange-10k': FLANGE,
  // X-14: 板は公表されている定尺、棒・管・断面は連続する寸法で絞る。
  'steel-rectangular-plate-stock': [exact('thickness', 'thickness'), exact('width', 'width'), exact('length', 'length')],
  'steel-stock-round-bars': [range('diameter', 'diameter')],
  'steel-stock-square-bars': [range('width', 'width')],
  'steel-stock-flat-bars': STEEL_FLAT,
  'steel-stock-rebars': [range('nominalDiameter', 'nominalDiameter')],
  'steel-stock-rect-tubes': STEEL_TUBE,
  'steel-stock-small-rect-tubes': STEEL_TUBE,
  'steel-stock-round-tubes': [range('outsideDiameter', 'outerDiameter'), range('wallThickness', 'wallThickness')],
  'steel-stock-column-backing-sets': [range('width', 'width')],
  'steel-stock-expanded-sheets': [range('width', 'expandedFirstDimension'), range('length', 'expandedSecondDimension'),
    range('thickness', 'thickness')],
  'x14-rolled-sections': STEEL_SECTION,
  'x14-light-sections': STEEL_SECTION,
};

const STEEL_DISTINCT_VALUES: Readonly<Partial<Record<string, Readonly<Record<string, number>>>>> = {
  'steel-rectangular-plate-stock': { thickness: 24, width: 3, length: 4 },
  'steel-stock-round-bars': { diameter: 40 },
  'steel-stock-square-bars': { width: 17 },
  'steel-stock-flat-bars': { width: 33, thickness: 13 },
  'steel-stock-rebars': { nominalDiameter: 9 },
  'steel-stock-rect-tubes': { width: 16, height: 25, wallThickness: 9 },
  'steel-stock-small-rect-tubes': { width: 11, height: 10, wallThickness: 4 },
  'steel-stock-round-tubes': { outsideDiameter: 18, wallThickness: 15 },
  'steel-stock-column-backing-sets': { width: 3 },
  'steel-stock-expanded-sheets': { width: 5, length: 5, thickness: 6 },
  'x14-rolled-sections': { width: 27, height: 47 },
  'x14-light-sections': { width: 11, height: 13 },
};

const STEEL_WITHOUT_FILTER = [
  'steel-checker-plate-measured',
  'steel-road-plate-measured',
  'steel-stock-single-bevel-bars',
  'x14-anti-slip-plates',
  'x14-channel-designs',
  'x14-deck-sections',
  'x14-parallel-channel',
  'x14-rail-50-measured',
  'x14-rail-joints-measured',
  'x14-rails',
];

describe('寸法の欄の宣言', () => {
  it('宣言を持つ族の全部が、要素に合った比べ方(続いて並ぶ寸法は範囲、段の値・表の値は一致)で欄を宣言している', () => {
    const declared = Object.fromEntries(declaredFamilies().map((family) => [family.id,
      (family.filterFields ?? []).map((field) => [field.key, field.kind, field.labelKey, field.unit])]));
    expect(declared).toEqual(EXPECTED);
    const steelWithoutFilter = loadedFamilies().filter((family) => family.group === 'steel' && family.filterFields === undefined);
    expect(steelWithoutFilter.map((family) => family.id).sort()).toEqual(STEEL_WITHOUT_FILTER);
    const bevel = steelWithoutFilter.find((family) => family.id === 'steel-stock-single-bevel-bars');
    expect(bevel?.rows.map((row) => row.materialLabel).sort()).toEqual(['SN490B', 'SS400']);
    expect(bevel?.rows.map((row) => ({ width: row.dims.width, thickness: row.dims.thickness })))
      .toEqual([{ width: 25, thickness: 9 }, { width: 25, thickness: 9 }]);
    expect(bevel?.rows.map((row) => row.steelStock?.geometry)).toEqual(['measured', 'measured']);
  });

  it('宣言を持つ族は、鍵が重ならず、選ぶ画面に出す行が全部その鍵の有限の値を持ち、値が 2 つ以上に散る', () => {
    const problems: string[] = [];
    const families = declaredFamilies();
    for (const family of families) {
      const fields = family.filterFields ?? [];
      const keys = fields.map((field) => field.key);
      if (fields.length === 0 || new Set(keys).size !== keys.length) problems.push(`${family.id}: 欄が無いか鍵が重なる`);
      const listed = family.rows.filter((row) => row.listed !== false);
      const expected = STEEL_DISTINCT_VALUES[family.id];
      if (expected !== undefined) {
        const counts = Object.fromEntries(keys.map((key) => [key, new Set(listed.map((row) => row.dims[key])).size]));
        expect(counts, family.id).toEqual(expected);
      }
      for (const field of fields) {
        if (!field.labelKey.startsWith('catalog.dimension.')) problems.push(`${family.id} ${field.key}: 名前の鍵 ${field.labelKey}`);
        const values = listed.map((row) => row.dims[field.key]);
        const missing = listed.filter((row) => !Number.isFinite(row.dims[field.key])).map((row) => row.key);
        if (missing.length > 0) problems.push(`${family.id} ${field.key}: 値の無い行 ${missing.join(', ')}`);
        if (new Set(values).size < 2) problems.push(`${family.id} ${field.key}: 値が 1 つしかない`);
      }
    }
    expect(families.length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it('機械要素と配管の族は、出す行が 2 つ以上なら全部が欄を宣言し(部位を行に持つ軸継手 2 族を除く)、行が 1 つの族は宣言しない(P-03)', () => {
    const groups = new Set<string>(['mechanical', 'piping']);
    const families = loadedFamilies().filter((family) => groups.has(family.group));
    const listedCount = (family: LoadedFamily): number => family.rows.filter((row) => row.listed !== false).length;
    // 部位(ハブ 2 つ)を行に持ち、行に寸法の値が無い寸法指定の軸継手 2 族(measuredFlangedCoupling.ts:16-21・:70-76)だけは、出す行が 2 つでも
    // 絞れないので宣言しない(利用者の回答 2026-12-19「検査を今の製品に揃える」)。並びは登録の順(registry.ts:120-133 の P13・p13.ts:10-11)。
    expect(families.filter((family) => listedCount(family) >= 2 && family.filterFields === undefined).map((family) => family.id))
      .toEqual(['fixed-flanged-coupling-measured', 'flexible-flanged-coupling-measured']);
    expect(families.filter((family) => listedCount(family) < 2 && family.filterFields !== undefined).map((family) => family.id)).toEqual([]);
    // 宣言しないのは 22 族。行が 1 つの寸法指定の圧縮コイルばね(compressionSpring.ts:29)・オイルシール(oilSeal.ts:24)・
    // 軸用カラー(shaftCollar.ts:24)・リニアシャフト(linearShaft.ts:26)・段付き軸(keywaySteppedShaft.ts:60)・
    // 寸法指定の歯車 3 族(involuteGear.ts の ROW)と、出す行が無い(listed: false)命令だけの歯付きベルト(driveFamilies.ts:166)・
    // 従来の深溝玉軸受(legacyDeepGrooveBearing.ts:30)に、P-14 の寸法指定シャフトホルダーとボールねじを加えた 12 族と、
    // 行が 1 つの寸法指定の Vリブドプーリー(measuredRibbedPulley.ts:24)・スプロケット(measuredSprocket.ts:36)・引張と
    // ねじりのコイルばね(measuredSpring.ts:118)の 4 族と、行が 1 つの止め輪の溝つき軸(retainingGrooveShaft.ts:24)の 1 族と、
    // 部位を行に持つ寸法指定の軸継手 2 族(上の名指し)と、出す行が無い命令だけの曲線歯形の歯付きベルト・Vベルト・ローラチェーンの 3 族。
    expect(families.filter((family) => family.filterFields !== undefined)).toHaveLength(74);
    const withoutFilters = families.filter((family) => family.filterFields === undefined);
    expect(withoutFilters.find((family) => family.id === 'retaining-groove-shaft')?.rows.map((row) => row.key))
      .toEqual(['shaft-ring-groove-001']);
    expect(withoutFilters).toHaveLength(22);
    const curvedTimingBelt = withoutFilters.find((family) => family.id === 'drive-timing-belt-jis-h');
    expect(curvedTimingBelt?.rows.filter((row) => row.listed !== false)).toEqual([]);
    const flangedBush = families.find((family) => family.id === 'sintered-bush-flanged-metric');
    expect(flangedBush?.rows.map((row) => [row.key, row.dims.innerDiameter, row.dims.outerDiameter,
      row.dims.length, row.dims.flangeDiameter, row.dims.flangeThickness])).toEqual([
      ['d8-D12-L6-F16-t2', 8, 12, 6, 16, 2],
      ['d8-D12-L8-F16-t2', 8, 12, 8, 16, 2],
      ['d8-D12-L10-F16-t2', 8, 12, 10, 16, 2],
      ['d8-D12-L12-F16-t2', 8, 12, 12, 16, 2],
    ]);
    expect(withoutFilters.find((family) => family.id === 'roller-chain-sprocket-measured')?.rows.map((row) => row.key))
      .toEqual(['specified-single-row']);
    for (const id of ['fixed-flanged-coupling-measured', 'flexible-flanged-coupling-measured']) {
      expect(withoutFilters.find((family) => family.id === id)?.rows.map((row) => row.key)).toEqual(['first', 'second']);
    }
    expect(withoutFilters.find((family) => family.id === 'v-ribbed-pulley-measured')?.rows.map((row) => row.key)).toEqual(['measured-rim']);
    for (const id of ['shaft-holder-specified', 'ball-screw-specified',
      'extension-coil-spring-measured-open', 'torsion-coil-spring-measured-arms']) {
      expect(withoutFilters.find((family) => family.id === id)?.rows.map((row) => row.key)).toEqual(['specified']);
    }
  });
});
