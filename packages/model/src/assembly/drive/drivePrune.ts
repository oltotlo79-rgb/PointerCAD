/**
 * 部品を消す時のベルト・チェーンの記録の扱い(Q-05)。removeComponent(assemblyEdit.ts)が読む。
 * 作ったベルト・コマを 1 つでも消すと、記録と残りの部品も消す(切れたチェーンを残さない。「外す」の道)。
 * 掛けた部品(輪)を消した時は、記録と作った部品を残す(追従 syncDrives.ts が理由を出す。利用者が輪を戻すか、ベルトを消して外す)。
 * 読み込みの輪を作らないよう、記録の型だけを読む(付属の組 accessoryPrune.ts と同じ形)。
 */
import type { DriveRecord } from './driveRecord.js';

/** 作った部品が 1 つでも消える記録か。 */
function losesPart(record: DriveRecord, removed: ReadonlySet<string>): boolean {
  return record.componentIds.some((id) => removed.has(id));
}

/** 消す部品の閉包に足す、作った部品(作った部品が 1 つでも消える記録の、作った部品の全部)。 */
export function driveDeletionClosure(records: readonly DriveRecord[] | undefined, removed: ReadonlySet<string>): readonly string[] {
  return (records ?? []).flatMap((record) => (losesPart(record, removed) ? record.componentIds : []));
}

/** 消した後に残す記録(作った部品が消えた記録は消す。輪だけが消えた記録は残す)。空の並びは保存の時に書かれない。 */
export function prunedDrives(records: readonly DriveRecord[], removed: ReadonlySet<string>): readonly DriveRecord[] {
  return records.filter((record) => !losesPart(record, removed));
}
