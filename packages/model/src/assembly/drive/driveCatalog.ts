/**
 * ベルト・チェーンの命令が規格の表から寸法を受ける口。製品の口 `PRODUCT_DRIVE_CATALOG` の 2 か所が置き換え所。
 * 族の輪(`wheel`)は、歯付きプーリー(台形歯形・H 歯形)・V プーリー・寸法指定のスプロケットの部品を返す。掛ける物の呼び(`profiles`)は、
 * 歯付きベルトの 6 つ(XL・L・H・H3M・H5M・H8M)・V ベルトの 4 つ・ローラチェーンの 7 つが在る。V リブドベルトの呼びは無い(規格にリブの高さと
 * 背の厚さが無い)。
 *
 * - 呼び 1 つ = 掛ける物の族 1 つの行 1 つ(`DriveProfile`)。記録の designation.profile は行の鍵。
 * - 寸法は行の `dims` の鍵で受け取る。鍵の名前を読むのはこのファイルだけ(`driveRowSpec`・`driveRowPitch`。族の歯付きプーリーの
 *   歯数 `teeth` だけは、族の約束のファイル `timingPulleyWheel.ts` が読む)。単位は mm、角は度。
 *   歯付きベルト: pitch・backOffset・landOffset・toothBaseWidth・toothHeight・toothAngle(幅は呼びの `widths`)。
 *   V ベルト: topWidth・height・angle・lineDepth。V リブドベルト: ribPitch・ribHeight・backThickness・angle・lineDepth(リブの数は命令の欄)。
 *   ローラチェーン: pitch・rollerDiameter・innerWidth・pinDiameter・bushingBore・innerPlateThickness・outerPlateThickness・pinLength と、
 *   プレートの高さ(内外で同じ時は plateHeight、違う時は innerPlateHeight・outerPlateHeight)。
 * - 族のプーリー・スプロケットの部品は `wheel` が、部品の座標の中心・軸と大きさを返す(輪でない部品は null)。
 * 値は持たない(規格の値・製造元の名前を書かない)。欠けた鍵・有限でない値は形を作らない(null)。
 */

import { evaluateExpression } from '@pointercad/expression';

import type { Vec3 } from '../../sketch/vec3.js';
import { accessoryHostOf } from '../accessories/accessoryHost.js';
import { TIMING_PULLEY_FAMILY_ID, TIMING_PULLEY_WHEEL_FRAME, timingPulleyToothCount } from '../catalog/families/timingPulleyWheel.js';
import { CATALOG_FAMILY_ID } from '../catalog/familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import type { CatalogFamily, CatalogItemRow } from '../catalog/types.js';
import type { ComponentSource } from '../types.js';
import type { DriveRecord } from './driveRecord.js';
import type { DriveWheelSize } from './driveTypes.js';
import { driveRowPitch } from './driveRowGeometry.js';
import { DRIVE_TIMING_PROFILES } from '../catalog/families/timingBeltProfiles.js';
import { DRIVE_CURVED_TIMING_PROFILES } from '../catalog/families/curvedTimingBeltProfiles.js';
import { DRIVE_CLASSICAL_V_PROFILES } from '../catalog/families/classicalVBeltProfiles.js';
import { DRIVE_ROLLER_CHAIN_PROFILES } from '../catalog/families/rollerChainProfiles.js';
import type { TimingBeltLengthCallouts } from '../catalog/families/timingBeltLengthCallouts.js';

export { driveRowPitch, driveRowSpec } from './driveRowGeometry.js';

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
  /** 掛ける窓と部品表が読む、製造元2社で一致した公称長の呼び。歯数で引く。 */
  readonly timingLengthCallouts?: TimingBeltLengthCallouts;
  /** H歯形では、ピッチに加えて登録済みのプーリーの歯形を確かめる。 */
  readonly requiredTimingWheelProfile?: string;
  /** 小さい方の巻き付け角の下限(ラジアン)。下回ると知らせる。 */
  readonly minimumWrapAngleRadians?: number;
}

/** 族のプーリー・スプロケットの輪 1 つ(部品の座標)。`center` は軸の上で、歯・溝の中央の面にある点。 */
interface DriveCatalogWheel {
  readonly size: DriveWheelSize;
  readonly center: Vec3;
  readonly axis: Vec3;
  readonly catalogFaceWidthMm?: number;
  readonly catalogTimingProfile?: string;
  readonly catalogBeltSection?: string;
}

