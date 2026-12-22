/**
 * 選択からソリッドフィーチャーを
 * 作る純関数。
 *
 * 対応要件: FR-401(押し出し)、FR-402(回転)、FR-403(縫合)、FR-404(ブーリアン)、FR-414(ばね)、
 * NFR-UX-1(対象を選んでから操作)、NFR-UX-5(できない操作は理由を示す)。
 *
 * `packages/ui/src/sketch/sketchCommands.ts` と同じ流儀に揃える。ストアにも DOM にも
 * 触れない純関数だけを置き、操作の判断を Node の単体検査で固定できるようにする。
 * 文書は不変で、確定できないときは
 * 元の文書をそのまま返す。
 *
 * **ばね(`commitSpring`)はここに置く。** ばねは対象を消費しない「作る」フィーチャーで、
 * 押し出し・回転・縫合の仲間であり加工ではない。加工6種(穴・ねじ穴・R面取り・
 * C面取り・直線/円形パターン)の実装は `machiningCommands.ts`にあり、
 * `solidToolReadiness` / `commitSolidInput` はそちらへ委譲する。
 */

import { expressionValueFromNumber, type ExpressionValue, type EvaluateOptions } from '@pointercad/expression';
import { solidOperationSelection } from './solidOperation.js';
import { activeSketchHasRegions, appendRegionFace } from './regionFace.js';
import { deriveSpringValue } from './springExpressions.js';
import {
  appendSolid,
  createFeatureFolder,
  FeatureFolderError,
  DEFAULT_EXTRUDE_DISTANCE_MM,
  DEFAULT_EXTRUDE_THICKNESS_MM,
  DEFAULT_SEW_TOLERANCE_MM,
  DEFAULT_SPRING_COIL_DIAMETER_MM,
  DEFAULT_SPRING_PITCH_MM,
  DEFAULT_SPRING_TURNS as DEFAULT_SPRING_TURNS_COUNT,
  DEFAULT_SPRING_WIRE_DIAMETER_MM,
  DEFAULT_TAPER_ANGLE_DEGREES,
  findFeature,
  findSketch,
  FREE_WORK_PLANE_ID,
  liveBodyIds,
  nextSolidId,
  nextSolidName,
  replaceSketch,
  subShapeKindOf,
  type BooleanOperation,
  type ExtrudeEnd,
  type ExtrudeFeature,
  type PartDocument,
  type RevolveAxis,
  type RevolveFeature,
  type SewFeature,
  type SketchFaceRef,
  type SketchFeature,
  type SketchLineRef,
  type SketchPointRef,
  type SpringDerived,
  type SpringFeature,
  type SpringHandedness,
  type SubShapeRef,
  type ThicknessSide,
  type BooleanFeature,
} from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import type { MeasureToolId, SolidInputCommit, SolidToolId } from '../sketch/numericInput.js';

import { blendReadiness, commitBlend } from './blendCommands.js';
import { measureToolReadiness } from './measureCommands.js';
import {
  commitMachiningInput,
  DEFAULT_TILT_ANGLE,
  DEFAULT_TILT_AZIMUTH,
  machiningToolReadiness,
  type MachiningContext,
} from './machiningCommands.js';
import {
  commitPrimitive,
  primitiveToolReadiness,
  type PrimitiveContext,
} from './primitiveCommands.js';
import {
  commitCutInput,
  cutToolReadiness,
  type CutContext,
} from './cutCommands.js';
import {
  commitShapeEdit,
  shapeEditReadiness,
  shapeEditToolOf,
} from './shapeEditCommands.js';
import {
  commitRuledInput,
  loftToolReadiness,
  ruledToolReadiness,
  type RuledContext,
} from './ruledCommands.js';
import {
  commitSphereGridPoint,
  selectedSphereFeature,
} from '../sketch/sketchCommands.js';
import { pushPullTarget, type PushPullActionId } from './pushPull.js';
import { faceRefById, findSketchFeatureAt, selectedExtrudeProfiles } from './sketchRefs.js';
import { parseSubShapeId, selectedSubShapeRefs, subShapeRefOf, type SubShapeBody } from './subShapeSelection.js';

/** 縫合に要る面の最小枚数。 */
const MIN_SEW_FACES = 2;
/** ブーリアンに要るボディの選択数。 */
const REQUIRED_BODY_COUNT = 2;

/**
 * 押し出し距離の既定値。
 *
 * **数の正本は model の `DEFAULT_EXTRUDE_DISTANCE_MM`**。
 * ひな形が道具の既定値として持ち運ぶ値(FR-814)と同じものなので、同じ数を 2 か所に置かない。
 */
export const DEFAULT_EXTRUDE_DISTANCE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_EXTRUDE_DISTANCE_MM,
);
/** 回転角度の既定値。 */
export const DEFAULT_REVOLVE_ANGLE: ExpressionValue = expressionValueFromNumber(360);
/** 回転軸の既定値。world の Z 軸。 */
const DEFAULT_REVOLVE_AXIS: RevolveAxis = { kind: 'world', axis: 'z' };
/**
 * 押し出しの側面の傾き・薄板の厚みの既定値(FR-401、FR-416。押し出しの段で
 * 聞くぶん)。model の定数を式へ直したもので、同じ数を 2 か所に書かない。
 */
export const DEFAULT_TAPER_ANGLE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_TAPER_ANGLE_DEGREES,
);
export const DEFAULT_EXTRUDE_THICKNESS: ExpressionValue = expressionValueFromNumber(
  DEFAULT_EXTRUDE_THICKNESS_MM,
);

/** 縫合の許容量の既定値。model の DEFAULT_SEW_TOLERANCE_MM を式へ直したもの。 */
export const DEFAULT_SEW_TOLERANCE: ExpressionValue = expressionValueFromNumber(
  DEFAULT_SEW_TOLERANCE_MM,
);

