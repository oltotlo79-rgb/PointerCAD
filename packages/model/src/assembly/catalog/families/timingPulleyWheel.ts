/**
 * 歯付きプーリー(台形歯形)の族の、輪としての約束(P-07)。族の id・行の歯数の読み方・歯形ごとの最初の行の歯数・部品の座標の
 * 輪の中心と軸を 1 か所に置く。
 * 族の表(`timingPulley.ts`)と、ベルト・チェーンの命令の口(`drive/driveCatalog.ts` の `wheel`)が共に読む。このファイルは族の表を
 * 読み込まない(命令の口が、族の表を起動の時に読まないため)。
 *
 * - 歯数は行の値(規格の表 5 に在る歯数だけを行にする。欄では選ばない)。
 * - 部品の座標: 軸は +Z、溝の中央の面は z = 0(形は面の幅の半分ずつ両側へ押し出す。`profiles/timingPulley.ts`)。
 *   輪の中心は部品の原点。部品の原点の Z 軸を輪の軸に選んだ時の輪(`drive/driveWheels.ts` の原点の軸の道)と同じになる。
 */
import type { Vec3 } from '../../../sketch/vec3.js';
import type { CatalogItemRow } from '../types.js';

/** 族の id(保存される)。登録の一覧(`registry/p07.ts`)の id の文字と同じ。 */
export const TIMING_PULLEY_FAMILY_ID = 'timing-pulley-trapezoidal';

/** 歯形ごとの、表 5 の最初の行の歯数。族の表(各歯形の先頭の行)と、歯付きベルトの族の輪の歯数の初めの値が読む。 */
export const TIMING_PULLEY_FIRST_TEETH = { MXL: 11, XL: 10, L: 10, H: 14 } as const;

/** 輪の中心と軸(部品の座標)。 */
export const TIMING_PULLEY_WHEEL_FRAME: { readonly center: Vec3; readonly axis: Vec3 } = { center: [0, 0, 0], axis: [0, 0, 1] };

/** 行の歯数(`dims.teeth`)。無い・1 以上の整数でない時は null。 */
export function timingPulleyToothCount(row: CatalogItemRow): number | null {
  const teeth = row.dims.teeth;
  return Number.isInteger(teeth) && teeth >= 1 ? teeth : null;
}
