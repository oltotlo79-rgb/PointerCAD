/**
 * 規格部品の選ぶ窓の検索(K-07a)の並びと照合と、選び直した後の窓の値。並びは製品の表(今の 8 分類・鋼材・登録口の族)から作る。
 * 寸法の語で種類をまたいで探す事(P-02。P-03 の今の分類の行の欄と、空白で区切った値を含む)は末尾の describe。
 */
import { ALL_STEEL_PRODUCTS, type FastenerDimensionSeries, PRODUCT_CATALOG_REGISTRY, type ThreadRepresentation } from '@pointercad/model';
import { beforeAll, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import { familyPickerCategory, listedRows } from './catalogFamilyChoices.js';
import {
  defaultLengthSource, pickerJumpState, pickerPreferenceKey, pickerSearchEntries, recentPartLabel, recentPartOf, searchPickerEntries,
  STANDARD_PART_CATEGORY_LABELS, standardPlacedTarget,
} from './catalogSearch.js';
import { standardPartDimensions } from './standardPartDimensions.js';
import {
  STANDARD_PART_CATEGORIES, standardPartChoices, standardPartUsesDimensionSeries, structuralPartChoices, type StandardPartCategory,
} from './standardPartPicker.js';

const search = (query: string, limit?: number) => searchPickerEntries(pickerSearchEntries(), query, limit);
const m10Bolt = (series: 'annexJA' | 'main') => standardPartChoices('hexBolt', series).find((choice) => choice.size === 'M10');

describe('検索の並びと照合', () => {
  it('今の 8 分類の名前の鍵を全部持つ', () => {
    expect(Object.keys(STANDARD_PART_CATEGORY_LABELS).sort()).toEqual([...STANDARD_PART_CATEGORIES].sort());
  });

  it('言葉を全部含む行だけを返し、言葉と同じ呼びの行を先に、あとは並びの順(六角ボルトの附属書JA の M10 が 1 件目)', () => {
    const found = search('六角ボルト M10');
    const annex = m10Bolt('annexJA'), main = m10Bolt('main');
    expect(annex).toBeDefined();
    expect(found.entries[0]?.target).toEqual({ kind: 'standard', category: 'hexBolt', choiceKey: annex?.key, dimensionSeries: 'annexJA', lengthSource: null });
    expect(found.entries[1]?.target).toEqual({ kind: 'standard', category: 'hexBolt', choiceKey: main?.key, dimensionSeries: 'main', lengthSource: null });
    expect(found.entries[0]?.label).toBe(`${t('assembly.standardPart.hexBolt')} M10`);
    expect(found.entries[0]?.detail).toBe(t('assembly.standardPart.dimensionSeries.annexJA'));
    for (const candidate of found.entries) {
      expect(candidate.text).toContain('六角ボルト');
      expect(candidate.text).toContain('m10');
    }
    expect(found.entries.every((candidate) => !candidate.text.includes('六角穴付きボルト'))).toBe(true);
  });

  it('全角と半角・大文字と小文字・続く空白・「×」と「x」を揃えて比べる', () => {
    expect(search('Ｍ１０　　六角ボルト').entries[0]?.target).toEqual(search('六角ボルト m10').entries[0]?.target);
    const flat = ALL_STEEL_PRODUCTS.find((row) => row.key === 'SS400:flatBar:FB 100×28');
    expect(flat).toBeDefined();
    const found = search('fb 100x28 ss400');
    expect(found.entries.map((candidate) => candidate.target)).toContainEqual(
      { kind: 'steel', material: 'SS400', shape: 'flatBar', choiceKey: 'steel:SS400:flatBar:FB 100×28', lengthSource: null });
  });

  it('鋼種を持たない今までの形鋼の行は、鋼種未指定として選び直す', () => {
    const legacy = structuralPartChoices('unspecified')[0];
    const found = search(`鋼種未指定 ${legacy.size}`);
    expect(found.entries.map((candidate) => candidate.target)).toContainEqual(
      { kind: 'steel', material: 'unspecified', shape: null, choiceKey: legacy.key, lengthSource: null });
  });

  it('言葉が無い・空白だけの時は空。上限を超えた分は数だけ返す', () => {
    expect(search('')).toEqual({ entries: [], more: 0 });
    expect(search('   ')).toEqual({ entries: [], more: 0 });
    const all = search('M', 100000);
    expect(all.more).toBe(0);
    const limited = search('M', 5);
    expect(limited.entries).toEqual(all.entries.slice(0, 5));
    expect(limited.more).toBe(all.entries.length - 5);
    expect(search('当てはまらない言葉 zzz')).toEqual({ entries: [], more: 0 });
  });

  it('族の行は族の表を読んだ後だけ並び、選ぶと族の分類・族・行へ選び直す', async () => {
    const before = pickerSearchEntries();
    expect(search('カムフォロア').entries).toEqual([]);
    await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
    expect(pickerSearchEntries()).not.toBe(before);
    expect(pickerSearchEntries()).toBe(pickerSearchEntries());
    const family = PRODUCT_CATALOG_REGISTRY.loaded('cam-follower-stud-metric');
    expect(family).toBeDefined();
    const found = search('カムフォロア');
    expect(found.entries.length).toBeGreaterThan(1);
    expect(found.entries[0]?.target).toEqual({ kind: 'family', group: 'mechanical',
      start: { familyId: 'cam-follower-stud-metric', material: '', itemKey: family?.rows[0]?.key, values: {} } });
    expect(found.entries[0]?.label.startsWith(t('catalog.mechanical.kind.camFollower'))).toBe(true);
  });

  it('選ぶ窓に出さない行(listed: false)は検索の行と呼びの欄の行に無く、代わりに出す行は同じ族の出す行で同じ呼び。前の呼びは今の呼びと違う', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
    const keys = new Set(pickerSearchEntries().map((candidate) => candidate.key));
    let unlisted = 0;
    for (const familyEntry of PRODUCT_CATALOG_REGISTRY.entries) {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(familyEntry.id);
      if (family === undefined) throw new Error(`族 ${familyEntry.id} を読めない`);
      const searchable = familyPickerCategory(family.group) !== null;
      for (const row of family.rows) {
        const listed = row.listed !== false;
        expect([keys.has(`${family.id}|${row.key}`), listedRows(family).includes(row)], `${family.id}|${row.key}`).toEqual([searchable && listed, listed]);
        if (row.listedAs !== undefined) {
          const shown = family.rows.find((candidate) => candidate.key === row.listedAs);
          expect([row.listed, shown?.listed, shown?.size], row.key).toEqual([false, undefined, row.size]);
        }
        expect(row.formerSizes ?? [], row.key).not.toContain(row.size);
        if (!listed) unlisted += 1;
      }
    }
    expect(unlisted).toBeGreaterThan(0);
  });
});