/** ばねのコイル径の既定値。model の DEFAULT_SPRING_COIL_DIAMETER_MM を式へ直したもの。 */
export const DEFAULT_SPRING_COIL_DIAMETER: ExpressionValue = expressionValueFromNumber(
  DEFAULT_SPRING_COIL_DIAMETER_MM,
);
/** ばねの線径の既定値。 */
export const DEFAULT_SPRING_WIRE_DIAMETER: ExpressionValue = expressionValueFromNumber(
  DEFAULT_SPRING_WIRE_DIAMETER_MM,
);
/** ばねのピッチの既定値。 */
export const DEFAULT_SPRING_PITCH: ExpressionValue = expressionValueFromNumber(
  DEFAULT_SPRING_PITCH_MM,
);
/** ばねの巻数の既定値(既定の全長はピッチ×巻数 = 20mm)。 */
export const DEFAULT_SPRING_TURNS: ExpressionValue = expressionValueFromNumber(
  DEFAULT_SPRING_TURNS_COUNT,
);
/** ばねの軸の既定値。world の Z 軸。 */
const DEFAULT_SPRING_AXIS: RevolveAxis = { kind: 'world', axis: 'z' };
/** ばねの巻き方向の既定値。 */
export const DEFAULT_SPRING_HANDEDNESS: SpringHandedness = 'right';
/** 全長・ピッチ・巻数のうち計算で求める欄の既定値。 */
export const DEFAULT_SPRING_DERIVED: SpringDerived = 'length';
/**
 * 球面上の点の緯度・経度の既定値(度。FR-431)。**赤道の +X 側**で、
 * 段の欄の既定(`numericInput.ts` の `SPHERE_GRID_POINT_FIELDS`)と同じ 0 / 0 にする。
 * 何も打たずに Enter を押しても点が 1 つできる(NFR-UX-4)。
 */
export const DEFAULT_SPHERE_GRID_LATITUDE: ExpressionValue = expressionValueFromNumber(0);
export const DEFAULT_SPHERE_GRID_LONGITUDE: ExpressionValue = expressionValueFromNumber(0);
/**
 * ばねの全長の欄が無いとき(既定の `derived: 'length'` のとき、springLength は
 * その場入力に出てこない)に `commitSpring` へ渡す穴埋め値。`commitSpring` は
 * `derived` が指す欄を必ず自動生成した式で上書きするので、この値がそのまま
 * 使われることはない。公開の定数ではないので、export はせず
 * ここだけで使う。
 */
const SPRING_LENGTH_PLACEHOLDER: ExpressionValue = expressionValueFromNumber(
  DEFAULT_SPRING_PITCH_MM * DEFAULT_SPRING_TURNS_COUNT,
);

/** ソリッドのフィーチャーを 1 つ作った結果。断ったときは文書を変えない。 */
export type SolidCommandOutcome =
  | { readonly ok: true; readonly document: PartDocument; readonly featureId: string }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/**
 * ツールバーの「ソリッド」区画に並ぶ 6 つの操作。
 *
 * 前の 3 つは数値を聞いてから作るので `SolidToolId`(numericInput.ts が正本)と同じ id を使い、
 * 後の 3 つは選んで押すだけなので `BooleanOperation` の id をそのまま使う。同じものを
 * 2 か所で数え直さないよう、どちらも既存の型から組み立てる。
 *
 * **「測る」(`MeasureToolId`)も入る。** 立体を作る操作ではないが、
 * 「選んでから押す/押せない理由を持つ」点はまったく同じで、ツールバーのボタンが
 * 押せる条件を引く口(`solidToolReadiness`)を 1 つにしておきたいため。
 * 「押し引き」(`PushPullActionId`。M-05 4-1a)も同じ理由で入る。道具ではなく、振り分け先の道具の条件を引く。
 */
export type SolidActionId = SolidToolId | BooleanOperation | MeasureToolId | PushPullActionId;

/** その操作がいま押せるか。押せないときは理由を添える(NFR-UX-5)。 */
export interface SolidToolReadiness {
  readonly ready: boolean;
  /** 押せない理由の文言キー。押せるときは null。 */
  readonly reasonKey: MessageKey | null;
}

/** 選択から面フィーチャーの参照を 1 つ拾った結果。 */
export type FaceRefOutcome =
  | { readonly ok: true; readonly ref: SketchFaceRef }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/** 選択から面フィーチャーの参照を複数拾った結果(縫合用)。 */
export type FaceRefsOutcome =
  | { readonly ok: true; readonly refs: readonly SketchFaceRef[] }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/** 選択からブーリアンの対象・相手を決めた結果。 */
export type BodyPairOutcome =
  | { readonly ok: true; readonly targetFeatureId: string; readonly toolFeatureId: string }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/** 面・線分・点だけを当たりとする種類の集合(`findSketchFeatureAt` へ渡す)。 */
const LINE_KINDS: ReadonlySet<SketchFeature['kind']> = new Set(['line']);
const POINT_KINDS: ReadonlySet<SketchFeature['kind']> = new Set(['point']);

/**
 * 選択中の要素から面フィーチャーの参照を 1 つ拾う(押し出し・回転用)。
 * 複数選ばれていても先頭の面を使う。面が 1 つも無ければ noFace。
 */
export function selectedFaceRef(
  document: PartDocument,
  selection: readonly string[],
): FaceRefOutcome {
  for (const elementId of selection) {
    const ref = faceRefById(document, elementId);
    if (ref !== undefined) {
      return { ok: true, ref };
    }
  }
  return { ok: false, reasonKey: 'solidError.noFace' };
}

/**
 * 選択中の要素から面フィーチャーの参照をすべて拾う(縫合用)。選んだ順を保つ。
 * 面でない要素は読み飛ばす。集まった面が 2 枚未満なら needTwoFaces。
 */
export function selectedFaceRefs(
  document: PartDocument,
  selection: readonly string[],
): FaceRefsOutcome {
  const refs: SketchFaceRef[] = [];
  for (const elementId of selection) {
    const ref = faceRefById(document, elementId);
    if (ref !== undefined) {
      refs.push(ref);
    }
  }
  if (refs.length < MIN_SEW_FACES) {
    return { ok: false, reasonKey: 'solidError.needTwoFaces' };
  }
  return { ok: true, refs };
}

/**
 * 選択中の要素から回転軸に使える線分の参照を 1 本拾う。
 *
 * 線分が選ばれていないときは undefined を返し、回転軸の選択肢は X / Y / Z だけになる。
 * 「線分が無い」は失敗ではない(軸の既定は world の Z)ので理由は持たない。
 */
