import type {
  ChannelRow, EqualAngleRow, HBeamRow,
} from './types.js';

export const EQUAL_ANGLE_TABLE = [
  { key: 'JIS-G-3192:2024:L 25\u00d725\u00d73', size: 'L 25\u00d725\u00d73', a: 25, b: 25, thickness: 3, innerRadius: 4, tipRadius: 2, areaCm2: 1.427, massKgPerM: 1.12, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 30\u00d730\u00d73', size: 'L 30\u00d730\u00d73', a: 30, b: 30, thickness: 3, innerRadius: 4, tipRadius: 2, areaCm2: 1.727, massKgPerM: 1.36, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 40\u00d740\u00d73', size: 'L 40\u00d740\u00d73', a: 40, b: 40, thickness: 3, innerRadius: 4.5, tipRadius: 2, areaCm2: 2.336, massKgPerM: 1.83, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 40\u00d740\u00d75', size: 'L 40\u00d740\u00d75', a: 40, b: 40, thickness: 5, innerRadius: 4.5, tipRadius: 3, areaCm2: 3.755, massKgPerM: 2.95, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 45\u00d745\u00d74', size: 'L 45\u00d745\u00d74', a: 45, b: 45, thickness: 4, innerRadius: 6.5, tipRadius: 3, areaCm2: 3.492, massKgPerM: 2.74, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 45\u00d745\u00d75', size: 'L 45\u00d745\u00d75', a: 45, b: 45, thickness: 5, innerRadius: 6.5, tipRadius: 3, areaCm2: 4.302, massKgPerM: 3.38, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 50\u00d750\u00d74', size: 'L 50\u00d750\u00d74', a: 50, b: 50, thickness: 4, innerRadius: 6.5, tipRadius: 3, areaCm2: 3.892, massKgPerM: 3.06, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 50\u00d750\u00d75', size: 'L 50\u00d750\u00d75', a: 50, b: 50, thickness: 5, innerRadius: 6.5, tipRadius: 3, areaCm2: 4.802, massKgPerM: 3.77, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 50\u00d750\u00d76', size: 'L 50\u00d750\u00d76', a: 50, b: 50, thickness: 6, innerRadius: 6.5, tipRadius: 4.5, areaCm2: 5.644, massKgPerM: 4.43, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 60\u00d760\u00d74', size: 'L 60\u00d760\u00d74', a: 60, b: 60, thickness: 4, innerRadius: 6.5, tipRadius: 3, areaCm2: 4.692, massKgPerM: 3.68, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 60\u00d760\u00d75', size: 'L 60\u00d760\u00d75', a: 60, b: 60, thickness: 5, innerRadius: 6.5, tipRadius: 3, areaCm2: 5.802, massKgPerM: 4.55, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 65\u00d765\u00d75', size: 'L 65\u00d765\u00d75', a: 65, b: 65, thickness: 5, innerRadius: 8.5, tipRadius: 3, areaCm2: 6.367, massKgPerM: 5.0, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 65\u00d765\u00d76', size: 'L 65\u00d765\u00d76', a: 65, b: 65, thickness: 6, innerRadius: 8.5, tipRadius: 4, areaCm2: 7.527, massKgPerM: 5.91, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 65\u00d765\u00d78', size: 'L 65\u00d765\u00d78', a: 65, b: 65, thickness: 8, innerRadius: 8.5, tipRadius: 6, areaCm2: 9.761, massKgPerM: 7.66, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 70\u00d770\u00d76', size: 'L 70\u00d770\u00d76', a: 70, b: 70, thickness: 6, innerRadius: 8.5, tipRadius: 4, areaCm2: 8.127, massKgPerM: 6.38, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 75\u00d775\u00d76', size: 'L 75\u00d775\u00d76', a: 75, b: 75, thickness: 6, innerRadius: 8.5, tipRadius: 4, areaCm2: 8.727, massKgPerM: 6.85, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 75\u00d775\u00d79', size: 'L 75\u00d775\u00d79', a: 75, b: 75, thickness: 9, innerRadius: 8.5, tipRadius: 6, areaCm2: 12.69, massKgPerM: 9.96, verified: false, note: 'r1: JIS G 3192 原案 表8は8.5、対照表は9。原案の寸法を保持、要確認' },
  { key: 'JIS-G-3192:2024:L 75\u00d775\u00d712', size: 'L 75\u00d775\u00d712', a: 75, b: 75, thickness: 12, innerRadius: 8.5, tipRadius: 6, areaCm2: 16.56, massKgPerM: 13.0, verified: false, note: 'r1: JIS G 3192 原案 表8は8.5、対照表は9。原案の寸法を保持、要確認' },
  { key: 'JIS-G-3192:2024:L 80\u00d780\u00d76', size: 'L 80\u00d780\u00d76', a: 80, b: 80, thickness: 6, innerRadius: 8.5, tipRadius: 4, areaCm2: 9.327, massKgPerM: 7.32, verified: false, note: 'r1: JIS G 3192 原案 表8は8.5、対照表は9。原案の寸法を保持、要確認' },
  { key: 'JIS-G-3192:2024:L 90\u00d790\u00d76', size: 'L 90\u00d790\u00d76', a: 90, b: 90, thickness: 6, innerRadius: 10, tipRadius: 5, areaCm2: 10.55, massKgPerM: 8.28, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 90\u00d790\u00d77', size: 'L 90\u00d790\u00d77', a: 90, b: 90, thickness: 7, innerRadius: 10, tipRadius: 5, areaCm2: 12.22, massKgPerM: 9.59, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 90\u00d790\u00d710', size: 'L 90\u00d790\u00d710', a: 90, b: 90, thickness: 10, innerRadius: 10, tipRadius: 7, areaCm2: 17.0, massKgPerM: 13.3, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 90\u00d790\u00d713', size: 'L 90\u00d790\u00d713', a: 90, b: 90, thickness: 13, innerRadius: 10, tipRadius: 7, areaCm2: 21.71, massKgPerM: 17.0, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 100\u00d7100\u00d77', size: 'L 100\u00d7100\u00d77', a: 100, b: 100, thickness: 7, innerRadius: 10, tipRadius: 5, areaCm2: 13.62, massKgPerM: 10.7, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 100\u00d7100\u00d710', size: 'L 100\u00d7100\u00d710', a: 100, b: 100, thickness: 10, innerRadius: 10, tipRadius: 7, areaCm2: 19.0, massKgPerM: 14.9, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:L 100\u00d7100\u00d713', size: 'L 100\u00d7100\u00d713', a: 100, b: 100, thickness: 13, innerRadius: 10, tipRadius: 7, areaCm2: 24.31, massKgPerM: 19.1, verified: false, note: 'r2: JIS G 3192 原案 表8は7、対照表は9。原案の寸法を保持、要確認' },
  { key: 'JIS-G-3192:2024:L 120×120×8', size: 'L 120×120×8', a: 120, b: 120, thickness: 8, innerRadius: 12, tipRadius: 5, areaCm2: 18.76, massKgPerM: 14.7, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 130×130×9', size: 'L 130×130×9', a: 130, b: 130, thickness: 9, innerRadius: 12, tipRadius: 6, areaCm2: 22.74, massKgPerM: 17.9, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 130×130×12', size: 'L 130×130×12', a: 130, b: 130, thickness: 12, innerRadius: 12, tipRadius: 8.5, areaCm2: 29.76, massKgPerM: 23.4, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 130×130×15', size: 'L 130×130×15', a: 130, b: 130, thickness: 15, innerRadius: 12, tipRadius: 8.5, areaCm2: 36.75, massKgPerM: 28.8, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 150×150×12', size: 'L 150×150×12', a: 150, b: 150, thickness: 12, innerRadius: 14, tipRadius: 7, areaCm2: 34.77, massKgPerM: 27.3, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 150×150×15', size: 'L 150×150×15', a: 150, b: 150, thickness: 15, innerRadius: 14, tipRadius: 10, areaCm2: 42.74, massKgPerM: 33.6, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 150×150×19', size: 'L 150×150×19', a: 150, b: 150, thickness: 19, innerRadius: 14, tipRadius: 10, areaCm2: 53.38, massKgPerM: 41.9, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 175×175×12', size: 'L 175×175×12', a: 175, b: 175, thickness: 12, innerRadius: 15, tipRadius: 11, areaCm2: 40.52, massKgPerM: 31.8, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 175×175×15', size: 'L 175×175×15', a: 175, b: 175, thickness: 15, innerRadius: 15, tipRadius: 11, areaCm2: 50.21, massKgPerM: 39.4, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 200×200×15', size: 'L 200×200×15', a: 200, b: 200, thickness: 15, innerRadius: 17, tipRadius: 12, areaCm2: 57.75, massKgPerM: 45.3, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 200×200×20', size: 'L 200×200×20', a: 200, b: 200, thickness: 20, innerRadius: 17, tipRadius: 12, areaCm2: 76.00, massKgPerM: 59.7, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 200×200×25', size: 'L 200×200×25', a: 200, b: 200, thickness: 25, innerRadius: 17, tipRadius: 12, areaCm2: 93.75, massKgPerM: 73.6, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 250×250×25', size: 'L 250×250×25', a: 250, b: 250, thickness: 25, innerRadius: 24, tipRadius: 12, areaCm2: 119.4, massKgPerM: 93.7, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
  { key: 'JIS-G-3192:2024:L 250×250×35', size: 'L 250×250×35', a: 250, b: 250, thickness: 35, innerRadius: 24, tipRadius: 18, areaCm2: 162.6, massKgPerM: 128, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 8' },
] as const satisfies readonly EqualAngleRow[];

export const CHANNEL_TABLE = [
  { key: 'JIS-G-3192:2024:[ 75\u00d740\u00d75\u00d77', size: '[ 75\u00d740\u00d75\u00d77', height: 75, width: 40, webThickness: 5, flangeThickness: 7, innerRadius: 8, tipRadius: 4, areaCm2: 8.818, massKgPerM: 6.92, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 100\u00d750\u00d75\u00d77.5', size: '[ 100\u00d750\u00d75\u00d77.5', height: 100, width: 50, webThickness: 5, flangeThickness: 7.5, innerRadius: 8, tipRadius: 4, areaCm2: 11.92, massKgPerM: 9.36, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 125\u00d765\u00d76\u00d78', size: '[ 125\u00d765\u00d76\u00d78', height: 125, width: 65, webThickness: 6, flangeThickness: 8, innerRadius: 8, tipRadius: 4, areaCm2: 17.11, massKgPerM: 13.4, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 150\u00d775\u00d76.5\u00d710', size: '[ 150\u00d775\u00d76.5\u00d710', height: 150, width: 75, webThickness: 6.5, flangeThickness: 10, innerRadius: 10, tipRadius: 5, areaCm2: 23.71, massKgPerM: 18.6, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 150\u00d775\u00d79\u00d712.5', size: '[ 150\u00d775\u00d79\u00d712.5', height: 150, width: 75, webThickness: 9, flangeThickness: 12.5, innerRadius: 15, tipRadius: 7.5, areaCm2: 30.59, massKgPerM: 24.0, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 180\u00d775\u00d77\u00d710.5', size: '[ 180\u00d775\u00d77\u00d710.5', height: 180, width: 75, webThickness: 7, flangeThickness: 10.5, innerRadius: 11, tipRadius: 5.5, areaCm2: 27.2, massKgPerM: 21.4, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 200\u00d780\u00d77.5\u00d711', size: '[ 200\u00d780\u00d77.5\u00d711', height: 200, width: 80, webThickness: 7.5, flangeThickness: 11, innerRadius: 12, tipRadius: 6, areaCm2: 31.33, massKgPerM: 24.6, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 200\u00d790\u00d78\u00d713.5', size: '[ 200\u00d790\u00d78\u00d713.5', height: 200, width: 90, webThickness: 8, flangeThickness: 13.5, innerRadius: 14, tipRadius: 7, areaCm2: 38.65, massKgPerM: 30.3, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:[ 250×90×9×13', size: '[ 250×90×9×13', height: 250, width: 90, webThickness: 9, flangeThickness: 13, innerRadius: 14, tipRadius: 7, areaCm2: 44.07, massKgPerM: 34.6, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 250×90×11×14.5', size: '[ 250×90×11×14.5', height: 250, width: 90, webThickness: 11, flangeThickness: 14.5, innerRadius: 17, tipRadius: 8.5, areaCm2: 51.17, massKgPerM: 40.2, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 300×90×9×13', size: '[ 300×90×9×13', height: 300, width: 90, webThickness: 9, flangeThickness: 13, innerRadius: 14, tipRadius: 7, areaCm2: 48.57, massKgPerM: 38.1, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 300×90×10×15.5', size: '[ 300×90×10×15.5', height: 300, width: 90, webThickness: 10, flangeThickness: 15.5, innerRadius: 19, tipRadius: 9.5, areaCm2: 55.74, massKgPerM: 43.8, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 300×90×12×16', size: '[ 300×90×12×16', height: 300, width: 90, webThickness: 12, flangeThickness: 16, innerRadius: 19, tipRadius: 9.5, areaCm2: 61.90, massKgPerM: 48.6, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 380×100×10.5×16', size: '[ 380×100×10.5×16', height: 380, width: 100, webThickness: 10.5, flangeThickness: 16, innerRadius: 18, tipRadius: 9, areaCm2: 69.39, massKgPerM: 54.5, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 380×100×13×16.5', size: '[ 380×100×13×16.5', height: 380, width: 100, webThickness: 13, flangeThickness: 16.5, innerRadius: 18, tipRadius: 9, areaCm2: 78.96, massKgPerM: 62.0, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
  { key: 'JIS-G-3192:2024:[ 380×100×13×20', size: '[ 380×100×13×20', height: 380, width: 100, webThickness: 13, flangeThickness: 20, innerRadius: 24, tipRadius: 12, areaCm2: 85.71, massKgPerM: 67.3, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 12' },
] as const satisfies readonly ChannelRow[];

export const H_BEAM_TABLE = [
  { key: 'JIS-G-3192:2024:H 100\u00d7100\u00d76\u00d78', size: 'H 100\u00d7100\u00d76\u00d78', height: 100, width: 100, webThickness: 6, flangeThickness: 8, innerRadius: 8, areaCm2: 21.59, massKgPerM: 16.9, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:H 125\u00d7125\u00d76.5\u00d79', size: 'H 125\u00d7125\u00d76.5\u00d79', height: 125, width: 125, webThickness: 6.5, flangeThickness: 9, innerRadius: 8, areaCm2: 30.0, massKgPerM: 23.6, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:H 150\u00d7150\u00d77\u00d710', size: 'H 150\u00d7150\u00d77\u00d710', height: 150, width: 150, webThickness: 7, flangeThickness: 10, innerRadius: 8, areaCm2: 39.65, massKgPerM: 31.1, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:H 175\u00d7175\u00d77.5\u00d711', size: 'H 175\u00d7175\u00d77.5\u00d711', height: 175, width: 175, webThickness: 7.5, flangeThickness: 11, innerRadius: 13, areaCm2: 51.43, massKgPerM: 40.4, verified: false, note: 'JIS G 3192 原案 表15の値。二次資料に対応行がなく要確認' },
  { key: 'JIS-G-3192:2024:H 200\u00d7200\u00d78\u00d712', size: 'H 200\u00d7200\u00d78\u00d712', height: 200, width: 200, webThickness: 8, flangeThickness: 12, innerRadius: 13, areaCm2: 63.53, massKgPerM: 49.9, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:H 250\u00d7250\u00d79\u00d714', size: 'H 250\u00d7250\u00d79\u00d714', height: 250, width: 250, webThickness: 9, flangeThickness: 14, innerRadius: 13, areaCm2: 91.43, massKgPerM: 71.8, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:H 300\u00d7300\u00d710\u00d715', size: 'H 300\u00d7300\u00d710\u00d715', height: 300, width: 300, webThickness: 10, flangeThickness: 15, innerRadius: 13, areaCm2: 118.5, massKgPerM: 93.0, verified: true, note: '' },
  { key: 'JIS-G-3192:2024:H 100×50×5×7', size: 'H 100×50×5×7', height: 100, width: 50, webThickness: 5, flangeThickness: 7, innerRadius: 8, areaCm2: 11.85, massKgPerM: 9.30, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-01; series=100×50' },
  { key: 'JIS-G-3192:2024:H 125×60×6×8', size: 'H 125×60×6×8', height: 125, width: 60, webThickness: 6, flangeThickness: 8, innerRadius: 8, areaCm2: 16.69, massKgPerM: 13.1, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-03; series=125×60' },
  { key: 'JIS-G-3192:2024:H 150×75×5×7', size: 'H 150×75×5×7', height: 150, width: 75, webThickness: 5, flangeThickness: 7, innerRadius: 8, areaCm2: 17.85, massKgPerM: 14.0, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-05; series=150×75' },
  { key: 'JIS-G-3192:2024:H 148×100×6×9', size: 'H 148×100×6×9', height: 148, width: 100, webThickness: 6, flangeThickness: 9, innerRadius: 8, areaCm2: 26.35, massKgPerM: 20.7, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-06; series=150×100' },
  { key: 'JIS-G-3192:2024:H 175×90×5×8', size: 'H 175×90×5×8', height: 175, width: 90, webThickness: 5, flangeThickness: 8, innerRadius: 8, areaCm2: 22.90, massKgPerM: 18.0, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-08; series=175×90' },
  { key: 'JIS-G-3192:2024:H 198×99×4.5×7', size: 'H 198×99×4.5×7', height: 198, width: 99, webThickness: 4.5, flangeThickness: 7, innerRadius: 8, areaCm2: 22.69, massKgPerM: 17.8, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-10; series=200×100; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 200×100×5.5×8', size: 'H 200×100×5.5×8', height: 200, width: 100, webThickness: 5.5, flangeThickness: 8, innerRadius: 8, areaCm2: 26.67, massKgPerM: 20.9, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-11; series=200×100' },
  { key: 'JIS-G-3192:2024:H 194×150×6×9', size: 'H 194×150×6×9', height: 194, width: 150, webThickness: 6, flangeThickness: 9, innerRadius: 8, areaCm2: 38.11, massKgPerM: 29.9, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-12; series=200×150' },
  { key: 'JIS-G-3192:2024:H 248×124×5×8', size: 'H 248×124×5×8', height: 248, width: 124, webThickness: 5, flangeThickness: 8, innerRadius: 8, areaCm2: 31.99, massKgPerM: 25.1, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-14; series=250×125; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 250×125×6×9', size: 'H 250×125×6×9', height: 250, width: 125, webThickness: 6, flangeThickness: 9, innerRadius: 8, areaCm2: 36.97, massKgPerM: 29.0, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-15; series=250×125' },
  { key: 'JIS-G-3192:2024:H 244×175×7×11', size: 'H 244×175×7×11', height: 244, width: 175, webThickness: 7, flangeThickness: 11, innerRadius: 13, areaCm2: 55.49, massKgPerM: 43.6, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-16; series=250×175' },
  { key: 'JIS-G-3192:2024:H 298×149×5.5×8', size: 'H 298×149×5.5×8', height: 298, width: 149, webThickness: 5.5, flangeThickness: 8, innerRadius: 13, areaCm2: 40.80, massKgPerM: 32.0, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-18; series=300×150; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 300×150×6.5×9', size: 'H 300×150×6.5×9', height: 300, width: 150, webThickness: 6.5, flangeThickness: 9, innerRadius: 13, areaCm2: 46.78, massKgPerM: 36.7, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-19; series=300×150' },
  { key: 'JIS-G-3192:2024:H 294×200×8×12', size: 'H 294×200×8×12', height: 294, width: 200, webThickness: 8, flangeThickness: 12, innerRadius: 13, areaCm2: 71.05, massKgPerM: 55.8, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-20; series=300×200' },
  { key: 'JIS-G-3192:2024:H 346×174×6×9', size: 'H 346×174×6×9', height: 346, width: 174, webThickness: 6, flangeThickness: 9, innerRadius: 13, areaCm2: 52.45, massKgPerM: 41.2, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-22; series=350×175; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 350×175×7×11', size: 'H 350×175×7×11', height: 350, width: 175, webThickness: 7, flangeThickness: 11, innerRadius: 13, areaCm2: 62.91, massKgPerM: 49.4, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-23; series=350×175' },
  { key: 'JIS-G-3192:2024:H 340×250×9×14', size: 'H 340×250×9×14', height: 340, width: 250, webThickness: 9, flangeThickness: 14, innerRadius: 13, areaCm2: 99.53, massKgPerM: 78.1, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-24; series=350×250' },
  { key: 'JIS-G-3192:2024:H 350×350×12×19', size: 'H 350×350×12×19', height: 350, width: 350, webThickness: 12, flangeThickness: 19, innerRadius: 13, areaCm2: 171.9, massKgPerM: 135, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-25; series=350×350' },
  { key: 'JIS-G-3192:2024:H 396×199×7×11', size: 'H 396×199×7×11', height: 396, width: 199, webThickness: 7, flangeThickness: 11, innerRadius: 13, areaCm2: 71.41, massKgPerM: 56.1, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-26; series=400×200; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 400×200×8×13', size: 'H 400×200×8×13', height: 400, width: 200, webThickness: 8, flangeThickness: 13, innerRadius: 13, areaCm2: 83.37, massKgPerM: 65.4, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-27; series=400×200' },
  { key: 'JIS-G-3192:2024:H 390×300×10×16', size: 'H 390×300×10×16', height: 390, width: 300, webThickness: 10, flangeThickness: 16, innerRadius: 13, areaCm2: 133.3, massKgPerM: 105, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-28; series=400×300' },
  { key: 'JIS-G-3192:2024:H 400×400×13×21', size: 'H 400×400×13×21', height: 400, width: 400, webThickness: 13, flangeThickness: 21, innerRadius: 22, areaCm2: 218.7, massKgPerM: 172, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-29; series=400×400' },
  { key: 'JIS-G-3192:2024:H 414×405×18×28', size: 'H 414×405×18×28', height: 414, width: 405, webThickness: 18, flangeThickness: 28, innerRadius: 22, areaCm2: 295.4, massKgPerM: 232, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-30; series=400×400; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 428×407×20×35', size: 'H 428×407×20×35', height: 428, width: 407, webThickness: 20, flangeThickness: 35, innerRadius: 22, areaCm2: 360.7, massKgPerM: 283, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-31; series=400×400; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 458×417×30×50', size: 'H 458×417×30×50', height: 458, width: 417, webThickness: 30, flangeThickness: 50, innerRadius: 22, areaCm2: 528.6, massKgPerM: 415, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-32; series=400×400; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 498×432×45×70', size: 'H 498×432×45×70', height: 498, width: 432, webThickness: 45, flangeThickness: 70, innerRadius: 22, areaCm2: 770.1, massKgPerM: 605, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-33; series=400×400; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 446×199×8×12', size: 'H 446×199×8×12', height: 446, width: 199, webThickness: 8, flangeThickness: 12, innerRadius: 13, areaCm2: 82.97, massKgPerM: 65.1, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-34; series=450×200; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 450×200×9×14', size: 'H 450×200×9×14', height: 450, width: 200, webThickness: 9, flangeThickness: 14, innerRadius: 13, areaCm2: 95.43, massKgPerM: 74.9, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-35; series=450×200' },
  { key: 'JIS-G-3192:2024:H 440×300×11×18', size: 'H 440×300×11×18', height: 440, width: 300, webThickness: 11, flangeThickness: 18, innerRadius: 13, areaCm2: 153.9, massKgPerM: 121, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-36; series=450×300' },
  { key: 'JIS-G-3192:2024:H 496×199×9×14', size: 'H 496×199×9×14', height: 496, width: 199, webThickness: 9, flangeThickness: 14, innerRadius: 13, areaCm2: 99.29, massKgPerM: 77.9, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-37; series=500×200; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 500×200×10×16', size: 'H 500×200×10×16', height: 500, width: 200, webThickness: 10, flangeThickness: 16, innerRadius: 13, areaCm2: 112.3, massKgPerM: 88.2, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-38; series=500×200' },
  { key: 'JIS-G-3192:2024:H 482×300×11×15', size: 'H 482×300×11×15', height: 482, width: 300, webThickness: 11, flangeThickness: 15, innerRadius: 13, areaCm2: 141.2, massKgPerM: 111, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-39; series=500×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 488×300×11×18', size: 'H 488×300×11×18', height: 488, width: 300, webThickness: 11, flangeThickness: 18, innerRadius: 13, areaCm2: 159.2, massKgPerM: 125, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-40; series=500×300' },
  { key: 'JIS-G-3192:2024:H 596×199×10×15', size: 'H 596×199×10×15', height: 596, width: 199, webThickness: 10, flangeThickness: 15, innerRadius: 13, areaCm2: 117.8, massKgPerM: 92.5, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-41; series=600×200; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 600×200×11×17', size: 'H 600×200×11×17', height: 600, width: 200, webThickness: 11, flangeThickness: 17, innerRadius: 13, areaCm2: 131.7, massKgPerM: 103, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-42; series=600×200' },
  { key: 'JIS-G-3192:2024:H 582×300×12×17', size: 'H 582×300×12×17', height: 582, width: 300, webThickness: 12, flangeThickness: 17, innerRadius: 13, areaCm2: 169.2, massKgPerM: 133, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-43; series=600×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 588×300×12×20', size: 'H 588×300×12×20', height: 588, width: 300, webThickness: 12, flangeThickness: 20, innerRadius: 13, areaCm2: 187.2, massKgPerM: 147, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-44; series=600×300' },
  { key: 'JIS-G-3192:2024:H 594×302×14×23', size: 'H 594×302×14×23', height: 594, width: 302, webThickness: 14, flangeThickness: 23, innerRadius: 13, areaCm2: 217.1, massKgPerM: 170, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-45; series=600×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 692×300×13×20', size: 'H 692×300×13×20', height: 692, width: 300, webThickness: 13, flangeThickness: 20, innerRadius: 18, areaCm2: 207.5, massKgPerM: 163, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-46; series=700×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 700×300×13×24', size: 'H 700×300×13×24', height: 700, width: 300, webThickness: 13, flangeThickness: 24, innerRadius: 18, areaCm2: 231.5, massKgPerM: 182, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-47; series=700×300' },
  { key: 'JIS-G-3192:2024:H 792×300×14×22', size: 'H 792×300×14×22', height: 792, width: 300, webThickness: 14, flangeThickness: 22, innerRadius: 18, areaCm2: 239.5, massKgPerM: 188, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-48; series=800×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 800×300×14×26', size: 'H 800×300×14×26', height: 800, width: 300, webThickness: 14, flangeThickness: 26, innerRadius: 18, areaCm2: 263.5, massKgPerM: 207, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-49; series=800×300' },
  { key: 'JIS-G-3192:2024:H 890×299×15×23', size: 'H 890×299×15×23', height: 890, width: 299, webThickness: 15, flangeThickness: 23, innerRadius: 18, areaCm2: 266.9, massKgPerM: 210, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-50; series=900×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 900×300×16×28', size: 'H 900×300×16×28', height: 900, width: 300, webThickness: 16, flangeThickness: 28, innerRadius: 18, areaCm2: 305.8, massKgPerM: 240, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-51; series=900×300' },
  { key: 'JIS-G-3192:2024:H 912×302×18×34', size: 'H 912×302×18×34', height: 912, width: 302, webThickness: 18, flangeThickness: 34, innerRadius: 18, areaCm2: 360.1, massKgPerM: 283, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-52; series=900×300; ＊印（汎用品以外）' },
  { key: 'JIS-G-3192:2024:H 918×303×19×37', size: 'H 918×303×19×37', height: 918, width: 303, webThickness: 19, flangeThickness: 37, innerRadius: 18, areaCm2: 387.4, massKgPerM: 304, verified: true, note: 'JIS G 3192 原案 2024-07-24 表 15; T15-53; series=900×300; ＊印（汎用品以外）' },
] as const satisfies readonly HBeamRow[];

const STEEL_DENSITY_KG_PER_M3 = 7_850;

/** Convert a cross-sectional area in cm2 to steel mass per metre. */
export function sectionMassFromArea(areaCm2: number): number {
  return areaCm2 * 1e-4 * STEEL_DENSITY_KG_PER_M3;
}

export function findEqualAngle(size: string): EqualAngleRow | undefined {
  return EQUAL_ANGLE_TABLE.find((row) => row.size === size);
}

export function findChannel(size: string): ChannelRow | undefined {
  return CHANNEL_TABLE.find((row) => row.size === size);
}

export function findHBeam(size: string): HBeamRow | undefined {
  return H_BEAM_TABLE.find((row) => row.size === size);
}