export interface DriveCatalog {
  readonly profiles: readonly DriveProfile[];
  /** 部品の出どころが族のプーリー・スプロケットなら、その輪。ほかは null。 */
  wheel(source: ComponentSource): DriveCatalogWheel | null;
}

/**
 * 族のプーリー・スプロケットの部品の輪(R3)。歯付きは 歯数とピッチ(どちらも行)で、中心と軸は族の約束(部品の原点・+Z)。
 * V ベルトの溝を持つ族は、族が返す径と、掛ける溝の中央の面(beltSheave)。
 * 族が読み込まれていない・行が無い・ほかの族・歯数が 1 以上の整数でない・ピッチが正でない時は null。
 */
function catalogPulleyWheel(source: ComponentSource): DriveCatalogWheel | null {
  const host = accessoryHostOf(source, PRODUCT_CATALOG_REGISTRY);
  if (host?.kind !== 'catalogItem') return null;
  if (host.family.id === CATALOG_FAMILY_ID.measuredSprocket) {
    const dims = host.family.dimensionsFor?.(host.row, host.values);
    if (dims === undefined) return null;
    const { teeth, pitch, faceWidth } = dims;
    return teeth === undefined || pitch === undefined || faceWidth === undefined ? null
      : { size: { type: 'sprocket', toothCount: teeth, pitch }, ...TIMING_PULLEY_WHEEL_FRAME, catalogFaceWidthMm: faceWidth };
  }
  const sheave = host.family.beltSheave?.(host.row, host.values) ?? null;
  if (sheave !== null) {
    const { section, diameter, grooveCenterZ, lineOffset } = sheave;
    return { size: { type: 'referenceDiameter', diameter, ...(lineOffset === undefined ? {} : { lineOffset }) },
      center: [0, 0, grooveCenterZ], axis: TIMING_PULLEY_WHEEL_FRAME.axis, catalogBeltSection: section };
  }
  if (host.family.id !== TIMING_PULLEY_FAMILY_ID && host.family.id !== CATALOG_FAMILY_ID.timingPulleyJisH) return null;
  const pitch = driveRowPitch(host.row);
  const toothCount = timingPulleyToothCount(host.row);
  const explicitWidth = host.family.id === CATALOG_FAMILY_ID.timingPulleyJisH ? evaluateExpression(host.values.faceWidth ?? '') : null;
  const faceWidth = explicitWidth === null ? host.row.dims.faceWidthMin : explicitWidth.ok ? explicitWidth.value.value : undefined;
  if (pitch === null || toothCount === null || faceWidth === undefined || !Number.isFinite(faceWidth) || faceWidth <= 0) return null;
  return { size: { type: 'toothedPulley', toothCount, pitch }, ...TIMING_PULLEY_WHEEL_FRAME, catalogFaceWidthMm: faceWidth,
    ...(host.family.id === CATALOG_FAMILY_ID.timingPulleyJisH
      ? { catalogTimingProfile: host.row.key.split('-')[0] } : {}) };
}

/** 製品の口。呼びは歯付きベルト(台形歯形と H 歯形)・V ベルト・ローラチェーン。族の輪は歯付きプーリー・V プーリー・寸法指定のスプロケット。 */
export const PRODUCT_DRIVE_CATALOG: DriveCatalog = {
  profiles: [...DRIVE_TIMING_PROFILES, ...DRIVE_CURVED_TIMING_PROFILES, ...DRIVE_CLASSICAL_V_PROFILES,
    ...DRIVE_ROLLER_CHAIN_PROFILES], wheel: catalogPulleyWheel,
};

/** 種類と行の鍵で呼びを引く。無ければ null。 */
export function driveProfileOf(catalog: DriveCatalog, kind: DriveRecordKind, key: string): DriveProfile | null {
  return catalog.profiles.find((profile) => profile.kind === kind && profile.row.key === key) ?? null;
}

/** 幅の呼びの値(mm)。歯付きベルトでない・鍵が無い・正の数でない時は null。 */
export function driveWidthOf(profile: DriveProfile, key: string | undefined): number | null {
  const found = profile.widths?.find((choice) => choice.key === key);
  return found !== undefined && Number.isFinite(found.width) && found.width > 0 ? found.width : null;
}

