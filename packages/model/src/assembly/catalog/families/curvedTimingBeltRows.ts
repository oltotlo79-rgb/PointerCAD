// JIS B 1857-1:2015
export const H_BELT_DATA = [
  { profile: 'H3M', pitch: 3, totalHeight: 2.4, toothHeight: 1.17, centerOffset: 0.030, centerDepth: 0.311, crownRadius: 0.86, rootRadius: 0.31, landOffset: 0.381, firstPulleyTeeth: 14,
    nominalWidths: [6, 10, 15],
    series: [40, 52, 112, 159, 216, 224, 500] },
  { profile: 'H5M', pitch: 5, totalHeight: 3.8, toothHeight: 2.06, centerOffset: 0.050, centerDepth: 0.561, crownRadius: 1.50, rootRadius: 0.41, landOffset: 0.572, firstPulleyTeeth: 14,
    nominalWidths: [9, 15, 25],
    series: [36, 45, 59, 60, 70, 75, 80, 82, 84, 90, 93, 95, 100, 104, 120, 134, 148, 154, 160, 184, 190, 193, 210, 254, 284, 338, 360, 400] },
  { profile: 'H8M', pitch: 8, totalHeight: 6.0, toothHeight: 3.38, centerOffset: 0.089, centerDepth: 0.787, crownRadius: 2.59, rootRadius: 0.76, landOffset: 0.686, firstPulleyTeeth: 22,
    nominalWidths: [20, 30, 50, 85],
    series: [53, 60, 70, 75, 80, 85, 90, 95, 100, 105, 107, 110, 112, 115, 120, 125, 130, 132, 133, 135, 140, 144, 145, 150, 153, 156, 158, 160, 163, 165, 170, 174, 175, 178, 180, 185, 190, 200, 210, 220, 225, 238, 242, 250, 263, 270, 280, 284, 300, 313, 325, 350, 381, 400, 410, 450] },
] as const;
