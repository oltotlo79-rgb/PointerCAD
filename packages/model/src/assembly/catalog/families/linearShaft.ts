/**
 * 族: リニアシャフト(直動の案内に使う丸い軸。寸法を指定して作る汎用の形)。P-14。
 *
 * 規格の寸法の行は持たない。リニアシャフトの外形の寸法を決める規格の表が見つかっておらず、作業一覧 P-14 の決まり
 * (寸法が 2 つの出どころで一致しない物は寸法指定の族にする)に当たる。
 * 利用者が 軸径・長さ を式で入れ、その円柱を作る。長さは規格の呼び長さとは名乗らない(`lengthOption.ts` の長さの欄)。
 * 初めの値は、どの製造元の値でもない丸めた例(軸径 20・長さ 200)。
 * 形は両端の面取り・段・ねじ・穴を入れない円柱の簡略形状(`profiles/pin.ts` と同じ作り。ピンの族と同じ形の台本)。
 * 範囲は形が成り立つ条件だけ(軸径と長さが正。根拠の無い上限は置かない)。質量は全体を鋼とした概算。
 */
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression } from '@pointercad/expression';

import { lengthOf, lengthOptionSpec, lengthText } from '../lengthOption.js';
import { buildPinPart, pinVolume } from '../profiles/pin.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

/** 資料の値を使わない族の出どころの欄(題に、規格の行ではない事を書く。資料の番号・SHA・頁は無い)。 */
const LINEAR_SHAFT_EVIDENCE = {
  title: CATALOG_EVIDENCE_TITLES.userComponentDimensions,
  edition: null,

  locator: '初めの値は丸めた例(どの製造元の値でもない)',
  reference: '',
} as const;

const LINEAR_SHAFT_ROWS: readonly CatalogItemRow[] = [{
  key: 'specified',
  size: '寸法指定',
  standardLabel: '寸法指定(規格の行ではない)',
  materialLabel: '鋼',
  densityMaterialId: 'steel',
  dims: {},
  evidence: LINEAR_SHAFT_EVIDENCE,
  verification: 'unverified',
  verified: false,
  note: '',
}];

function diameterOf(values: Readonly<Record<string, string>>): number {
  const result = evaluateExpression(values.diameter ?? '');
  return result.ok ? result.value.value : NaN;
}

function shaftName(values: Readonly<Record<string, string>>): string {
  return `リニアシャフト(寸法指定) 軸径${diameterOf(values)}×長さ${lengthText(values)}`;
}

export const LINEAR_SHAFT_FAMILY: CatalogFamily = {
  id: 'linear-shaft-specified',
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.linearShaft',
  catalogRevision: 'linear-shaft-specified-2026-12-r1',
  generatorRevision: 'pin-1',
  options: [
    { key: 'diameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.linearShaft.diameter', defaultValue: '20' },
    lengthOptionSpec('200'),
  ],
  stock: 'count',
  diagram: 'linearShaft',
  rows: LINEAR_SHAFT_ROWS,
  build: (_row, values) => {
    const length = lengthOf(values);
    return length === null ? null : buildPinPart(diameterOf(values), length, shaftName(values));
  },
  nominalVolume: (_row, values) => pinVolume(diameterOf(values), lengthOf(values)?.value ?? NaN),
  partName: (_row, values) => shaftName(values),
};
