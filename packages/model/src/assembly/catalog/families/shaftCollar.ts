/**
 * 族: 軸用カラー(軸に通して位置を決める輪。止め輪ではない。寸法を指定して作る汎用の形)。P-14。
 *
 * 規格の寸法の行は持たない。軸用カラーの外形の寸法を決める規格の表が見つかっておらず、作業一覧 P-14 の決まり
 * (寸法が 2 つの出どころで一致しない物は寸法指定の族にする)に当たる。
 * 利用者が 内径(軸径)・外径・幅 を式で入れ、その輪を作る。初めの値は、どの製造元の値でもない丸めた例(20・40・15)。
 * 形は止めねじの穴・割り・面取りを入れない輪の簡略形状(`profiles/bush.ts` と同じ作り。オイルシールの族と同じ形の台本)。
 * 範囲は形が成り立つ条件だけ(どれも正、内径 < 外径。根拠の無い上限は置かない)。質量は全体を鋼とした概算。
 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression } from '@pointercad/expression';

import { buildBushPart, bushVolume, type BushDimensions } from '../profiles/bush.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

/** 資料の値を使わない族の出どころの欄(題に、規格の行ではない事を書く。資料の番号・SHA・頁は無い)。 */
const SHAFT_COLLAR_EVIDENCE = {
  title: CATALOG_EVIDENCE_TITLES.userComponentDimensions,
  edition: null,

  locator: '初めの値は丸めた例(どの製造元の値でもない)',
  reference: '',
} as const;

const SHAFT_COLLAR_ROWS: readonly CatalogItemRow[] = [{
  key: 'specified',
  size: '寸法指定',
  standardLabel: '寸法指定(規格の行ではない)',
  materialLabel: '鋼',
  densityMaterialId: 'steel',
  dims: {},
  evidence: SHAFT_COLLAR_EVIDENCE,
  verification: 'unverified',
  verified: false,
  note: '',
}];

function numberOf(values: Readonly<Record<string, string>>, key: string): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok ? result.value.value : NaN;
}

function dimensionsOf(values: Readonly<Record<string, string>>): BushDimensions {
  return { innerDiameter: numberOf(values, 'innerDiameter'), outerDiameter: numberOf(values, 'outerDiameter'),
    length: numberOf(values, 'width') };
}

function collarName(values: Readonly<Record<string, string>>): string {
  const dims = dimensionsOf(values);
  return `軸用カラー(寸法指定) 内径${dims.innerDiameter}×外径${dims.outerDiameter}×幅${dims.length}`;
}

export const SHAFT_COLLAR_FAMILY: CatalogFamily = {
  id: 'shaft-collar-specified',
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.shaftCollar',
  catalogRevision: 'shaft-collar-specified-2026-12-r1',
  generatorRevision: 'bush-1',
  options: [
    { key: 'innerDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ring.innerDiameter', defaultValue: '20' },
    { key: 'outerDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ring.outerDiameter', defaultValue: '40' },
    { key: 'width', kind: 'lengthExpression', labelKey: 'catalog.mechanical.ring.width', defaultValue: '15' },
  ],
  stock: 'count',
  diagram: 'shaftCollar',
  rows: SHAFT_COLLAR_ROWS,
  build: (_row, values) => buildBushPart(dimensionsOf(values), collarName(values)),
  nominalVolume: (_row, values) => bushVolume(dimensionsOf(values)),
  partName: (_row, values) => collarName(values),
};
