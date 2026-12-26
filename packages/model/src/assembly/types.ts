/**
 * アセンブリ文書の保存形式(要件§8)。
 *
 * 部品(パート)文書 `part/types.ts` と同じ流儀で、保存するのは
 * 「利用者が決めたこと」だけにする(rules/04-設計の規律.md「導出できるものは保存しない」)。
 * すなわち、
 *  - 部品の**形**(B-rep・メッシュ)は入れない。抱き込むのは部品文書だけで、形は開くたびに
 *    部品ごとに 1 回だけ再計算して全インスタンスで使い回す。
 *  - **合致の解は入れない。** 保存するのは利用者が置いた配置(`Placement`)だけで、
 *    開くたびに解き直す。
 *  - 規格部品は**呼び寸法だけ**を持ち、形は寸法表から組み立て直す。
 *
 * 長さは mm・角度は度で、数値の欄はすべて式と評価値の組(`ExpressionValue`)で持つ
 * (FR-202、NFR-RE-3)。参照はすべて id で持ち、座標や形を複製しない(FR-311、FR-502)。
 *
 * **`part/types.ts` の `PartDocument` には 1 欄も足さない**。部品とアセンブリの
 * 境目をここで引き、部品の側はアセンブリを知らないままにする。
 *
 * ここに置くのは「保存される形」だけで、解の途中で作る型(変数の並び・残差・診断)は
 * `assembly/constraints/**` が自分で持つ(`part/types.ts` と `part/resolvePart.ts` の関係と同じ)。
 */

import type { NamedView } from '../part/namedViews.js';
import type { ExpressionValue } from '@pointercad/expression';

import type { AppearanceSpec } from '../appearance/types.js';
import type { AxisSpec } from '../geometry/planeSpec.js';
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { Parameter } from '../parameters/types.js';
import type { BoltedJointRecord as TypeBoltedJointRecord } from './fastening/boltedJointEdit.js';
import type { ManualOrthogonalJoint } from './frame/manualOrthogonalJoint.js';
import type { FrameJointRecord } from './frame/frameJointRecord.js';
import type { AccessorySetRecord } from './accessories/accessoryRecord.js';
import type { DriveRecord } from './drive/driveRecord.js';
import type { WorkerPoseRecord } from './workerPose.js';
import type { BeamAnalysisInputs as TypeBeamAnalysisInputs } from '../analysis/beamInputs.js';
import type { CrossLevelGearCouplingDefinition as TypeCrossLevelGearCouplingDefinition } from './joints/crossLevelGearDocument.js';
import type { CrossLevelCamCouplingDefinition as TypeCrossLevelCamCouplingDefinition } from './joints/crossLevelCamLifecycle.js';
import type { ContextReferenceLink as TypeContextReferenceLink } from './contextReference.js';


/**
 * 規格部品の種類(FR-612、FR-616)。
 *
 * **寸法表そのもの(行の型と数値)は `assembly/standard/**` が持つ**。
 * ここに種類の一覧だけを置くのは、`ComponentSource` が保存される形として
 * この id を持つためで、**同じ一覧を 2 か所に書かない**ために標準部品側はここを読む。
 *
 * 出典の規格番号は寸法表の側に注釈で残す(原典と照合済み)。
 */
