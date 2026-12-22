/**
 * ベルト・チェーンの形(Q-03)の入口: 計画(planDrive の結果)と、族の行から読んだ寸法から、部品の文書と置き場を作る。
 *
 * 形を作るのは、開き掛けで、長さ(歯数・リンク数・長さ)を選び、今の中心距離がその長さに合っている時だけ
 * (合わない時は、画面が先に輪を動かすか、記録を残して理由を出す)。形は保存せず、開くたびにここで作り直す。
 */

import type { ThreadRepresentation } from '../../part/types.js';
import { rejectShape, type DriveShapeResult, type DriveShapeSpec } from './driveShapeTypes.js';
import type { DrivePlan } from './driveTypes.js';
import { rollerChainShape } from './rollerChainShape.js';
import { sweptBeltShape } from './sweptBeltShape.js';
import { toothedBeltShape } from './toothedBeltShape.js';

/**
 * 掛ける物の部品。合わない時は理由の符号を返す(例外は投げない)。`representation` は歯付きベルトの形の表し方(X-15g。省いた形は
 * 歯の無い帯)で、ほかの種類には使わない。
 */
export function buildDriveShape(plan: DrivePlan, spec: DriveShapeSpec,
  representation: ThreadRepresentation = 'modeled'): DriveShapeResult {
  if (plan.crossed || plan.kind === 'flatBelt') return rejectShape('kindNotSupported');
  if (spec.kind !== plan.kind) return rejectShape('specKindMismatch');
  const { selected } = plan;
  if (selected === null) return rejectShape('noSelection');
  if (!selected.matchesCurrentCenter) {
    return rejectShape('centerNotAtSelection', { selectedCenterDistance: selected.centerDistance, centerDistance: plan.centerDistance });
  }
  switch (spec.kind) {
    case 'timingBelt':
      return selected.count === null ? rejectShape('noSelection') : toothedBeltShape(plan, spec, selected.count, representation);
    case 'vBelt':
    case 'vRibbedBelt':
      return sweptBeltShape(plan, spec);
    case 'rollerChain':
      return selected.count === null ? rejectShape('noSelection')
        : rollerChainShape(plan, spec, selected.count, selected.length / selected.count);
  }
}
