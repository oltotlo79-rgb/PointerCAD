// 規格資料の出典は規格番号と一般名で照合する。
/**
 * P-07 歯付きプーリー(台形歯形)の族の行と、照らす側の読み(timingPulleyOracle.fixture.json)の突合せ。
 * fixture は、互いに独立な 2 人の読み手(読み手 2: 溝・ピッチ・フランジの高さ・幅の呼び・面の幅・表 5、読み手 3: 面の幅・表 5)が規格の表の頁の
 * 画像から読んだ値を、印刷の桁と不確かの印のまま持つ。製品の行は、読み手 2 の値と溝・ピッチ・フランジの欄で、2 人の面の幅と、
 * 表 5(プーリーの径)の歯数・ピッチ円の径・外径は 2 人が印なしで一致した行だけと一致する事を確かめる。表 5 の括弧つきの歯数
 * (表の注で情報のための値)と、2 人のどちらかが不確か・2 人の読みが割れた行は入れない(入れない行の数が変わったら、ここで分かる)。
 * 資料の番号・URL・発行元は担当の資料の記録だけに置く(製品と検査には持たない)。
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { TIMING_PULLEY_FAMILY } from './timingPulley.js';

type Cells = readonly string[];
type Table = readonly Cells[];
interface Reader {
  readonly widths: Table;
  readonly teeth: Table;
  readonly diameters: Table;
}
interface Fixture {
  readonly profiles: Table;
  readonly uncertain: Table;
  readonly reader2: Reader;
  readonly reader3: Reader;
}

const isCells = (value: unknown): value is Cells => Array.isArray(value) && value.every((cell: unknown) => typeof cell === 'string');
const isTable = (value: unknown): value is Table => Array.isArray(value) && value.every(isCells);

function readerOf(value: unknown): Reader {
  if (typeof value !== 'object' || value === null || !('widths' in value) || !('teeth' in value) || !('diameters' in value)
    || !isTable(value.widths) || !isTable(value.teeth) || !isTable(value.diameters)) throw new Error('fixture の形が違う');
  return { widths: value.widths, teeth: value.teeth, diameters: value.diameters };
}

function readFixture(): Fixture {
  const value: unknown = JSON.parse(readFileSync(new URL('./timingPulleyOracle.fixture.json', import.meta.url), 'utf8'));
  if (typeof value !== 'object' || value === null || !('reader2' in value) || !('reader3' in value)) throw new Error('fixture の形が違う');
  const { reader2, reader3 } = value;
  if (typeof reader2 !== 'object' || reader2 === null || !('profiles' in reader2) || !('uncertain' in reader2)
    || !isTable(reader2.profiles) || !isTable(reader2.uncertain)) throw new Error('fixture の形が違う');
  return { profiles: reader2.profiles, uncertain: reader2.uncertain, reader2: readerOf(reader2), reader3: readerOf(reader3) };
}

const FIXTURE = readFixture();
const ROWS = TIMING_PULLEY_FAMILY.rows;
const PROFILE_NAMES = ['MXL', 'XL', 'L', 'H'] as const;
/** 歯形ごとの欄の鍵(fixture の profiles の 2 列目から)。 */
const PROFILE_KEYS = ['pitch', 'grooveFlankAngle', 'grooveBottomWidth', 'grooveDepth', 'grooveTipRadius', 'grooveBottomRadiusMax',
  'flangeHeightMin'] as const;

/** 2 人とも不確かの印の無い幅の呼び(読み手 2 の並び)。 */
const CERTAIN_WIDTHS = FIXTURE.reader2.widths.filter((read) => read[5] === '0'
  && FIXTURE.reader3.widths.some((other) => other[0] === read[0] && other[1] === read[1] && other[4] === '0'));

/** 読み手の表 5 の 1 行: [歯数, ピッチ円の径, 外径]・括弧つきか・どれかに不確かの印が在るか。 */
interface Table5Read {
  readonly cells: readonly number[];
  readonly bracket: boolean;
  readonly uncertain: boolean;
}

/** 読み手の表 5 の 1 行。歯数かピッチ円の径か外径の欄が欠けた時は undefined。 */
function table5(reader: Reader, profile: string, number: string): Table5Read | undefined {
  const teeth = reader.teeth.find((read) => read[0] === number);
  const diameter = reader.diameters.find((read) => read[0] === profile && read[1] === number);
  if (teeth === undefined || diameter === undefined || diameter[2] === '' || diameter[3] === '') return undefined;
  return { cells: [teeth[1], diameter[2], diameter[3]].map(Number), bracket: teeth[2] === '1',
    uncertain: [teeth[3], diameter[4], diameter[5]].some((flag) => flag !== '0') };
}

/** 表 5 の行の番号ごとの、2 人の読みの結果。 */
function agreed(profile: string, number: string): 'entered' | 'bracket' | 'excluded' | 'absent' {
  const [read2, read3] = [table5(FIXTURE.reader2, profile, number), table5(FIXTURE.reader3, profile, number)];
  if (read2 === undefined && read3 === undefined) return 'absent';
  if (read2 === undefined || read3 === undefined || read2.uncertain || read3.uncertain
    || JSON.stringify(read2.cells) !== JSON.stringify(read3.cells)) return 'excluded';
  return read2.bracket || read3.bracket ? 'bracket' : 'entered';
}

const NUMBERS = Array.from({ length: 30 }, (_, index) => String(index + 1));