export type StandardCatalogId =
  /** 六角ボルト */
  | 'hexBolt'
  /** 六角ナット */
  | 'hexNut'
  /** 平座金 */
  | 'plainWasher'
  /** ばね座金 */
  | 'springWasher'
  /** 六角穴付きボルト */
  | 'socketHeadCapScrew'
  /** 十字穴付きなべ小ねじ */
  | 'panHeadScrew'
  /** 深溝玉軸受(簡略形状) */
  | 'deepGrooveBallBearing'
  /** 等辺山形鋼 */
  | 'equalAngle'
  /** 溝形鋼 */
  | 'channel'
  /** H 形鋼 */
  | 'hBeam'
  /** 平鋼・丸鋼・鋼管（材質別カタログ。鋼管は配管用 SGP・一般構造用 STK400・配管用ステンレス SUS304TP） */
  | 'flatBar'
  | 'roundBar'
  | 'steelPipe'
  /** 角形鋼管（JIS G 3466、STKR400。材質別カタログ r2） */
  | 'rectTube'
  /** 不等辺山形鋼（JIS G 3192 表9、SS400。材質別カタログ r2） */
  | 'unequalAngle'
  /** I 形鋼（JIS G 3192 表11、SS400。材質別カタログ r2） */
  | 'iBeam'
  /** 軽溝形鋼（JIS G 3350 表5、SSC400。材質別カタログ r2） */
  | 'lightChannel'
  /** 軽 Z 形鋼（JIS G 3350 表6、SSC400。材質別カタログ r2） */
  | 'lightZ'
  /** 軽山形鋼（JIS G 3350 表7、SSC400。材質別カタログ r2） */
  | 'lightAngle'
  /** リップ溝形鋼（JIS G 3350 表8、SSC400。材質別カタログ r2） */
  | 'lipChannel'
  /** リップ Z 形鋼（JIS G 3350 表9、SSC400。材質別カタログ r2） */
  | 'lipZ'
  /** ハット形鋼（JIS G 3350 表10、SSC400。材質別カタログ r2） */
  | 'hatSection'
  /** CT 形鋼（JIS G 3192 表17、SS400。材質別カタログ r2） */
  | 'ctSection'
  /**
   * すみ肉溶接のビード1区間（`assembly/welding/**`）。寸法表ではなく利用者が決めた脚長・長さから組む。
   * 規格部品の選択画面には出さない（溶接の操作だけが作る）。強度や溶加材の性質は持たない。
   */
  | 'filletWeld'
  /**
   * 族の登録口(`assembly/catalog/**`)の部品。鋼材の追加の断面以外の新しい規格部品(機械要素・アルミフレームほか)は
   * 全てこの 1 値で保存し、族と行は `options.family`・`options.item` で指す。既存の値の保存の形と道は変えない。
   */
  | 'catalogItem';

/**
 * 部品の出どころ(FR-601、FR-613)。
 *
 * `partRef` / `assemblyRef` は ZIP の中の抱き込んだ文書(`parts/<ref>.json`)を指す名前で、
 * 元のファイルの場所と内容ハッシュは封筒の側(`partFiles`)が持つ。
 * **同じ出どころを複数のインスタンスが共有する**ので、形は出どころごとに 1 回だけ作る。
 */
export type ComponentSource =
  /** 抱き込んだ部品文書(`parts/<partRef>.json`)。 */
  | { readonly kind: 'part'; readonly partRef: string }
  /** 抱き込んだアセンブリ文書(サブアセンブリ、FR-613)。 */
  | { readonly kind: 'subAssembly'; readonly assemblyRef: string }
  /**
   * 規格部品(FR-612・FR-616)。**呼び寸法だけを保存し、組み立てた部品文書は保存しない。**
   * `size` は寸法表の行の呼び(「M8」「6203」「L50x50x6」など)、
   * `options` は形鋼の長さのように呼び寸法だけでは決まらない指定を入れる。
   */
  | {
      readonly kind: 'standardPart';
      readonly catalog: StandardCatalogId;
      readonly size: string;
      readonly options: Readonly<Record<string, string>>;
      /** 寸法表の保存版。表を直しても古いアセンブリの形を黙って変えない。 */
      readonly catalogRevision: string;
      /** 普通の PartDocument を組む台本の版。同じ寸法行でも台本の変更を区別する。 */
      readonly generatorRevision: string;
    };

/**
 * 配置。**位置は式で書け、向きは四元数で持つ。**
 *
 * 4×4 の行列では持たない。四元数なら反復のたびに正規化 1 回で回転へ戻せ、行列を直に
 * 書き換えたときのような「回転でなくなる」丸め誤差が漏れないためである。
 * 成分の並びは `(qx, qy, qz, qw)` で、`qw = cos(θ/2)`、`(qx,qy,qz) = 軸 × sin(θ/2)`。
 *
 * **`q` と `−q` は同じ回転**なので、保存する前に `qw >= 0` へ揃える。
 * 揃える純関数は 1 か所(`assembly/placementMath.ts` の `normalizePlacement`)。
 * 利用者に四元数そのものは見せない(画面では「軸と角度」で入力する)。
 */