export function selectedLineRef(
  document: PartDocument,
  selection: readonly string[],
): SketchLineRef | undefined {
  for (const elementId of selection) {
    // 面と同じく、編集中のスケッチを先に見る(`faceRefById` の注釈を参照)。
    const found = findSketchFeatureAt(document, elementId, LINE_KINDS);
    if (found !== undefined) {
      return { sketchId: found.sketchId, lineFeatureId: found.featureId };
    }
  }
  return undefined;
}

/**
 * 選択中の要素からブーリアンの対象・相手を決める。
 * `selection` は面などとも混じり得るので、`liveBodyIds` に載っている id だけを数える。
 * 先に選んだものが対象、後(Shift で追加した方)が相手。ちょうど 2 つでなければ needTwoBodies。
 */
export function selectedBodyPair(
  selection: readonly string[],
  liveIds: readonly string[],
): BodyPairOutcome {
  const live = new Set(liveIds);
  const bodyIds = selection.filter((id) => live.has(id));
  if (bodyIds.length !== REQUIRED_BODY_COUNT) {
    return { ok: false, reasonKey: 'solidError.needTwoBodies' };
  }
  const [targetFeatureId, toolFeatureId] = bodyIds;
  return { ok: true, targetFeatureId, toolFeatureId };
}

/** `SketchFaceRef` が指す面フィーチャーが実在するか。 */
function faceRefExists(document: PartDocument, ref: SketchFaceRef): boolean {
  const sketch = findSketch(document, ref.sketchId);
  if (sketch === undefined) {
    return false;
  }
  const feature = findFeature(sketch, ref.faceFeatureId);
  return feature !== undefined && feature.kind === 'face';
}

/**
 * `SketchPointRef` が指す点フィーチャーが実在するか。**点列(`kind: 'pointArray'`)は
 * 受け付けない**(始点は 1 点でなければならない)。
 */
function pointRefExists(document: PartDocument, ref: SketchPointRef): boolean {
  const sketch = findSketch(document, ref.sketchId);
  if (sketch === undefined) {
    return false;
  }
  const feature = findFeature(sketch, ref.pointFeatureId);
  return feature !== undefined && feature.kind === 'point';
}

/** 選択からばねの始点にする点フィーチャーを 1 つ拾った結果。 */
export type SpringOriginOutcome =
  | { readonly ok: true; readonly ref: SketchPointRef }
  | { readonly ok: false; readonly reasonKey: MessageKey };

/**
 * 選択の中からばねの始点にする点フィーチャーを 1 つ拾う。選んだ順に見て、
 * 最初に見つかった**点フィーチャー(`kind: 'point'`)だけ**を使う。
 *
 * **点列は「その点列の1点目」として受け付けない。** 始点は 1 点でなければならないため、
 * 点列フィーチャー(`kind: 'pointArray'`)は読み飛ばす。
 * 線分などほかの要素が混ざっていても無視して次を探す。
 * 1 つも見つからなければ `springError.noOriginPoint`。
 */
export function selectedSpringOrigin(
  document: PartDocument,
  selection: readonly string[],
): SpringOriginOutcome {
  for (const elementId of selection) {
    // 面・線分と同じく、編集中のスケッチを先に見る。
    const found = findSketchFeatureAt(document, elementId, POINT_KINDS);
    if (found !== undefined) {
      return { ok: true, ref: { sketchId: found.sketchId, pointFeatureId: found.featureId } };
    }
  }
  return { ok: false, reasonKey: 'springError.noOriginPoint' };
}

/**
 * ばねの全長・ピッチ・巻数のうち、`derived` が指す 1 つを他の 2 つから自動生成した式で
 * 計算し直す。呼び出し側が `derived` の欄に何を渡していても、ここで必ず
 * 上書きする(呼び出し側は「入力された 2 つ」だけを正しく渡せばよい)。
 *
 * 自動生成した式の `source` は次のとおり。
 * - `derived: 'length'` → `(pitch) * (turns)`（単一の数・名前なら括弧なし）
 * - `derived: 'pitch'` → `(length) / (turns)`（同上）
 * - `derived: 'turns'` → `(length) / (pitch)`（同上）
 *
 * `variables` はパラメータ表の変数表(追加のみ)。
 */
function resolveSpringLengthFields(
  derived: SpringDerived,
  length: ExpressionValue,
  pitch: ExpressionValue,
  turns: ExpressionValue,
  variables?: ReadonlyMap<string, number>,
  options: Omit<EvaluateOptions, 'variables'> = {},
): { readonly length: ExpressionValue; readonly pitch: ExpressionValue; readonly turns: ExpressionValue } {
  switch (derived) {
    case 'length':
      return {
        length: deriveSpringValue(pitch, turns, '*', variables, options),
        pitch,
        turns,
      };
    case 'pitch':
      return {
        length,
        pitch: deriveSpringValue(length, turns, '/', variables, options),
        turns,
      };
    case 'turns':
      return {
        length,
        pitch,
        turns: deriveSpringValue(length, pitch, '/', variables, options),
      };
  }
}

/**
 * ばねを 1 つ作る(FR-414)。対象ボディを持たず、消費もしない
 * 「作る」フィーチャー。始点の参照先が無ければ `noOriginPoint` で断る。
 *
 * `parameters.length` / `pitch` / `turns` は 3 つとも渡すが、`derived` が指す 1 つは
 * `resolveSpringLengthFields` が他の 2 つから自動生成した式で必ず上書きする。
 *
 * `variables` はパラメータ表(FR-207)の変数表(任意引数。呼び出し側の
 * `commitToStore.ts` を今回は変えないため、渡さなければ従来どおり空として扱う)。
 */
