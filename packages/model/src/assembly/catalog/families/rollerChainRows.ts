/**
 * 伝動用ローラチェーン(JIS B 1801:2020 表 1 の A 系、1 列)の寸法。値だけを置く。
 * 規格は名目の寸法を決めず、限度だけを決める。並び: [呼び番号, ピッチ(基準), ローラ外径(最大), 内リンク内幅(最小),
 * ピン外径(最大), ブシュ内径(最小), 内プレートの高さ(最大), 外プレートの高さ(最大), ピン長さ(最大), プレート厚さ(参考)]。
 * ローラの無い呼び(25・35)のローラ外径は、規格の表の注のとおりブシュの外径。
 */
type RollerChainValues = readonly [designation: string, pitch: number, rollerDiameter: number, innerWidth: number, pinDiameter: number,
  bushingBore: number, innerPlateHeight: number, outerPlateHeight: number, pinLength: number, plateThickness: number];

export const ROLLER_CHAIN_VALUES: readonly RollerChainValues[] = [
  ['25', 6.35, 3.3, 3.1, 2.31, 2.33, 6.02, 5.21, 9.1, 0.75],
  ['35', 9.525, 5.08, 4.68, 3.6, 3.61, 9.05, 7.81, 13.2, 1.25],
  ['41', 12.7, 7.77, 6.25, 3.6, 3.62, 9.91, 8.51, 14, 1.25],
  ['40', 12.7, 7.92, 7.85, 3.98, 4, 12.07, 10.42, 17.8, 1.5],
  ['50', 15.875, 10.16, 9.4, 5.09, 5.12, 15.09, 13.02, 21.8, 2],
  ['60', 19.05, 11.91, 12.57, 5.96, 5.98, 18.1, 15.62, 26.9, 2.4],
  ['80', 25.4, 15.88, 15.75, 7.94, 7.96, 24.13, 20.83, 33.5, 3.2],
];