export interface Placement {
  /** 位置(mm)。式のまま持つ(FR-202)。 */
  readonly position: readonly [ExpressionValue, ExpressionValue, ExpressionValue];
  /** 向き。`qx, qy, qz, qw` の順。長さ 1・`qw >= 0` に正規化して持つ。 */
  readonly rotation: readonly [number, number, number, number];
}

/**
 * 置いた部品 1 つ(インスタンス。FR-601、FR-606)。
 *
 * 同じ部品を何個置いても `source` が同じで `id` と `placement` だけが違う。
 * 形は `source` ごとに 1 つしか作らない。
 */
export interface AssemblyComponent {
  /** `component-<n>`。番号は再利用しない(`createAssemblyDocument.ts` の `nextComponentId`)。 */
  readonly id: string;
  /** 木と部品表に出す名前。既定は `<部品名>:<n>`(部品を置く操作が付ける)。 */
  readonly name: string;
  readonly source: ComponentSource;
  /**
   * 利用者が置いた配置。**合致を解いた結果はここへ書き戻さない**。
   * 引っぱって離した瞬間だけ、この欄が書き換わる。
   */
  readonly placement: Placement;
  /**
   * 固定(グラウンド、FR-602)。真なら連立の変数を持たない(動かない)。
   * **固定でも合致の対象にはなる**(地面としてよく使う)。
   */
  readonly fixed: boolean;
  /**
   * 表示/非表示(FR-605)。**偽でも組み立ての一部なので変数は持つ**。
   * 干渉チェックの対象からは外れる。
   */
  readonly visible: boolean;
  /** 抑制(FR-503 と同じ流儀)。真なら無いものとして扱い、変数も式も出さない。 */
  readonly suppressed: boolean;
  /** 組図での色分け(FR-605)。無ければ部品自身の外観で描く(上書きしない)。 */
  readonly appearance?: AppearanceSpec;
  /**
   * 材質(部品表と質量。FR-611)。`densityMaterials.ts` の材料の id。
   * **`PartDocument` に材質の欄が無い**ため、アセンブリの側で持つ(2026-09-06 実測)。
   * 将来 `PartDocument` に欄ができたら、そちらを優先して読む。
   */
  readonly materialId?: string;
  /**
   * 互いに固定した部品の組(ボルト締結など。追加要件6)。同じ値を持つ部品どうしは、保存された
   * 配置どうしの相対姿勢のまま 1 つの剛体として動き、合致の連立でも 1 つの剛体として解く。
   * **全体の固定(`fixed`)とは別物**で、組は他の部品に対して動ける(組の中に固定の部品があれば
   * 組ごと動かない)。相対姿勢は保存せず、いまの配置から毎回導く(導出できる値は保存しない)。
   * 省略は組に属さない(旧い文書と同じ)。
   */
  readonly rigidGroupId?: string;
  /**
   * 部分組立の中の部品へ固定した時だけ持つ。`path` は根の部分組立からその部品までの id の列、`placement` はその部品の座標での
   * 自分の配置(相手は部分組立の中で動くので、いまの配置からは導けない)。省略は固定していない(旧い文書と同じ)。
   */
  readonly attachedTo?: { readonly path: readonly [string, ...string[]]; readonly placement: Placement };
}

/**
 * 部品の基準ジオメトリ(FR-329)のうち、合致の対象に取れるもの。
 *
 * 面の名前は既存の基準の 3 面(`sketch/planeMath.ts` の `BaseWorkPlaneId`)と同じ綴りにして、
 * 同じものを 2 通りの名前で呼ばないようにする。
 */
export type OriginElement = 'origin' | 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz';

