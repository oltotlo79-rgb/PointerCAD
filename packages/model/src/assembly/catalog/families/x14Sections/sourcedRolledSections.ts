import { exceedsMagnitude } from '../../../../numericTolerance.js';
import { nominalLightChannelProfile, nominalUnequalAngleProfile, sourcedEqualAngleProfile, sourcedRolledChannelProfile } from './sectionGeometry.js';

const ANGLES = new Map<string, readonly [number, number, number, number]>([
  // 公表の等辺山形鋼断面性能表の内隅半径と端部半径。
  ["L 20×20×3", [20, 3, 4, 2]],
  ["L 30×30×5", [30, 5, 4, 2]],
  ["L 25×25×3", [25, 3, 4, 2]],
  ["L 30×30×3", [30, 3, 4, 2]],
  ["L 40×40×3", [40, 3, 4.5, 2]],
  ["L 40×40×5", [40, 5, 4.5, 3]],
  ["L 45×45×4", [45, 4, 6.5, 3]],
  ["L 45×45×5", [45, 5, 6.5, 3]],
  ["L 50×50×4", [50, 4, 6.5, 3]],
  ["L 50×50×5", [50, 5, 6.5, 3]],
  ["L 50×50×6", [50, 6, 6.5, 4.5]],
  ["L 60×60×4", [60, 4, 6.5, 3]],
  ["L 60×60×5", [60, 5, 6.5, 3]],
  ["L 65×65×5", [65, 5, 8.5, 3]],
  ["L 65×65×6", [65, 6, 8.5, 4]],
  ["L 65×65×8", [65, 8, 8.5, 6]],
  ["L 70×70×6", [70, 6, 8.5, 4]],
  ["L 75×75×6", [75, 6, 8.5, 4]],
  ["L 75×75×9", [75, 9, 8.5, 6]],
  ["L 75×75×12", [75, 12, 8.5, 6]],
  ["L 80×80×6", [80, 6, 8.5, 4]],
  ["L 90×90×6", [90, 6, 10, 5]],
  ["L 90×90×7", [90, 7, 10, 5]],
  ["L 90×90×10", [90, 10, 10, 7]],
  ["L 90×90×13", [90, 13, 10, 7]],
  ["L 100×100×7", [100, 7, 10, 5]],
  ["L 100×100×10", [100, 10, 10, 7]],
  ["L 100×100×13", [100, 13, 10, 7]],
  ["L 120×120×8", [120, 8, 12, 5]],
  ["L 130×130×9", [130, 9, 12, 6]],
  ["L 130×130×12", [130, 12, 12, 8.5]],
  ["L 130×130×15", [130, 15, 12, 8.5]],
  ["L 150×150×12", [150, 12, 14, 7]],
  ["L 150×150×15", [150, 15, 14, 10]],
  ["L 150×150×19", [150, 19, 14, 10]],
  ["L 175×175×12", [175, 12, 15, 11]],
  ["L 175×175×15", [175, 15, 15, 11]],
  ["L 200×200×15", [200, 15, 17, 12]],
  ["L 200×200×20", [200, 20, 17, 12]],
  ["L 200×200×25", [200, 25, 17, 12]],
  ["L 250×250×25", [250, 25, 24, 12]],
  ["L 250×250×35", [250, 35, 24, 18]],
]);

const CHANNELS = new Map<string, readonly [number, number, number, number, number, number]>([
  ["[ 75×40×5×7", [75, 40, 5, 7, 8, 4]],
  ["[ 100×50×5×7.5", [100, 50, 5, 7.5, 8, 4]],
  ["[ 125×65×6×8", [125, 65, 6, 8, 8, 4]],
  ["[ 150×75×6.5×10", [150, 75, 6.5, 10, 10, 5]],
  ["[ 150×75×9×12.5", [150, 75, 9, 12.5, 15, 7.5]],
  ["[ 180×75×7×10.5", [180, 75, 7, 10.5, 11, 5.5]],
  ["[ 200×80×7.5×11", [200, 80, 7.5, 11, 12, 6]],
  ["[ 200×90×8×13.5", [200, 90, 8, 13.5, 14, 7]],
  ["[ 250×90×9×13", [250, 90, 9, 13, 14, 7]],
  ["[ 250×90×11×14.5", [250, 90, 11, 14.5, 17, 8.5]],
  ["[ 300×90×9×13", [300, 90, 9, 13, 14, 7]],
  ["[ 300×90×10×15.5", [300, 90, 10, 15.5, 19, 9.5]],
  ["[ 300×90×12×16", [300, 90, 12, 16, 19, 9.5]],
  ["[ 380×100×10.5×16", [380, 100, 10.5, 16, 18, 9]],
  ["[ 380×100×13×16.5", [380, 100, 13, 16.5, 18, 9]],
  ["[ 380×100×13×20", [380, 100, 13, 20, 24, 12]],
]);

const LIGHT_CHANNELS = new Map<string, readonly [number, number, number, number]>([
  ["[ 40×20×20×1.6", [40, 20, 1.6, 1.196]],
  ["[ 40×20×20×2.3", [40, 20, 2.3, 1.666]],
  ["[ 250×75×75×4.5", [250, 75, 4.5, 17.33]],
]);

export function sourcedRolledSection(catalog: string, size: string) {
  // 公表断面表の内隅半径は 8.5 mm、単位質量は 5.67 kg/m。
  if (catalog === 'unequalAngle' && size === 'L 75×50×6') {
    const profile = nominalUnequalAngleProfile(75, 50, 6, 8.5, 4);
    if (exceedsMagnitude(profile.areaMm2 - 722.7, 0.1)) throw new Error('Unequal angle area differs from source table');
    return profile;
  }
  if (catalog === 'lightChannel') {
    const row = LIGHT_CHANNELS.get(size);
    if (row === undefined) return null;
    const [height, width, thickness, areaCm2] = row;
    const profile = nominalLightChannelProfile(height, width, width, thickness);
    if (exceedsMagnitude(profile.areaMm2 - areaCm2 * 100, 0.5)) throw new Error('Light channel area differs from source table');
    return profile;
  }
  if (catalog === 'equalAngle') {
    const row = ANGLES.get(size);
    if (row !== undefined) return { ...sourcedEqualAngleProfile(...row), holes: [] };
  }
  if (catalog === 'channel') {
    const row = CHANNELS.get(size);
    if (row !== undefined) return { ...sourcedRolledChannelProfile(...row), holes: [] };
  }
  return null;
}
