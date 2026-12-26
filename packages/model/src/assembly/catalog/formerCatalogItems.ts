/**
 * 呼びを一般の言い方に直した鋼材の族の、前の行の鍵・選択値・呼びを今の値に読み替える。
 *
 * 前の字を置くのは、この表の 1 か所だけ。族の表は必要な時だけ読み込まれ、ファイルを開く時には行を引けないので、行の欄ではなく
 * 族の id で引ける表にする。ファイルは読む時に今の値へ直し、書く時は今の値だけを書く。寸法と形は前と同じなので、
 * 族の表の版(`catalogRevision`)と形の台本の版(`generatorRevision`)は変えない。
 */
import type { ComponentSource } from '../types.js';
import type { StandardPartSource } from '../resolveAssembly.js';

type FormerToCurrent = ReadonlyMap<string, string>;

interface FormerCatalogValues {
  /** 行の鍵(`item`)。 */
  readonly items: FormerToCurrent;
  /** 選ぶ欄の鍵ごとの選択値。部品の名前の呼びの後ろに付いていた値で、今の呼びは同じ事を含むので、名前からは外す。 */
  readonly choices: ReadonlyMap<string, FormerToCurrent>;
  /** 呼びを ` / ` で分けた 1 段ずつ。 */
  readonly sizeParts: FormerToCurrent;
}

const FAMILY_KEY = 'family';
const ITEM_KEY = 'item';
const SIZE_SEPARATOR = ' / ';
const UNCHANGED: FormerToCurrent = new Map<string, string>();
const NO_CHOICES: FormerCatalogValues['choices'] = new Map<string, FormerToCurrent>();

const FORMER_CATALOG_VALUES: ReadonlyMap<string, FormerCatalogValues> = new Map<string, FormerCatalogValues>([
  ['x14-deck-sections', {
    items: new Map([
      ['deck-KP-黒', 'deck-25x650-黒'], ['deck-KP-カラー', 'deck-25x650-カラー'], ['deck-KP-メッキ', 'deck-25x650-メッキ'],
      ['deck-VDP-カラー', 'deck-50x614-カラー'], ['deck-VDP-メッキ', 'deck-50x614-メッキ'],
      ['deck-QLDP-カラー', 'deck-50x600-カラー'], ['deck-QLDP-メッキ', 'deck-50x600-メッキ'],
    ]),
    choices: new Map([['profileSelection', new Map([
      ['KP 650x25', '山高25・働き幅650'], ['VDP 614x50', '山高50・働き幅614'], ['QLDP 600x50', '山高50・働き幅600'],
    ])]]),
    sizeParts: new Map([
      ['KP', 'デッキプレート 山高25・働き幅650'], ['VDP', 'デッキプレート 山高50・働き幅614'],
      ['QLDP', 'デッキプレート 山高50・働き幅600'],
    ]),
  }],
  ['steel-stock-single-bevel-bars', {
    items: new Map([['kb6-SS400-9x25', 'single-bevel-SS400-9x25'], ['kb6-SN490B-9x25', 'single-bevel-SN490B-9x25']]),
    choices: NO_CHOICES, sizeParts: UNCHANGED,
  }],
  ['steel-rectangular-plate-stock', {
    items: UNCHANGED, choices: NO_CHOICES,
    sizeParts: new Map([
      ['酸洗鋼板 SPHC-P', '酸洗鋼板 SPHC'], ['ゼロスパン Z27', 'ゼロスパングル Z27'],
      ['高張力鋼板 540', '高張力鋼板 引張強さ540級（鋼種未公表）'],
    ]),
  }],
]);

function formerValuesOf(source: ComponentSource): FormerCatalogValues | undefined {
  return source.kind === 'standardPart' && source.catalog === 'catalogItem'
    ? FORMER_CATALOG_VALUES.get(source.options[FAMILY_KEY] ?? '') : undefined;
}

function mapSizeParts(size: string, map: (part: string) => string): string {
  return size.split(SIZE_SEPARATOR).map(map).join(SIZE_SEPARATOR);
}

/** 保存の値を今の行の鍵・選択値・呼びに読み替えた保存の形。読み替える物が無ければ、渡した物をそのまま返す。 */
export function currentCatalogItemSource(source: StandardPartSource): StandardPartSource {
  const former = formerValuesOf(source);
  if (former === undefined) return source;
  const size = mapSizeParts(source.size, (part) => former.sizeParts.get(part) ?? part);
  const entries = Object.entries(source.options).map(([key, value]): readonly [string, string] => {
    const values = key === ITEM_KEY ? former.items : former.choices.get(key);
    return [key, values?.get(value) ?? value];
  });
  const same = size === source.size && entries.every(([key, value]) => value === source.options[key]);
  return same ? source : { ...source, size, options: Object.fromEntries(entries) };
}

/**
 * 部品の名前の頭の前の呼びと、その後ろの前の選択値を、今の名前の形に直す(`source` は前の値でも今の値でもよい)。
 * 前の呼びで始まらない名前(利用者が付けた名前)は変えない。
 */
export function currentCatalogItemName(name: string, source: ComponentSource): string {
  const former = formerValuesOf(source);
  if (former === undefined || source.kind !== 'standardPart') return name;
  const { size } = currentCatalogItemSource(source);
  const formerSize = mapSizeParts(size, (part) =>
    [...former.sizeParts].find(([, current]) => current === part)?.[0] ?? part);
  if (formerSize === size || !name.startsWith(formerSize)) return name;
  const rest = name.slice(formerSize.length);
  const choice = [...former.choices.values()].flatMap((values) => [...values.keys()])
    .find((value) => rest.startsWith(` ${value}`));
  return size + (choice === undefined ? rest : rest.slice(choice.length + 1));
}

/** 族の行の鍵だけを読み替える(設定に残るお気に入りの鍵を引く時に使う)。 */
export function currentCatalogItemKey(familyId: string, itemKey: string): string {
  return FORMER_CATALOG_VALUES.get(familyId)?.items.get(itemKey) ?? itemKey;
}