/**
 * 合致の対象。
 *
 * 部分形状は部品の指紋(`SubShapeRef`)で指す。指紋なら部品を作り直しても選び直せ、
 * 部品の置換(FR-614)も同じ仕組みに乗る。`componentId` と組にして初めて
 * アセンブリの中で一意に決まる(`SubShapeRef.bodyFeatureId` は部品の中の id のため)。
 *
 * 部分組立の中の部品を指す時は、`componentId` を根の部品(動く主。部分組立は 1 つの剛体として動く)のままにし、
 * その下から部品までの部品の id の列を `path` に持つ(id は '/' を含み得るので、つないだ文字列にしない)。
 * `path` を持つ合致と 3D の寸法記入は版 35、ジョイントと駆動の軸は版 36 で保存する(`ASSEMBLY_EXTENSION_SCHEMAS`)。
 */
export type MateTarget =
  | {
      readonly kind: 'subShape';
      readonly componentId: string;
      /** 部分組立の中の部品を指す時だけ持つ。根の部品を指す相手は欄ごと持たない。 */
      readonly path?: readonly [string, ...string[]];
      readonly ref: SubShapeRef;
    }
  /** 部品の原点・3 軸・3 平面(基準ジオメトリ、FR-329)。 */
  | { readonly kind: 'origin'; readonly componentId: string; readonly element: OriginElement };

/**
 * 合致の種類(FR-603、FR-609、FR-1174)。
 *
 * 固定(FR-602)は `AssemblyComponent.fixed` が持つので種類には入れない。
 * 点どうしの一致・点と面の一致は `coincident` の対象の組み合わせで表す
 * (式の本数は対象の種類から決まる)。
 * 機構の連動はジョイントの座標間に設定する。
 */
export type MateKind =
  /** 一致(面と面・点と点・点と面)。面どうしはオフセット距離を取れる(FR-603)。 */
  | 'coincident'
  /** 同心(軸合致、FR-603)。 */
  | 'concentric'
  /** 距離(選んだ 2 要素の間、FR-609)。 */
  | 'distance'
  /** 角度(FR-603)。範囲を付けない時は、0°・180° に近い指定は断る。 */
  | 'angle'
  /** 平行(面・軸、FR-609)。 */
  | 'parallel'
  /** 直角(面・軸)。距離や位置は拘束しない。 */
  | 'perpendicular'
  /** 対称(片方の点か平面を、もう片方の平行な 2 面の中間へ)。 */
  | 'symmetric'
  /** 幅の中央(両方の平行な 2 面の中間どうし)。 */
  | 'width'
  /** 接線(円筒面と平面。FR-609 の Could)。 */
  | 'tangent';

/** 合致 1 本(FR-603、FR-604、FR-609)。 */
/** Assembly documents carrying an explicit concentric orientation require this format. */
export const ORIENTED_MATE_SCHEMA_VERSION = 25;
export const ORIENTED_PLANE_MATE_SCHEMA_VERSION = 26;

export interface Mate {
  /** `mate-<n>`。番号は再利用しない。 */
  readonly id: string;
  /** 木と一覧に出す名前。 */
  readonly name: string;
  readonly kind: MateKind;
  readonly a: MateTarget;
  readonly b: MateTarget;
  /** Opposite planar faces on the same components as a and b. */
  readonly oppositeA?: MateTarget;
  readonly oppositeB?: MateTarget;
  /**
   * 距離(mm)・角度(度)。種類によって使う/使わない
   * (`distance` と `angle` は必ず使い、`coincident` は面どうしのオフセットに使う)。
   */
  readonly value?: ExpressionValue;
  /** Inclusive distance limits in mm, or angle limits in degrees. */
  readonly limits?: { readonly min?: ExpressionValue; readonly max?: ExpressionValue };
  /** 向きを裏返す(面合致の「同じ向き」/「向かい合わせ」)。 */
  readonly flipped: boolean;
  /** Base direction of a concentric or plane-coincidence pair. Flip toggles this sign; omission keeps the legacy branch. */
  readonly alignmentSign?: 1 | -1;
  /** 抑制(FR-503 と同じ流儀)。真なら式を出さない。 */
  readonly suppressed: boolean;
}