it('distinguishes steel conditions for the same nominal pipe size in search', () => {
  const targets = search('SGP 15A').entries.filter(({ target }) => target.kind === 'steel'
    && target.choiceKey.startsWith('steel:SGP:steelPipe:15A'));
  expect(targets).toHaveLength(2);
  expect(targets[0]?.detail).toContain(t('assembly.steel.blackPipe'));
  expect(targets[1]?.detail).toContain(t('assembly.steel.whitePipe'));
});

it('鋼材の断面はよく使う呼び方でも見つかり、選ぶとその鋼種と断面へ移る(X-01: 角パイプ・ガス管・ステンレス管)', () => {
  const steelTargets = (query: string) => search(query, 100000).entries.flatMap(({ target }) => target.kind === 'steel' ? [target] : []);
  for (const query of ['角鋼管', '角パイプ', '角形鋼管', 'STKR']) {
    const found = steelTargets(query);
    expect(found, query).toHaveLength(structuralPartChoices('STKR400', 'rectTube').length);
    expect(found.every((target) => target.material === 'STKR400' && target.shape === 'rectTube'), query).toBe(true);
  }
  for (const query of ['ガス管', 'SGP', '配管用鋼管', '配管用炭素鋼鋼管', '黒管']) {
    const found = steelTargets(query);
    expect(found, query).toHaveLength(48);
    expect(found.every((target) => target.material === 'SGP' && target.shape === 'steelPipe'), query).toBe(true);
  }
  expect(steelTargets('ステンレス管').every((target) => target.material === 'SUS304TP')).toBe(true);
  expect(new Set(steelTargets('パイプ').map((target) => target.material))).toEqual(new Set(['SGP', 'STK400', 'SUS304TP', 'STKR400']));
  const gasPipes = steelTargets('ガス管 25A');
  expect(gasPipes.every((target) => target.material === 'SGP' && target.shape === 'steelPipe')).toBe(true);
  expect(gasPipes[0]?.choiceKey).toBe('steel:SGP:steelPipe:25A');
  const gas = search('ガス管 25A', 100000).entries.filter(({ target }) => target.kind === 'steel'
    && target.choiceKey.startsWith('steel:SGP:steelPipe:25A'));
  expect(gas.map(({ target }) => target.kind === 'steel' ? target.choiceKey : ''))
    .toEqual(['steel:SGP:steelPipe:25A', 'steel:SGP:steelPipe:25A:whitePipe-zincCoated']);
  expect(gas[0]?.label).toBe('配管用炭素鋼鋼管（ガス管） 25A');
  expect(steelTargets('フラットバー 100x28 ss400').map((target) => target.choiceKey)).toContain('steel:SS400:flatBar:FB 100×28');
});