export function commitSpring(
  document: PartDocument,
  parameters: {
    readonly origin: SketchPointRef;
    readonly axis: RevolveAxis;
    readonly tiltAngle: ExpressionValue;
    readonly tiltAzimuth: ExpressionValue;
    readonly length: ExpressionValue;
    readonly pitch: ExpressionValue;
    readonly turns: ExpressionValue;
    readonly derived: SpringDerived;
    readonly coilDiameter: ExpressionValue;
    readonly wireDiameter: ExpressionValue;
    readonly handedness: SpringHandedness;
  },
  variables?: ReadonlyMap<string, number>,
  options: Omit<EvaluateOptions, 'variables'> = {},
): SolidCommandOutcome {
  if (!pointRefExists(document, parameters.origin)) {
    return { ok: false, reasonKey: 'springError.noOriginPoint' };
  }
  const { length, pitch, turns } = resolveSpringLengthFields(
    parameters.derived,
    parameters.length,
    parameters.pitch,
    parameters.turns,
    variables,
    options,
  );
  const id = nextSolidId(document, 'spring');
  const feature: SpringFeature = {
    id,
    name: nextSolidName(document, 'spring'),
    suppressed: false,
    kind: 'spring',
    origin: parameters.origin,
    axis: parameters.axis,
    tiltAngle: parameters.tiltAngle,
    tiltAzimuth: parameters.tiltAzimuth,
    length,
    pitch,
    turns,
    derived: parameters.derived,
    coilDiameter: parameters.coilDiameter,
    wireDiameter: parameters.wireDiameter,
    handedness: parameters.handedness,
  };
  return { ok: true, document: appendSolid(document, feature), featureId: id };
}

/**
 * 押し出しを 1 つ作る(FR-401、FR-415、FR-416)。面の参照先が無ければ noFace で断る。
 *
 * **足した 5 欄(終わり方・傾き・厚み)はすべて省略できる**(押し出しの段で
 * 聞くぶん)。省略したときは 基本の押し出しと**1 ドットも違わない
 * 文書**になる——欄そのものを持たせないので、鍵も読み書きも従来のままである
 * (model の `ExtrudeFeature` が 5 欄を省略可能にしているのと同じ決め)。
 */
export function commitExtrude(
  document: PartDocument,
  parameters: {
    readonly profile: SketchFaceRef;
    readonly distance: ExpressionValue;
    readonly reversed: boolean;
    readonly symmetric: boolean;
    /** どこまで押し出すか(FR-415)。省略すると `symmetric` から決まる。 */
    readonly end?: ExtrudeEnd;
    readonly startOffset?: ExpressionValue;
    /** 側面の傾き(度、FR-401)。省略すると傾けない。 */
    readonly taperAngle?: ExpressionValue;
    readonly taperOutward?: boolean;
    /** 薄板の厚み(mm、FR-416)。省略すると中身の詰まった押し出し。 */
    readonly thickness?: ExpressionValue;
    readonly thicknessSide?: ThicknessSide;
  },
): SolidCommandOutcome {
  if (!faceRefExists(document, parameters.profile)) {
    return { ok: false, reasonKey: 'solidError.noFace' };
  }
  const id = nextSolidId(document, 'extrude');
  const feature: ExtrudeFeature = {
    id,
    name: nextSolidName(document, 'extrude'),
    suppressed: false,
    kind: 'extrude',
    profile: parameters.profile,
    distance: parameters.distance,
    reversed: parameters.reversed,
    symmetric: parameters.symmetric,
    ...(parameters.end === undefined ? {} : { end: parameters.end }),
    ...(parameters.startOffset === undefined ? {} : { startOffset: parameters.startOffset }),
    ...(parameters.taperAngle === undefined ? {} : { taperAngle: parameters.taperAngle }),
    ...(parameters.taperOutward === undefined ? {} : { taperOutward: parameters.taperOutward }),
    ...(parameters.thickness === undefined ? {} : { thickness: parameters.thickness }),
    ...(parameters.thicknessSide === undefined ? {} : { thicknessSide: parameters.thicknessSide }),
  };
  return { ok: true, document: appendSolid(document, feature), featureId: id };
}

/**
 * 押し出しの終わり方を段の選択肢から組み立てる(FR-415)。
 *
 * **「距離」と省略では欄そのものを作らない**(`symmetric` から決まるので、同じ形に
 * 2 通りの書き方ができないようにする)。「選んだ面まで」は止める面が要るので、
 * 面が選ばれていなければ理由を出して断る(NFR-UX-5)。
 */
function extrudeEndOf(
  value: string | undefined,
  faces: readonly SubShapeRef[],
  oppositeDistance: ExpressionValue | undefined,
): { readonly ok: true; readonly end?: ExtrudeEnd } | { readonly ok: false; readonly reasonKey: MessageKey } {
  switch (value) {
    case undefined:
    case 'distance':
      return { ok: true };
    case 'twoDistances':
      return oppositeDistance !== undefined && Number.isFinite(oppositeDistance.value) && oppositeDistance.value > 0
        ? { ok: true, end: { kind: 'twoDistances', oppositeDistance } }
        : { ok: false, reasonKey: 'partError.extrude.span' };
    case 'toNext':
      return { ok: true, end: { kind: 'toNext' } };
    case 'toFace': {
      const face = faces[0];
      return face === undefined
        ? { ok: false, reasonKey: 'shapeError.noFlatFace' }
        : { ok: true, end: { kind: 'toFace', face } };
    }
    default:
      return { ok: false, reasonKey: 'shapeError.unknownChoice' };
  }
}

/** 薄板の厚みを付ける側(FR-416)。知らない値は断る。 */
function thicknessSideOf(
  value: string | undefined,
): { readonly ok: true; readonly side: ThicknessSide } | { readonly ok: false; readonly reasonKey: MessageKey } {
  switch (value) {
    case undefined:
    case 'inner':
      return { ok: true, side: 'inner' };
    case 'outer':
    case 'both':
      return { ok: true, side: value };
    default:
      return { ok: false, reasonKey: 'shapeError.unknownChoice' };
  }
}

/** 回転を 1 つ作る(FR-402)。面の参照先が無ければ noFace で断る。 */
export function commitRevolve(
  document: PartDocument,
  parameters: {
    readonly profile: SketchFaceRef;
    readonly axis: RevolveAxis;
    readonly angle: ExpressionValue;
    readonly reversed: boolean;
  },
): SolidCommandOutcome {
  if (!faceRefExists(document, parameters.profile)) {
    return { ok: false, reasonKey: 'solidError.noFace' };
  }
  const id = nextSolidId(document, 'revolve');
  const feature: RevolveFeature = {
    id,
    name: nextSolidName(document, 'revolve'),
    suppressed: false,
    kind: 'revolve',
    profile: parameters.profile,
    axis: parameters.axis,
    angle: parameters.angle,
    reversed: parameters.reversed,
  };
  return { ok: true, document: appendSolid(document, feature), featureId: id };
}

