/**
 * カムフォロア(スタッド形)の形。外輪の円柱(外径 D・幅 C)と、スタッドの円柱(径 d・外輪の面から全長 B1)を
 * Z 軸の向きに重ね、和で 1 つにする(簡略形状: 側板・ころ・油穴・ねじ山は入れない)。
 * スタッドは外輪の中を通して z=0 から作り(外輪と重ねて和を取る。面だけで接する和を避ける)、
 * 体積は 外輪 + 外輪の外に出たスタッド(長さ B1 − C)になる。
 * 実際の形(X-15f)は、スタッドの端の側のおねじの長さ G1 にねじ山を付ける(側板・ころ・油穴は入れないまま)。
 */
import { expressionValueFromNumber } from '@pointercad/expression';

import { createEmptyPartDocument } from '../../../part/createPartDocument.js';
import type { PartDocument, ThreadRepresentation } from '../../../part/types.js';
import { findMetricThread, metricThreadPitch } from '../../../thread/metricThread.js';
import { appendBoolean, appendCylinder, appendExternalThread, withName } from '../../standard/partPrimitives.js';

export interface CamFollowerDimensions {
  /** 外輪の外径 D。 */
  readonly outsideDiameter: number;
  /** 外輪の幅 C。 */
  readonly ringWidth: number;
  /** スタッドの径 d。 */
  readonly studDiameter: number;
  /** 全長 B1(外輪の面からスタッドの端まで)。 */
  readonly overallLength: number;
  /** スタッドのおねじ(呼びの径は d。ピッチと、スタッドの端からのねじの長さ G1)。実際の形の時だけ使う(X-15f)。 */
  readonly thread?: { readonly pitch: number; readonly length: number };
}

/** 形が作れる寸法か(正、d < D、C < B1)。 */
export function camFollowerDimensionsValid(dims: CamFollowerDimensions): boolean {
  return [dims.outsideDiameter, dims.ringWidth, dims.studDiameter, dims.overallLength]
    .every((value) => Number.isFinite(value) && value > 0)
    && dims.studDiameter < dims.outsideDiameter && dims.ringWidth < dims.overallLength;
}

/**
 * `representation` はスタッドのおねじの表し方(X-15f。既定の省いた形は前と同じ作り)。実際の形は、おねじの寸法(`thread`)が
 * 無い・呼び M d がメートルねじの表に無い・ねじの長さがスタッドの外に出た長さを超える時は作らない(null)。系列は、ピッチが
 * 並目のピッチと同じなら並目、違えば細目。
 */
export function buildCamFollowerPart(dims: CamFollowerDimensions, name: string,
  representation: ThreadRepresentation = 'simplified'): PartDocument | null {
  if (!camFollowerDimensionsValid(dims)) return null;
  const ring = appendCylinder(createEmptyPartDocument(), dims.outsideDiameter / 2,
    expressionValueFromNumber(dims.ringWidth));
  const stud = appendCylinder(ring.document, dims.studDiameter / 2, expressionValueFromNumber(dims.overallLength));
  if (representation === 'simplified') {
    const joined = appendBoolean(stud.document, 'union', ring.feature.id, stud.feature.id);
    return withName(joined.document, name);
  }
  const nominal = `M${dims.studDiameter}`;
  const size = findMetricThread(nominal);
  const thread = dims.thread;
  if (size === undefined || thread === undefined || !(thread.length > 0 && thread.length <= dims.overallLength - dims.ringWidth)) return null;
  const threaded = appendExternalThread(stud.document, stud.feature, { nominal, pitch: thread.pitch,
    series: metricThreadPitch(size, 'coarse') === thread.pitch ? 'coarse' : 'fine', shaftLength: expressionValueFromNumber(dims.overallLength),
    threadLength: thread.length, modeled: true });
  const joined = appendBoolean(threaded.document, 'union', ring.feature.id, threaded.feature.id);
  return withName(joined.document, name);
}

/** 形の台本どおりの体積(mm³)。 */
export function camFollowerVolume(dims: CamFollowerDimensions): number | null {
  if (!camFollowerDimensionsValid(dims)) return null;
  return Math.PI * (dims.outsideDiameter / 2) ** 2 * dims.ringWidth
    + Math.PI * (dims.studDiameter / 2) ** 2 * (dims.overallLength - dims.ringWidth);
}
