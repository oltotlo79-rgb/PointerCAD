/**
 * 幾何形状が一致するとみなす基準(mm)。NFR-RE-3 の OCCT 既定値。
 *
 * 固定している OCCT WASM での実測値は `Precision.Confusion() = 1e-7 mm`、
 * `Precision.Angular() = 1e-12 rad`。`tolerances.test.ts` が両方を固定する。
 */
export const GEOMETRIC_CONFUSION_MM = 1e-7;

/** 近似曲面と断面の接続で使う許容差(mm)。文書の縫合修復幅とは別の基準。 */
export const APPROXIMATION_TOLERANCE_MM = 1e-6;

/** 文書の尺度で縫合の修復幅として受け付ける上限(mm)。 */
const MAXIMUM_SEWING_REPAIR_TOLERANCE_MM = 1;

/**
 * 表示メッシュの偏差は幾何公差や修復幅ではない。
 * 一般形状は `types.ts` の 0.1 mm / 0.5 rad、掃引体は
 * `worker/recomputeSolids.ts` の 0.15 mm / 0.7 rad を正本のまま使う。
 */

/**
 * 値の大きさ(絶対値)を許容差と比べる共通の口(|value| > bound ほか 4 つ)。定義は読み込みの無い純粋な部分
 * `../math/magnitude.ts` の 1 か所だけで、kernel の中の呼出し側のためにここから出し直す(model も同じ定義を橋から読む)。
 */
export { belowMagnitude, exceedsMagnitude, magnitudeAtLeast, withinMagnitude } from '../math/magnitude.js';

/**
 * 修復幅を断る時に呼ぶ口。失敗の符号・文・差し込む値を受け取り、例外を投げて戻らない。Worker が符号を読む例外の型
 * (SolidGeometryFailure)は呼出し側(sewSolid.ts)が作る。このファイルが読み込むのは `../math/magnitude.js` の出し直しだけ
 * (rules/04 の限定入口。packages/test-utils の splineArithmeticBoundary.test.ts が読み込みの一覧を照らす)。
 */
type RejectTolerance = (code: 'geometry-sew-positiveTolerance' | 'geometry-sew-maximumTolerance', message: string,
  parameters?: Readonly<Record<string, string>>) => never;

/** 有限で正、かつ文書尺度に対して過大でない修復幅を返す。`reject` が無い時は文だけの Error を投げる。 */
export function validateToleranceMm(value: number, reject?: RejectTolerance): number {
  if (!Number.isFinite(value) || !(value > 0)) {
    const message = 'つなぎ目の許容量は 0 より大きい数にしてください。';
    reject?.('geometry-sew-positiveTolerance', message);
    throw new Error(message);
  }
  if (value > MAXIMUM_SEWING_REPAIR_TOLERANCE_MM) {
    const message = `つなぎ目の許容量は ${MAXIMUM_SEWING_REPAIR_TOLERANCE_MM} mm 以下にしてください。`;
    reject?.('geometry-sew-maximumTolerance', message, { maxMm: String(MAXIMUM_SEWING_REPAIR_TOLERANCE_MM) });
    throw new Error(message);
  }
  return value;
}
