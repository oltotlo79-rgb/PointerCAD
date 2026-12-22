/**
 * 2 つの輪(プーリー・スプロケット)に掛けるベルト・チェーンの計算の型(計算だけ。形と保存は持たない)。
 *
 * 失敗と知らせは理由の符号と差し込みの数だけを持つ。利用者に見せる文は画面の側が符号ごとに持つ。
 * 長さの単位は mm、角はラジアン。
 */

import type { Vec3 } from '../../sketch/vec3.js';

/** 長さの比較の許容(mm)。`SKETCH_TOLERANCE_MM` と同じ値を名前付きで持つ。 */
export const DRIVE_LENGTH_TOLERANCE_MM = 1e-6;

/** 向きの比較の許容(単位の向きどうしの内積の絶対値の 1 からのずれ)。 */
export const DRIVE_DIRECTION_TOLERANCE = 1e-9;

/** 歯数・リンク数の端数の許容。中心距離を置き直した後の丸めの誤差を、整数と読むため。 */
export const DRIVE_COUNT_TOLERANCE = 1e-9;

/** 掛ける物の種類。十字掛けを許すのは平ベルトだけ。 */
export type DriveKind = 'timingBelt' | 'vBelt' | 'vRibbedBelt' | 'rollerChain' | 'flatBelt';

/** 輪の大きさ。歯付きのプーリーとスプロケットは歯数とピッチ(mm)、ほかは基準の径(mm)。 */
export type DriveWheelSize =
  /** 歯付きベルトのプーリー。ピッチ円の直径は z·p/π。 */
  | { readonly type: 'toothedPulley'; readonly toothCount: number; readonly pitch: number }
  /** ローラチェーンのスプロケット。ピッチ円の直径は p/sin(π/z)。 */
  | { readonly type: 'sprocket'; readonly toothCount: number; readonly pitch: number }
  /**
   * V・V リブド・平ベルトの輪。`diameter` は掛ける物の長さを数える線の上の径。
   * 別の線の径を渡す時は `lineOffset`(半径へ足す長さ。省略は 0)で、数える線の上へ直す。
   */
  | { readonly type: 'referenceDiameter'; readonly diameter: number; readonly lineOffset?: number };

/** 輪 1 つ。`center` は軸の上で、歯・溝の中央の面にある点。`axis` は軸の向き(長さは問わない)。 */
export interface DriveWheel {
  readonly center: Vec3;
  readonly axis: Vec3;
  readonly size: DriveWheelSize;
  readonly catalogFaceWidthMm?: number;
  readonly catalogTimingProfile?: string;
  /** 大きさを規格の V プーリーから取った時の、溝の種類の呼び。 */
  readonly catalogBeltSection?: string;
}

export interface DrivePlanInput {
  readonly kind: DriveKind;
  readonly wheels: readonly [DriveWheel, DriveWheel];
  /** 十字掛け(2 つの輪が逆に回る)。 */
  readonly crossed: boolean;
  /**
   * 使える値の系列。歯付きは歯数、チェーンはリンク数、ほかは長さ(mm)。
   * 省略した時、歯付きは全部の整数、チェーンは偶数を候補にし、ほかは候補を出さない。
   */
  readonly series?: readonly number[];
  /** 選んだ値。歯付きは歯数、チェーンはリンク数、ほかは長さ(mm)。 */
  readonly selection?: number;
  /** 小さい方の巻き付け角の下限(ラジアン)。下回ると知らせる。 */
  readonly minimumWrapAngleRadians?: number;
}

/** 平面の中の点・向き(枠の x・y)。 */
export type DrivePoint = readonly [number, number];

/** 経路の 1 区間。弧は輪の上、線は 2 つの輪の共通接線。 */
export type DrivePathSegment =
  | {
      readonly type: 'arc'; readonly wheel: 0 | 1; readonly center: DrivePoint; readonly radius: number;
      /** 始まりの点の角(枠の x 軸から左回り)。 */
      readonly startAngle: number;
      /** 回る角。左回りは正、右回りは負。 */
      readonly sweepAngle: number;
      readonly from: DrivePoint;
      readonly to: DrivePoint;
    }
  | { readonly type: 'line'; readonly from: DrivePoint; readonly to: DrivePoint };