interface SewFacesInput {
  readonly faces: readonly SketchFaceRef[];
  readonly surfaceFaces?: readonly SubShapeRef[];
}

function sewFacesError(document: PartDocument, input: SewFacesInput): MessageKey | null {
  if ((input.surfaceFaces?.length ?? 0) > 0) {
    if (input.faces.length > 0) return 'solidError.noFace';
    if ((input.surfaceFaces?.length ?? 0) < MIN_SEW_FACES) return 'solidError.needTwoFaces';
    const live = new Set(liveBodyIds(document));
    for (const face of input.surfaceFaces ?? []) {
      if (subShapeKindOf(face) !== 'face' || !live.has(face.bodyFeatureId)) return 'solidError.noFace';
    }
    return null;
  }
  if (input.faces.length < MIN_SEW_FACES) return 'solidError.needTwoFaces';
  return input.faces.every(face => faceRefExists(document, face)) ? null : 'solidError.noFace';
}

/** 面入力では選択を間引かない。現在の面から参照を作れない選択は全体を断る。 */
function selectedSewFaces(
  document: PartDocument,
  selection: readonly string[],
  bodies: readonly SubShapeBody[],
): { readonly ok: true; readonly input: SewFacesInput } | { readonly ok: false; readonly reasonKey: MessageKey } {
  if (!selection.some(id => parseSubShapeId(id) !== null)) {
    const selected = selectedFaceRefs(document, selection);
    return selected.ok ? { ok: true, input: { faces: selected.refs } } : selected;
  }
  const surfaceFaces: SubShapeRef[] = [];
  for (const id of selection) {
    if (parseSubShapeId(id)?.kind !== 'face') return { ok: false, reasonKey: 'solidError.noFace' };
    const face = subShapeRefOf(bodies, id);
    if (face === null) return { ok: false, reasonKey: 'solidError.noFace' };
    surfaceFaces.push(face);
  }
  const input: SewFacesInput = { faces: [], surfaceFaces };
  const reasonKey = sewFacesError(document, input);
  return reasonKey === null ? { ok: true, input } : { ok: false, reasonKey };
}

/** 縫合を 1 つ作る(FR-403)。旧スケッチ面と既存の面の入力を混在させない。 */
export function commitSew(
  document: PartDocument,
  parameters: SewFacesInput & { readonly tolerance: ExpressionValue },
): SolidCommandOutcome {
  const reasonKey = sewFacesError(document, parameters);
  if (reasonKey !== null) return { ok: false, reasonKey };
  const id = nextSolidId(document, 'sew');
  const feature: SewFeature = {
    id,
    name: nextSolidName(document, 'sew'),
    suppressed: false,
    kind: 'sew',
    faces: parameters.faces,
    ...(parameters.surfaceFaces === undefined ? {} : { surfaceFaces: parameters.surfaceFaces }),
    tolerance: parameters.tolerance,
  };
  return { ok: true, document: appendSolid(document, feature), featureId: id };
}

/**
 * ブーリアンを 1 つ作る(FR-404)。
 * 対象と相手は同じ id なら sameBody、`liveBodyIds` に無ければ noBody で断る。
 */
export function commitBoolean(
  document: PartDocument,
  parameters: {
    readonly operation: BooleanOperation;
    readonly targetFeatureId: string;
    readonly toolFeatureId: string;
  },
): SolidCommandOutcome {
  if (parameters.targetFeatureId === parameters.toolFeatureId) {
    return { ok: false, reasonKey: 'solidError.sameBody' };
  }
  const live = new Set(liveBodyIds(document));
  if (!live.has(parameters.targetFeatureId) || !live.has(parameters.toolFeatureId)) {
    return { ok: false, reasonKey: 'solidError.noBody' };
  }
  const id = nextSolidId(document, parameters.operation);
  const feature: BooleanFeature = {
    id,
    name: nextSolidName(document, parameters.operation),
    suppressed: false,
    kind: 'boolean',
    operation: parameters.operation,
    targetFeatureId: parameters.targetFeatureId,
    toolFeatureId: parameters.toolFeatureId,
  };
  return { ok: true, document: appendSolid(document, feature), featureId: id };
}

/** 押せる。 */
const READY: SolidToolReadiness = { ready: true, reasonKey: null };

/**
 * その操作がいま押せるか(NFR-UX-5)。ツールバーのボタンの有効・無効と、
 * 押せないときのツールチップの理由に使う。判定は実際に作るときと同じ関数で行うので、
 * 「押せるのに断られる」「押せないのに作れる」が起きない。
 *
 * `bodies` は加工6種(穴・ねじ穴・R面取り・C面取り・直線/円形パターン)を
 * `machiningToolReadiness`(`machiningCommands.ts`)へ委譲するときに要る
 * カーネルの立体一覧(`SubShapeBody`)。**ツールバー側から実際の
 * 一覧を渡すまでの間、既存の呼び出し(`Toolbar.tsx`)が3引数のままでも型検査が壊れないよう
 * 任意引数にし、既定を空配列にした**。
 * 縫合は選んだ既存の面を参照にするためにも使う。押し出し・回転・和・差・積・ばねは `bodies` を使わない。
 */
