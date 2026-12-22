/**
 * 確定した平らな締結の記録を作る・読む(boltedJointCommand.ts の確定と boltedJointEdit.ts の直しの両方が使う)。
 * 2 つの道の実行時の読み込みの輪を作らないよう、ここは両方を型だけで読む(scripts/lib/runtimeCycles.mjs は型だけの読み込みを数えない)。
 */

import type { AssemblyDocument } from '../types.js';
import type { FasteningHolePick } from './bindHoleSelection.js';
import type { BoltedJointChoices } from './boltedJointCommand.js';
import type { BoltedJointRecord, BoltedJointRecordedPick, BoltedJointUserChoices } from './boltedJointEdit.js';
import { fastenerKindChoices } from './fastenerFamilies.js';

export function boltedJointRecords(document: AssemblyDocument): readonly BoltedJointRecord[] {
  return document.boltedJoints ?? [];
}

/** 利用者の指定だけを写す(寸法表から作る指定と、値の無い欄は落とす)。 */
export function boltedJointUserChoices(choices: BoltedJointUserChoices): BoltedJointUserChoices {
  return {
    dimensionSeries: choices.dimensionSeries,
    ...(choices.explicitBolt === undefined ? {} : { explicitBolt: choices.explicitBolt }),
    ...(choices.engagement === undefined ? {} : { engagement: choices.engagement }),
    ...(choices.blindBottomClearance === undefined ? {} : { blindBottomClearance: choices.blindBottomClearance }),
    ...(choices.minimumProtrusion === undefined ? {} : { minimumProtrusion: choices.minimumProtrusion }),
    headWashers: choices.headWashers, nutWashers: choices.nutWashers, ...fastenerKindChoices(choices),
  };
}

function recordedPick(pick: FasteningHolePick): BoltedJointRecordedPick | null {
  return pick.holeFace === undefined ? null
    : { componentId: pick.componentId, holeFeatureId: pick.holeFeatureId, holeFace: pick.holeFace, matingFace: pick.matingFace };
}

/** 確定した時の選択から記録を作り、文書へ足す。実らせんの組で選んだ穴は記録できないので文書をそのまま返す。 */
export function withBoltedJointRecord(
  document: AssemblyDocument, first: FasteningHolePick, second: FasteningHolePick, choices: BoltedJointChoices,
  componentIds: readonly string[],
): AssemblyDocument {
  const a = recordedPick(first), b = recordedPick(second);
  if (a === null || b === null || componentIds.length === 0) return document;
  const records = boltedJointRecords(document);
  const used = new Set(records.map((record) => record.id));
  let index = records.length + 1;
  while (used.has(`bolted-joint-${String(index)}`)) index += 1;
  const record: BoltedJointRecord = { id: `bolted-joint-${String(index)}`, first: a, second: b,
    choices: boltedJointUserChoices(choices), componentIds };
  return { ...document, boltedJoints: [...records, record] };
}
