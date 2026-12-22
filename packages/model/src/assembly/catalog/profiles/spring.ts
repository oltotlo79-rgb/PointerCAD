/**
 * 圧縮コイルばねの形。今のばねのフィーチャー(`SpringFeature`、FR-414)で、Z 軸の向きの右巻きのらせんを作る
 * (簡略形状: 座巻き・端面の研削は入れない。今のばねのフィーチャーが座巻きを作らないため)。
 *
 * 入れる寸法は 線径 d・コイル平均径 D・自由長 L0・総巻数 Nt。らせん経路の軸方向の長さは L0 − d(線径のぶんを除く。
 * `SpringFeature.length` の決まり)、ピッチは (L0 − d) / Nt。
 * 形が成り立つ条件: 全て正、d < D(内径が正)、ピッチ > d(隣の巻きが重ならない)。強度・ばね定数は扱わない。
 */
import { expressionValueFromNumber } from '@pointercad/expression';

import { appendSolid, createEmptyPartDocument, nextSolidId, nextSolidName } from '../../../part/createPartDocument.js';
import type { PartDocument, SpringFeature, ThreadRepresentation } from '../../../part/types.js';
import { appendBoolean, appendCylinder, centerPoint, withName } from '../../standard/partPrimitives.js';

export interface CompressionSpringDimensions {
  readonly wireDiameter: number;
  readonly meanDiameter: number;
  readonly freeLength: number;
  readonly totalCoils: number;
}

/** らせんの軸方向の長さとピッチ。形が成り立たない時は null。 */
export function compressionSpringHelix(dims: CompressionSpringDimensions): { readonly length: number; readonly pitch: number } | null {
  const values = [dims.wireDiameter, dims.meanDiameter, dims.freeLength, dims.totalCoils];
  if (!values.every((value) => Number.isFinite(value) && value > 0) || dims.wireDiameter >= dims.meanDiameter) return null;
  const length = dims.freeLength - dims.wireDiameter;
  const pitch = length / dims.totalCoils;
  return length > 0 && pitch > dims.wireDiameter ? { length, pitch } : null;
}

/**
 * ばねの省いた形(X-15g): コイルの外径と内径の間の管(外 D + d、内 D − d)。らせんの線が占める z の範囲(らせんの始まり z = 0 から
 * 線の半径だけ外 −d/2 〜 helixLength + d/2)に合わせる。らせんの向き・巻数・端の形(フック・腕)は描かない。
 */
function coilTubePart(meanDiameter: number, wireDiameter: number, helixLength: number, name: string): PartDocument {
  const height = expressionValueFromNumber(helixLength + wireDiameter);
  const bottom = -wireDiameter / 2;
  const outer = appendCylinder(createEmptyPartDocument(), (meanDiameter + wireDiameter) / 2, height, bottom);
  const inner = appendCylinder(outer.document, (meanDiameter - wireDiameter) / 2, height, bottom);
  return withName(appendBoolean(inner.document, 'subtract', outer.feature.id, inner.feature.id).document, name);
}

/** 省いた形の管の体積(mm³): π·D·d·(らせんの軸方向の長さ + d)。外径 (D+d)/2 と内径 (D−d)/2 の円の面積の差は π·D·d。 */
function coilTubeVolume(meanDiameter: number, wireDiameter: number, helixLength: number): number {
  return Math.PI * meanDiameter * wireDiameter * (helixLength + wireDiameter);
}

export function buildCompressionSpringPart(dims: CompressionSpringDimensions, name: string,
  representation: ThreadRepresentation = 'modeled'): PartDocument | null {
  const helix = compressionSpringHelix(dims);
  if (helix === null) return null;
  if (representation === 'simplified') return coilTubePart(dims.meanDiameter, dims.wireDiameter, helix.length, name);
  const center = centerPoint(createEmptyPartDocument());
  const document = center.document;
  const feature: SpringFeature = {
    id: nextSolidId(document, 'spring'),
    name: nextSolidName(document, 'spring'),
    suppressed: false,
    kind: 'spring',
    origin: { sketchId: document.activeSketchId, pointFeatureId: center.point.id },
    axis: { kind: 'world', axis: 'z' },
    tiltAngle: expressionValueFromNumber(0),
    tiltAzimuth: expressionValueFromNumber(0),
    length: expressionValueFromNumber(helix.length),
    pitch: expressionValueFromNumber(helix.pitch),
    turns: expressionValueFromNumber(dims.totalCoils),
    derived: 'pitch',
    coilDiameter: expressionValueFromNumber(dims.meanDiameter),
    wireDiameter: expressionValueFromNumber(dims.wireDiameter),
    handedness: 'right',
  };
  return withName(appendSolid(document, feature), name);
}

/** 形の台本どおりの体積(mm³): 線の断面積 × らせん経路の長さ(Nt 巻き × 1 巻きの長さ √((πD)² + ピッチ²))。 */
export function compressionSpringVolume(dims: CompressionSpringDimensions,
  representation: ThreadRepresentation = 'modeled'): number | null {
  const helix = compressionSpringHelix(dims);
  if (helix === null) return null;
  if (representation === 'simplified') return coilTubeVolume(dims.meanDiameter, dims.wireDiameter, helix.length);
  return Math.PI * (dims.wireDiameter / 2) ** 2 * dims.totalCoils * Math.hypot(Math.PI * dims.meanDiameter, helix.pitch);
}