/** 3D の寸法記入を使った組立の文書だけが名乗る保存形式の版(版 27 の手動の直交の接合と同じく、使ったファイルだけ上げる)。 */
export const ASSEMBLY_DIMENSIONS_SCHEMA = 28;

/** 距離と同じ系列で、角度・半径に必要な次の版。 */
export const ASSEMBLY_ANGLE_RADIUS_SCHEMA = ASSEMBLY_DIMENSIONS_SCHEMA + 1;

/**
 * ベルト・チェーンの記録(drive/driveRecord.ts)を使った組立の文書だけが名乗る保存形式の版。この版で保存の形に足すほかの欄も
 * 同じ値を使う(利用者の回答「使ったファイルだけ、この版で 1 つの新しい版にまとめる」)。
 */
export const DRIVE_RECORDS_SCHEMA = ASSEMBLY_ANGLE_RADIUS_SCHEMA + 1;
/** Assembly features with their own version above the shared readable range. */
export const ASSEMBLY_EXTENSION_SCHEMAS = Object.freeze({
  workerPoses: 31,
  extendedFeatures: 32,
  bodyWeld: 33,
  // 10 巻を超えるらせんの立体を指す名前の無い参照か選び直しの印を持つ組立(io の helixSplitReselect.ts)。30〜33 は
  // 分けて作る前のアプリも書くので、分けた形で選んだ参照の組立はこの版で見分ける。
  helixSplit: 34,
  // 部分組立の中の部品を指す合致・寸法の相手(MateTarget.path)を持つ組立。
  nestedMateTarget: 35,
  // 合致・寸法のほかで部分組立の中の部品を指す組立(ジョイントの相手・ベルトとチェーンの輪・作業面の結び付け・部品の固定)。
  nestedOccurrence: 36,
});

/** 作業員を配置した組立だけが名乗る封筒の版。 */
export const WORKER_POSES_SCHEMA: number = ASSEMBLY_EXTENSION_SCHEMAS.workerPoses;
export const ASSEMBLY_FEATURE_SCHEMA: number = ASSEMBLY_EXTENSION_SCHEMAS.extendedFeatures;
/** 同じ配置内の異なる立体を溶接した組立専用の版。 */
export const ASSEMBLY_BODY_WELD_SCHEMA: number = ASSEMBLY_EXTENSION_SCHEMAS.bodyWeld;

export const ASSEMBLY_DIMENSION_KINDS = ['pointDistance', 'planeDistance', 'planeAngle', 'lineAngle', 'radius'] as const;
type AssemblyDimensionKind = typeof ASSEMBLY_DIMENSION_KINDS[number];

export function assemblyDimensionRequiredSchema(kind: AssemblyDimensionKind): number {
  return kind === 'pointDistance' || kind === 'planeDistance' ? ASSEMBLY_DIMENSIONS_SCHEMA : ASSEMBLY_ANGLE_RADIUS_SCHEMA;
}

/**
 * 組立の 3D の画面に残す寸法の記入 1 つ(N-30)。
 *
 * 指す所は合致と同じ `MateTarget` で持つ。**値は保存しない**(開くたび・形や配置が変わるたびに、現在の参照から計算し直す。
 * 「導出できるものは保存しない」)。記入は注記で拘束ではないので、部品を動かす・分割する・消す操作を止めず、
 * 指す所が外れた記入も消さずに残す(画面が外れた事を示す)。
 */
interface AssemblyDimensionBase {
  /** `dimension-<n>`。番号は再利用しない(合致の `mate-<n>` と同じ)。 */
  readonly id: string;
  /** 一覧に出す名前。 */
  readonly name: string;
  readonly a: MateTarget;
  /** 値の札の置き場所。既定位置からの世界座標でのずれ(mm)。 */
  readonly leader: readonly [number, number, number];
}