describe('P-07 歯付きプーリー(台形歯形) 規格の読みとの突合せ', () => {
  it('製品の行の溝・ピッチ・フランジの高さの 7 欄は、読み手 2 の読みと全部同じで、読み手 2 のこの 7 欄に不確かの印は無い', () => {
    expect(FIXTURE.profiles.map(([profile]) => profile)).toEqual([...PROFILE_NAMES]);
    expect(FIXTURE.uncertain).toEqual([]);
    for (const row of ROWS) {
      const read = FIXTURE.profiles.find(([profile]) => profile === row.key.split('-')[0]);
      if (read === undefined) throw new Error(row.key);
      expect(PROFILE_KEYS.map((key) => row.dims[key]), row.key).toEqual(read.slice(1).map(Number));
    }
  });

  it('行になる幅の呼びは、2 人とも不確かの印の無い呼びだけで(XL 025 は入れない)、幅の呼びの値と面の幅は 2 人の読みと同じ', () => {
    const groups = [...new Set(ROWS.map((row) => row.key.split('-').slice(0, 2).join('-')))];
    expect(groups).toEqual(CERTAIN_WIDTHS.map(([profile, code]) => `${profile ?? ''}-${code ?? ''}`));
    expect(FIXTURE.reader2.widths.filter((read) => !CERTAIN_WIDTHS.includes(read)).map(([profile, code]) => `${profile ?? ''} ${code ?? ''}`))
      .toEqual(['XL 025']);
    for (const row of ROWS) {
      const group = row.key.split('-').slice(0, 2).join('-');
      const read2 = CERTAIN_WIDTHS.find(([profile, code]) => `${profile ?? ''}-${code ?? ''}` === group);
      const read3 = FIXTURE.reader3.widths.find(([profile, code]) => `${profile ?? ''}-${code ?? ''}` === group);
      if (read2 === undefined || read3 === undefined) throw new Error(row.key);
      expect([row.dims.nominalWidth, row.dims.faceWidthMin, row.dims.flangedWidthMin], row.key).toEqual(read2.slice(2, 5).map(Number));
      expect([row.dims.faceWidthMin, row.dims.flangedWidthMin], row.key).toEqual(read3.slice(2, 4).map(Number));
    }
  });

  it('行の歯数・ピッチ円の径・外径は、表 5 で 2 人が印なしで一致し括弧つきでない行だけで、値は 2 人の読みと同じ(幅の呼びごとに同じ歯数の並び)', () => {
    const expected = CERTAIN_WIDTHS.flatMap(([profile = '', code = '']) => NUMBERS.filter((number) => agreed(profile, number) === 'entered')
      .map((number) => {
        const read = table5(FIXTURE.reader2, profile, number);
        if (read === undefined) throw new Error(`${profile} ${number}`);
        return { key: `${profile}-${code}-${read.cells[0] ?? NaN}`, cells: read.cells };
      }));
    expect(ROWS.map((row) => row.key)).toEqual(expected.map(({ key }) => key));
    ROWS.forEach((row, index) => {
      expect([row.dims.teeth, row.dims.pitchDiameter, row.dims.outsideDiameter], row.key).toEqual(expected[index]?.cells);
    });
  });

  it('入れない表 5 の行: 括弧つきの歯数は 2 人とも同じ 6 行、2 人のどちらかが不確か・割れた行は 12(歯形と行の番号)', () => {
    const bracketed = (reader: Reader): readonly string[] => reader.teeth.filter((read) => read[2] === '1').map(([number = '']) => number);
    expect(bracketed(FIXTURE.reader2)).toEqual(['12', '14', '15', '17', '18', '20']);
    expect(bracketed(FIXTURE.reader3)).toEqual(bracketed(FIXTURE.reader2));
    const excluded = PROFILE_NAMES.flatMap((profile) => NUMBERS.filter((number) => agreed(profile, number) === 'excluded')
      .map((number) => `${profile} ${number}`));
    expect(excluded).toEqual(['MXL 1', 'MXL 5', 'MXL 22', 'XL 22', 'L 22', 'L 23', 'L 24', 'L 25', 'L 28', 'H 22', 'H 28', 'H 30']);
  });

  it('辻褄: どの行も 歯数 × ピッチ / π は表のピッチ円の径と印刷の 2 桁で合い、外径はピッチ円の径より小さい(値を作るのには使わない)', () => {
    for (const row of ROWS) {
      const { teeth = NaN, pitch = NaN, pitchDiameter = NaN, outsideDiameter = NaN } = row.dims;
      expect(teeth * pitch / Math.PI, row.key).toBeCloseTo(pitchDiameter, 2);
      expect(outsideDiameter, row.key).toBeLessThan(pitchDiameter);
    }
  });

  it('面の幅(フランジなしの最小) > フランジつきの最小 > 幅の呼びの値。溝の底の幅と深さは正', () => {
    for (const row of ROWS) {
      const { faceWidthMin = NaN, flangedWidthMin = NaN, nominalWidth = NaN, grooveBottomWidth = NaN, grooveDepth = NaN } = row.dims;
      expect(faceWidthMin, row.key).toBeGreaterThan(flangedWidthMin);
      expect(flangedWidthMin, row.key).toBeGreaterThan(nominalWidth);
      expect([grooveBottomWidth, grooveDepth].every((value) => value > 0), row.key).toBe(true);
    }
  });
});