export function solidToolReadiness(
  document: PartDocument,
  selection: readonly string[],
  tool: SolidActionId,
  bodies: readonly SubShapeBody[] = [],
): SolidToolReadiness {
  switch (tool) {
    case 'blend':
      return blendReadiness({ document, selection, bodies });
    // 押し引き(M-05 4-1a・4-1b)。振り分け先の道具の押せる条件をそのまま返す(判定を 2 か所に書かない)。穴の径の欄へ移すだけの時は押せる。
    case 'pushPull': {
      const target = pushPullTarget(document, selection, bodies);
      if (target.kind === 'refused') return { ready: false, reasonKey: target.reasonKey };
      return target.kind === 'tool' ? solidToolReadiness(document, selection, target.tool, bodies) : READY;
    }
    case 'extrude':
    case 'revolve': {
      const face = selectedFaceRef(document, selection);
      // 押し出しは、面を選んでいなくても閉じた領域があれば開く(押した点の領域を、確定で面にする。M-01)。
      if (!face.ok && tool === 'extrude' && activeSketchHasRegions(document)) return READY;
      return face.ok ? READY : { ready: false, reasonKey: face.reasonKey };
    }
    case 'sew': {
      const faces = selectedSewFaces(document, selection, bodies);
      return faces.ok ? READY : { ready: false, reasonKey: faces.reasonKey };
    }
    case 'union':
    case 'subtract':
    case 'intersect': {
      const pair = selectedBodyPair(selection, liveBodyIds(document));
      if (!pair.ok) {
        return { ready: false, reasonKey: pair.reasonKey };
      }
      // 同じ立体を 2 度選ぶことは選択の仕組み上できないが、断る理由は作る側と揃えておく。
      return pair.targetFeatureId === pair.toolFeatureId
        ? { ready: false, reasonKey: 'solidError.sameBody' }
        : READY;
    }
    // 加工6種は machiningToolReadiness へ委譲する。同じ判断を2か所に書かない。
    case 'hole':
    case 'threadHole':
    case 'fillet':
    case 'chamfer':
    case 'linearPattern':
    case 'curvePattern':
    case 'circularPattern': {
      const context: MachiningContext = { document, selection, bodies };
      return machiningToolReadiness(context, tool);
    }
    // ばね。押せる条件は「スケッチの点フィーチャーが1つ選ばれて
    // いること」だけ(軸は既定の Z があるので選ばなくてよい、NFR-UX-4)。
    case 'spring': {
      const origin = selectedSpringOrigin(document, selection);
      return origin.ok ? READY : { ready: false, reasonKey: origin.reasonKey };
    }
    /*
      基本形状5種(FR-429)。押せる条件は `primitiveToolReadiness` の1か所だけに
      置く。中心も向きも選ばずに置けるので常に押せる
      (NFR-UX-4)。
    */
    case 'sphere':
    case 'box':
    case 'cylinder':
    case 'cone':
    case 'torus': {
      const context: PrimitiveContext = { document, bodies, selection };
      return primitiveToolReadiness(context, tool);
    }
    /*
      球面上の点(FR-431)。押せる条件は「球を 1 つ選んでいること」だけ。
      緯度・経度は既定(0 / 0)があるので何も打たずに決められる(NFR-UX-4)。
      **どの球かは選択からしか決まらない**ので、ここだけは断る理由を持つ。
    */
    case 'sphereGridPoint':
      return selectedSphereFeature(document, selection) === null
        ? { ready: false, reasonKey: 'solidError.sphereGridMissingSphere' }
        : READY;
    /*
      面をつなぐ(FR-430)とロフト(FR-410)。押せる条件は
      `ruledCommands.ts` の 1 か所だけに置く(判断を 2 か所に書かない)。どちらも
      **先に輪郭を選んでから押す**道具なので、基本形状と違って押せない理由を持つ。
    */
    case 'ruled': {
      const context: RuledContext = { document, bodies, selection };
      return ruledToolReadiness(context);
    }
    case 'loft': {
      const context: RuledContext = { document, bodies, selection };
      return loftToolReadiness(context);
    }
    /*
      測る(FR-1101、FR-1102)。押せる条件は「選んでいるものから測れる
      種類が決まること」だけで、文書は 1 ミリも変えない。判断は `measure.ts` の
      `measureReadiness` 1 か所にあり、`measureCommands.ts` がツールバーの読む形へ
      詰め替えている(ここで 2 重に判定しない)。
    */
    case 'measure':
      return measureToolReadiness(selection, bodies);
    /*
      Should 群 11 種(FR-409、FR-417〜425、FR-428)。押せる条件は
      `shapeEditCommands.ts` の `shapeEditReadiness` 1 か所だけに置き、ここは委譲する
      (`machiningToolReadiness` へ委譲するのと同じ理由。判定を 2 か所に置くと
      「押せるのに断られる」が起きる)。
    */
    case 'draft':
    case 'faceOffset':
    case 'holeTranslate':
    case 'faceRotate':
    case 'mirrorSolid':
    case 'transform':
    case 'scale':
    case 'sweep':
    case 'rib':
    case 'emboss':
    case 'threadShaft':
    case 'pointPattern':
    case 'surface':
    case 'thicken':
    case 'offsetBody':
    case 'shell': {
      const context: MachiningContext = { document, selection, bodies };
      return shapeEditReadiness(context, tool);
    }
    /*
      平面による切断(FR-432)。平面の決め方と「反対側も残す」を持つので、
      判定も確定も `cutCommands.ts` にある。
    */
    case 'cut': {
      const context: CutContext = { document, selection, bodies };
      return cutToolReadiness(context);
    }
  }
}

/**
 * 相手は作成前の履歴で確かめる。作る行と和・差の行を同じ文書で返し、採用は呼び出し元で一度だけ行う。
 */
function commitSolidResult(
  document: PartDocument,
  choices: SolidInputCommit['shapeChoices'],
  create: () => SolidCommandOutcome,
): SolidCommandOutcome {
  const selected = solidOperationSelection(document, choices?.extrudeOperation, choices?.extrudeTarget);
  if (!selected.ok) return selected;
  const created = create();
  if (!created.ok || selected.operation === 'new') return created;
  return commitBoolean(created.document, {
    operation: selected.operation,
    targetFeatureId: selected.targetFeatureId,
    toolFeatureId: created.featureId,
  });
}