describe('選び直した後の窓の値', () => {
  const current: Parameters<typeof pickerJumpState>[1] = { category: 'hexNut', choiceKey: 'hexNut:x', lengthSource: '45', dimensionSeries: 'annexJA' };

  it('分類が替わる時だけ長さの欄を初めの値に戻し、寸法系は行の物にする', () => {
    expect(pickerJumpState({ kind: 'standard', category: 'hexBolt', choiceKey: 'hexBolt:y', dimensionSeries: 'main', lengthSource: null }, current))
      .toEqual({ category: 'hexBolt', choiceKey: 'hexBolt:y', lengthSource: '30', dimensionSeries: 'main', steel: null, family: null });
    expect(pickerJumpState({ kind: 'standard', category: 'hexNut', choiceKey: 'hexNut:z', dimensionSeries: null, lengthSource: null }, current))
      .toEqual({ ...current, choiceKey: 'hexNut:z', steel: null, family: null });
  });

  it('鋼材は形鋼の分類・長さ 1000 と材質・断面、族は族の分類と族の窓の初めの値(呼びの鍵は今のまま)', () => {
    expect(pickerJumpState({ kind: 'steel', material: 'SS400', shape: 'flatBar', choiceKey: 'steel:k', lengthSource: null }, current)).toEqual({
      category: 'structuralSection', choiceKey: 'steel:k', lengthSource: '1000', dimensionSeries: 'annexJA',
      steel: { material: 'SS400', shape: 'flatBar' }, family: null });
    const start = { familyId: 'f', material: '', itemKey: 'r', values: { length: '500' } };
    expect(pickerJumpState({ kind: 'family', group: 'mechanical', start }, current))
      .toEqual({ ...current, category: 'mechanical', lengthSource: '30', steel: null, family: start });
    expect(defaultLengthSource('structuralSection')).toBe('1000');
    expect(defaultLengthSource('aluminumFrame')).toBe('30');
  });

  it('最近使った物の長さの欄の値は、分類が替わってもその値を戻す(K-07b)', () => {
    expect(pickerJumpState({ kind: 'steel', material: 'SS400', shape: 'flatBar', choiceKey: 'steel:k', lengthSource: '2400' }, current).lengthSource)
      .toBe('2400');
    expect(pickerJumpState({ kind: 'standard', category: 'hexNut', choiceKey: 'hexNut:z', dimensionSeries: null, lengthSource: '12' }, current)
      .lengthSource).toBe('12');
  });
});

