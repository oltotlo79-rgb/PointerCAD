/**
 * ギヤ・スプロケット・歯付きプーリー・圧縮ばね・歯付きベルトの「形の表し方」の欄(X-15g)。2026-12-19 の利用者の指示「ボルト、ナット、
 * ギヤ、スプロケット、チェーンなども実際の形でデフォルトで描画できるようにすること」により、前から歯・溝・らせんを描いていたこれらの族は、
 * 欄の既定が実際の形(欄が無い時と同じ形)。欄は最後で、省いた形を選んだ時だけ保存に書く。省いた形は、歯車は歯先円の円柱、ラックは歯先から
 * 背面までの直方体、スプロケットとプーリーは歯先円(外径)の円柱から軸穴を除いた形、ばねは外径と内径の間の管、ベルトは歯を除いた帯。
 * 省いた形の体積は式で出す(ベルトの族は体積の式を持たないので null のまま)。形そのもの(OCCT)は driveElementRepresentationKernel.test.ts。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { K4B_CATALOG_FAMILIES } from '../registry/k4b.js';
import { P06_CATALOG_FAMILIES } from '../registry/p06.js';
import { P07_CATALOG_FAMILIES } from '../registry/p07.js';
import { createCatalogItemSource } from '../source.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

/** 登録の順番は P-06 の包み全体について照合する。下の検査の順は歯車の用途ごとの対。 */
const P06_REGISTRATION_ORDER = [
  'spur-gear-specified', 'helical-gear-specified', 'rack-gear-specified',
  'spur-gear-jis-normal', 'helical-gear-jis-normal', 'rack-gear-jis-normal',
] as const;
const [spur, helical, rack, spurJis, helicalJis, rackJis] = P06_REGISTRATION_ORDER;

/** 実形状を既定にする対象の順と、その族を登録する包み。ここで各族の用途と所有を保持する。 */
const REPRESENTATION_CASES = [
  { id: spur, pack: P06_CATALOG_FAMILIES },
  { id: spurJis, pack: P06_CATALOG_FAMILIES },
  { id: helical, pack: P06_CATALOG_FAMILIES },
  { id: helicalJis, pack: P06_CATALOG_FAMILIES },
  { id: rack, pack: P06_CATALOG_FAMILIES },
  { id: rackJis, pack: P06_CATALOG_FAMILIES },
  { id: 'roller-chain-sprocket-measured', pack: P07_CATALOG_FAMILIES },
  { id: 'timing-pulley-trapezoidal', pack: P07_CATALOG_FAMILIES },
  { id: 'timing-pulley-jis-h', pack: P07_CATALOG_FAMILIES },
  { id: 'compression-spring', pack: K4B_CATALOG_FAMILIES },
  { id: 'drive-timing-belt-trapezoidal', pack: P07_CATALOG_FAMILIES },
] as const;
const FAMILIES = REPRESENTATION_CASES.map(({ id }) => id);
type RepresentationFamilyId = typeof FAMILIES[number];
/** 測ったスプロケットの欄には初めの値が無いので、pulleySprocketOracle.test.ts の SPROCKET_INPUT と同じ値を入れる。 */
const SPROCKET = {
  teeth: '15', pitch: '6.35*2', tipDiameter: '66', rootDiameter: '50', seatRadius: '4', seatAngle: '110', tipChord: '2', faceWidth: '8',
  boreDiameter: '16',
} as const;
/**
 * 歯付きベルトの欄の初めの値は使わない値('1'。命令が掛けた輪から書く。driveFamilies.ts:38)で掛けられないので、20 歯と 40 歯の輪に
 * 90 歯で掛けた値(driveFamilies.test.ts:91 と同じ掛け方)を入れる。
 */
const BELT = { pulleyTeeth0: '20', pulleyTeeth1: '40', teeth: '90', width: '12' } as const;
const MODELED = { representation: 'modeled' } as const;
const SIMPLIFIED = { representation: 'simplified' } as const;

beforeAll(async () => {
  expect(P06_CATALOG_FAMILIES.map(({ id }) => id)).toEqual(P06_REGISTRATION_ORDER);
  expect(FAMILIES).toHaveLength(11);
  expect(new Set(FAMILIES).size).toBe(11);
  for (const { id, pack } of REPRESENTATION_CASES) {
    const registered = pack.filter((entry) => entry.id === id);
    expect(registered).toHaveLength(1);
    expect(PRODUCT_CATALOG_REGISTRY.entry(id)).toBe(registered[0]);
  }
  await PRODUCT_CATALOG_REGISTRY.ensure(FAMILIES);
});