export type AssemblyDimension = AssemblyDimensionBase & (
  | { readonly kind: Exclude<AssemblyDimensionKind, 'radius'>; readonly b: MateTarget }
  | { readonly kind: 'radius'; readonly b?: never }
);

/**
 * ジョイントの種類(FR-618)。**4 種**。
 *
 * 残る自由度は 回転 1 / 移動 1 / 回転と移動の 2 / 向き 3。
 * 平面・剛・ピン-スロットは足さない(要件に無い。「剛」は固定 FR-602 で満たせる)。
 */
export type JointKind = 'revolute' | 'slider' | 'cylindrical' | 'ball';
/** Authored gear relation. Solved poses remain transient. */
export interface MechanismGearCoupling {
  readonly id: string;
  readonly kind: 'gear';
  readonly jointAId: string;
  readonly jointBId: string;
  readonly ratio: ExpressionValue;
  readonly phaseDeg: ExpressionValue;
  readonly referenceAngleA: number;
  readonly suppressed: boolean;
}
/** 保存する連動。歯車どうし(MechanismGearCoupling)と、回転と直動(LinearMechanismCoupling)。 */
export type MechanismCoupling = MechanismGearCoupling | LinearMechanismCoupling;

/** 回転ジョイントと直動ジョイントの連動(ラックとピニオン・送りねじ)。 */
export interface LinearMechanismCoupling {
  readonly id: string;
  readonly kind: 'rackPinion' | 'leadScrew';
  readonly jointAId: string;
  readonly jointBId: string;
  /** ラック: ピッチ円の半径。ねじ: 1 回転当たりの送り。どちらも正の mm。 */
  readonly pitchOrRadiusMm: ExpressionValue;
  readonly offsetMm: ExpressionValue;
  readonly direction: 1 | -1;
  readonly referenceAngleA: number;
  readonly suppressed: boolean;
}

/**
 * Authored cam-follower relation (joints/camFollower.ts): eccentric circular disc cam on a revolute joint driving an
 * in-line translating roller follower on a slider joint. Dimensions are expressions; solved poses remain transient.
 * Contact is the closed-form kinematics of these dimensions, not a CAD solid contact or force certification.
 */
export interface MechanismCamCoupling {
  readonly id: string;
  readonly kind: 'cam';
  readonly camJointId: string;
  readonly followerJointId: string;
  readonly discRadiusMm: ExpressionValue;
  readonly eccentricityMm: ExpressionValue;
  readonly rollerRadiusMm: ExpressionValue;
  readonly phaseDeg: ExpressionValue;
  readonly referenceAngleCam: number;
  readonly suppressed: boolean;
}

/** ジョイントに残る、つまみで駆動できる自由度。 */
export type JointCoordinate = 'angle' | 'translation';

/** 固定の軸のジョイント(歯車のかみ合い)の b が指す文書の軸。原点・軸・接線は世界座標。 */
export interface AssemblyJointDatum {
  readonly id: string;
  readonly origin: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
  readonly tangent: readonly [number, number, number];
}

/**
 * ジョイント 1 つ(FR-618)。
 *
 * 合致(`Mate`)と別の型にするのは、ジョイントが「**残す自由度**」を持ち、画面に
 * 可動範囲のつまみが要るためである(合致は「消す条件」だけを持つ)。
 * 内部では合致と同じ連立に入る。
 */
export interface Joint {
  readonly fixedDatumId?: string;
  /** `joint-<n>`。番号は再利用しない。 */
  readonly id: string;
  readonly name: string;
  readonly kind: JointKind;
  readonly a: MateTarget;
  readonly b: MateTarget;
  /**
   * 可動範囲。`null` は無制限(既定)。角度は度、移動は mm。
   * **連立には入れず、つまみで駆動するときにだけ丸める**(不等式を解かない)。
   */
  readonly minValue: ExpressionValue | null;
  readonly maxValue: ExpressionValue | null;
  readonly suppressed: boolean;
}