describe('最近使った物の 1 件(K-07b)', () => {
  it('置けた物の選び直す先を、窓の値から作る(寸法系は寸法系を選べる分類だけ、鋼種未指定の行は断面を持たない)', () => {
    const steel: Parameters<typeof standardPlacedTarget>[3] = { material: 'SS400', shape: 'flatBar' };
    expect(standardPlacedTarget('hexBolt', 'hexBolt:k', 'main', steel, '30'))
      .toEqual({ kind: 'standard', category: 'hexBolt', choiceKey: 'hexBolt:k', dimensionSeries: 'main', lengthSource: '30' });
    expect(pickerPreferenceKey('plainWasher:JIS-B-1256:2008:M8|')).toBe('plain-washer-normal|8');
    expect(pickerPreferenceKey('plainWasher:JIS-B-1256:2008:M999|')).toBe('plainWasher:JIS-B-1256:2008:M999|');
    expect(standardPlacedTarget('plainWasher', 'plainWasher:k', 'main', steel, '30'))
      .toEqual({ kind: 'standard', category: 'plainWasher', choiceKey: 'plainWasher:k', dimensionSeries: null, lengthSource: '30' });
    expect(standardPlacedTarget('structuralSection', 'steel:k', 'annexJA', steel, '1500'))
      .toEqual({ kind: 'steel', material: 'SS400', shape: 'flatBar', choiceKey: 'steel:k', lengthSource: '1500' });
    expect(standardPlacedTarget('structuralSection', 'equalAngle:k', 'annexJA', { material: 'unspecified', shape: 'flatBar' }, '1500'))
      .toEqual({ kind: 'steel', material: 'unspecified', shape: null, choiceKey: 'equalAngle:k', lengthSource: '1500' });
  });

  it('検索の行と同じ名前と添え書きを持ち、選び直す先は置いた時の値のまま。並びに無い物は null', () => {
    const annex = m10Bolt('annexJA');
    if (annex === undefined) throw new Error('M10 の六角ボルトの行がありません。');
    const target = standardPlacedTarget('hexBolt', annex.key, 'annexJA', { material: 'SS400', shape: null }, '45');
    expect(standardPlacedTarget('hexBolt', annex.key, 'annexJA', { material: 'SS400', shape: null }, '45', 'fine'))
      .toMatchObject({ kind: 'standard', choiceKey: annex.key, lengthSource: '45', threadSeries: 'fine' });
    const part = recentPartOf(target);
    const row = search('六角ボルト M10').entries[0];
    expect(part).toEqual({ key: row?.key, label: row?.label, detail: row?.detail, target });
    expect(recentPartOf({ kind: 'standard', category: 'hexBolt', choiceKey: 'hexBolt:無い行', dimensionSeries: 'annexJA', lengthSource: null })).toBeNull();
    expect(recentPartOf({ kind: 'family', group: 'mechanical', start: { familyId: '無い族', material: '', itemKey: 'x', values: {} } })).toBeNull();
  });
});

describe('置く時の形の表し方と族の行の名前(X-15h)', () => {
  it('検索の行と最近使った物の名前は、設定が実際の形なら「ねじの山」を出さず、省いた形なら出す。窓で選んだ表し方の欄はその値を使う', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(['t-slot-adjuster']);
    const family = PRODUCT_CATALOG_REGISTRY.loaded('t-slot-adjuster');
    const row = family === undefined ? undefined
      : listedRows(family).find(({ simplified = [] }) => simplified.includes('ねじの山') && simplified.length >= 2);
    const registered = PRODUCT_CATALOG_REGISTRY.entries.find(({ id }) => id === 't-slot-adjuster');
    const group = registered === undefined ? null : familyPickerCategory(registered.group);
    if (family === undefined || row === undefined || group === null) throw new Error('ねじの山とほかの簡略を持つアジャスターの行が無い');
    const key = `${family.id}|${row.key}`;
    const label = (setting: ThreadRepresentation): string =>
      pickerSearchEntries(PRODUCT_CATALOG_REGISTRY, setting).find((candidate) => candidate.key === key)?.label ?? '';
    expect(label('simplified')).toContain('ねじの山');
    expect(label('modeled')).not.toContain('ねじの山');
    expect(label('modeled')).toContain(`（簡略: ${(row.simplified ?? []).filter((part) => part !== 'ねじの山').join('・')}）`);
    // 渡さない呼び手は今までの省いた形の並び(設定ごとに覚える)。
    expect(pickerSearchEntries()).toBe(pickerSearchEntries(PRODUCT_CATALOG_REGISTRY, 'simplified'));
    const start = { familyId: family.id, material: '', itemKey: row.key, values: {} };
    const part = recentPartOf({ kind: 'family', group, start });
    if (part === null) throw new Error('アジャスターの行が最近使った物にならない');
    expect(part.label).toBe(label('simplified'));
    expect([recentPartLabel(part, 'modeled'), recentPartLabel(part, 'simplified')]).toEqual([label('modeled'), label('simplified')]);
    const chosen = { ...part, target: { kind: 'family' as const, group, start: { ...start, values: { representation: 'simplified' } } } };
    expect(recentPartLabel(chosen, 'modeled')).toBe(label('simplified'));
  });
});

