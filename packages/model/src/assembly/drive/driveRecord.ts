/**
 * ベルト・チェーンの記録(Q-02)。どの部品に、どの種類・呼びのベルト・チェーンを、どの長さで掛けたかと、作った部品の id を持つ。
 * 接線・巻き付け角・中心距離・ピッチ・形は持たず、開くたびに今の部品と規格の表から計算し直す(rules/04「導出できるものは保存しない」)。
 * 文書の `AssemblyDocument.drives` に保存する。欄が無い文書は記録が空(古いファイルはそのまま開ける)。記録を持つ文書だけが
 * 保存形式の版 `DRIVE_RECORDS_SCHEMA` を名乗る。呼びは規格の表の行の鍵だけを持ち、値(ピッチ・幅・長さの系列)は表が持つ。
 * 実行の読み込みは持たない(文書の型 `types.ts` が、読み込みの輪を作らずに型を読む。accessoryRecord.ts と同じ形)。
 */

import type { MateTarget } from '../types.js';
import type { DriveKind, DriveWheelSize } from './driveTypes.js';

/** 記録が持てる掛ける物の種類(保存される。版 30 を公開した後は一覧を変えない)。平ベルトと十字掛けは持たない。 */
export const DRIVE_RECORD_KINDS = ['timingBelt', 'vBelt', 'vRibbedBelt', 'rollerChain'] as const satisfies readonly DriveKind[];

/** 掛ける部品 1 つ。 */
export interface DriveRecordMember {
  /** 根の部品。部分組立の中の部品に掛ける時は、その部分組立。 */
  readonly componentId: string;
  /** 部分組立の中の部品に掛ける時だけ持つ、`componentId` の下から部品までの id の列(`MateTarget` の `path` と同じ)。 */
  readonly path?: readonly [string, ...string[]];
  /**
   * 軸を取る対象(同心の合致と同じ形。部品は `componentId` と `path` が同じ)。省略は部品の決めた軸(族のプーリー・スプロケット)。
   * 原点の軸(`origin`)は道の欄を持たないので、`path` の先の部品の原点の軸と読む。
   */
  readonly axis?: MateTarget;
  /** 輪の大きさ。省略は部品の族の行から読む。 */
  readonly size?: DriveWheelSize;
}

/** 呼び。`profile` は歯形・断面・チェーンの番号の呼び(規格の表の行の鍵)。 */
export interface DriveDesignation {
  readonly profile: string;
  /** 幅の呼び。歯付きベルトだけが持つ(歯付きベルトでは必ず持つ)。 */
  readonly width?: string;
  /** リブの数。V リブドベルトだけが持つ(V リブドベルトでは必ず持つ)。 */
  readonly ribCount?: number;
}

export interface DriveRecord {
  /** 文書の中で一意(`drive-<n>`)。 */
  readonly id: string;
  readonly kind: typeof DRIVE_RECORD_KINDS[number];
  /** 掛ける部品。2 つ以上で、並びは掛ける順。同じ部品(道の全体が同じ物)は 2 度入らない。 */
  readonly members: readonly DriveRecordMember[];
  readonly designation: DriveDesignation;
  /** 決めた長さ。計算の `DrivePlanInput.selection` と同じ意味(歯付きは歯数、チェーンはリンク数、V・V リブドは長さ mm)。 */
  readonly selection: number;
  /** 作った部品(ベルト・チェーン)。形を作れない間は空のこともある。 */
  readonly componentIds: readonly string[];
}