/** 面ごとの履歴行を仮の文書へ積む。失敗した時点の文書は呼び出し元へ返さない。 */
function commitExtrudeProfiles(
  document: PartDocument,
  profiles: readonly SketchFaceRef[],
  choices: SolidInputCommit['shapeChoices'],
  parameters: Omit<Parameters<typeof commitExtrude>[1], 'profile'>,
): SolidCommandOutcome {
  let current = document;
  let nextChoices = choices;
  let last: SolidCommandOutcome = { ok: false, reasonKey: 'solidError.noFace' };
  for (const profile of profiles) {
    last = commitSolidResult(current, nextChoices, () => commitExtrude(current, { ...parameters, profile }));
    if (!last.ok) return last;
    current = last.document;
    if (choices?.extrudeOperation === 'join' || choices?.extrudeOperation === 'cut') {
      nextChoices = { ...choices, extrudeTarget: last.featureId };
    }
  }
  if (!last.ok || profiles.length === 1) return last;
  const children = current.solids.slice(document.solids.length).map(feature => ({ kind: 'solid' as const, id: feature.id }));
  try {
    return { ...last, document: createFeatureFolder(current, t('toolbar.solid.extrude'), null, children) };
  } catch (error) {
    if (!(error instanceof FeatureFolderError)) throw error;
    return { ok: false, reasonKey: `historyFolder.problem.${error.problem}` };
  }
}

function commitExtrudeInput(
  document: PartDocument, selection: readonly string[], commit: SolidInputCommit, bodies: readonly SubShapeBody[],
): SolidCommandOutcome {
  const profiles = selectedExtrudeProfiles(document, selection);
  if (profiles.length === 0) {
    if (commit.extrudeRegion === undefined) {
      return { ok: false, reasonKey: activeSketchHasRegions(document) ? 'solidError.regionNotChosen' : 'solidError.noFace' };
    }
    const region = appendRegionFace(document, commit.extrudeRegion);
    return region.ok ? commitExtrudeInput(region.document, [region.faceElementId, ...selection], commit, bodies) : region;
  }
  const solidFaces = selectedSubShapeRefs(bodies, selection, 'face');
  const end = extrudeEndOf(commit.shapeChoices?.extrudeEnd, solidFaces, commit.values.oppositeDistance);
  if (!end.ok) {
    return { ok: false, reasonKey: end.reasonKey };
  }
  const thin = thicknessSideOf(commit.shapeChoices?.thicknessSide);
  if (!thin.ok) {
    return { ok: false, reasonKey: thin.reasonKey };
  }
  const tapered = commit.flags.tapered === true;
  const thinWalled = commit.flags.thinWalled === true;
  return commitExtrudeProfiles(document, profiles, commit.shapeChoices, {
    distance: commit.values.distance ?? DEFAULT_EXTRUDE_DISTANCE,
    reversed: commit.flags.reversed ?? false,
    symmetric: end.end?.kind !== 'twoDistances' && (commit.flags.symmetric ?? false),
    ...(commit.flags.offsetExtrudeStart === true && commit.values.extrudeStartOffset !== undefined
      ? { startOffset: commit.values.extrudeStartOffset } : {}),
    ...(end.end === undefined ? {} : { end: end.end }),
    ...(tapered
      ? {
          taperAngle: commit.values.taperAngle ?? DEFAULT_TAPER_ANGLE,
          taperOutward: commit.flags.taperOutward ?? false,
        }
      : {}),
    ...(thinWalled
      ? {
          thickness: commit.values.thickness ?? DEFAULT_EXTRUDE_THICKNESS,
          thicknessSide: thin.side,
        }
      : {}),
  });
}

/**
 * 選択とその場入力の確定結果から、ソリッドフィーチャーを 1 つ作る(SolidInputCommit)。
 *
 * 面はポップアップを開いた時点ではなく**決めた時点の選択**から拾い直す。開いたまま
 * 面を選び直せるので、最後に選ばれていたものを使うのが利用者の期待に合う(NFR-UX-1)。
 * 欄が空のまま決めたときは既定値で作る(NFR-UX-4)。
 *
 * 加工6種は `commitMachiningInput`(`machiningCommands.ts`)へ委譲する。
 * `bodies` の扱いは `solidToolReadiness` の注釈のとおり(既定は空配列)。
 * ばねは対象を消費しない「作る」フィーチャーなので、ここで直に `commitSpring` を
 * 呼ぶ。
 *
 * `variables` はパラメータ表(FR-207)の変数表で、**ばねの導出式**(ピッチ × 巻数 = 全長)を
 * 評価するのに要る。渡さないと、ピッチにパラメータ名を書いたときに
 * 全長の読み取り専用の欄が `= 0` になる(形は正しい)。他の道具は式をそのまま持つだけなので
 * 使わない。任意引数にしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
 */
