import type { CatalogItemRow } from '../catalog/types.js';
import type { DriveRecord } from './driveRecord.js';
import { chainPlateLayout, type DriveShapeSpec } from './driveShapeTypes.js';
import { curvedTimingTooth, roundedTimingTooth } from './roundedTimingTooth.js';

/** 行の寸法 1 つ。無い・有限でない時は null。 */
function dimension(row: CatalogItemRow, key: string): number | null {
  const value = row.dims[key];
  return value !== undefined && Number.isFinite(value) ? value : null;
}

/** 行の鍵の値を全部読む。1 つでも欠ければ null。 */
function dimensions<Key extends string>(row: CatalogItemRow, keys: readonly Key[]): Readonly<Record<Key, number>> | null {
  const entries: (readonly [Key, number])[] = [];
  for (const key of keys) {
    const value = dimension(row, key);
    if (value === null) return null;
    entries.push([key, value]);
  }
  return Object.fromEntries(entries) as Record<Key, number>;
}

/** 行のピッチ(mm。歯付きベルトとローラチェーンの行)。無い・正でない時は null。 */
export function driveRowPitch(row: CatalogItemRow): number | null {
  const pitch = dimension(row, 'pitch');
  return pitch !== null && pitch > 0 ? pitch : null;
}

/** 掛ける物ごとに選ぶ値(歯付きベルトは幅 mm、V リブドベルトはリブの数)。 */
interface DriveShapeChoice {
  readonly width?: number;
  readonly ribCount?: number;
}

/** 行の寸法と選ぶ値から、形(Q-03)の寸法。欠けた時は null(値の範囲は形の側が確かめる)。 */
export function driveRowSpec(kind: DriveRecord['kind'], row: CatalogItemRow, choice: DriveShapeChoice): DriveShapeSpec | null {
  switch (kind) {
    case 'timingBelt': {
      const curved = dimensions(row, ['toothCenterOffset', 'toothCenterDepth', 'toothCrownRadius', 'toothRootRadius',
        'backOffset', 'landOffset']);
      if (curved !== null && choice.width !== undefined) {
        const tooth = curvedTimingTooth(curved.toothCenterOffset, curved.toothCenterDepth, curved.toothCrownRadius, curved.toothRootRadius);
        return tooth === null ? null : { kind, width: choice.width, backOffset: curved.backOffset, landOffset: curved.landOffset, tooth };
      }
      const d = dimensions(row, ['backOffset', 'landOffset', 'toothBaseWidth', 'toothHeight', 'toothAngle']);
      if (d === null || choice.width === undefined) return null;
      const radii = dimensions(row, ['toothRootRadius', 'toothTipRadius']);
      const tooth = radii === null
        ? { type: 'trapezoid' as const, baseWidth: d.toothBaseWidth, height: d.toothHeight, includedAngleDegrees: d.toothAngle }
        : roundedTimingTooth(d.toothBaseWidth, d.toothHeight, d.toothAngle, radii.toothRootRadius, radii.toothTipRadius);
      return tooth === null ? null : { kind, width: choice.width, backOffset: d.backOffset, landOffset: d.landOffset, tooth };
    }
    case 'vBelt': {
      const d = dimensions(row, ['topWidth', 'height', 'angle', 'lineDepth']);
      return d === null ? null
        : { kind, topWidth: d.topWidth, height: d.height, includedAngleDegrees: d.angle, lineDepth: d.lineDepth };
    }
    case 'vRibbedBelt': {
      const d = dimensions(row, ['ribPitch', 'ribHeight', 'backThickness', 'angle', 'lineDepth']);
      if (d === null || choice.ribCount === undefined) return null;
      return {
        kind, ribCount: choice.ribCount, ribPitch: d.ribPitch, ribHeight: d.ribHeight, backThickness: d.backThickness,
        includedAngleDegrees: d.angle, lineDepth: d.lineDepth,
      };
    }
    case 'rollerChain': {
      const d = dimensions(row, ['rollerDiameter', 'innerWidth', 'pinDiameter', 'bushingBore',
        'innerPlateThickness', 'outerPlateThickness', 'pinLength']);
      const layout = chainPlateLayout(row.dims);
      return d === null || layout === null ? null : { kind, ...d, ...layout };
    }
  }
}