/**
 * 分解図とアニメーションのステップ 1 つ(FR-617、FR-618)。
 *
 * 分解とジョイントの動きで**時間軸 `t ∈ [0, 1]` を 1 本だけ共有する**ので、
 * 「分解しながら軸を回す」がステップを並べるだけで書ける。
 * **いまの `t`(再生位置)は文書に持たない**(表示専用の状態。rules/04)。
 */
export interface PresentationStep {
  /** `step-<n>`。番号は再利用しない。 */
  readonly id: string;
  readonly name: string;
  /** 時間軸の中の区間。`0 <= start < end <= 1`。同じ区間に複数のステップを置ける。 */
  readonly start: number;
  readonly end: number;
  readonly body:
    | {
        /** 部品をまとめて向きへ離す(FR-617)。向きは部品の `AxisSpec` を流用する。 */
        readonly kind: 'explode';
        readonly componentIds: readonly string[];
        readonly direction: AxisSpec;
        readonly distance: ExpressionValue;
      }
    | {
        /** ジョイントを `from` から `to` まで駆動する(FR-618)。 */
        readonly kind: 'joint';
        readonly jointId: string;
        readonly from: ExpressionValue;
        readonly to: ExpressionValue;
        /**
         * 円筒ジョイントでは回転と移動を区別する。省略は旧 schema 8 との互換用で、
         * 自由度が 1 つだけのジョイントに限って解決時に補う。
         */
        readonly coordinate?: JointCoordinate;
        /** 回転角の周回を連続に読む基準。角度を駆動するステップだけが持つ。 */
        readonly referenceAngle?: number;
      };
}

/** 部品表の列(FR-611 の 4 列 + 質量)。 */
export type BomColumnId = 'number' | 'name' | 'quantity' | 'material' | 'mass' | 'configuration';

/** 部品表の並べ替えの基準。 */
export type BomSortKey = 'number' | 'name' | 'quantity' | 'mass';

/**
 * 部品表の見せ方(FR-611)。**集計そのものは純関数 `buildBom` が行う**。
 * 表に出す内容(番号・数量・質量)は毎回数え直すので、この欄には持たない。
 */
export interface BomSettings {
  /** 出す列と、その並び順。既定は 5 列すべて。 */
  readonly columns: readonly BomColumnId[];
  /** 並べ替えの基準。既定は番号順。 */
  readonly sortBy: BomSortKey;
  /**
   * サブアセンブリ(FR-613)の中身も行にするか。**既定は偽(1 行として数える)**。
   */
  readonly expandSubAssemblies: boolean;
}

/**
 * アセンブリ文書(FR-601)。Undo のスナップショットの単位で、`.pcada` に保存される
 * 唯一のもの(FR-801)。変更のたびに新しい配列を作る(不変)。
 *
 * `parameters` を部品文書と同じ型で持つのは、合致の距離・分解の距離・ジョイントの可動範囲も
 * 名前を付けた数値から書けるようにするためである(要件§3)。
 * **部品の側のパラメータはここからは見えない**(部品を開いて直す)。
 */
export const MECHANISM_COUPLING_KINDS = ['gear', 'rackPinion', 'leadScrew'] as const;

