/**
 * 選ぶ画面の寸法の欄の宣言(族の `filterFields`。P-01・P-03)。登録の表の全部の族を読み、宣言を持つ族ごとに、欄が行の寸法で絞れる形かを
 * 確かめる(鍵が重ならない・選ぶ画面に出す行が全部その鍵の有限の値を持つ・値が 2 つ以上に散る)。族の一覧は手で持たず登録の表から回す。
 * 宣言の中身(鍵・比べ方・名前の鍵)は族の id ごとにそのまま照らす(族を足す時はここにも足す)。機械要素と配管の族は、出す行が 2 つ以上なら
 * 全部が宣言を持つ事を、分類の性質で確かめる(P-03。行が 1 つの寸法指定の族は絞れないので宣言しない)。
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

/** 宣言を持つ族の全部(族の id ごと)。機械要素 47・配管 9・アルミフレームの付属 2 の 58 族。 */
const EXPECTED = {
  // k4a・k4b(camFollower.ts・wrappedBush.ts・parallelPin.ts・hexNutExtended.ts)。
  'cam-follower-stud-metric': [range('outsideDiameter', 'outerDiameter'), exact('studDiameter', 'nominalDiameter'),
    range('ringWidth', 'width'), range('overallLength', 'length'), exact('threadPitch', 'pitch')],
  'wrapped-bush': [range('innerDiameter', 'innerDiameter'), range('outerDiameter', 'outerDiameter'), range('length', 'length')],
  'parallel-pin': PIN,
  'hex-nut-style1-extended': NUT,
  'hex-nut-style2': NUT,
  'hex-nut-thin': NUT,
  // k5 の軸受(rollerFollower.ts・angularContactBallBearing.ts・thrustBallBearing.ts・cylindricalRollerBearing.ts・needleRollerBearing.ts)。
  'roller-follower-yoke-metric': [range('boreDiameter', 'innerDiameter'), range('outsideDiameter', 'outerDiameter'),
    range('innerRingWidth', 'width')],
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
};

describe('寸法の欄の宣言', () => {
  it('宣言を持つ族の全部が、要素に合った比べ方(続いて並ぶ寸法は範囲、段の値・表の値は一致)で欄を宣言している', () => {
    const declared = Object.fromEntries(declaredFamilies().map((family) => [family.id,
      (family.filterFields ?? []).map((field) => [field.key, field.kind, field.labelKey, field.unit])]));
    expect(declared).toEqual(EXPECTED);
  });

  it('宣言を持つ族は、鍵が重ならず、選ぶ画面に出す行が全部その鍵の有限の値を持ち、値が 2 つ以上に散る', () => {
    const problems: string[] = [];
    const families = declaredFamilies();
    for (const family of families) {
      const fields = family.filterFields ?? [];
      const keys = fields.map((field) => field.key);
      if (fields.length === 0 || new Set(keys).size !== keys.length) problems.push(`${family.id}: 欄が無いか鍵が重なる`);
      const listed = family.rows.filter((row) => row.listed !== false);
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

  it('機械要素と配管の族は、出す行が 2 つ以上なら全部が欄を宣言し、行が 1 つの族は宣言しない(P-03)', () => {
    const groups = new Set<string>(['mechanical', 'piping']);
    const families = loadedFamilies().filter((family) => groups.has(family.group));
    const listedCount = (family: LoadedFamily): number => family.rows.filter((row) => row.listed !== false).length;
    expect(families.filter((family) => listedCount(family) >= 2 && family.filterFields === undefined).map((family) => family.id)).toEqual([]);
    expect(families.filter((family) => listedCount(family) < 2 && family.filterFields !== undefined).map((family) => family.id)).toEqual([]);
    // 宣言しないのは、行が 1 つの寸法指定の圧縮コイルばね(compressionSpring.ts:29)・オイルシール(oilSeal.ts:24)・
    // 軸用カラー(shaftCollar.ts:24)・リニアシャフト(linearShaft.ts:26)・段付き軸(keywaySteppedShaft.ts:60)・
    // 寸法指定の歯車 3 族(involuteGear.ts の ROW)と、出す行が無い(listed: false)命令だけの歯付きベルト(driveFamilies.ts:166)・
    // 従来の深溝玉軸受(legacyDeepGrooveBearing.ts:30)に、P-14 の寸法指定シャフトホルダーとボールねじを加えた 12 族。
    expect(families.filter((family) => family.filterFields !== undefined)).toHaveLength(56);
    const withoutFilters = families.filter((family) => family.filterFields === undefined);
    expect(withoutFilters).toHaveLength(12);
    for (const id of ['shaft-holder-specified', 'ball-screw-specified']) {
      expect(withoutFilters.find((family) => family.id === id)?.rows.map((row) => row.key)).toEqual(['specified']);
    }
  });
});