describe('寸法の語で種類をまたいで探す(P-02)', () => {
  const INNER = 'catalog.dimension.innerDiameter';
  const SECTION = 'catalog.dimension.crossSection';
  const NOMINAL = 'catalog.dimension.nominalDiameter';
  const ANGULAR = 'angular-contact-ball-bearing';
  const O_RING_P = 'o-ring-p';
  const SOCKET_HEAD = 'socket-head-cap-screw';
  const inner = t(INNER);

  beforeAll(async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id));
  });

  /**
   * 検索を通さない照らし: その名前の欄を持つ行で、値が min〜max(null はその側を限らない)の行の鍵を、検索の並びの順に数える。
   * 今の分類の行(standardPartDimensions.ts の欄。分類・寸法系・行の順)を先に、続けて選ぶ窓に出す分類の族の行(登録の順・族の行の順)
   * (宣言が増えても、この照らしが同じ数え方で追う)。
   */
  function declaredRowKeys(labelKey: string, min: number | null, max: number | null): string[] {
    const within = (value: number | undefined): boolean =>
      value !== undefined && Number.isFinite(value) && (min === null || value >= min) && (max === null || value <= max);
    const seriesOf = (category: StandardPartCategory): readonly (FastenerDimensionSeries | undefined)[] =>
      standardPartUsesDimensionSeries(category) ? ['annexJA', 'main'] : [undefined];
    const standard = STANDARD_PART_CATEGORIES.filter((category) => category !== 'structuralSection' && category !== 'plainWasher').flatMap((category) =>
      seriesOf(category).flatMap((series) => standardPartChoices(category, series).flatMap((choice) => {
        const dimensions = standardPartDimensions(choice.key);
        const field = dimensions?.fields.find((candidate) => candidate.labelKey === labelKey);
        return field !== undefined && within(dimensions?.values[field.key]) ? [`${choice.key}|${series ?? ''}`] : [];
      })));
    const families = PRODUCT_CATALOG_REGISTRY.entries.flatMap((familyEntry) => {
      const family = PRODUCT_CATALOG_REGISTRY.loaded(familyEntry.id);
      const field = family?.filterFields?.find((candidate) => candidate.labelKey === labelKey);
      if (family === undefined || field === undefined || familyPickerCategory(family.group) === null) return [];
      return listedRows(family).filter((row) => within(row.dims[field.key])).map((row) => `${family.id}|${row.key}`);
    });
    return [...standard, ...families];
  }
  const keysOf = (query: string, family?: string): string[] => search(query, 100000).entries.map((candidate) => candidate.key)
    .filter((key) => family === undefined || key.startsWith(`${family}|`));
  const rowKeys = (family: string, rows: readonly string[]): string[] => rows.map((row) => `${family}|${row}`);

  it('「内径 20」は内径の欄を持つ行(今の分類と族)を全部、検索の並びの順に返す。アンギュラ玉軸受は 7004・7204・7304 の各 3 行、今の分類は深溝玉軸受の 3 行', () => {
    expect(keysOf(`${inner} 20`)).toEqual(declaredRowKeys(INNER, 20, 20));
    // angularContactBallBearing.ts:29・36・43 の内径 20 の 3 つの呼び × :52 の接触角の記号 3 つ。
    expect(keysOf(`${inner} 20`, ANGULAR))
      .toEqual(rowKeys(ANGULAR, ['7004', '7004B', '7004C', '7204', '7204B', '7204C', '7304', '7304B', '7304C']));
    // 今の分類の行で内径 20 は深溝玉軸受の 6004・6204・6304 だけ(bearings.ts:8・13・18)。
    expect(search(`${inner} 20`, 100000).entries.filter((candidate) => candidate.target.kind !== 'family').map((candidate) => candidate.key))
      .toEqual(['6004', '6204', '6304'].map((size) => `deepGrooveBallBearing:JIS-B-1521:2012:${size}|`));
    // 値の後の mm は空白で区切ってもよい。
    expect(keysOf(`${inner} 20 mm`)).toEqual(keysOf(`${inner} 20`));
  });

  it('範囲「内径 19〜21」は種類をまたぐ(アンギュラ玉軸受と O リング P の P20・P21)。続けて書く・空白で区切る・全角・mm を付けても同じ結果', () => {
    const found = keysOf(`${inner} 19〜21`);
    expect(found).toEqual(declaredRowKeys(INNER, 19, 21));
    // oRing.ts:29 の P20(内径 19.8)・P21(内径 20.8)。
    expect(keysOf(`${inner} 19〜21`, O_RING_P)).toEqual(rowKeys(O_RING_P, ['P20', 'P21']));
    expect(new Set(found.map((key) => key.split('|')[0])).size).toBeGreaterThanOrEqual(2);
    for (const query of [`${inner}19~21`, `${inner} 19～21`, `${inner} １９〜２１`, `${inner} 19mm〜21mm`,
      `${inner} 19 \u301c 21`, `${inner} 19 mm \u301c 21 mm`, `${inner}19 \u301c21`]) expect(keysOf(query), query).toEqual(found);
  });

  it('片側だけの範囲: 「内径 100〜」は 100 以上、「内径 〜10」は 10 以下', () => {
    expect(keysOf(`${inner} 100〜`)).toEqual(declaredRowKeys(INNER, 100, null));
    // angularContactBallBearing.ts:34・41・48 の内径 100 の呼び × 記号 3 つ。
    expect(keysOf(`${inner} 100〜`, ANGULAR))
      .toEqual(rowKeys(ANGULAR, ['7020', '7020B', '7020C', '7220', '7220B', '7220C', '7320', '7320B', '7320C']));
    expect(keysOf(`${inner} 〜10`)).toEqual(declaredRowKeys(INNER, null, 10));
    // :28・35・42 の内径 10 の呼び。7300 は記号つきの行が無い(:60)。
    expect(keysOf(`${inner} 〜10`, ANGULAR)).toEqual(rowKeys(ANGULAR, ['7000', '7000B', '7000C', '7200', '7200B', '7200C', '7300']));
  });

  it('一致の欄(呼び径・ピッチ)は値 1 つで同じ値の行、範囲は両端を含む。窓の欄に値を入れるのは値 1 つの語だけ', () => {
    const nominal = search(`${t(NOMINAL)} 8`, 100000).entries;
    expect(nominal.map((candidate) => candidate.key)).toEqual(declaredRowKeys(NOMINAL, 8, 8));
    // 今の分類の呼び径 8 は、六角ボルト(附属書 JA・本体)・六角ナット(附属書 JA・本体)・平座金・ばね座金・六角穴付きボルト・なべ小ねじの M8
    // (fasteners.ts:28・17・53・45・66・80・94・108。検索の並びは分類・寸法系の順)。
    expect(nominal.filter((candidate) => candidate.target.kind === 'standard').map((candidate) => candidate.key)).toEqual([
      'hexBolt:JIS-B-1180:2014:M8:P1.25:annexJA|annexJA', 'hexBolt:JIS-B-1180:2014:M8:P1.25:main|main',
      'hexNut:JIS-B-1181:2014:M8:P1.25:annexJA|annexJA', 'hexNut:JIS-B-1181:2014:M8:P1.25:main|main',
      'springWasher:JIS-B-1251:2018:M8|', 'socketHeadCapScrew:JIS-B-1176:2014:M8:P1.25|',
      'panHeadScrew:JIS-B-1111:2017:M8|',
    ]);
    expect(nominal.filter(({ key }) => key.includes('plain-washer-normal') || key.startsWith('plainWasher:'))
      .map(({ key }) => key)).toEqual(['plain-washer-normal|8']);
    // socketHeadCapScrew.ts:31 の M8 だけが呼び径 8。
    expect(keysOf(`${t(NOMINAL)} 8`, SOCKET_HEAD)).toEqual(rowKeys(SOCKET_HEAD, ['M8']));
    const m8 = nominal.find((candidate) => candidate.key === `${SOCKET_HEAD}|M8`)?.target;
    expect(m8?.kind === 'family' ? m8.start.dimensionDrafts : null).toEqual({ nominalDiameter: { min: '8', max: '8' } });
    // :32 の M14・M16 がピッチ 2。:31 の M10(1.5)・M12(1.75)を足すとピッチ 1.5〜2。
    const pitch = t('catalog.dimension.pitch');
    expect(keysOf(`${pitch} 2`, SOCKET_HEAD)).toEqual(rowKeys(SOCKET_HEAD, ['M14', 'M16']));
    const ranged = search(`${pitch} 1.5〜2`, 100000).entries.filter((candidate) => candidate.key.startsWith(`${SOCKET_HEAD}|`));
    expect(ranged.map((candidate) => candidate.key)).toEqual(rowKeys(SOCKET_HEAD, ['M10', 'M12', 'M14', 'M16']));
    expect(ranged.every((candidate) => candidate.target.kind === 'family' && !('dimensionDrafts' in candidate.target.start))).toBe(true);
  });

  it('断面の太さは「線径」「太さ」とも書ける(同じ欄の語)。O リング P の太さ 3.5 は 28 行', () => {
    const found = keysOf(`${t(SECTION)} 3.5`);
    expect(found).toEqual(declaredRowKeys(SECTION, 3.5, 3.5));
    expect(keysOf(`${t('catalog.filter.alias.wireDiameter')} 3.5`)).toEqual(found);
    expect(keysOf(`${t('catalog.filter.alias.section')} 3.5`)).toEqual(found);
    // oRing.ts:30-33 の太さ 3.5 の 28 行。
    expect(keysOf(`${t(SECTION)} 3.5`, O_RING_P)).toHaveLength(28);
  });

  it('言葉と寸法の語を並べると両方を満たす行で、選び直す先は寸法の欄の初めの値を持つ(「アンギュラ 内径 20 外径 47」は 7204 の 3 行)', () => {
    const found = search(`アンギュラ ${inner} 20 ${t('catalog.dimension.outerDiameter')} 47`);
    // angularContactBallBearing.ts:36 の 7204(内径 20・外径 47)× 記号 3 つ。
    expect(found.entries.map((candidate) => candidate.key)).toEqual(rowKeys(ANGULAR, ['7204', '7204B', '7204C']));
    expect(found.more).toBe(0);
    expect(found.entries[0]?.target).toEqual({ kind: 'family', group: 'mechanical', start: { familyId: ANGULAR, material: '', itemKey: '7204',
      values: {}, dimensionDrafts: { boreDiameter: { min: '20', max: '20' }, outsideDiameter: { min: '47', max: '47' } } } });
  });

  it('30 件の上限は寸法の語でも同じ(上から 30 件と、出しきれなかった数)。限りが重ならない語は 0 件', () => {
    const all = declaredRowKeys(INNER, 10, 100);
    const found = search(`${inner} 10〜100`);
    expect(found.entries.map((candidate) => candidate.key)).toEqual(all.slice(0, 30));
    // アンギュラ玉軸受だけで内径 10〜100 の 183 行(angularContactBallBearing.ts:9・27-49)。
    expect(found.more).toBe(all.length - 30);
    expect(found.more).toBeGreaterThan(0);
    expect(search(`${inner} 30〜20`)).toEqual({ entries: [], more: 0 });
  });

  it('名前だけの語・名前でない語(「内径」「M8」)は今までどおり文字で照らし、M8 は分類と族をまたぐ', () => {
    expect(keysOf(inner)).toEqual(pickerSearchEntries().filter((candidate) => candidate.text.includes(inner)).map((candidate) => candidate.key));
    const m8 = search('M8', 100000).entries;
    expect(m8.some((candidate) => candidate.target.kind === 'standard')).toBe(true);
    expect(new Set(m8.flatMap(({ target }) => target.kind === 'family' ? [target.start.familyId] : [])).size).toBeGreaterThanOrEqual(2);
  });
});