export interface AssemblyDocument {
  readonly jointDatums?: readonly AssemblyJointDatum[];
  /** Authored worksite figures. Surface meshes and segment poses are derived for display. */
  readonly workerPoses?: readonly WorkerPoseRecord[];
  readonly manualOrthogonalJoints?: readonly ManualOrthogonalJoint[];
  /** Nested joint ownership; IO codec/version integration is required before public saving. */
  readonly jointOccurrenceConnections?: readonly JointOccurrenceConnection[];
  /** Flat bolted joints' recorded inputs for editing: picks, user choices, generated part ids. */
  readonly boltedJoints?: readonly TypeBoltedJointRecord[];
  /** フレームどうしの接続の記録(E-07 締結部品の自動判別)。欄が無い文書は記録が空。保存形式の版 23 以上の文書だけが持つ。 */
  readonly frameJoints?: readonly FrameJointRecord[];
  /** 付属の組の記録(フレームの端のキャップなど。accessories/accessorySets.ts)。欄が無い文書は記録が空。保存形式の版 23 以上の文書だけが持つ。 */
  readonly accessorySets?: readonly AccessorySetRecord[];
  /** ベルト・チェーンの記録(drive/driveRecord.ts)。欄が無い文書は記録が空。保存形式の版 `DRIVE_RECORDS_SCHEMA` 以上の文書だけが持つ。 */
  readonly drives?: readonly DriveRecord[];
  /** 3D の寸法記入。欄が無い文書は記入が空。必要な保存形式の版は記入の種類で決まる。 */
  readonly assemblyDimensions?: readonly AssemblyDimension[];
  /** Optional versioned user inputs; no solver results or derived CAD node positions. */
  readonly beamAnalysisInputs?: TypeBeamAnalysisInputs;
  readonly id: string;
  readonly name: string;
  /** 保存形式の版。部品と同じ系列にする(`ASSEMBLY_SCHEMA_VERSION`)。 */
  readonly schemaVersion: number;
  /** 置いた部品。並び順が部品表の番号と連結成分の順を決める(決定性)。 */
  readonly components: readonly AssemblyComponent[];
  /** 合致(FR-603、FR-609)。 */
  readonly mates: readonly Mate[];
  /** ジョイント(FR-618)。 */
  readonly joints: readonly Joint[];
  readonly mechanismCouplings?: readonly MechanismCoupling[];
  /** Cam-follower relations; a separate optional field so existing gear readers stay unchanged. */
  readonly camCouplings?: readonly MechanismCamCoupling[];
  /** Cross-level gears: a top-level revolute joint geared to a joint inside one subassembly placement. */
  readonly crossLevelGearCouplings?: readonly TypeCrossLevelGearCouplingDefinition[];
  /** Cross-level cams: a top-level revolute cam joint driving a slider inside one subassembly placement by an authored law. */
  readonly crossLevelCamCouplings?: readonly TypeCrossLevelCamCouplingDefinition[];
  /** 組立の文脈の参照。先の部品の基準点を、元の置いた部品の頂点・面の中心から決める結び付け。 */
  readonly contextReferences?: readonly TypeContextReferenceLink[];
  /** 分解図とアニメーションのステップ(FR-617、FR-618)。 */
  readonly presentation: readonly PresentationStep[];
  /** 名前を付けた数値の表(FR-207)。部品文書のものとは別物。 */
  readonly parameters: readonly Parameter[];
  readonly namedViews: readonly NamedView[];
  /** 部品表の並びと列(FR-611)。 */
  readonly bom: BomSettings;
}

/** 同じ部品配置に属する、利用者が実際に選んだ面と辺。 */
export interface OccurrenceBodyWeld {
  readonly shape: 'straight' | 'circle';
  readonly firstFace: SubShapeRef;
  readonly edge: SubShapeRef;
  readonly secondFace: SubShapeRef;
}

export function bodyWeldTargetsAreDistinct(weld: OccurrenceBodyWeld): boolean {
  const { shape, firstFace, edge, secondFace } = weld;
  const first = firstFace.bodyFeatureId, second = secondFace.bodyFeatureId;
  if (first.length === 0 || second.length === 0 || first === second
    || firstFace.fingerprint.kind !== 'face' || secondFace.fingerprint.kind !== 'face'
    || edge.fingerprint.kind !== 'edge') return false;
  return shape === 'straight' ? edge.fingerprint.curveKind === 'line' && edge.bodyFeatureId === first
    : edge.fingerprint.curveKind === 'circle' && (edge.bodyFeatureId === first || edge.bodyFeatureId === second);
}

/** User-selected leaf occurrences and generated components owned by this document. */
export interface JointOccurrenceConnection {
  readonly kind: 'bolt' | 'weld';
  readonly firstPath: readonly [string, ...string[]];
  readonly secondPath: readonly [string, ...string[]];
  readonly componentIds: readonly string[];
  readonly bodyWeld?: OccurrenceBodyWeld;
}
