/**
 * キャップと足の部品の製品の行(capFootBoxRows.ts。21 回目の読み 2 本で一致した値)が、照らす側の読み(capFootBoxOracle.fixture.json。20 回目の 2 本目の
 * 文字。部品の種類だけは一般の呼び)と 1 行ずつ合う事の検査(統括の決定 2026-11-18 14:4x の (3)・16:2x)。fixture の文字は、この検査が自分で読み解く:
 * 全体の記入の 3 つの数(横の数に幅、縦の数に高さ、残りが奥行)・材質の語・1 個の質量(kg は g に直す)。
 */
import { readFileSync } from 'node:fs';

import { beforeAll, describe, expect, it } from 'vitest';

import type { StackSegment } from '../profiles/stackedPart.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { buildCatalogItemPart, catalogItemRejection, createCatalogItemSource } from '../source.js';
import { CAP_FOOT_BOX_RECORDS } from './capFootBoxRows.js';
import { CAP_FOOT_BOX_FAMILY } from './panelPartCatalog.js';
import { PIPE_FRAME_FOOT_RECORDS } from './pipeFramePartRows.js';

type Cells = Readonly<Record<string, string>>;
interface FixtureRow { readonly key: string; readonly cells: Cells }

const isCells = (value: unknown): value is Cells => typeof value === 'object' && value !== null
  && Object.values(value).every((cell: unknown) => typeof cell === 'string');
const isRow = (value: unknown): value is FixtureRow => typeof value === 'object' && value !== null && 'key' in value && 'cells' in value
  && typeof value.key === 'string' && isCells(value.cells);

function readFixture(): readonly FixtureRow[] {
  const value: unknown = JSON.parse(readFileSync(new URL('./capFootBoxOracle.fixture.json', import.meta.url), 'utf8'));
  const rows: unknown = typeof value === 'object' && value !== null && 'rows' in value ? value.rows : undefined;
  if (!Array.isArray(rows) || !rows.every(isRow)) throw new Error('fixture の形が違う');
  return rows;
}

const FIXTURE = readFixture();