/** 閉じた経路。区間は [輪 0 の弧, 線, 輪 1 の弧, 線] の順で、前の区間の終わりが次の区間の始まり。 */
export interface DrivePath {
  readonly segments: readonly DrivePathSegment[];
  readonly segmentLengths: readonly number[];
  readonly length: number;
  /** 輪 0・輪 1 の巻き付け角(ラジアン)。 */
  readonly wrapAngleRadians: readonly [number, number];
}

/** 掛ける物の平面の枠。原点は輪 0 の中心、x 軸は輪 1 の中心へ向かう向き、y 軸は法線 × x 軸。 */
export interface DriveFrame {
  readonly origin: Vec3;
  readonly xAxis: Vec3;
  readonly yAxis: Vec3;
  readonly normal: Vec3;
}

export type DriveFailureCode =
  | 'wheelKindMismatch' | 'invalidWheelSize' | 'pitchMismatch' | 'crossedNotAllowed' | 'invalidSeries'
  | 'invalidSelection' | 'invalidWrapLimit' | 'invalidAxis' | 'axesNotParallel' | 'notCoplanar'
  | 'centerTooShort' | 'selectionTooShort';

export type DriveNoticeCode = 'pitchCirclesOverlap' | 'wrapTooSmall' | 'lengthNotInSeries' | 'offsetLinkRequired';

/** 断った理由。`detail` は画面の文へ差し込む数。 */
interface DriveFailure {
  readonly code: DriveFailureCode;
  readonly detail: Readonly<Record<string, number>>;
}

/** 断った結果。 */
export interface DriveRejection {
  readonly ok: false;
  readonly failure: DriveFailure;
}

/** 計画は作ったが、利用者に知らせる事。 */
export interface DriveNotice {
  readonly code: DriveNoticeCode;
  readonly detail: Readonly<Record<string, number>>;
}

/** 長さの候補 1 つ。 */
export interface DriveLengthChoice {
  /** 歯数・リンク数。長さで数える種類では null。 */
  readonly count: number | null;
  /** 数える線の上の長さ(mm)。チェーンはリンク数 × ピッチ。 */
  readonly length: number;
  /** この長さに合う中心距離(mm)。 */
  readonly centerDistance: number;
  /** 渡した系列に入る(系列を渡さない時は真)。 */
  readonly inSeries: boolean;
}

export interface DriveSelectedLength extends DriveLengthChoice {
  /** 今の中心距離のままで合う(差が長さの許容以内)。 */
  readonly matchesCurrentCenter: boolean;
}

export interface DrivePlan {
  readonly kind: DriveKind;
  readonly crossed: boolean;
  readonly frame: DriveFrame;
  /** 輪 0・輪 1 の基準半径(mm)。 */
  readonly radii: readonly [number, number];
  /** 今の中心距離(mm)。 */
  readonly centerDistance: number;
  /** 今の中心距離での経路。 */
  readonly path: DrivePath;
  /** 今の中心距離での歯数・リンク数(丸めない)。長さで数える種類では null。 */
  readonly rawCount: number | null;
  /** 系列の中で今の値以下の最も近い候補(今の値が系列の値なら、それ)。無い・解けない時は null。 */
  readonly shorter: DriveLengthChoice | null;
  /** 系列の中で今の値以上の最も近い候補。無い・解けない時は null。 */
  readonly longer: DriveLengthChoice | null;
  /** 選んだ値の候補。選んでいない時は null。 */
  readonly selected: DriveSelectedLength | null;
  readonly notices: readonly DriveNotice[];
}

export type DrivePlanResult = { readonly ok: true; readonly plan: DrivePlan } | DriveRejection;

/** ピッチ線の上の位置 1 つ(歯・コマの置き場)。 */
export interface PitchStation {
  readonly index: number;
  /** 経路の始まりから測った長さ(mm)。 */
  readonly distance: number;
  readonly point: DrivePoint;
  /** 進む向き(長さ 1)。 */
  readonly tangent: DrivePoint;
  readonly segmentIndex: number;
}

export interface PitchStations {
  /** 隣の位置との経路に沿った間隔(mm)。 */
  readonly spacing: number;
  readonly stations: readonly PitchStation[];
}