export function commitSolidInput(
  document: PartDocument,
  selection: readonly string[],
  commit: SolidInputCommit,
  bodies: readonly SubShapeBody[] = [],
  variables?: ReadonlyMap<string, number>,
  options: Omit<EvaluateOptions, 'variables'> = {},
  resolvedSketches?: CutContext['resolvedSketches'],
): SolidCommandOutcome {
  switch (commit.tool) {
    case 'blend':
      return commitBlend({ document, selection, bodies }, commit);
    /*
      押し出し(FR-401、FR-415、FR-416)。終わり方・側面の傾き・薄板も
      この段で聞くので、確定もここで組み立てる。**つまみを 1 つも入れずに決めたときは
      基本の押し出しとまったく同じ文書**になる(足した欄を作らない)。
    */
    case 'extrude':
      return commitExtrudeInput(document, selection, commit, bodies);
    case 'revolve': {
      const face = selectedFaceRef(document, selection);
      if (!face.ok) {
        return { ok: false, reasonKey: face.reasonKey };
      }
      return commitSolidResult(document, commit.shapeChoices, () => commitRevolve(document, {
        profile: face.ref,
        axis: commit.axis ?? DEFAULT_REVOLVE_AXIS,
        angle: commit.values.angle ?? DEFAULT_REVOLVE_ANGLE,
        reversed: commit.flags.reversed ?? false,
      }));
    }
    case 'sew': {
      const faces = selectedSewFaces(document, selection, bodies);
      if (!faces.ok) {
        return { ok: false, reasonKey: faces.reasonKey };
      }
      return commitSew(document, {
        ...faces.input,
        tolerance: commit.values.tolerance ?? DEFAULT_SEW_TOLERANCE,
      });
    }
    // 加工6種は commitMachiningInput へ委譲する。同じ判断を2か所に書かない。
    case 'hole':
    case 'threadHole':
    case 'fillet':
    case 'chamfer':
    case 'linearPattern':
    case 'circularPattern': {
      const context: MachiningContext = { document, selection, bodies };
      return commitMachiningInput(context, commit);
    }
    case 'curvePattern':
      return { ok: false, reasonKey: 'machiningError.curvePattern.curve' };
    // ばね(FR-414)。始点はスケッチの点フィーチャーの参照のみ。
    case 'spring': {
      const origin = selectedSpringOrigin(document, selection);
      if (!origin.ok) {
        return { ok: false, reasonKey: origin.reasonKey };
      }
      return commitSpring(document, {
        origin: origin.ref,
        axis: commit.axis ?? DEFAULT_SPRING_AXIS,
        // 傾き角・方位角はその場入力に出てこない(穴と同じ作り)。
        // プロパティからの再編集は別のファイルが受け持つ。
        tiltAngle: DEFAULT_TILT_ANGLE,
        tiltAzimuth: DEFAULT_TILT_AZIMUTH,
        length: commit.values.springLength ?? SPRING_LENGTH_PLACEHOLDER,
        pitch: commit.values.springPitch ?? DEFAULT_SPRING_PITCH,
        turns: commit.values.springTurns ?? DEFAULT_SPRING_TURNS,
        derived: commit.springDerived ?? DEFAULT_SPRING_DERIVED,
        coilDiameter: commit.values.coilDiameter ?? DEFAULT_SPRING_COIL_DIAMETER,
        wireDiameter: commit.values.wireDiameter ?? DEFAULT_SPRING_WIRE_DIAMETER,
        handedness: commit.springHandedness ?? DEFAULT_SPRING_HANDEDNESS,
      }, variables, options);
    }
    // 基本形状5種(FR-429)。対象を消費しない「作る」フィーチャー。
    case 'sphere':
    case 'box':
    case 'cylinder':
    case 'cone':
    case 'torus': {
      const context: PrimitiveContext = { document, bodies, selection };
      return commitSolidResult(document, commit.shapeChoices, () => commitPrimitive(context, commit));
    }
    /*
      球面上の点(FR-431)。**作る先だけが違う**(立体ではなく 3D スケッチの点)
      ので、ここで部品文書のスケッチを差し替えて返す。点の組み立てそのものは
      `sketchCommands.ts` の `commitSphereGridPoint` 1 か所にあり、案内の交点を押した経路
      (`attachSketchInteraction.ts`)とまったく同じ形の文書になる。

      作図面(`planeId`)はいま編集しているスケッチの既定のものを使う。球面上の点の座標は
      基準(球の緯度・経度)だけで決まり、作図面を 1 度も見ない(model の
      `resolvePointReference`)ので、どの面で編集していても同じ点ができる。
    */
    case 'sphereGridPoint': {
      const sphere = selectedSphereFeature(document, selection);
      if (sphere === null) {
        return { ok: false, reasonKey: 'solidError.sphereGridMissingSphere' };
      }
      const sketch = findSketch(document, document.activeSketchId) ?? document.sketches[0];
      if (sketch === undefined) {
        // 部品文書はスケッチを必ず 1 本持つので通らないが、型の絞り込みに要る。
        return { ok: false, reasonKey: 'solidError.sphereGridNoSketch' };
      }
      const next = commitSphereGridPoint(
        sketch,
        // 球面上の点は 3D スケッチの点(FR-330)。作図面の上には乗らない。
        FREE_WORK_PLANE_ID,
        sphere.id,
        commit.values.latitude ?? DEFAULT_SPHERE_GRID_LATITUDE,
        commit.values.longitude ?? DEFAULT_SPHERE_GRID_LONGITUDE,
      );
      const created = next.features[next.features.length - 1];
      if (created === undefined) {
        return { ok: false, reasonKey: 'solidError.sphereGridNoSketch' };
      }
      return { ok: true, document: replaceSketch(document, next), featureId: created.id };
    }
    // 面をつなぐ・ロフト(FR-430、FR-410)の作成は ruledCommands に任せ、
    // 結合・切り抜きが選ばれていれば作った形を工具にする。
    case 'ruled':
    case 'loft': {
      const context: RuledContext = { document, bodies, selection };
      return commitSolidResult(document, commit.shapeChoices, () => commitRuledInput(context, commit));
    }
    case 'sweep': {
      const context: MachiningContext = { document, selection, bodies };
      return commitSolidResult(document, commit.shapeChoices, () => commitShapeEdit(context, commit, 'sweep'));
    }
    /*
      Should 群 11 種。押せる条件と同じく `shapeEditCommands.ts` へ
      委譲する。道具 id の絞り込みは `shapeEditToolOf` の 1 か所だけで行う
      (`as` を使わずに `ShapeEditToolId` へ絞る)。
    */
    case 'draft':
    case 'faceOffset':
    case 'holeTranslate':
    case 'faceRotate':
    case 'mirrorSolid':
    case 'transform':
    case 'scale':
    case 'rib':
    case 'emboss':
    case 'threadShaft':
    case 'pointPattern':
    case 'surface':
    case 'thicken':
    case 'offsetBody':
    case 'shell': {
      const context: MachiningContext = { document, selection, bodies };
      const shapeTool = shapeEditToolOf(commit.tool);
      if (shapeTool === null) {
        // 上の case で絞り込んだ後なので通らないが、型の絞り込みに要る。
        return { ok: false, reasonKey: 'shapeError.notYetAvailable' };
      }
      return commitShapeEdit(context, commit, shapeTool);
    }
    // 平面による切断(FR-432)。「反対側も残す」では履歴を 2 段積む。
    case 'cut': {
      const context: CutContext = { document, selection, bodies };
      return commitCutInput({ ...context, resolvedSketches }, commit);
    }
  }
}

/**
 * 選択からブーリアンを 1 つ作る。和・差・積のボタンはこれ 1 つで済む。
 * 先に選んだ立体が対象、後(Shift で足した方)が相手になる。
 */
export function commitBooleanFromSelection(
  document: PartDocument,
  selection: readonly string[],
  operation: BooleanOperation,
): SolidCommandOutcome {
  const pair = selectedBodyPair(selection, liveBodyIds(document));
  if (!pair.ok) {
    return { ok: false, reasonKey: pair.reasonKey };
  }
  return commitBoolean(document, {
    operation,
    targetFeatureId: pair.targetFeatureId,
    toolFeatureId: pair.toolFeatureId,
  });
}
