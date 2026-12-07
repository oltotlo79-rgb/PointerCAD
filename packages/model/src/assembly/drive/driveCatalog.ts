/**
 * ベルト・チェーンの命令(Q-04)が規格の表から寸法を受ける口。製品の口 `PRODUCT_DRIVE_CATALOG` の 2 か所が置き換え所。
 * 族の輪(`wheel`)は、歯付きプーリー(台形歯形)の族(P-07)の部品を返す。掛ける物の呼び(`profiles`)はまだ無い(歯付きベルトの行は
 * 規格の読みが揃っていない)ので、呼びが入るまで命令は押せない。
 *
 * - 呼び 1 つ = 掛ける物の族 1 つの行 1 つ(`DriveProfile`)。記録の designation.profile は行の鍵。
 * - 寸法は行の `dims` の鍵で受け取る。鍵の名前を読むのはこのファイルだけ(`driveRowSpec`・`driveRowPitch`。族の歯付きプーリーの
 *   歯数 `teeth` だけは、族の約束のファイル `timingPulleyWheel.ts` が読む)。単位は mm、角は度。
 *   歯付きベルト: pitch・backOffset・landOffset・toothBaseWidth・toothHeight・toothAngle(幅は呼びの `widths`)。
 *   V ベルト: topWidth・height・angle・lineDepth。V リブドベルト: ribPitch・ribHeight・backThickness・angle・lineDepth(リブの数は命令の欄)。
 *   ローラチェーン: pitch・rollerDiameter・innerWidth・pinDiameter・bushingBore・plateHeight・innerPlateThickness・outerPlateThickness・pinLength。
 * - 族のプーリー・スプロケットの部品は `wheel` が、部品の座標の中心・軸と大きさを返す(輪でない部品は null)。
 * 値は持たない(規格の値・製造元の名前を書かない)。欠けた鍵・有限でない値は形を作らない(null)。
 */

import type { Vec3 } from '../../sketch/vec3.js';
import { accessoryHostOf } from '../accessories/accessoryHost.js';
import { TIMING_PULLEY_FAMILY_ID, TIMING_PULLEY_WHEEL_FRAME, timingPulleyToothCount } from '../catalog/families/timingPulleyWheel.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import type { CatalogFamily, CatalogItemRow } from '../catalog/types.js';
import type { ComponentSource } from '../types.js';
import type { DriveRecord } from './driveRecord.js';
import type { DriveShapeSpec } from './driveShapeTypes.js';
import type { DriveWheelSize } from './driveTypes.js';

type DriveRecordKind = DriveRecord['kind'];

/** 呼び 1 つ。 */
export interface DriveProfile {
  readonly kind: DriveRecordKind;
  /** 作るベルト・コマの族(driveFamilies.ts で作る。行は選ぶ窓に出さない)。 */
  readonly family: CatalogFamily;
  /** 呼びの行。寸法は `dims` の鍵(このファイルの頭の表)。 */
  readonly row: CatalogItemRow;
  /** 使える値の系列(歯付きは歯数、チェーンはリンク数、ほかは長さ mm)。省略は計算の既定(Q-01)。 */
  readonly series?: readonly number[];
  /** 幅の呼び(歯付きベルトだけ。鍵は記録の designation.width、値は mm)。 */
  readonly widths?: readonly { readonly key: string; readonly width: number }[];
  /** 小さい方の巻き付け角の下限(ラジアン)。下回ると知らせる。 */
  readonly minimumWrapAngleRadians?: number;
}

/** 族のプーリー・スプロケットの輪 1 つ(部品の座標)。`center` は軸の上で、歯・溝の中央の面にある点。 */
interface DriveCatalogWheel {
  readonly size: DriveWheelSize;
  readonly center: Vec3;
  readonly axis: Vec3;
}

export interface DriveCatalog {
  readonly profiles: readonly DriveProfile[];
  /** 部品の出どころが族のプーリー・スプロケットなら、その輪。ほかは null。 */
  wheel(source: ComponentSource): DriveCatalogWheel | null;
}

/**
 * 族の歯付きプーリーの部品の輪(R3)。大きさは 歯数とピッチ(どちらも行)、中心と軸は族の約束(部品の原点・+Z)。
 * 族が読み込まれていない・行が無い・ほかの族・歯数が 1 以上の整数でない・ピッチが正でない時は null。
 */
function catalogPulleyWheel(source: ComponentSource): DriveCatalogWheel | null {
  const host = accessoryHostOf(source, PRODUCT_CATALOG_REGISTRY);
  if (host?.kind !== 'catalogItem' || host.family.id !== TIMING_PULLEY_FAMILY_ID) return null;
  const pitch = driveRowPitch(host.row);
  const toothCount = timingPulleyToothCount(host.row);
  return pitch === null || toothCount === null ? null
    : { size: { type: 'toothedPulley', toothCount, pitch }, ...TIMING_PULLEY_WHEEL_FRAME };
}

/** 製品の口。呼びは歯付きベルトの行が入るまで 0(design.md §9 の R1)。族の輪は P-07 の歯付きプーリー(R3)。 */
export const PRODUCT_DRIVE_CATALOG: DriveCatalog = { profiles: [], wheel: catalogPulleyWheel };

/** 種類と行の鍵で呼びを引く。無ければ null。 */
export function driveProfileOf(catalog: DriveCatalog, kind: DriveRecordKind, key: string): DriveProfile | null {
  return catalog.profiles.find((profile) => profile.kind === kind && profile.row.key === key) ?? null;
}

/** 幅の呼びの値(mm)。歯付きベルトでない・鍵が無い・正の数でない時は null。 */
export function driveWidthOf(profile: DriveProfile, key: string | undefined): number | null {
  const found = profile.widths?.find((choice) => choice.key === key);
  return found !== undefined && Number.isFinite(found.width) && found.width > 0 ? found.width : null;
}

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
export function driveRowSpec(kind: DriveRecordKind, row: CatalogItemRow, choice: DriveShapeChoice): DriveShapeSpec | null {
  switch (kind) {
    case 'timingBelt': {
      const d = dimensions(row, ['backOffset', 'landOffset', 'toothBaseWidth', 'toothHeight', 'toothAngle']);
      if (d === null || choice.width === undefined) return null;
      return {
        kind, width: choice.width, backOffset: d.backOffset, landOffset: d.landOffset,
        tooth: { type: 'trapezoid', baseWidth: d.toothBaseWidth, height: d.toothHeight, includedAngleDegrees: d.toothAngle },
      };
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
      const d = dimensions(row, ['rollerDiameter', 'innerWidth', 'pinDiameter', 'bushingBore', 'plateHeight',
        'innerPlateThickness', 'outerPlateThickness', 'pinLength']);
      return d === null ? null : { kind, ...d };
    }
  }
}
