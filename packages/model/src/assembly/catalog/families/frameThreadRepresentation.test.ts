/**
 * ねじ山を持つフレームの部品とカムフォロアの族の「形の表し方」の欄(X-15f)。欄を持つ族は 7 つ(溝用のナット・アジャスター・ジョイントバー・
 * スタッド・ローレットナットと、カムフォロア・寸法指定の溝用のナット。後の 2 族は 2026-12-19 22:39 の利用者の回答「2族にも足す」)で、
 * 欄は最後・既定は省いた形(欄より前の保存と同じ形)。欄が無い時と省いた形を選んだ時は同じ形、実際の形は別の形で、体積は式で出さない。
 * 形そのもの(ねじ山の立体)は frameThreadRepresentationKernel.test.ts。
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { simplifiedPartsOf } from '../lengthOption.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { createCatalogItemSource } from '../source.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

const WITH_FIELD = [
  't-slot-nut', 't-slot-adjuster', 't-slot-joint-bar', 't-slot-stud', 't-slot-knurled-nut', 'cam-follower-stud-metric', 'slot-nut-specified',
] as const;
/** 省いた形にねじの範囲の印を付けない族(おねじは呼び径の円柱、めねじはねじ山の無い穴)。 */
const UNMARKED: ReadonlySet<string> = new Set(['t-slot-adjuster', 't-slot-stud', 't-slot-knurled-nut', 'cam-follower-stud-metric']);
const MODELED = { representation: 'modeled' } as const;
const SIMPLIFIED = { representation: 'simplified' } as const;
/** 行の簡略にした所のうち、ねじ山を省いた事の名(行の表の語)。 */
const THREAD_CREST = 'ねじの山';

beforeAll(async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([...WITH_FIELD]);
});

function firstRowOf(familyId: string): { readonly family: CatalogFamily; readonly row: CatalogItemRow } {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  const row = family?.rows[0];
  if (family === undefined || row === undefined) throw new Error(`族か行が無い: ${familyId}`);
  return { family, row };
}

/** 形の表し方のほかの欄の初めの値(寸法指定の溝用のナットは、欄の初めの値で形を作る。表の族は空)。 */
function valuesOf(family: CatalogFamily): Readonly<Record<string, string>> {
  return Object.fromEntries(family.options.filter((spec) => spec.key !== 'representation').map((spec) => [spec.key, spec.defaultValue]));
}

describe('ねじ山の族の形の表し方の欄(X-15f)', () => {
  it.each(WITH_FIELD)('%s: 欄は最後で既定は省いた形、欄なしは省いた形と同じ形、実際の形は別の形で体積を出さない', (familyId) => {
    const { family, row } = firstRowOf(familyId);
    expect(family.options.at(-1)).toMatchObject({ key: 'representation', kind: 'choice', defaultValue: 'simplified' });
    const values = valuesOf(family);
    const absent = family.build(row, values);
    expect(absent).not.toBeNull();
    expect(family.build(row, { ...values, ...SIMPLIFIED })).toEqual(absent);
    const modeled = family.build(row, { ...values, ...MODELED });
    expect(modeled).not.toBeNull();
    expect(modeled).not.toEqual(absent);
    expect(family.nominalVolume(row, values)).toBeGreaterThan(0);
    expect(family.nominalVolume(row, { ...values, ...SIMPLIFIED })).toBe(family.nominalVolume(row, values));
    expect(family.nominalVolume(row, { ...values, ...MODELED })).toBeNull();
  });

  it.each(WITH_FIELD)('%s: 欄の説明は、省いた形がねじの範囲を印で示す族(ねじ穴を開ける族)だけが印に触れる文', (familyId) => {
    const { family } = firstRowOf(familyId);
    // 印の数は frameThreadRepresentationKernel.test.ts(省いた形で印が 0 の族と、印の無い作りのカムフォロアが印に触れない文)。
    expect(family.options.at(-1)?.guideKey).toBe(UNMARKED.has(familyId)
      ? 'catalog.mechanical.thread.unmarkedRepresentationGuide' : 'catalog.mechanical.thread.representationGuide');
  });

  it.each(WITH_FIELD)('%s: 省いた形は欄を保存に書かず、実際の形だけを書く', (familyId) => {
    const { family, row } = firstRowOf(familyId);
    const values = valuesOf(family);
    const absent = createCatalogItemSource(family, row, values);
    expect(absent.options.representation).toBeUndefined();
    expect(createCatalogItemSource(family, row, { ...values, ...SIMPLIFIED }).options).toEqual(absent.options);
    expect(createCatalogItemSource(family, row, { ...values, ...MODELED }).options).toEqual({ ...absent.options, ...MODELED });
  });

  it('簡略にした所の「ねじの山」は、実際の形を選んだ時だけ外れる(省いた形・欄なしは行のまま)', () => {
    const rows = WITH_FIELD.flatMap((familyId) => PRODUCT_CATALOG_REGISTRY.loaded(familyId)?.rows ?? []);
    // アジャスターの行は「ねじの山」を持つ(framePartCatalog.test.ts のアジャスターの行の印)。持つ行が無いと、この検査は何も照らさない。
    expect(rows.filter((row) => row.simplified?.includes(THREAD_CREST) === true).length).toBeGreaterThan(0);
    for (const row of rows) {
      const parts = row.simplified ?? [];
      expect(simplifiedPartsOf(row, {}), row.key).toEqual(parts);
      expect(simplifiedPartsOf(row, SIMPLIFIED), row.key).toEqual(parts);
      expect(simplifiedPartsOf(row, MODELED), row.key).toEqual(parts.filter((part) => part !== THREAD_CREST));
    }
  });
});