/** 「横:43.5(…)(上図)/縦:33(…)/奥行:33(…)」→ 向きごとの数(括弧の参考寸法・φ・「なし」は外す)。 */
function directions(text: string | undefined): ReadonlyMap<string, readonly number[]> {
  const found = new Map<string, readonly number[]>();
  for (const segment of (text ?? '').split('/')) {
    const [name, body] = segment.split(':');
    if (name === undefined || body === undefined) continue;
    found.set(name, body.split(';').flatMap((item) => {
      const match = /^([0-9]+(?:\.[0-9]+)?)\(/u.exec(item);
      return match?.[1] === undefined ? [] : [Number(match[1])];
    }));
  }
  return found;
}

const sorted = (values: readonly number[]): readonly number[] => [...values].sort((a, b) => a - b);
// 密度の表の金属の語に、密度の無い材料の語(樹脂・ゴム)を足す(この語を含む行は、部位ごとに材料の違う行と同じく密度を持たない)。
// 「スチール」は鋼として読む(46c 回目の床の止め具の記入。行の表の道具と同じ。統括 2026-11-22 07:05)。
// JIS の鋼の記号(SPHC・SPCC など。パイプのスタンドの記入「SPHC、ABS樹脂ほか」)も鋼として読む(アクセサリの照らす側の検査
// accessoryBoxOracle.test.ts と、行の表の道具の JIS_STEEL と同じ語)。
const MATERIAL_WORDS: readonly (readonly [string, string])[] = [['アルミ', 'aluminum'], ['ステンレス', 'stainless'], ['鉄', 'steel'], ['鋼', 'steel'],
  ['スチール', 'steel'], ['SPHC', 'steel'], ['SPCC', 'steel'], ['SS400', 'steel'], ['SECC', 'steel'], ['SAPH', 'steel'],
  ['樹脂', 'resin'], ['PA', 'resin'], ['PP', 'resin'], ['ナイロン', 'resin'], ['ABS', 'resin'], ['ゴム', 'rubber']];
const LABELS: Readonly<Record<string, string>> = { aluminum: 'アルミ', stainless: 'ステンレス', steel: '鋼', resin: '樹脂', rubber: 'ゴム' };

function materialsOf(text: string | undefined): readonly string[] {
  const value = text ?? '';
  const first = new Map<string, number>();
  for (const [word, material] of MATERIAL_WORDS) {
    const position = value.indexOf(word);
    if (position >= 0) first.set(material, Math.min(position, first.get(material) ?? position));
  }
  return [...first.entries()].sort((a, b) => a[1] - b[1]).map(([material]) => material);
}

function massOf(text: string | undefined): number | null {
  const match = /^([0-9]+(?:\.[0-9]+)?)(k?)g$/u.exec(text ?? '');
  return match?.[1] === undefined ? null : Number(match[1]) * (match[2] === 'k' ? 1000 : 1);
}

describe('キャップと足の部品の製品の行と照らす側の読み', () => {
  it('製品の行と fixture は同じ鍵の並びで、型番の形の文字を持たず、部品の種類は一般の呼び(製品の行の呼びの頭)', () => {
    expect(FIXTURE.map((row) => row.key)).toEqual(CAP_FOOT_BOX_RECORDS.map((record) => record.key));
    for (const row of FIXTURE) expect(JSON.stringify(row.cells), row.key).not.toMatch(/[A-Z]{2,4}-[0-9A-Z]{2,}/u);
    for (const record of CAP_FOOT_BOX_RECORDS) {
      const kind = FIXTURE.find((row) => row.key === record.key)?.cells['部品の種類'];
      expect([kind, record.size.startsWith(`${kind ?? '?'} `)], record.key).toEqual([record.kind, true]);
    }
  });

  it('箱の 3 つの寸法・材質・質量・頁が照らす側の読みと合う(幅は横の数、高さは縦の数、奥行は残りの数)', () => {
    for (const record of CAP_FOOT_BOX_RECORDS) {
      const cells = FIXTURE.find((row) => row.key === record.key)?.cells ?? {};
      const found = directions(cells['全体の記入']);
      expect(sorted([...found.values()].flat()), record.key).toEqual(sorted([record.width, record.depth, record.height]));
      expect(found.get('横') ?? [], record.key).toContain(record.width);
      expect(found.get('縦') ?? [], record.key).toContain(record.height);
      const materials = materialsOf(cells['材質']);
      expect(record.material === 'mixed' ? record.materialText : record.material, record.key)
        .toBe(record.material === 'mixed' ? materials.map((material) => LABELS[material]).join('・') : materials[0]);
      expect([record.massG, record.page], record.key).toEqual([massOf(cells['質量_g']), Number(cells['PDF頁'])]);
    }
  });
});

/** 読みの材質に JIS の鋼の記号がある行(読み 2 本で一致した記入「SPHC、ABS樹脂ほか」など。2026-12-01 の直しの前は材質が「樹脂」だけだった)。 */
const STEEL_SYMBOL_KEYS = ['pipe-stand-103.5x103.5x104-resin', 'pipe-stand-103.5x37x104-resin', 'pipe-stand-170x103.5x104-resin',
  'pipe-stand-170x37x104-resin', 'pipe-stand-112x112x106-resin'];

describe('鋼の記号を含む材質の行(パイプのスタンド)', () => {
  beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure([CAP_FOOT_BOX_FAMILY.id]); });

  it('材質は「鋼・樹脂」で密度を持たず、質量は資料の 1 個の値のまま。鍵は前のままで、前の呼びの保存も読める', () => {
    expect(FIXTURE.filter((row) => /SPHC|SPCC/u.test(row.cells['材質'] ?? '')).map((row) => row.key)).toEqual(STEEL_SYMBOL_KEYS);
    for (const key of STEEL_SYMBOL_KEYS) {
      const record = CAP_FOOT_BOX_RECORDS.find((candidate) => candidate.key === key);
      const row = CAP_FOOT_BOX_FAMILY.rows.find((candidate) => candidate.key === key);
      if (record === undefined || row === undefined) throw new Error(`行 ${key} が無い`);
      expect([record.material, record.materialText, row.materialLabel, row.densityMaterialId], key).toEqual(['mixed', '鋼・樹脂', '鋼・樹脂', undefined]);
      expect(CAP_FOOT_BOX_FAMILY.nominalMassG?.(row, {}) ?? null, key).toBe(massOf(FIXTURE.find((entry) => entry.key === key)?.cells['質量_g']));
      const formerSizes = ['樹脂', '鉄・樹脂'].map((material) => row.size.replace('鋼・樹脂', material));
      expect(row.formerSizes, key).toEqual(formerSizes);
      for (const size of formerSizes) {
        expect(catalogItemRejection({ ...createCatalogItemSource(CAP_FOOT_BOX_FAMILY, row), size }), key).toBeNull();
      }
    }
  });
});