function firstRowOf(familyId: string): { readonly family: CatalogFamily; readonly row: CatalogItemRow } {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${familyId}`);
  return { family, row };
}

/** 形の表し方のほかの欄の初めの値(行ごとの初めの値を先に使う)。 */
function valuesOf(family: CatalogFamily, row: CatalogItemRow): Readonly<Record<string, string>> {
  const defaults = Object.fromEntries(family.options.filter((spec) => spec.key !== 'representation')
    .map((spec) => [spec.key, spec.rowDefault?.(row) ?? spec.defaultValue]));
  if (family.id === 'roller-chain-sprocket-measured') return { ...defaults, ...SPROCKET };
  return family.id === 'drive-timing-belt-trapezoidal' ? { ...defaults, ...BELT } : defaults;
}

const dim = (row: CatalogItemRow, key: string): number => row.dims[key] ?? Number.NaN;
const disc = (radius: number, height: number): number => Math.PI * radius ** 2 * height;
const ring = (outsideDiameter: number, boreDiameter: number, height: number): number =>
  Math.PI * ((outsideDiameter / 2) ** 2 - (boreDiameter / 2) ** 2) * height;

/** 省いた形の体積の式(族の欄の初めの値と、行の寸法から)。ベルトは null(族が体積の式を持たない)。 */
function envelopeVolume(familyId: RepresentationFamilyId, row: CatalogItemRow, values: Readonly<Record<string, string>>): number | null {
  const value = (key: string): number => Number(values[key]);
  const helixCosine = Math.cos(value('helixAngle') * Math.PI / 180);
  const rackLength = (module: number): number => Math.PI * module * value('teeth');
  switch (familyId) {
    case 'spur-gear-specified':
    case 'helical-gear-specified':
      return disc(value('module') * value('teeth') / 2 + value('addendum'), value('width'));
    case 'spur-gear-jis-normal':
      return disc(dim(row, 'normalModule') * value('teeth') / 2 + dim(row, 'addendum'), value('width'));
    case 'helical-gear-jis-normal':
      return disc(dim(row, 'normalModule') / helixCosine * value('teeth') / 2 + dim(row, 'addendum'), value('width'));
    case 'rack-gear-specified':
      return rackLength(value('module')) * (value('addendum') + value('dedendum') + value('back')) * value('width');
    case 'rack-gear-jis-normal':
      return rackLength(dim(row, 'normalModule')) * (dim(row, 'addendum') + dim(row, 'dedendum') + value('back')) * value('width');
    case 'roller-chain-sprocket-measured':
      return ring(value('tipDiameter'), value('boreDiameter'), value('faceWidth'));
    case 'timing-pulley-trapezoidal':
      return ring(dim(row, 'outsideDiameter'), value('bore'), dim(row, 'faceWidthMin'));
    case 'timing-pulley-jis-h':
      return ring(dim(row, 'outsideDiameter'), value('bore'), value('faceWidth'));
    case 'compression-spring':
      // 外径 D + d と内径 D − d の間の管で、高さは自由長(らせんの長さ L0 − d に線径 d を足す)。
      return Math.PI * value('meanDiameter') * value('wireDiameter') * value('freeLength');
    case 'drive-timing-belt-trapezoidal':
      return null;
  }
}

describe('ギヤ・スプロケット・歯付きプーリー・ばね・歯付きベルトの形の表し方の欄(X-15g)', () => {
  it.each(FAMILIES)('%s: 欄は最後で既定は実際の形、欄なしは実際の形と同じ形、省いた形は別の形', (familyId) => {
    const { family, row } = firstRowOf(familyId);
    expect(family.options.at(-1)).toMatchObject({ key: 'representation', kind: 'choice', defaultValue: 'modeled' });
    const values = valuesOf(family, row);
    const absent = family.build(row, values);
    expect(absent).not.toBeNull();
    expect(family.build(row, { ...values, ...MODELED })).toEqual(absent);
    const simplified = family.build(row, { ...values, ...SIMPLIFIED });
    expect(simplified).not.toBeNull();
    expect(simplified).not.toEqual(absent);
    expect(family.nominalVolume(row, { ...values, ...MODELED })).toBe(family.nominalVolume(row, values));
  });

  it.each(FAMILIES)('%s: 実際の形は欄を保存に書かず、省いた形だけを最後の鍵として書く', (familyId) => {
    const { family, row } = firstRowOf(familyId);
    const values = valuesOf(family, row);
    const absent = createCatalogItemSource(family, row, values);
    expect(absent.options).not.toHaveProperty('representation');
    expect(createCatalogItemSource(family, row, { ...values, ...MODELED })).toEqual(absent);
    const simplified = createCatalogItemSource(family, row, { ...values, ...SIMPLIFIED });
    expect(simplified.options).toEqual({ ...absent.options, ...SIMPLIFIED });
    expect(Object.keys(simplified.options).at(-1)).toBe('representation');
  });

  it.each(FAMILIES)('%s: 省いた形の体積は式のとおりで、実際の形の体積の式が在る族はそれより大きい', (familyId) => {
    const { family, row } = firstRowOf(familyId);
    const values = valuesOf(family, row);
    const expected = envelopeVolume(familyId, row, values);
    const simplified = family.nominalVolume(row, { ...values, ...SIMPLIFIED });
    if (expected === null) {
      expect(simplified).toBeNull();
      return;
    }
    expect(simplified).toBeCloseTo(expected, 6);
    const modeled = family.nominalVolume(row, values);
    if (modeled !== null) expect(simplified).toBeGreaterThan(modeled);
  });

  it('円弧歯形の歯付きベルトも、欄は最後で既定は実際の形、省いた形だけを保存に書く', async () => {
    const id = 'drive-timing-belt-jis-h';
    await PRODUCT_CATALOG_REGISTRY.ensure([id]);
    const { family, row } = firstRowOf(id);
    expect(family.options.at(-1)).toMatchObject({ key: 'representation', kind: 'choice', defaultValue: 'modeled' });
    const values = valuesOf(family, row);
    const absent = family.build(row, values);
    expect(absent).not.toBeNull();
    expect(family.build(row, { ...values, ...MODELED })).toEqual(absent);
    const simplified = family.build(row, { ...values, ...SIMPLIFIED });
    expect(simplified).not.toBeNull();
    expect(simplified).not.toEqual(absent);
    const saved = createCatalogItemSource(family, row, values).options;
    expect(saved).not.toHaveProperty('representation');
    expect(createCatalogItemSource(family, row, { ...values, ...SIMPLIFIED }).options).toEqual({ ...saved, ...SIMPLIFIED });
    expect(family.nominalVolume(row, { ...values, ...SIMPLIFIED })).toBeNull();
  });
});
