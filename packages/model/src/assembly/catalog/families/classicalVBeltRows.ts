/**
 * 一般用 V ベルト(JIS K 6323:2008)の断面(表 1)と長さ(表 2)。値だけを置く。
 * `lineDepth` は、背の面から、長さを数える線までの深さ。長さ測定用のプーリー(表 5)の定数 K は、A・B・C ではデータム径の周、
 * M だけ有効径(外周)の周なので、A・B・C は外周からデータム幅までの距離、M は 0。
 */
export type ClassicalBeltSection = 'M' | 'A' | 'B' | 'C';

interface ClassicalBeltData {
  readonly section: ClassicalBeltSection;
  readonly topWidth: number;
  readonly height: number;
  readonly angle: number;
  readonly lineDepth: number;
  /** 組み合わせるプーリーの最小の呼び径(JIS B 1854:1987)。族の輪の径の初めの値。 */
  readonly firstSheave: number;
}

export const CLASSICAL_BELT_SECTIONS: readonly ClassicalBeltData[] = [
  { section: 'M', topWidth: 10, height: 5.5, angle: 40, lineDepth: 0, firstSheave: 50 },
  { section: 'A', topWidth: 12.5, height: 9, angle: 40, lineDepth: 4.5, firstSheave: 71 },
  { section: 'B', topWidth: 16.5, height: 11, angle: 40, lineDepth: 5.5, firstSheave: 125 },
  { section: 'C', topWidth: 22, height: 14, angle: 40, lineDepth: 7, firstSheave: 200 },
];

/** 呼び番号、長さ(mm)、その長さが表に在る種類。 */
export const CLASSICAL_BELT_LENGTHS: readonly (readonly [callout: number, lengthMm: number, sections: string])[] = [
  [20, 508, 'MA'], [21, 533, 'MA'], [22, 559, 'MA'], [23, 584, 'MA'], [24, 610, 'MA'], [25, 635, 'MA'], [26, 660, 'MA'], [27, 686, 'MA'],
  [28, 711, 'MA'], [29, 737, 'MA'], [30, 762, 'MAB'], [31, 787, 'MAB'], [32, 813, 'MAB'], [33, 838, 'MAB'], [34, 864, 'MAB'],
  [35, 889, 'MAB'], [36, 914, 'MAB'], [37, 940, 'MAB'], [38, 965, 'MAB'], [39, 991, 'MAB'], [40, 1016, 'MAB'], [41, 1041, 'MAB'],
  [42, 1067, 'MAB'], [43, 1092, 'MAB'], [44, 1118, 'MAB'], [45, 1143, 'MABC'], [46, 1168, 'MAB'], [47, 1194, 'MAB'], [48, 1219, 'MABC'],
  [49, 1245, 'MAB'], [50, 1270, 'MABC'], [51, 1295, 'AB'], [52, 1321, 'ABC'], [53, 1346, 'AB'], [54, 1372, 'ABC'], [55, 1397, 'ABC'],
  [56, 1422, 'AB'], [57, 1448, 'AB'], [58, 1473, 'ABC'], [59, 1499, 'AB'], [60, 1524, 'ABC'], [61, 1549, 'AB'], [62, 1575, 'ABC'],
  [63, 1600, 'AB'], [64, 1626, 'AB'], [65, 1651, 'ABC'], [66, 1676, 'AB'], [67, 1702, 'AB'], [68, 1727, 'ABC'], [69, 1753, 'AB'],
  [70, 1778, 'ABC'], [71, 1803, 'AB'], [72, 1829, 'ABC'], [73, 1854, 'AB'], [74, 1880, 'AB'], [75, 1905, 'ABC'], [76, 1930, 'AB'],
  [77, 1956, 'AB'], [78, 1981, 'ABC'], [79, 2007, 'AB'], [80, 2032, 'ABC'], [81, 2057, 'AB'], [82, 2083, 'ABC'], [83, 2108, 'AB'],
  [84, 2134, 'AB'], [85, 2159, 'ABC'], [86, 2184, 'AB'], [87, 2210, 'AB'], [88, 2235, 'ABC'], [89, 2261, 'AB'], [90, 2286, 'ABC'],
  [91, 2311, 'AB'], [92, 2337, 'ABC'], [93, 2362, 'AB'], [94, 2388, 'AB'], [95, 2413, 'ABC'], [96, 2438, 'AB'], [97, 2464, 'AB'],
  [98, 2489, 'ABC'], [99, 2515, 'AB'], [100, 2540, 'ABC'], [102, 2591, 'ABC'], [105, 2667, 'ABC'], [108, 2743, 'ABC'], [110, 2794, 'ABC'],
  [112, 2845, 'ABC'], [115, 2921, 'ABC'], [118, 2997, 'ABC'], [120, 3048, 'ABC'], [122, 3099, 'ABC'], [125, 3175, 'ABC'],
  [128, 3251, 'ABC'], [130, 3302, 'ABC'], [132, 3353, 'BC'], [135, 3429, 'ABC'], [138, 3505, 'BC'], [140, 3556, 'ABC'], [142, 3607, 'C'],
  [145, 3683, 'ABC'], [148, 3759, 'C'], [150, 3810, 'ABC'], [155, 3937, 'ABC'], [160, 4064, 'ABC'], [165, 4191, 'BC'], [170, 4318, 'ABC'],
  [180, 4572, 'ABC'], [190, 4826, 'BC'], [200, 5080, 'BC'], [210, 5334, 'BC'], [220, 5588, 'C'], [230, 5842, 'C'], [240, 6096, 'C'],
  [250, 6350, 'C'],
];