/**
 * 選ぶ窓から隠す行(利用者の回答 2026-12-01 14:3x「隠す」)。同じ品(資料の同じ頁・同じ外形・同じ質量)が、パイプ形のフレームの足の族の段の形の行に在る。
 * 箱の行は選ぶ窓(呼びの欄・材質の欄・検索)に出さず、鍵は前に保存したファイルのために残す。代わりの行は別の族なので listedAs は持たない。
 */
const HIDDEN_KEY = 'pipe-stand-170x37x104-resin';
const SAME_ITEM_KEY = 'p28-foot-q170x37x4-r33x100-mix-285g';

/** 段の形の外形(幅と奥行は段の大きい方、高さは段の高さの和。おねじの無い行に使う)。 */
function stackEnvelope(segments: readonly StackSegment[]): readonly number[] {
  const spans = segments.map((segment): readonly [number, number] =>
    segment.shape === 'circle' ? [segment.diameter, segment.diameter] : [segment.width, segment.depth]);
  return [Math.max(...spans.map(([width]) => width)), Math.max(...spans.map(([, depth]) => depth)),
    segments.reduce((sum, segment) => sum + segment.height, 0)];
}

describe('選ぶ窓から隠す行(同じ品がパイプ形のフレームの足の族に在る)', () => {
  beforeAll(async () => { await PRODUCT_CATALOG_REGISTRY.ensure([CAP_FOOT_BOX_FAMILY.id]); });

  it('隠す行は族の中でこの 1 行で、印は listed: false だけ。足の族の行と頁・外形・質量が同じで、今の呼びと前の呼びで保存した部品は組める', () => {
    expect(CAP_FOOT_BOX_FAMILY.rows.filter((row) => row.listed === false).map((row) => [row.key, row.listedAs])).toEqual([[HIDDEN_KEY, undefined]]);
    const record = CAP_FOOT_BOX_RECORDS.find((candidate) => candidate.key === HIDDEN_KEY);
    const same = PIPE_FRAME_FOOT_RECORDS.find((candidate) => candidate.key === SAME_ITEM_KEY);
    const row = CAP_FOOT_BOX_FAMILY.rows.find((candidate) => candidate.key === HIDDEN_KEY);
    if (record === undefined || same === undefined || row === undefined) throw new Error('行が無い');
    expect([same.page, same.massG, same.thread, stackEnvelope(same.segments)])
      .toEqual([record.page, record.massG, null, [record.width, record.depth, record.height]]);
    for (const size of [row.size, ...(row.formerSizes ?? [])]) {
      const saved = { ...createCatalogItemSource(CAP_FOOT_BOX_FAMILY, row), size };
      expect([catalogItemRejection(saved), buildCatalogItemPart(saved)?.name], size).toEqual([null, row.size]);
    }
  });
});
