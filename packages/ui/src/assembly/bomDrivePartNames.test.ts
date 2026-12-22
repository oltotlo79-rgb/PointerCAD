/**
 * 歯付きプーリー・V プーリー・JIS のモジュールの歯車・V ベルト・チェーンのコマを置いた組立の、部品表の名前。登録の行から部品を作り、model の部品表を画面の行へ直す。
 * 名前を替えていない部品は族の部品名のまま、名前を替えた部品は後ろに呼びと寸法が付く。寸法は行の値と、入れた欄の値。
 */
import {
  addComponent, buildBom, CATALOG_FAMILY_ID, createAssemblyDocument, createCatalogItemSource, createComponentFor, PRODUCT_CATALOG_REGISTRY,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { bomTableRows } from './bomTableRows.js';

const V_PULLEY = { datumDiameter: '100', boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' };

interface NamedPart {
  readonly family: string;
  readonly item: string;
  readonly values: Readonly<Record<string, string>>;
  readonly text: (size: string) => string;
}

describe('伝動の部品の部品表の名前', () => {
  // 台形歯形の面の幅 10.4 は timingPulley.ts の WIDTHS の XL 031。歯車の圧力角 20 は基準ラックの値。ほかは入れた欄の値。
  it.each<NamedPart>([
    { family: CATALOG_FAMILY_ID.timingPulleyTrapezoidal, item: 'XL-031-20', values: { bore: '6' },
      text: (size: string) => `歯付きプーリー ${size} 面幅10.4 穴径6` },
    { family: CATALOG_FAMILY_ID.timingPulleyJisH, item: 'H5M-14', values: { bore: '5', faceWidth: '9' },
      text: (size: string) => `歯付きプーリー H歯形 ${size} 面幅9 穴径5` },
    { family: CATALOG_FAMILY_ID.classicalVPulley, item: 'A-3', values: V_PULLEY, text: (size: string) => `Vプーリー ${size} 呼び径100 穴径20` },
    { family: 'spur-gear-jis-normal', item: 'jis-normal-I-2', values: { teeth: '24', width: '6*2' },
      text: (size: string) => `平歯車 JIS ${size} 歯数24 圧力角20° 歯幅12` },
    { family: 'helical-gear-jis-normal', item: 'jis-normal-I-2', values: { teeth: '24', width: '20', helixAngle: '15' },
      text: (size: string) => `はすば歯車 JIS 歯直角${size} 歯数24 歯直角圧力角20° 歯幅20 ねじれ角15°` },
    { family: 'rack-gear-jis-normal', item: 'jis-normal-I-2', values: { teeth: '24', width: '12' },
      text: (size: string) => `ラック JIS ${size} 歯数24 圧力角20° 歯幅12` },
  ])('$family $item: 替えていない名前は部品名のまま、替えた名前には呼びと寸法を付ける', async ({ family: id, item, values, text }) => {
    await PRODUCT_CATALOG_REGISTRY.ensure([id]);
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    const row = family?.rows.find(({ key }) => key === item);
    if (family === undefined || row === undefined) throw new Error(`行がありません: ${id} ${item}`);
    const source = createCatalogItemSource(family, row, values);
    const partName = family.partName(row, source.options);
    const nameIn = (name: string): string | undefined => {
      const document = createAssemblyDocument('組立');
      const placed = addComponent(document, createComponentFor(document, source, { partName: name }));
      return bomTableRows(buildBom(placed, { partKeys: new Map(), bodies: new Map() }), [])[0]?.cells.name;
    };
    expect(nameIn(partName)).toBe(partName);
    expect(nameIn('予備')).toBe(`予備 / ${text(row.size)}`);
  });

  // ベルトとチェーンのコマは、名前を替えていない時も、部品表の文(呼びと長さ・リンク数)に置き換わる。
  // A 40 は長さ 1016 mm の呼び番号(classicalVBeltRows.ts)、56 は入れたリンク数。
  it.each<{ readonly family: string; readonly item: string; readonly values: Readonly<Record<string, string>>; readonly text: string }>([
    { family: 'drive-v-belt-jis-k6323', item: 'A', values: { sheave0: '100', sheave1: '200', length: '1016' }, text: 'Vベルト A 40 長さ1016' },
    { family: 'drive-roller-chain-jis-b1801', item: '40', values: { link: 'inner', links: '56' }, text: 'ローラチェーン 40 内リンク（56リンク）' },
    { family: 'drive-roller-chain-jis-b1801', item: '40', values: { link: 'outer', links: '56' }, text: 'ローラチェーン 40 外リンク（56リンク）' },
  ])('$family $item: 部品表の名前に $text を出す', async ({ family: id, item, values, text }) => {
    await PRODUCT_CATALOG_REGISTRY.ensure([id]);
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    const row = family?.rows.find(({ key }) => key === item);
    if (family === undefined || row === undefined) throw new Error(`行がありません: ${id} ${item}`);
    const source = createCatalogItemSource(family, row, values);
    const nameIn = (name: string): string | undefined => {
      const document = createAssemblyDocument('組立');
      const placed = addComponent(document, createComponentFor(document, source, { partName: name }));
      return bomTableRows(buildBom(placed, { partKeys: new Map(), bodies: new Map() }), [])[0]?.cells.name;
    };
    expect(nameIn(family.partName(row, source.options))).toBe(text);
    expect(nameIn('予備')).toBe(`予備 / ${text}`);
  });
});
