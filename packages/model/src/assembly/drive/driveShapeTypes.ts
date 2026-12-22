/**
 * ベルト・チェーンの形(Q-03)の入力と結果の型。寸法は族の行(規格の表)が渡し、ここは値を持たない。
 *
 * 長さの単位は mm、角は度(規格の表の書き方に合わせる)。失敗は理由の符号と差し込みの数だけを返し、
 * 利用者に見せる文は画面の側が符号ごとに持つ。
 */

import type { PartDocument } from '../../part/types.js';
import type { SteelProfileSegment } from '../standard/steelSectionProfiles.js';
import type { DriveFrame } from './driveTypes.js';

/** 歯 1 つの形。x はベルトの進む向き(歯の中心が 0)、y は歯底の面から内側(輪の中心の側)へ測る。 */
export type DriveToothShape =
  /** 台形の歯。付け根の幅・高さ・2 つの歯面のなす角(度)。 */
  | { readonly type: 'trapezoid'; readonly baseWidth: number; readonly height: number; readonly includedAngleDegrees: number }
  /** 線分と円弧の連なり。(−w/2, 0) から始まり (w/2, 0) で終わる(w は付け根の幅。曲線の歯形は族の側が作る)。 */
  | { readonly type: 'outline'; readonly segments: readonly SteelProfileSegment[] };

/** 歯付きベルト。帯の背の面・歯底の面はピッチ線からの距離で持つ。 */
export interface ToothedBeltShapeSpec {
  readonly kind: 'timingBelt';
  readonly width: number;
  /** ピッチ線から背の面まで(外側へ)。 */
  readonly backOffset: number;
  /** ピッチ線から歯底の面まで(内側へ)。0 なら歯底の面がピッチ線に重なる。 */
  readonly landOffset: number;
  readonly tooth: DriveToothShape;
}

/** V ベルトの断面(台形。広い方が背)。 */
export interface VBeltShapeSpec {
  readonly kind: 'vBelt';
  readonly topWidth: number;
  readonly height: number;
  /** 2 つの側面のなす角(度)。 */
  readonly includedAngleDegrees: number;
  /** 背の面から、長さを数える線まで(内側へ)。 */
  readonly lineDepth: number;
}

/** V リブドベルトの断面(背の上に、同じ形のリブを並べる)。 */
export interface VRibbedBeltShapeSpec {
  readonly kind: 'vRibbedBelt';
  readonly ribCount: number;
  readonly ribPitch: number;
  readonly ribHeight: number;
  /** リブの付け根から背の面までの厚み。 */
  readonly backThickness: number;
  /** リブの 2 つの側面のなす角(度)。 */
  readonly includedAngleDegrees: number;
  /** 背の面から、長さを数える線まで(内側へ)。 */
  readonly lineDepth: number;
}

/** ローラチェーンの 1 コマ。ピッチは計画(選んだ長さ ÷ リンク数)から取る。 */
interface RollerChainShapeDimensions {
  readonly kind: 'rollerChain';
  readonly rollerDiameter: number;
  /** 内リンクの内幅(2 枚の内プレートの間)。 */
  readonly innerWidth: number;
  readonly pinDiameter: number;
  /** ブシュの内径(ピンが通る穴)。ピンの径以上。 */
  readonly bushingBore: number;
  readonly innerPlateThickness: number;
  readonly outerPlateThickness: number;
  /** ピンの全長。 */
  readonly pinLength: number;
}

interface CommonChainPlateHeight {
  readonly plateHeight: number;
  readonly innerPlateHeight?: never;
  readonly outerPlateHeight?: never;
}

interface SeparateChainPlateHeights {
  readonly plateHeight?: never;
  readonly innerPlateHeight: number;
  readonly outerPlateHeight: number;
}

export interface RollerChainShapeSpec extends RollerChainShapeDimensions, CommonChainPlateHeight {}

export type RollerChainShapeInput = RollerChainShapeSpec | (RollerChainShapeDimensions & SeparateChainPlateHeights);

export type DriveShapeSpec = ToothedBeltShapeSpec | VBeltShapeSpec | VRibbedBeltShapeSpec | RollerChainShapeInput;

function finiteDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Read one exclusive plate layout. A key explicitly set to undefined is still a supplied key. */
export function chainPlateLayout(input: object): CommonChainPlateHeight | SeparateChainPlateHeights | null {
  if ('plateHeight' in input) {
    if ('innerPlateHeight' in input || 'outerPlateHeight' in input || !finiteDimension(input.plateHeight)) return null;
    return { plateHeight: input.plateHeight };
  }
  if (!('innerPlateHeight' in input) || !('outerPlateHeight' in input)
    || !finiteDimension(input.innerPlateHeight) || !finiteDimension(input.outerPlateHeight)) return null;
  return { innerPlateHeight: input.innerPlateHeight, outerPlateHeight: input.outerPlateHeight };
}

/** チェーンの 1 コマの置き場。部品の x は 1 つ目のピンから 2 つ目のピンへ、z は軸の向き。 */
export interface DriveChainLink {
  readonly link: 'inner' | 'outer';
  readonly frame: DriveFrame;
}

type DriveShapeFailureCode =
  | 'kindNotSupported' | 'specKindMismatch' | 'noSelection' | 'centerNotAtSelection' | 'invalidSpec'
  | 'sectionTooLarge' | 'toothTooWide' | 'oddLinkCount';

export type DriveShapeResult =
  /** ベルト 1 本の部品。部品の x・y・z は `frame` の xAxis・yAxis・normal、部品の原点は `frame.origin` に置く。 */
  | { readonly ok: true; readonly shape: { readonly kind: 'belt'; readonly part: PartDocument; readonly frame: DriveFrame } }
  /** 内リンク・外リンクの部品(各 1 つ)と、コマごとの置き場(掛ける順)。 */
  | {
      readonly ok: true;
      readonly shape: {
        readonly kind: 'chain'; readonly innerLink: PartDocument; readonly outerLink: PartDocument;
        readonly links: readonly DriveChainLink[];
      };
    }
  | {
      readonly ok: false;
      readonly failure: { readonly code: DriveShapeFailureCode; readonly detail: Readonly<Record<string, number>> };
    };

/** 形を作らない結果。`detail` は画面の文へ差し込む数。 */
export function rejectShape(code: DriveShapeFailureCode, detail: Readonly<Record<string, number>> = {}): DriveShapeResult {
  return { ok: false, failure: { code, detail } };
}

/** 全部が有限の正の数か。 */
export function allPositive(values: readonly number[]): boolean {
  return values.every((value) => Number.isFinite(value) && value > 0);
}
