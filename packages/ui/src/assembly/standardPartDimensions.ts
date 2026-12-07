/**
 * 今の 7 分類(六角ボルト・六角ナット・平座金・ばね座金・六角穴付きボルト・なべ小ねじ・深溝玉軸受)の行の寸法の欄(P-03。画面を持たない)。
 * 選ぶ窓の検索の寸法の語(「呼び径 8」「内径 20」。`dimensionSearchTerms.ts`)で、族の行と同じく種類をまたいで探せるようにする。
 * 値は model の表の値をそのまま写す(表を変えない。保存の形も変わらない)。今の分類の窓は寸法の欄を出さないので、欄は検索の照らしにだけ使う。
 * 欄の鍵と名前は族の宣言(model の `filterFields`)と同じ物を使う(六角ナットの高さは m の最大、深溝玉軸受の内径・外径は族の軸受と同じ鍵)。
 * 行の鍵は選ぶ窓の選択肢の鍵(`分類:表の行の鍵`。`standardPartPicker.ts` の choicesFromRows)。
 */
import {
  ALL_DEEP_GROOVE_BALL_BEARINGS, HEX_BOLT_TABLE, HEX_NUT_TABLE, PAN_HEAD_SCREW_TABLE, PLAIN_WASHER_TABLE, SOCKET_HEAD_CAP_SCREW_TABLE,
  SPRING_WASHER_TABLE,
} from '@pointercad/model';

import type { CatalogFilterField } from './catalogRowFilter.js';
import type { EntryDimensions } from './dimensionSearchTerms.js';
import type { StandardPartCategory } from './standardPartPicker.js';

const NOMINAL: CatalogFilterField = { key: 'nominalDiameter', labelKey: 'catalog.dimension.nominalDiameter', unit: 'mm', kind: 'exact' };
const PITCH: CatalogFilterField = { key: 'pitch', labelKey: 'catalog.dimension.pitch', unit: 'mm', kind: 'exact' };
const ACROSS_FLATS: CatalogFilterField = { key: 'acrossFlats', labelKey: 'catalog.dimension.acrossFlats', unit: 'mm', kind: 'exact' };
const HEIGHT: CatalogFilterField = { key: 'heightMax', labelKey: 'catalog.dimension.height', unit: 'mm', kind: 'range' };
const INNER: CatalogFilterField = { key: 'innerDiameter', labelKey: 'catalog.dimension.innerDiameter', unit: 'mm', kind: 'range' };
const OUTER: CatalogFilterField = { key: 'outerDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' };
const BORE: CatalogFilterField = { key: 'boreDiameter', labelKey: 'catalog.dimension.innerDiameter', unit: 'mm', kind: 'range' };
const OUTSIDE: CatalogFilterField = { key: 'outsideDiameter', labelKey: 'catalog.dimension.outerDiameter', unit: 'mm', kind: 'range' };
const WIDTH: CatalogFilterField = { key: 'width', labelKey: 'catalog.dimension.width', unit: 'mm', kind: 'range' };

/** 1 つの分類の表の行ごとの寸法の欄(行の鍵は選択肢の鍵)。 */
function tableDimensions<Row extends { readonly key: string }>(
  category: Exclude<StandardPartCategory, 'structuralSection'>,
  rows: readonly Row[],
  fields: readonly CatalogFilterField[],
  valuesOf: (row: Row) => Readonly<Record<string, number>>,
): readonly (readonly [string, EntryDimensions])[] {
  return rows.map((row) => [`${category}:${row.key}`, { fields, values: valuesOf(row) }] as const);
}

const DIMENSIONS: ReadonlyMap<string, EntryDimensions> = new Map([
  ...tableDimensions('hexBolt', HEX_BOLT_TABLE, [NOMINAL, PITCH, ACROSS_FLATS],
    (row) => ({ nominalDiameter: row.d, pitch: row.pitch, acrossFlats: row.s })),
  ...tableDimensions('hexNut', HEX_NUT_TABLE, [NOMINAL, ACROSS_FLATS, HEIGHT],
    (row) => ({ nominalDiameter: row.d, acrossFlats: row.s, heightMax: row.mMax })),
  ...tableDimensions('plainWasher', PLAIN_WASHER_TABLE, [NOMINAL, INNER, OUTER],
    (row) => ({ nominalDiameter: row.d, innerDiameter: row.d1, outerDiameter: row.d2 })),
  ...tableDimensions('springWasher', SPRING_WASHER_TABLE, [NOMINAL, INNER, OUTER],
    (row) => ({ nominalDiameter: row.d, innerDiameter: row.insideDiameter, outerDiameter: row.outsideDiameter })),
  ...tableDimensions('socketHeadCapScrew', SOCKET_HEAD_CAP_SCREW_TABLE, [NOMINAL, PITCH],
    (row) => ({ nominalDiameter: row.d, pitch: row.pitch })),
  ...tableDimensions('panHeadScrew', PAN_HEAD_SCREW_TABLE, [NOMINAL, PITCH],
    (row) => ({ nominalDiameter: row.d, pitch: row.pitch })),
  ...tableDimensions('deepGrooveBallBearing', ALL_DEEP_GROOVE_BALL_BEARINGS, [BORE, OUTSIDE, WIDTH],
    (row) => ({ boreDiameter: row.boreDiameter, outsideDiameter: row.outsideDiameter, width: row.width })),
]);

/** 今の分類の選択肢の鍵(`分類:表の行の鍵`)の寸法の欄と値。7 分類に無い鍵(鋼材など)は undefined。 */
export function standardPartDimensions(choiceKey: string): EntryDimensions | undefined {
  return DIMENSIONS.get(choiceKey);
}
