/**
 * 族の共通の欄。ピン・ねじ・キーなど複数の族が同じ書き方をするため、欄の鍵・選択肢・文言の鍵をここに 1 つだけ置く。
 *
 * - 「長さ」の指定(利用者が式で入れる長さ。規格の呼び長さとは名乗らない)の欄と、その値の読み取り。
 * - 「形の表し方」の欄(2026-12-19 の利用者の指示: 既定は実際の形で描き、細部を省いた形も選べる)。値の語は、ねじ山の見せ方
 *   (`ThreadRepresentation`、FR-406)と同じで、`modeled` は実際の形、`simplified` は細部を省いた形。欄は任意の欄(`optional`)で、
 *   保存に無ければ実際の形として読み、実際の形の時は書き出さない(欄を足す前の保存と同じ形)。一括配置の留めの欄と違い、
 *   置く窓にも出す(`shownInPicker`)。何を省くかは族ごとに、説明の文(`guideKey`)と形の台本が決める。
 */
import { evaluateExpression, type ExpressionValue } from '@pointercad/expression';

import type { ThreadRepresentation } from '../../part/types.js';
import type { CatalogOptionSpec } from './types.js';

const REPRESENTATION_KEY = 'representation';
const MODELED: ThreadRepresentation = 'modeled';
const SIMPLIFIED: ThreadRepresentation = 'simplified';

/** 長さの欄の指定(鍵は `length`、正の長さの式)。行ごとに長さの範囲が違う族は `rowDefault` でその行の既定の長さを渡す。 */
export function lengthOptionSpec(defaultValue: string, rowDefault?: CatalogOptionSpec['rowDefault']): CatalogOptionSpec {
  const spec: CatalogOptionSpec = { key: 'length', kind: 'lengthExpression', labelKey: 'catalog.mechanical.length', defaultValue };
  return rowDefault === undefined ? spec : { ...spec, rowDefault };
}

/** 指定の値の長さ(式として読めない時は null。正かどうかは族の形の決まりで確かめる)。 */
export function lengthOf(values: Readonly<Record<string, string>>): ExpressionValue | null {
  const result = evaluateExpression(values.length ?? '');
  return result.ok ? result.value : null;
}

/** 部品の名前に入れる長さの文字(入れた式のまま。読めない時は入れた文字)。 */
export function lengthText(values: Readonly<Record<string, string>>): string {
  return lengthOf(values)?.source ?? values.length ?? '';
}

/** 族の options の最後に足す「形の表し方」の欄。`guideKey` は族ごとの、省いた形で何を省くかの説明の鍵。 */
export function representationOptionSpec(guideKey: string): CatalogOptionSpec {
  return {
    key: REPRESENTATION_KEY, kind: 'choice', labelKey: 'catalog.representation.label', guideKey,
    choices: [MODELED, SIMPLIFIED],
    choiceLabelKeys: { [MODELED]: 'catalog.representation.modeled', [SIMPLIFIED]: 'catalog.representation.simplified' },
    defaultValue: MODELED, optional: true, shownInPicker: true,
  };
}

/** 指定の値が省いた形を選んでいれば true。欄が無い・実際の形の時は false(実際の形で作る)。 */
export function isSimplifiedRepresentation(values: Readonly<Record<string, string>>): boolean {
  return values[REPRESENTATION_KEY] === SIMPLIFIED;
}
