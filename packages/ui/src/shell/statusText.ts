/**
 * ステータスバーに出す 1 文の組み立て(
 * FR-504、FR-905、NFR-PF-4、NFR-UX-7)。
 *
 * 状況の優先順位と文の組み立てを純関数として置き、`StatusBar.tsx` は描くだけにする。
 * 計算中も道具の案内を残し、計算の状態は小さな表示として隣に添える。
 */

import {
  isFreeWorkPlaneId,
  type PartProgress,
  type PartRecomputeError,
  type SketchError,
  type WorkPlaneId,
} from '@pointercad/model';
import type { MateDiagnosis } from '@pointercad/model';
import {
  BOLTED_JOINT_PICK_GUIDE_KEYS, boltedJointPreviewReady, boltedJointReasonLines, boltedJointReasonText,
  type AssemblyBoltedJointDraft, type BoltedJointDraftPreview,
} from '../assembly/boltedJointDraft.js';
import type { AssemblyDragNotice } from '../assembly/dragComponentActions.js';
import {
  FILLET_WELD_PICK_GUIDE_KEYS, type AssemblyFilletWeldDraft, type FilletWeldDraftPreview,
} from '../assembly/filletWeldDraft.js';
import type { MemberDivision } from '../assembly/frameStroke.js';
import { initialMateGuideKey, mateTargetGuideKey, type AssemblyMateDraft } from '../assembly/mateCommands.js';
import { assemblyDimensionDraftHint, type AssemblyDimensionDraft } from '../assembly/assemblyDimensionCommands.js';

import { messageText } from '../i18n/failureMessage.js';
import { mateDiagnosisText } from '../assembly/mateTargetMessage.js';
import { t, type MessageKey } from '../i18n/t.js';
import { ASSEMBLY_UTILITY_ITEMS } from '../commands/viewCommandItems.js';
import { ASSEMBLY_MENU_ITEMS, MATE_MENU_ITEMS, type AssemblyMenuActionId, type MateMenuAction } from './menus/assemblyMenuItems.js';
import { picksSolidVertices } from '../sketch/freeSketch.js';
import { STEP_TITLE_KEYS, type NumericInputStep, type NumericInputToolId } from '../sketch/numericInput.js';
import type { SnapKind } from '../sketch/snapMath.js';
import type { TrackKind } from '../sketch/trackMath.js';
import { SELECTION_KIND_LABEL_KEYS } from '../solid/selectionFilter.js';
import { partErrorMessage } from '../solid/surfaceBodyFailureText.js';
import { parseSubShapeId, type SelectionKind, type SubShapeKind } from '../solid/subShapeSelection.js';
import type { DocumentSaveOperation, FileMessage } from '../store/fileSlice.js';
import type { TimelineRollback } from './timelineRail.js';
import type { NestedBoltedJointDraft } from '../assembly/nestedBoltedJointDraft.js';
import { weldPickCount, type NestedWeldDraft } from '../assembly/nestedWeldDraft.js';

/**
 * 進み具合を出すまでの待ち時間(NFR-PF-4)。進み具合が届いてからこれだけ経つまでは
 * 何も出さない。短い計算で札が出たり消えたりして点滅するのを
 * 防ぐため。
 */
export const PROGRESS_DELAY_MS = 300;

/**
 * 帯の幅が足りない時に、先に縮める欄から順に並べる(UI の点検の指摘 1)。どの欄も縮めて残るのは
 * 図柄と中止のボタンで、全文はツールチップと読み上げで読める。計算の進み具合の但し書き、保存の段階の語、
 * ファイル名、復元用の保存の失敗の語(危険の色の図柄は残る)の順に縮め、いまの状態と次の手を伝える
 * 案内の 1 文(`message`)は最後に縮める。
 */
const STATUS_BAR_SHRINK_ORDER = ['progress', 'save', 'file', 'recovery', 'message'] as const;

/**
 * 隣の欄との縮む重みの比。CSS の flex は足りない幅を flex-shrink × 元の幅に比例して配るので、
 * 1000 倍ずつ離すと、前の欄が最小の幅まで縮むまで後ろの欄は 1px 未満しか縮まない。
 */
const SHRINK_WEIGHT_STEP = 1000;

/** 帯の欄のうち、幅が足りない時に縮む物。 */
type StatusBarShrinkSlot = (typeof STATUS_BAR_SHRINK_ORDER)[number];

/** 帯の欄の flex-shrink。案内の 1 文が 1 で、先に縮める欄ほど大きい。 */
function statusBarFlexShrink(slot: StatusBarShrinkSlot): number {
  return SHRINK_WEIGHT_STEP ** (STATUS_BAR_SHRINK_ORDER.length - 1 - STATUS_BAR_SHRINK_ORDER.indexOf(slot));
}

/**
 * 縮めても残す最小の幅(CSS の min-width)。保存の印・復元用の保存の印・案内の 1 文は図柄の幅(回る印の
 * 14px)を残し、語の部分だけが省略の印つきで縮む。最小の幅が 0 だと、帯が込んだ時に縮む順の先の印が
 * 幅 0 に潰れて見えなくなる(外部検査の Linux で保存の完了の印が見えなかった。C-02a の直し)。
 * ファイル名は頭の 4 文字ぶん、計算の進み具合は帯の線と中止のボタンを隠さないよう中身の幅(auto)を残す。
 */
const STATUS_BAR_MIN_WIDTHS: Readonly<Record<StatusBarShrinkSlot, string>> = {
  progress: 'auto',
  save: '14px',
  file: '4em',
  recovery: '14px',
  message: '14px',
};

/** 帯の欄の縮み方(縮む重みと、縮めても残す最小の幅)。`StatusBar.tsx` は各欄の style にそのまま渡す。 */
export function statusBarSlotStyle(slot: StatusBarShrinkSlot): { readonly flexShrink: number; readonly minWidth: string } {
  return { flexShrink: statusBarFlexShrink(slot), minWidth: STATUS_BAR_MIN_WIDTHS[slot] };
}

/**
 * 保存の段階の短い印(1〜2 語。UI の点検の指摘 1)。段階の全文はツールチップと読み上げへ渡す。
 * 完了は図柄だけにする(帯の 1 文の「保存しました」とファイル名が、保存できた事を伝える)。
 */
export function saveMarkLabel(stage: DocumentSaveOperation['stage']): string | null {
  if (stage === 'complete') {
    return null;
  }
  return t(stage === 'cancelled' ? 'statusBar.saveMark.cancelled' : 'statusBar.saveMark.running');
}

/**
 * 形状計算部のメモリの警告を出す割合(NFR-PF-6「WASM の実質上限(〜4GB)内で動作。上限接近時に
 * 警告する」)。確保済みの量が上限のこの割合を**超えたら**、帯に理由と対処を出す。
 * **この値はここ 1 か所だけに置く**(判断は `isKernelMemoryNearLimit`)。4 分の 3 にしてあるのは、
 * 上限までの残り(約 1GB)があるうちに、保存と開き直しを済ませられるようにするため。
 */
const MEMORY_WARNING_RATIO = 0.75;

/** バイトを GB(1024³ バイト)へ直す物差し。帯には小数 1 桁で出す。 */
const BYTES_PER_GB = 1024 ** 3;

/**
 * 道具ごとの次の一手(FR-905、NFR-UX-7)。
 * 選択のときは道具そのものの説明より、視点の動かし方を知らせるほうが役に立つので
 * これまでの案内(`statusBar.ready`)をそのまま出す。
 */
const GUIDE_KEYS = {
  select: 'statusBar.ready',
  point: 'statusBar.guide.point',
  line: 'statusBar.guide.line',
  arc: 'statusBar.guide.arc',
  pointArray: 'statusBar.guide.pointArray',
  face: 'statusBar.guide.face',
  extrude: 'statusBar.guide.extrude',
  revolve: 'statusBar.guide.revolve',
  sew: 'statusBar.guide.sew',
  // SolidToolId の加工6種+ばね。案内文は ja.json に
  // 追加済み(statusBar.guide.*)なので、そのまま割り当てる(本実装、暫定ではない)。
  hole: 'statusBar.guide.hole',
  threadHole: 'statusBar.guide.threadHole',
  fillet: 'statusBar.guide.fillet',
  chamfer: 'statusBar.guide.chamfer',
  linearPattern: 'statusBar.guide.linearPattern',
  circularPattern: 'statusBar.guide.circularPattern',
  curvePattern: 'numericInput.curvePattern.pickCurve',
  spring: 'statusBar.guide.spring',
  // `ShapeToolId`(`NumericInputToolId` の一部)の図形の道具
  // (FR-314〜318、FR-326)。この表は網羅が要るので、段を足した同じタスクで案内も足す
  // (`Record<NumericInputToolId>` が非網羅になった前例が
  //  あるため)。
  text: 'text.status.pickOrigin',
  circle: 'statusBar.guide.circle',
  twoPointArc: 'statusBar.guide.twoPointArc',
  // `ShapeToolId` の 3 点の円弧(FR-330)。
  threePointArc: 'statusBar.guide.threePointArc',
  rectangle: 'statusBar.guide.rectangle',
  polygon: 'statusBar.guide.polygon',
  slot: 'statusBar.guide.slot',
  ellipse: 'statusBar.guide.ellipse',
  spline: 'statusBar.guide.spline',
  // `ReferenceToolId` の基準ジオメトリ(FR-328、FR-329)。
  // 上と同じ理由で、道具を足した同じタスクで案内も足す。
  referencePlaneThreePoints: 'statusBar.guide.referencePlaneThreePoints',
  referencePlaneOffset: 'statusBar.guide.referencePlaneOffset',
  referencePlaneTilted: 'statusBar.guide.referencePlaneTilted',
  referencePlaneThroughPoint: 'statusBar.guide.referencePlaneThroughPoint',
  referenceAxis: 'statusBar.guide.referenceAxis',
  referencePoint: 'statusBar.guide.referencePoint',
  referenceCoordinateSystem: 'statusBar.guide.referenceCoordinateSystem',
  // `EditToolId`(`NumericInputToolId` の一部)の整形系の道具
  // (FR-321)。上と同じ理由で、道具を足した同じタスクで案内も足す。
  offset: 'statusBar.guide.offset',
  // `ClickEditToolId` のトリム・延長(FR-322)。数値を聞かず
  // ビューポートを押して決める道具なので、案内は「どこを押すか」を伝える文にしてある
  // (利用者の決定、NFR-UX-7)。
  trim: 'statusBar.guide.trim',
  extend: 'statusBar.guide.extend',
  // `EditToolId` の複製系(FR-324)。上と同じ理由で、道具を足した
  // 同じタスクで案内も足す。どれも「先に選んでから道具を押す」道具なので、その順を伝える。
  mirror: 'statusBar.guide.mirror',
  copy: 'statusBar.guide.copy',
  linearArray: 'statusBar.guide.linearArray',
  circularArray: 'statusBar.guide.circularArray',
  // `EditToolId` の角の丸め・面取り(FR-323)。「選んでから」でも
  // 「道具を選んでから角をクリック」でも成立する道具なので、案内は後者(何も選んでいない
  // ときの次の一手)を書く(トリムと同じ考え方、NFR-UX-7)。
  sketchFillet: 'statusBar.guide.sketchFillet',
  sketchChamfer: 'statusBar.guide.sketchChamfer',
  // `PickEditToolId` の投影・断面(FR-325)。数値を聞かず、立体の
  // 面・辺・立体そのものを押して決める道具なので、案内は「何を押すか」と「順序の制約」
  // (このスケッチを使う立体より前の立体だけ)を伝える文にしてある(NFR-UX-7)。
  projectedCurve: 'statusBar.guide.projectedCurve',
  planeSection: 'statusBar.guide.planeSection',
  // `AppearanceToolId` の外観(FR-1106〜1110)。数値を聞かず、
  // 立体か面を選んでから色・材質を選ぶ道具なので、案内は「何を選ぶか」を伝える文にする。
  // 上と同じ理由(この表は網羅が要る)で、道具を足した同じタスクで案内も足す。
  appearance: 'statusBar.guide.appearance',
  // `SolidToolId` の基本形状5種(FR-429)。何も選ばなくても置ける道具
  // なので、案内は「何を選ぶと中心になるか」と「そのまま Enter で置ける」ことを伝える
  // (NFR-UX-4、NFR-UX-7)。上と同じ理由(この表は網羅が要る)で、道具を足した同じタスクで
  // 案内も足す。
  sphere: 'statusBar.guide.sphere',
  box: 'statusBar.guide.box',
  cylinder: 'statusBar.guide.cylinder',
  cone: 'statusBar.guide.cone',
  torus: 'statusBar.guide.torus',
  // `SolidToolId` の球面上の点(FR-431)。**先に球を選んでから押す**
  // 道具で、押した後は「案内の交点をクリックする」か「緯度・経度を打つ」の 2 通りがある
  // ので、案内はその両方を伝える(NFR-UX-1、NFR-UX-7)。上と同じ理由(この表は網羅が
  // 要る)で、道具を足した同じタスクで案内も足す。
  sphereGridPoint: 'statusBar.guide.sphereGridPoint',
  // `SolidToolId` の面をつなぐ(FR-430)とロフト(FR-410)。どちらも
  // **先に輪郭を選んでから押す**道具なので、案内は「何をいくつ選ぶか」を伝える
  // (NFR-UX-1、NFR-UX-7)。罫線面だけは球も選べることを添える。
  // 上と同じ理由(この表は網羅が要る)で、道具を足した同じタスクで案内も足す。
  ruled: 'statusBar.guide.ruled',
  loft: 'statusBar.guide.loft',
  // `MeasureToolId` の測る(FR-1101、FR-1102)。**選んでいるものから
  // 測る種類が決まる**道具なので、案内は「何をいくつ選ぶか」と「もう一度押すと測り直せる」
  // ことを伝える(NFR-UX-1、NFR-UX-7)。上と同じ理由(この表は網羅が要る)で、道具を
  // 足した同じタスクで案内も足す。
  measure: 'statusBar.guide.measure',
  // `MathGeometryToolId` の図形の測定値。段0(未選択)の案内。
  // 選択が進んだ具体的な案内(候補件数・断りの理由)は同じ優先順位の別の口で出す。
  // 上と同じ理由(この表は網羅が要る)で、道具を足した同じタスクで案内も足す。
  mathGeometry: 'statusBar.guide.mathGeometry',
  /*
    `SolidToolId` の Should / Could 群 16 種(FR-401、FR-409、
    FR-415〜428、FR-432)。**道具を足したら案内も同じタスクで足す**という約束どおり
    (この表は網羅が要るので足し忘れると型検査が
    落ちる)。どれも「先に選んでから押す」道具なので、案内は**何をいくつ選ぶか**を伝える
    (NFR-UX-1、NFR-UX-7)。

    立体のミラーの鍵が `mirrorSolid` なのは、スケッチの鏡像複写(FR-324)がすでに
    `mirror` を使っているため(`numericInput.ts` の `SolidToolId` の注釈)。
  */
  draft: 'statusBar.guide.draft',
  faceOffset: 'statusBar.guide.faceOffset',
  holeTranslate: 'statusBar.guide.holeTranslate',
  faceRotate: 'statusBar.guide.faceRotate',
  mirrorSolid: 'statusBar.guide.mirrorSolid',
  transform: 'statusBar.guide.transform',
  scale: 'statusBar.guide.scale',
  sweep: 'statusBar.guide.sweep',
  rib: 'statusBar.guide.rib',
  emboss: 'statusBar.guide.emboss',
  threadShaft: 'statusBar.guide.threadShaft',
  pointPattern: 'statusBar.guide.pointPattern',
  surface: 'statusBar.guide.surface',
  shell: 'statusBar.guide.shell',
  thicken: 'toolbar.machining.thickenTooltip',
  offsetBody: 'toolbar.machining.offsetBodyTooltip',
  blend: 'toolbar.machining.blendTooltip',
  cut: 'statusBar.guide.cut',
} as const satisfies Record<NumericInputToolId, MessageKey>;

/*
 * 選択の種類の札の表は `solid/selectionFilter.ts` にある。
 * 選択フィルタ(FR-112)が**同じ 4 つを同じ札で**ステータスバーに並べるので、
 * 表を 2 か所に置かず、種類の並び(`SELECTION_FILTER_KINDS`)と一緒の 1 か所から引く。
 */

/** いま何に吸い付いているかの案内(FR-107、NFR-UX-7)。 */
const SNAP_GUIDE_KEYS = {
  endpoint: 'statusBar.snap.endpoint',
  intersection: 'statusBar.snap.intersection',
  midpoint: 'statusBar.snap.midpoint',
  center: 'statusBar.snap.center',
  grid: 'statusBar.snap.grid',
  /*
   * 向きの吸着(FR-110)。角度や要素の名前が分かるときは下の
   * `trackGuideText` の詳しい文言が先に選ばれるので、ここはその材料が無いときの後退先。
   * この表は網羅が要る(`satisfies Record<SnapKind, …>`)ので、種別を足した同じタスクで
   * 案内も足す(網羅が崩れた前例がある)。
   */
  polar: 'statusBar.snap.polar',
  extension: 'statusBar.snap.extension',
  perpendicular: 'statusBar.snap.perpendicular',
  parallel: 'statusBar.snap.parallel',
} as const satisfies Record<SnapKind, MessageKey>;

/** 向きの吸着の案内(FR-110、NFR-UX-7)。極は角度、他はもとの要素の名前を差し込む。 */
const TRACK_GUIDE_KEYS = {
  polar: 'statusBar.track.polar',
  extension: 'statusBar.track.extension',
  perpendicular: 'statusBar.track.perpendicular',
  parallel: 'statusBar.track.parallel',
} as const satisfies Record<TrackKind, MessageKey>;

/** 頭の言葉と本文をつなぐ空白。文字そのものは言葉に依らないのでここに置く。 */
const PREFIX_SEPARATOR = ' ';

/** 和・差・積が押せる状態になる立体の数。 */
const BOOLEAN_READY_BODY_COUNT = 2;

/**
 * 文言の差し込み。`t` は差し込みを持たないので、`{name}` をここで埋める。
 * 件数や段の番号のまわりの言葉(助詞・括弧)まで `ja.json` に置けるようにするため
 * (NFR-MA-5「UI 文字列はすべてリソースファイルに分離する」)。
 */
function fill(template: string, values: Readonly<Record<string, string>>): string {
  let text = template;
  for (const [name, value] of Object.entries(values)) {
    text = text.split(`{${name}}`).join(value);
  }
  return text;
}

/** 帯の 1 文が何を伝えているか。印と色をこれで決める。 */
export type StatusLineKind =
  /** 失敗と断り。帯を赤くする(FR-504)。 */
  | 'failure'
  /** 計算を中止した知らせ。失敗ではないので赤くしない(NFR-PF-4)。 */
  | 'cancelled'
  /** 何段目を計算しているか。細い帯と「中止」を添える(NFR-PF-4)。 */
  | 'progress'
  /** 保存できたなどの短い知らせ(FR-806)。 */
  | 'saved'
  /** 進み具合がまだ分からない計算中。 */
  | 'computing'
  /** いま吸い付いている先の案内(FR-107)。 */
  | 'snap'
  /** 道具ごとの次の一手(FR-905)。 */
  | 'guide';

/** 進み具合の細い帯に出す値(NFR-PF-4)。 */
export interface StatusProgressView {
  /** いま何段目を計算しているか。画面には 1 から数えて出す。 */
  readonly done: number;
  /** 段の総数。 */
  readonly total: number;
  /** 0〜1 に収めた割合。総数が 0 以下なら 0。 */
  readonly ratio: number;
}

/** 帯に出すもの一式。`StatusBar.tsx` はこれを描くだけにする。 */
interface StatusLine {
  readonly kind: StatusLineKind;
  /** 帯に出す 1 文。頭の言葉まで既につないである。 */
  readonly text: string;
  /** 添える一言(ツールチップや薄い字)。無ければ null。 */
  readonly hint: string | null;
  /** 細い帯の値。操作案内と進み具合を並べるときにも入る。 */
  readonly progress: StatusProgressView | null;
  /** 道具の案内と並べる計算表示。詳細はツールチップと読み上げに使う。 */
  readonly activity: { readonly text: string; readonly detail: string } | null;
  /**
   * 選択の種類の札の文言。優先順位のどの1文を選んでいても常に出すので、
   * 上の `kind` / `text` とは独立に持つ(`[ファイル名] [状況の1文] [spacer] [選ぶもの]
   * [作図面] [吸着] [単位]` の並び)。
   */
  readonly selectionKindLabel: string;
  /**
   * つまみが末尾でないことの札(FR-507、NFR-UX-7)。末尾なら null。
   *
   * `selectionKindLabel` と同じく、優先順位のどの 1 文を選んでいても**常に出す**。
   * 帯の 1 文は 1 つしか出せないので、失敗や吸着の案内に押しのけられて
   * 「戻したままなのに何も出ていない」状態にならないよう、独立した札にしてある。
   */
  readonly rollbackLabel: string | null;
}

/** 帯に出す、いま合っている向き 1 本ぶん(FR-110)。 */
export interface TrackStatus {
  readonly kind: TrackKind;
  /** 極(角度)のときの角度(度)。他の種類は null。 */
  readonly angleDegrees: number | null;
  /** もとになった要素の名前(「線分1」)。極や、名前を引けないときは null。 */
  readonly sourceName: string | null;
}

/**
 * 向きの吸着の案内(FR-110、NFR-UX-7)。「15° に合わせています」「線分1 の延長線」。
 * 2 本の案内線が交わる点に合っているときは両方を並べて出す。
 * 合っている向きが無ければ null を返し、呼び出し側は点の吸着・道具の案内へ後退する。
 */
export function trackGuideText(tracks: readonly TrackStatus[]): string | null {
  if (tracks.length === 0) {
    return null;
  }
  const phrases = tracks.map((track) =>
    fill(t(TRACK_GUIDE_KEYS[track.kind]), {
      angle: track.angleDegrees === null ? '' : String(track.angleDegrees),
      // 名前を引けないとき(消えた要素を指したまま)でも文が崩れないようにする。
      name: track.sourceName ?? t('statusBar.track.unnamedSource'),
    }),
  );
  return `${phrases.join(t('statusBar.track.separator'))}${t('statusBar.track.suffix')}`;
}

/**
 * コマンドラインの断り 1 つぶん(FR-208)。`commandLineActions.ts` の
 * `CommandLineFailure` と同じ形だが、`statusText.ts` は画面側の一番下の層(純関数だけ)
 * なので、上の層の型に依存しないよう同じ欄をここに持つ。
 */
export interface CommandLineFailureView {
  readonly message: string;
  /** 「もしかして」の候補。無ければ空配列。 */
  readonly suggestions: readonly string[];
}

/**
 * コマンドラインの断りの 1 文(FR-208、FR-204 と同じ流儀)。
 * 打ち間違いの候補があれば「もしかして: l、c」と添える(NFR-UX-5)。
 */
export function commandLineFailureText(failure: CommandLineFailureView): string {
  if (failure.suggestions.length === 0) {
    return failure.message;
  }
  const listed = failure.suggestions.join(t('statusBar.track.separator'));
  return `${failure.message}${PREFIX_SEPARATOR}${t('commandLine.errorSuggestions')}${PREFIX_SEPARATOR}${listed}`;
}

/**
 * 形状計算部のメモリの量(NFR-PF-6)。model の `PartRecomputeResult.kernelMemory` と同じ形だが、
 * この層(画面側の一番下の純関数)は上の層の型に依存しないよう、同じ欄をここに持つ
 * (`CommandLineFailureView` と同じ扱い)。
 */
export interface KernelMemoryView {
  /** 形状計算部がいま確保しているバイト数。確保は増えるだけで、開き直すまで減らない。 */
  readonly usedBytes: number;
  /** 確保できる上限のバイト数(約 4GB)。 */
  readonly limitBytes: number;
}

/**
 * 形状計算部のメモリが上限に近いか(NFR-PF-6)。確保済みの量が上限の `MEMORY_WARNING_RATIO` を
 * 超えたときだけ true。量がまだ届いていない・値がおかしいときは false(ふだんの画面を変えない)。
 */
export function isKernelMemoryNearLimit(memory: KernelMemoryView | null | undefined): boolean {
  if (memory === null || memory === undefined) {
    return false;
  }
  const { usedBytes, limitBytes } = memory;
  if (!Number.isFinite(usedBytes) || !Number.isFinite(limitBytes) || usedBytes < 0 || limitBytes <= 0) {
    return false;
  }
  return usedBytes > limitBytes * MEMORY_WARNING_RATIO;
}

/** GB を小数 1 桁の文字にする(「3.1」)。 */
function gigabytes(bytes: number): string {
  return (bytes / BYTES_PER_GB).toFixed(1);
}

/**
 * 形状計算部のメモリの警告の 1 文(NFR-PF-6)。理由(上限に近いこと、使っている量と上限)と
 * 対処(作業を保存し、画面を開き直す。確保済みの量は開き直すまで減らず、開き直すと空く)を
 * 帯の 1 か所で伝える。上限に近くなければ null。
 */
export function kernelMemoryWarningText(memory: KernelMemoryView | null | undefined): string | null {
  if (memory === null || memory === undefined || !isKernelMemoryNearLimit(memory)) {
    return null;
  }
  return `${t('statusBar.memoryNearLimit')}${fill(t('statusBar.memoryNearLimitDetail'), {
    used: gigabytes(memory.usedBytes),
    limit: gigabytes(memory.limitBytes),
  })}`;
}

/** ばねのその場入力の段。`numericInput.ts` の `SolidNumericInputStep` の部分集合。 */
export type SpringNumericInputStep = 'springShape' | 'springLength';

// 3Dの寸法は図形を選ぶ状態の専用案内を使い、ここは「組む」の直ボタンを扱う。
const ASSEMBLY_UTILITY_GUIDE_IDS = ASSEMBLY_UTILITY_ITEMS.map(({ id }) => id).filter(id => id !== 'dimension3d');

export type AssemblyToolGuideId = AssemblyMenuActionId | MateMenuAction | (typeof ASSEMBLY_UTILITY_GUIDE_IDS)[number];

interface AssemblyToolGuideKeys {
  readonly placePart: 'assembly.status.placePart';
  readonly placeStandardPart: 'assembly.status.placeStandardPart';
  readonly placeWorker: 'assembly.worker.toolGuide';
  readonly placeSubAssembly: 'assembly.status.placeSubAssembly';
  readonly replacePart: 'assembly.status.replacePart';
  readonly toggleFixed: 'assembly.status.toggleFixed';
  readonly boltedJoint: 'assembly.status.boltedJoint';
  readonly frameSlotFastening: 'assembly.status.frameSlotFastening';
  readonly filletWeld: 'assembly.status.filletWeld';
  readonly circularFilletWeld: 'assembly.circularFilletWeld.pickPlane';
  readonly jointCheck: 'assembly.status.jointCheck';
  readonly jointSwap: 'assembly.status.jointSwap';
  readonly memberStretch: 'assembly.status.memberStretch';
  readonly dimensionMove: 'assembly.status.dimensionMove';
  readonly driveBelt: 'assembly.status.driveBelt';
  readonly createPart: 'assembly.status.createPart';
  readonly releaseFastening: 'assembly.status.releaseFastening';
  readonly coincident: 'assembly.status.pickMateTarget';
  readonly concentric: 'assembly.status.pickMateTarget';
  readonly distance: 'assembly.status.pickMateTarget';
  readonly angle: 'assembly.status.pickMateTarget';
  readonly parallel: 'assembly.status.pickMateTarget';
  readonly perpendicular: ReturnType<typeof initialMateGuideKey>;
  readonly symmetric: ReturnType<typeof initialMateGuideKey>;
  readonly width: ReturnType<typeof initialMateGuideKey>;
  readonly tangent: 'assembly.status.pickMateTarget';
  readonly revolute: 'assembly.status.pickJointTarget';
  readonly slider: 'assembly.status.pickJointTarget';
  readonly cylindrical: 'assembly.status.pickJointTarget';
  readonly ball: 'assembly.status.pickJointTarget';
  readonly interference: 'assembly.status.interference';
  readonly interferenceSelection: 'assembly.interference.selectionTooltip';
  readonly explode: 'assembly.status.explode';
  readonly bom: 'assembly.status.bom';
}

/** アセンブリの上部にある道具と、次に行う操作の文言。 */
export const ASSEMBLY_TOOL_GUIDE_KEYS: AssemblyToolGuideKeys = {
  placePart: 'assembly.status.placePart',
  placeStandardPart: 'assembly.status.placeStandardPart',
  placeWorker: 'assembly.worker.toolGuide',
  placeSubAssembly: 'assembly.status.placeSubAssembly',
  replacePart: 'assembly.status.replacePart',
  toggleFixed: 'assembly.status.toggleFixed',
  boltedJoint: 'assembly.status.boltedJoint',
  frameSlotFastening: 'assembly.status.frameSlotFastening',
  filletWeld: 'assembly.status.filletWeld',
  circularFilletWeld: 'assembly.circularFilletWeld.pickPlane',
  jointCheck: 'assembly.status.jointCheck',
  jointSwap: 'assembly.status.jointSwap',
  memberStretch: 'assembly.status.memberStretch',
  dimensionMove: 'assembly.status.dimensionMove',
  driveBelt: 'assembly.status.driveBelt',
  createPart: 'assembly.status.createPart',
  releaseFastening: 'assembly.status.releaseFastening',
  coincident: 'assembly.status.pickMateTarget',
  concentric: 'assembly.status.pickMateTarget',
  distance: 'assembly.status.pickMateTarget',
  angle: 'assembly.status.pickMateTarget',
  parallel: 'assembly.status.pickMateTarget',
  perpendicular: initialMateGuideKey('perpendicular'),
  symmetric: initialMateGuideKey('symmetric'),
  width: initialMateGuideKey('width'),
  tangent: 'assembly.status.pickMateTarget',
  revolute: 'assembly.status.pickJointTarget',
  slider: 'assembly.status.pickJointTarget',
  cylindrical: 'assembly.status.pickJointTarget',
  ball: 'assembly.status.pickJointTarget',
  interference: 'assembly.status.interference',
  interferenceSelection: 'assembly.interference.selectionTooltip',
  explode: 'assembly.status.explode',
  bom: 'assembly.status.bom',
} as const satisfies Readonly<Record<AssemblyToolGuideId, MessageKey>>;

export const ASSEMBLY_TOOL_GUIDE_IDS: readonly AssemblyToolGuideId[] = [
  ...ASSEMBLY_MENU_ITEMS.map(({ id }) => id),
  ...MATE_MENU_ITEMS.map(({ id }) => id),
  ...ASSEMBLY_UTILITY_GUIDE_IDS,
];

/** 道具の id から、ステータスバーへ出す次の一手を引く。 */
export function assemblyToolGuide(id: AssemblyToolGuideId): string {
  return t(ASSEMBLY_TOOL_GUIDE_KEYS[id]);
}

/** 合致の選択中、または直近の実solver診断を1文へ畳む。 */
export function assemblyMateStatus(
  draft: AssemblyMateDraft | AssemblyDimensionDraft | null,
  diagnosis: MateDiagnosis | null,
  targetErrors: ReadonlyMap<string, readonly string[]>,
): { readonly text: string; readonly failed: boolean } | null {
  if (draft !== null) {
    if (draft.issue != null) return { text: draft.issue, failed: true };
    if (draft.mode === 'dimension') return { text: t(assemblyDimensionDraftHint(draft)), failed: false };
    return { text: t(mateTargetGuideKey(draft)), failed: false };
  }
  const targetError = [...targetErrors.values()].flat()[0];
  if (targetError !== undefined) return { text: targetError, failed: true };
  if (diagnosis === null) return null;
  const stopped = !diagnosis.complete || !diagnosis.converged;
  const reasons = diagnosis.messages.filter((message) => message.severity !== 'info');
  const notices = diagnosis.messages.filter((message) => message.code === 'redundant');
  const summary = diagnosis.remainingDegreesOfFreedom === null ? t('assembly.mate.dofUnknown')
    : diagnosis.remainingDegreesOfFreedom === 0 ? stopped ? t('assembly.mate.incomplete') : t('assembly.mate.fullyConstrained')
      : t('assembly.mate.remainingDof').replace('{count}', String(diagnosis.remainingDegreesOfFreedom));
  return { text: [...reasons.map(mateDiagnosisText), ...notices.map(mateDiagnosisText), summary].join(' '),
    failed: stopped || reasons.length > 0 };
}

/**
 * ボルト締結の打ちかけの 1 文(追加要件6)。打ちかけでなければ `null`。
 * - 4 面がそろうまでは、何面目かと次に選ぶ面。
 * - そろったら予告の結果: 締結できる(Enter・Esc の案内)、断る理由(赤)、選択や欄の誤り(赤)、
 *   形の計算待ち(赤くしない)。理由の文は窓と同じキーから引き、別の言い方を作らない。
 */
export function boltedJointStatus(
  draft: AssemblyBoltedJointDraft | null,
  preview: BoltedJointDraftPreview | null,
  nested: NestedBoltedJointDraft | null = null,
  nestedRefusalKey: MessageKey | null = null,
): { readonly text: string; readonly failed: boolean } | null {
  if (draft === null) return null;
  // 入れ子の葉を選んだ締結は選んだものが入れ子の下書きにある(平らな picks は空)ので、その数で次を案内する。
  const picked = nested !== null ? nested.picks.length : draft.picks.length;
  // 直す時は面を選び直さない(記録した選び方を使う)ので、選ぶ段の案内は出さず予告の結果を出す。
  const next = draft.editRecordId !== undefined ? undefined : BOLTED_JOINT_PICK_GUIDE_KEYS[picked];
  if (next !== undefined) {
    return { text: fill(t('assembly.status.boltedJointStep'), {
      count: String(picked + 1), total: String(BOLTED_JOINT_PICK_GUIDE_KEYS.length), next: t(next),
    }), failed: false };
  }
  // 入れ子の締結だけの断り(選ぶ順・版・経路など)は、形が古いという文ではなくその理由で出す。
  if (nestedRefusalKey !== null) {
    return { text: fill(t('assembly.status.boltedJointIssue'), { reason: t(nestedRefusalKey) }), failed: true };
  }
  if (preview === null || (preview.kind === 'issue' && preview.issue.kind === 'stale')) {
    return { text: fill(t('assembly.status.boltedJointIssue'), { reason: t('assembly.boltedJoint.issue.stale') }), failed: false };
  }
  if (preview.kind === 'issue') {
    return { text: fill(t('assembly.status.boltedJointIssue'), { reason: t(`assembly.boltedJoint.issue.${preview.issue.kind}`) }),
      failed: true };
  }
  if (boltedJointPreviewReady(preview)) {
    const count = preview.kind === 'set' ? preview.result.plan.joints.length : 1;
    return { text: count > 1 ? fill(t('assembly.status.boltedJointSetReady'), { count: String(count) })
      : t('assembly.status.boltedJointReady'), failed: false };
  }
  // 状態欄は 1 行なので、穴の組の断りは番号だけを添える(どの穴かは窓の行が出す)。
  const first = boltedJointReasonLines(preview)[0];
  return { text: fill(t('assembly.status.boltedJointIssue'), {
    reason: first === undefined ? t('assembly.boltedJoint.issue.needPicks') : boltedJointReasonText(first, false),
  }), failed: true };
}

/**
 * すみ肉溶接の打ちかけの 1 文。打ちかけでなければ `null`。締結の 1 文と同じ組み立て:
 * 選び終えるまでは何番目かと次に選ぶもの、選び終えた(または直す)後は予告の結果。理由の文は窓と同じキー。
 */
export function filletWeldStatus(
  draft: AssemblyFilletWeldDraft | null,
  preview: FilletWeldDraftPreview | null,
  nested: NestedWeldDraft | null = null,
): { readonly text: string; readonly failed: boolean } | null {
  if (draft === null) return null;
  const picked = weldPickCount(draft, nested);
  const next = draft.weldId === null ? FILLET_WELD_PICK_GUIDE_KEYS[picked] : undefined;
  if (next !== undefined) {
    return { text: fill(t('assembly.status.filletWeldStep'), {
      count: String(picked + 1), total: String(FILLET_WELD_PICK_GUIDE_KEYS.length), next: t(next),
    }), failed: false };
  }
  if (preview === null || (preview.kind === 'issue' && preview.issue.kind === 'stale')) {
    return { text: fill(t('assembly.status.filletWeldIssue'), { reason: t('assembly.filletWeld.issue.stale') }), failed: false };
  }
  if (preview.kind === 'issue') {
    const issue = preview.issue;
    return { text: fill(t('assembly.status.filletWeldIssue'), { reason: issue.kind === 'value'
      ? t(`assembly.filletWeld.issue.value.${issue.field}`)
      : issue.kind === 'occurrence' ? t(`assembly.filletWeld.occurrence.${issue.reason}`)
        : t(`assembly.filletWeld.issue.${issue.kind}`) }), failed: true };
  }
  if (preview.result.ok) return { text: t('assembly.status.filletWeldReady'), failed: false };
  const first = preview.result.rejections[0];
  return { text: fill(t('assembly.status.filletWeldIssue'), {
    reason: first === undefined ? t('assembly.filletWeld.issue.needPicks') : t(`assembly.filletWeld.reason.${first.code}`),
  }), failed: true };
}

/** 帯に出す 1 文を選ぶのに要るもの。すべてストアから読める値。 */
interface StatusInput {
  readonly assemblyMateStatus?: { readonly text: string; readonly failed: boolean } | null;
  /** ボルト締結の打ちかけの 1 文(`boltedJointStatus`)。打ちかけでなければ null。 */
  readonly assemblyBoltedJointStatus?: { readonly text: string; readonly failed: boolean } | null;
  /** 配置・規格部品・置換・干渉・分解・部品表で、いま行う次の一手。 */
  readonly assemblyOperationStatus?: string | null;
  /** 合致の対象を選んでいるか。操作後の診断と区別する。 */
  readonly assemblyMateActive?: boolean;
  /** 干渉を調べ終えたときだけ渡す組数。未実行・実行中は null。 */
  readonly assemblyInterferenceCount?: number | null;
  /** 部品を合致に沿って直接動かした結果。 */
  readonly assemblyDragNotice?: AssemblyDragNotice | null;
  /** ファイル操作の知らせ(FR-806)。失敗は最優先、成功は案内より優先。 */
  readonly fileMessage: FileMessage | null;
  /** 面を張れなかった理由(FR-309)。 */
  readonly faceErrorKey: MessageKey | null;
  /** 立体を作れなかった理由(FR-401〜404)。 */
  readonly solidErrorKey: MessageKey | null;
  /**
   * 整形系の道具(オフセット等)を作れなかった理由(FR-321)。`shapeErrorMessage`
   * と同じく省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)を
   * そのまま通すため。
   */
  readonly editErrorKey?: MessageKey | null;
  /**
   * 外観を割り当てられなかった理由(FR-1106〜1110、NFR-UX-5)。
   * いま押したボタンへの返事なので、他の断りと同じ高さの優先順位に置く。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly appearanceErrorKey?: MessageKey | null;
  /**
   * 測れなかった理由(FR-1102、NFR-UX-5)。いま押した「測る」への返事なので、
   * 他の断りと同じ高さの優先順位に置く。理由の文はそれだけで通じる 1 文
   * (「測りたいものを 1 つか 2 つ選んでください。」)なので頭の言葉は付けない。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly measureErrorKey?: MessageKey | null;
  /**
   * 選び直せなかった外観の割り当ての数(FR-1106)。
   * 形が変わって指紋が合わなくなった面の件数で、0 なら何も出さない。数えるのは
   * `appearance/appearanceCommands.ts` の `missingAppearanceCount` 1 か所だけにする。
   */
  readonly appearanceMissingCount?: number;
  /**
   * 整形系の道具が**うまくいったときに添える案内**(FR-323)。断りではないので
   * 帯を赤くせず、「保存しました」等と同じ短い知らせとして出す。いまの使い道は 1 つで、
   * 角を丸めた 2 本を境界に使っている面があったときの「面の境界に足した曲線を入れ直して
   * ください」。省略できるようにしてあるのは、この欄を持たない既存の
   * 呼び出し(検査)をそのまま通すため。
   */
  readonly editNoticeKey?: MessageKey | null;
  /**
   * 図形を作れなかった理由(FR-314〜318、FR-326)。限界値(点の数・半径)を
   * 差し込んだ文になるので、文言キーではなく組み立て済みの文で受け取る。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly shapeErrorMessage?: string | null;
  /**
   * 基準ジオメトリ(作業平面・基準軸・基準点・座標系)を作れなかった理由
   * (FR-328、FR-329)。`shapeErrorMessage` と同じ扱いで、選んでいるものが
   * 足りないときの案内を差し込んだ文になるので文言キーではなく組み立て済みの文で受け取る。
   */
  readonly referenceErrorMessage?: string | null;
  /**
   * コマンドラインで打った 1 行を受け取れなかった理由(FR-208)。
   * いま押した Enter への返事なので、他の断りと同じ高さの優先順位に置く(NFR-UX-5)。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly commandLineFailure?: CommandLineFailureView | null;
  /**
   * 拘束を付けられなかった理由(FR-313、FR-504)。いま押した道具・要素への
   * 返事なので、他の断りと同じ高さの優先順位に置く(NFR-UX-5)。model / 拘束のコマンドが組み立てた
   * 日本語をそのまま持つので、文言キーではなく文で受け取る(`shapeErrorMessage` と同じ扱い。
   * 省略できるのも同じ理由)。
   */
  readonly constraintErrorMessage?: string | null;
  /**
   * 引っぱれなかった理由(FR-313)。押した瞬間の返事なので、他の断りと
   * 同じ高さの優先順位に置く(NFR-UX-5)。省略できるようにしてあるのは、この欄を
   * 持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly dragRefusalKey?: MessageKey | null;
  /**
   * いま引っぱっている最中か(FR-313)。案内を「離すと決まります」に
   * 差し替えるためだけに使う(NFR-UX-7)。
   */
  readonly dragging?: boolean;
  /**
   * 拘束の道具で「次に何を押せばよいか」(FR-313、NFR-UX-7)。
   * 道具を選んでいなければ null。道具ごとの案内(`guideKeyFor`)を押しのけて出す。
   */
  readonly constraintPickMessage?: string | null;
  /**
   * 拘束の決まり具合の 1 文(FR-313「足りない拘束の数を示し」)。
   * 「あと N か所決まっていません」「すべて決まりました」「付けすぎの拘束が N 件あります」
   * 「同時に成り立たない拘束が N 件あります」。model の診断(`ConstraintDiagnosis.summary`)を
   * そのまま受け取る(同じ文言を 2 か所に書かない)。拘束が無ければ null。
   */
  readonly constraintSummaryText?: string | null;
  /**
   * 原点を移したときの一言(FR-331)。`editNoticeKey` と同じ「うまくいった
   * ときの知らせ」だが、もとの原点の座標の式を差し込んだ文になるので組み立て済みの文で
   * 受け取る。省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)を
   * そのまま通すため。
   */
  readonly originNoticeMessage?: string | null;
  /**
   * タイムラインのつまみが末尾でないときの位置(FR-507)。末尾なら null。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly rollback?: TimelineRollback | null;
  /**
   * つまみについての知らせ。断りではないので赤くしない。いまの使い道は
   * 1 つで、途中まで戻したまま新しいものを作ったときの「最後まで戻しました」。
   * `editNoticeKey` と同じ扱い(省略できるのも同じ理由)。
   */
  readonly timelineNoticeKey?: MessageKey | null;
  /**
   * 書き出しの添え物。「弾いた立体が 1 つあります」
   * 「面積 0 の三角形を 3 枚除きました」のような、**うまくいったときに添える案内**。
   *
   * **失敗の口(`errorMessage`)へ入れない。** あちらは頭に「計算に失敗しました:」を付けて
   * 赤くするので、書き出せたのに失敗したように見えていた(以前の不具合)。
   * 断りではないので赤くせず、「保存しました」と同じ調子で出す。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)を通すため。
   */
  readonly exchangeNotice?: string | null;
  /**
   * 3D プリントの点検を断った理由(FR-815、NFR-UX-5)。いま押した
   * 「3D プリントの点検」への返事なので、他の断りと同じ高さの優先順位に置く。
   * 理由の文はそれだけで通じる 1 文(「点検できる形がありません。」)なので頭の言葉は
   * 付けない(測定・外観の断りと同じ扱い)。
   */
  readonly printCheckErrorMessage?: string | null;
  /**
   * 3D プリントの点検を走らせている最中か(NFR-PF-4、NFR-UX-7)。**再計算とは別の札**で、
   * 立てても履歴の操作は塞がない(点検は文書を 1 バイトも変えない読み取り)。
   */
  readonly inspectingPrint?: boolean;
  /**
   * 形状計算部のメモリの量(NFR-PF-6)。上限に近いときだけ帯に警告を出す。
   * まだ届いていなければ null。省略できるようにしてあるのは、この欄を持たない既存の呼び出し
   * (検査)をそのまま通すため。
   */
  readonly kernelMemory?: KernelMemoryView | null;
  /**
   * 順序の入れ替えを断った理由(FR-507、FR-504)。断らなかったときは null。
   * 相手のフィーチャーの名前が入る文なので、文言キーではなく組み立て済みの文で受け取る
   * (`shapeErrorMessage` と同じ扱い。省略できるのも同じ理由)。
   */
  readonly timelineRefusalMessage?: string | null;
  /** 再計算そのものが投げた理由。 */
  readonly errorMessage: string | null;
  /** 部品まるごとの再計算で集めた失敗(FR-504)。 */
  readonly partErrors: readonly PartRecomputeError[];
  /** いま編集しているスケッチの失敗(FR-504)。 */
  readonly sketchErrors: readonly SketchError[];
  /** 直前の計算が中止で終わったか(NFR-PF-4)。 */
  readonly cancelled: boolean;
  /**
   * 出してよいと決まった進み具合(NFR-PF-4)。届いてすぐは出さない決まりなので、
   * 待ち時間(`PROGRESS_DELAY_MS`)の判定は呼び出し側(`StatusBar.tsx`)が行い、
   * まだ出さないあいだは null を渡す。
   */
  readonly progress: PartProgress | null;
  /** 再計算の最中か。 */
  readonly isComputing: boolean;
  /**
   * 幾何カーネルを読み込み終えたか。初回の計算中だけ文言を分けるので、
   * `isComputing` と組み合わせて使う。
   */
  readonly kernelLoaded: boolean;
  /** いま吸い付いている先。無ければ null(FR-107)。 */
  readonly snapKind: SnapKind | null;
  readonly snapDivision?: MemberDivision;
  /**
   * いま合っている向き(FR-110)。案内線が 2 本出ているときは 2 件入る。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly track?: readonly TrackStatus[] | null;
  /** 選んでいる道具(FR-301〜309、FR-401〜403)。 */
  readonly activeTool: NumericInputToolId;
  /** いま選ばれている立体の数(FR-404 の対象指定)。 */
  readonly selectedBodyCount: number;
  /**
   * 選んでいる部分形状の数。道具に応じた種類(穴・ねじ穴なら面、R/C 面取りなら
   * 辺)だけを数えた値を渡す。立体を選ぶ道具のときは常に 0 でよい(`machiningGuideText` が
   * 使わない)。数える関数は `countSelectedSubShapes`。
   */
  readonly selectedSubShapeCount: number;
  /** 選択の種類の札(頂点/辺/面/立体)。いまストアが持っている値をそのまま渡す。 */
  readonly selectionKind: SelectionKind;
  /**
   * ばねの始点にする点フィーチャーが選ばれているか。
   * ばねは対象が立体でも部分形状でもなくスケッチの点なので、`selectedBodyCount` /
   * `selectedSubShapeCount` では判定できない(いずれも数えない)。ツールバーの「ばね」
   * ボタンの押せる条件と同じ `solidToolReadiness(document, selection, 'spring').ready`
   * で判定した値を呼び出し側(`StatusBar.tsx`)が渡す(同じ判断を2か所に書かない)。
   */
  readonly springOriginSelected: boolean;
  /**
   * いま開いているその場入力がばねの何段目か(「ばねの2段」)。ポップアップが
   * 開いていない、または他の道具のポップアップのときは null。`activeTool !== 'spring'`
   * のときは呼び出し側が常に null を渡してよい(`machiningGuideText` が見るのは
   * `activeTool === 'spring'` のときだけ)。
   */
  readonly springStep: SpringNumericInputStep | null;
  /**
   * いま開いているその場入力の段(FR-905「次に行う操作を常時表示」)。窓が開いていない、
   * または開いている窓が今の道具のものでないときは null。`numericStepGuideText` が
   * 段ごとの案内へ置き換えるのに使う。省略できるのは、この欄を持たない既存の呼び出し
   * (検査)をそのまま通すため。
   */
  readonly numericInputStep?: NumericInputStep | null;
  /**
   * 道具「図形の測定値」を先に押したときの段階の案内(ADD-23、利用者の回答 Q11=P2)。
   * 「{count}件の量を測れます。…」「選ぶのは3つまでです。」のように、選択が進むにつれて
   * 変わる 1 文。判断はストアを読む `math/mathGeometryToolGuide.ts` の純関数 1 か所にあり、
   * この層(画面側の最下層の純関数)はそれを読み込まない。`StatusBar.tsx` が道具の有効な
   * ときだけ組み立てた文を渡す。加工の道具の段階の案内(`machiningGuideText`)と同じ高さの
   * 優先順位で出し、道具が「図形の測定値」でないときは渡されても使わない(ほかの道具の案内と
   * 重ならない)。null・省略なら道具の基本案内(`GUIDE_KEYS.mathGeometry`、段0)へ後退する。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly mathGeometryGuide?: string | null;
  /**
   * いまの作図面の id(FR-328、FR-330)。3D スケッチ(作図面なし)のときだけ、
   * 道具ごとの案内へ「立体の頂点を押すと点になる」という一言を添えるのに使う(NFR-UX-7)。
   * 省略できるようにしてあるのは、この欄を持たない既存の呼び出し(検査)をそのまま通すため。
   */
  readonly workPlaneId?: WorkPlaneId;
}

/** 選択のうち、いま画面にある立体を指しているものの数(FR-404)。 */
export function countSelectedBodies(
  selection: readonly string[],
  liveBodyIds: readonly string[],
): number {
  const live = new Set(liveBodyIds);
  return selection.filter((id) => live.has(id)).length;
}

/**
 * 選択のうち、指定した種類の部分形状(面・辺・頂点)の数。
 * `countSelectedBodies`(立体版)と同じ作り。`StatusBar.tsx` が道具に応じた種類を渡す。
 */
export function countSelectedSubShapes(
  selection: readonly string[],
  kind: SubShapeKind,
): number {
  return selection.filter((id) => parseSubShapeId(id)?.kind === kind).length;
}

/** 選択の種類の札の文言。「選ぶもの 面」のように出す。 */
function selectionKindText(kind: SelectionKind): string {
  return `${t('selection.kindLabel')}${PREFIX_SEPARATOR}${t(SELECTION_KIND_LABEL_KEYS[kind])}`;
}

/**
 * つまみが末尾でないことの札(FR-507、NFR-UX-7)。
 * 「途中まで戻しています(3 件目 / 5 件)」。末尾なら null で、札そのものを出さない。
 */
export function rollbackText(rollback: TimelineRollback | null | undefined): string | null {
  if (rollback === undefined || rollback === null) {
    return null;
  }
  return fill(t('timeline.rollback'), {
    position: String(rollback.position),
    total: String(rollback.total),
  });
}

/**
 * ばねの段階的な案内。「ばね」ボタンを押した後、
 * 段が進むにつれて案内を更新する。文言は `packages/help-content/docs/ja/spring.md` の手順と
 * `numericInput.ts` の段名(`springShape` = 「ばねの形を決める」、`springLength` = 「ばねの
 * 長さを決める」)に揃える。
 *
 * - 始点の点がまだ選ばれていなければ null を返し、呼び出し側は道具の基本案内
 *   (`guideKeyFor` → `statusBar.guide.spring`「ばねの始点にする点を選んでください。」)へ
 *   後退する。
 * - 始点の点が選ばれていれば、ポップアップが実際に開いているかによらず「コイル径と線径を」
 *   促す(直線/円形パターンの `linearPatternReady` / `circularPatternReady` と同じ
 *   「選択が整ったら伝える」流儀。ポップアップは「ばね」を押した時点で開くので、この文言は
 *   ポップアップを開く前の後押しにも、開いた後の入力の促しにも使える)。
 * - その場入力が2段目(`springLength`)まで進んだら、「ピッチと巻数(全長)を」促す文言に
 *   替える。`derived` によって実際に出る2つの欄は変わるので、3つの量をまとめて
 *   案内し、どれが出ていても通じるようにする。
 */
export function springGuideText(
  originSelected: boolean,
  step: SpringNumericInputStep | null,
): string | null {
  if (step === 'springLength') {
    return t('statusBar.guide.springLengthReady');
  }
  return originSelected ? t('statusBar.guide.springShapeReady') : null;
}

/**
 * その場入力の窓の段ごとの案内(FR-905「次に行う操作を常時表示」)。
 *
 * 道具の基本案内(`GUIDE_KEYS`)は道具を選んだ直後の一手(線分なら始点を入れる、外ねじなら
 * 丸い軸の面を選ぶ)を言う。窓が次の段へ進んだ後や、選び終えて窓が開いた後も同じ文のままだと、
 * いま入れるものと食い違う(v1.0.1 で「線分の終点」の窓の間も「線分の始点を入れます」、
 * 「外ねじの大きさ」の窓の間も「面を選んでください」のままだった)。
 *
 * - **2 段目以降の段**(作図・基準・整形・移動の道具)は、ここに段ごとの文を書く。文の形は
 *   1 段目の案内(「〜を入れます(Tab で次の欄、Enter で決定、Esc で取消)。」)にそろえ、
 *   言葉はヘルプの手順(shapes.md・sketch-tools.md・ellipse.md・spline.md・
 *   reference-geometry.md・copy-array.md・shape-edit.md)に合わせる。
 * - **選び終えてから窓が開く道具の段**(押し出し・穴・面取り・オフセットなど。基本案内が
 *   「〜を選んでください」)は `NUMERIC_WINDOW_GUIDE_STEPS` に置き、窓の見出しを差し込んだ
 *   1 つの文で「窓で決めて Enter」を伝える(窓の欄は段ごとに違い、つまみで出入りするため、
 *   欄の名前を並べると窓と食い違いやすい)。
 * - どちらにも無い段は基本案内のままでよい。1 段目で基本案内がそのまま当たる段(線分の始点・
 *   円の中心・基準の決め方など)、基本案内が窓の中身まで言う段(基本形状・球面上の点・
 *   角の丸め/面取り)、選択の進み具合で文を替える段(ばね・直線/円形パターンは
 *   `machiningGuideText`)である。一覧は単体(`statusText.test.ts`)で段ごとに固定している。
 */
export const NUMERIC_STEP_GUIDE_KEYS: Readonly<Partial<Record<NumericInputStep, MessageKey>>> = {
  faceOffsetDistance: 'statusBar.guide.faceOffsetDistance',
  holeTranslateVector: 'statusBar.guide.holeTranslate',
  faceRotateAngle: 'statusBar.guide.faceRotate',
  lineEnd: 'statusBar.guide.lineEnd',
  arcShape: 'statusBar.guide.arcShape',
  pointArrayShape: 'statusBar.guide.pointArrayShape',
  pointArrayGridColumns: 'statusBar.guide.pointArrayGridColumns',
  circleRadius: 'statusBar.guide.circleRadius',
  twoPointArcEnd: 'statusBar.guide.twoPointArcEnd',
  twoPointArcRadius: 'statusBar.guide.twoPointArcRadius',
  threePointArcEnd: 'statusBar.guide.threePointArcEnd',
  threePointArcVia: 'statusBar.guide.threePointArcVia',
  rectangleCorner2: 'statusBar.guide.rectangleCorner2',
  polygonShape: 'statusBar.guide.polygonShape',
  slotCenter2: 'statusBar.guide.slotCenter2',
  slotShape: 'statusBar.guide.slotShape',
  ellipseShape: 'statusBar.guide.ellipseShape',
  ellipseAngles: 'statusBar.guide.ellipseAngles',
  ellipseArcAngles: 'statusBar.guide.ellipseArcAngles',
  splineShape: 'statusBar.guide.splineShape',
  transformTranslation: 'statusBar.guide.transformTranslation',
  transformRotation: 'statusBar.guide.transformRotation',
  threadShaftSize: 'statusBar.guide.threadShaftSize',
  referencePlanePoint2: 'statusBar.guide.referencePlanePoint2',
  referencePlanePoint3: 'statusBar.guide.referencePlanePoint3',
  referencePlaneThrough: 'statusBar.guide.referencePlaneThrough',
  referenceAxisStart: 'statusBar.guide.referenceAxisStart',
  referenceAxisEnd: 'statusBar.guide.referenceAxisEnd',
  referencePointAt: 'statusBar.guide.referencePointAt',
  referenceCsAxes: 'statusBar.guide.referenceCsAxes',
  linearArrayCount: 'statusBar.guide.linearArrayCount',
  circularArrayShape: 'statusBar.guide.circularArrayShape',
};

/**
 * 選び終えてから窓が開く道具の段(上の注釈の 2 つ目)。窓の見出し(`STEP_TITLE_KEYS`)を
 * `statusBar.guide.numericWindow` へ差し込んで出す。
 */
export const NUMERIC_WINDOW_GUIDE_STEPS: Readonly<Partial<Record<NumericInputStep, true>>> = {
  extrudeDistance: true,
  revolveAngle: true,
  sewTolerance: true,
  holeSize: true,
  threadSize: true,
  filletRadius: true,
  chamferSize: true,
  ruledTwist: true,
  loftTwist: true,
  draftAngle: true,
  mirrorPlane: true,
  scaleAmount: true,
  sweepOptions: true,
  ribThickness: true,
  embossHeight: true,
  pointPattern: true,
  surfaceShape: true,
  shellThickness: true,
  thickenAmount: true,
  offsetBodyDistance: true,
  blendWeights: true,
  cutPlane: true,
  offsetDistance: true,
  mirrorBasis: true,
  copyDelta: true,
  linearArrayDirection: true,
  circularArrayCenter: true,
};

/** その場入力の段の案内。表に無い段・窓が開いていないときは null(基本案内へ後退する)。 */
export function numericStepGuideText(step: NumericInputStep | null | undefined): string | null {
  if (step === null || step === undefined) {
    return null;
  }
  const key = NUMERIC_STEP_GUIDE_KEYS[step];
  if (key !== undefined) {
    return t(key);
  }
  return NUMERIC_WINDOW_GUIDE_STEPS[step] === true
    ? fill(t('statusBar.guide.numericWindow'), { title: t(STEP_TITLE_KEYS[step]) })
    : null;
}

/**
 * 加工の道具(穴・ねじ穴・R 面取り・C 面取り・直線/円形パターン・ばね)で、選択が進むにつれて
 * 案内を更新する(「選択の数を案内に出す」。パターンの段と
 * ばねの段を含む)。その道具にとって何も選ばれていなければ null を返し、
 * 呼び出し側は道具の基本案内(`guideKeyFor`)へ後退する。
 *
 * - 穴・ねじ穴: 面を 1 つ以上選んだら「中心にする点を選んでください。」に進む(面を選ぶまでは
 *   基本案内が「面と点の両方を」とまとめて伝えている)。
 * - R/C 面取り: 辺を選ぶたびに「辺を N 本選んでいます。」で選んだ数を伝える(
 *   `statusBar.guide.booleanReady` と同じ「選択が進んだら具体的に伝える」考え方)。
 * - 直線/円形パターン: 並べる穴・ねじ穴は部分形状ではなく立体そのものを選ぶ道具
 *   (`selectionKind` が `'body'` のまま、machiningCommands.ts の `selectedPatternSource` と
 *   同じ判定材料)なので、`selectedSubShapeCount` ではなく `selectedBodyCount` で進み具合を見る。
 *   1 つも選んでいなければ基本案内「並べる穴を選んでください。」のまま、選んでいれば
 *   直線は「向きと間隔、個数を」、円形は「軸と角度、個数を」入れるよう促す。
 * - ばね: 始点の点はスケッチの点フィーチャーで、立体でも部分形状でもない
 *   (`selectionKindForTool('spring')` は `'body'` のまま変わらない)ので、
 *   `selectedSubShapeCount` / `selectedBodyCount` のどちらでも進み具合を判定できない。
 *   代わりに `springOriginSelected` / `springStep` を見る(`springGuideText`)。
 */
export function machiningGuideText(
  activeTool: NumericInputToolId,
  selectedSubShapeCount: number,
  selectedBodyCount = 0,
  springOriginSelected = false,
  springStep: SpringNumericInputStep | null = null,
): string | null {
  switch (activeTool) {
    case 'hole':
    case 'threadHole':
      return selectedSubShapeCount <= 0 ? null : t('statusBar.guide.centerPoint');
    case 'fillet':
    case 'chamfer':
      return selectedSubShapeCount <= 0
        ? null
        : fill(t('statusBar.guide.edgesSelected'), { count: String(selectedSubShapeCount) });
    case 'linearPattern':
      return selectedBodyCount <= 0 ? null : t('statusBar.guide.linearPatternReady');
    case 'circularPattern':
      return selectedBodyCount <= 0 ? null : t('statusBar.guide.circularPatternReady');
    case 'spring':
      return springGuideText(springOriginSelected, springStep);
    default:
      return null;
  }
}

/**
 * 選択の道具のときの案内(FR-905、NFR-UX-7)。
 *
 * 立体を 1 つだけ選んでいるなら、次にすることは「組み合わせる相手を選ぶ」なので
 * ブーリアンの案内(`statusBar.guide.boolean`)を出す。ちょうど 2 つ選べていれば
 * 和・差・積が押せると伝える。3 つ以上は 2 つに絞ってもらう必要があるので
 * 1 つのときと同じ案内へ戻す(「ちょうど 2 つ」)。
 */
export function guideKeyFor(
  activeTool: NumericInputToolId,
  selectedBodyCount: number,
): MessageKey {
  if (activeTool === 'select' && selectedBodyCount >= 1) {
    return selectedBodyCount === BOOLEAN_READY_BODY_COUNT
      ? 'statusBar.guide.booleanReady'
      : 'statusBar.guide.boolean';
  }
  return GUIDE_KEYS[activeTool];
}

/** 「押し出し1 を計算しています(3/12)」の 1 文(NFR-PF-4)。 */
export function progressText(progress: PartProgress): string {
  const view = progressView(progress);
  return fill(t('statusBar.progressDetail'), {
    label: progress.label,
    done: String(view.done),
    total: String(view.total),
  });
}

/**
 * 細い帯に出す値(NFR-PF-4)。`index` は 0 から始まるので画面には +1 して出す。
 * 総数を超えた値が来ても帯がはみ出さないよう、0〜1 に収める。
 */
export function progressView(progress: PartProgress): StatusProgressView {
  const total = Math.max(progress.total, 0);
  const done = Math.min(Math.max(progress.index + 1, 0), Math.max(total, 1));
  return { done, total, ratio: total <= 0 ? 0 : Math.min(done / total, 1) };
}

/**
 * 計算の失敗をひとまとめにする(FR-504)。件数と先頭の理由だけを出す。
 *
 * 部品まるごとの失敗(`partErrors`)にはスケッチ側の失敗も入っているので、
 * それがあるときはそちらだけを数える。両方足すと同じ失敗を二重に数えてしまう。
 * 1 件のときは件数を出さない(「1 件」とわざわざ言う必要がないため)。
 */
export function summarizeFailures(
  partErrors: readonly PartRecomputeError[],
  sketchErrors: readonly SketchError[],
): string | null {
  const errors = partErrors.length > 0 ? partErrors : sketchErrors;
  if (errors.length === 0) {
    return null;
  }
  const first = errors[0];
  const prefix =
    errors.length === 1
      ? t('statusBar.error')
      : fill(t('statusBar.errorSummary'), { count: String(errors.length) });
  return `${prefix}${PREFIX_SEPARATOR}${partErrorMessage(first)}`;
}

/** 頭の言葉と本文をつないだ 1 文にする。頭の言葉が要らないものはそのまま。 */
function withPrefix(prefixKey: MessageKey | null, text: string): string {
  return prefixKey === null ? text : `${t(prefixKey)}${PREFIX_SEPARATOR}${text}`;
}

/** `describeStatus` の本体が組み立てる値。選択の種類の札(`selectionKindLabel`)と
 * つまみの札(`rollbackLabel`)は優先順位のどれを選んでも常に添えるものなので、
 * ここには含めず呼び出し側で足す。 */
type StatusLineWithoutSelectionKind = Omit<StatusLine, 'selectionKindLabel' | 'rollbackLabel' | 'activity'>;

function failureLine(prefixKey: MessageKey | null, text: string): StatusLineWithoutSelectionKind {
  return { kind: 'failure', text: withPrefix(prefixKey, text), hint: null, progress: null };
}

/**
 * 部品ドラッグの知らせが、合致・締結の失敗の文と順序の入れ替えの一言を隠すか。
 * 'notReady'(準備の途中で捨てた 3D の押下)はいちばん弱い知らせなので隠さない(resolveGuide で、ほかに出す物が無い時だけ出す)。
 */
function dragNoticeHoldsLine(notice: AssemblyDragNotice | null | undefined): boolean {
  return notice !== undefined && notice !== null && notice !== 'notReady';
}

/**
 * 帯に出す 1 文を決める(FR-905)。優先順位は上から順に次のとおり。
 *
 * 1. ファイル操作の失敗 … いま押したボタンへの返事。理由の文だけで通じるので頭の言葉は付けない。
 * 2. 面・立体・整形系(オフセット等)・図形を作れなかった断り、順序の入れ替えの断り
 *    (FR-507)… これもいま押した Enter やボタン、いま離したドラッグへの返事
 *    (NFR-UX-5)。
 * 3. 計算の失敗 … 再計算が投げた理由、続いて集まった失敗の件数と先頭の理由(FR-504)。
 * 4. 中止の知らせ … 失敗ではないので赤くしない(NFR-PF-4)。
 * 5. 進み具合 … 長い計算のあいだだけ(NFR-PF-4)。
 * 5.5. 整形系の道具がうまくいったときの案内(FR-323。赤くしない)。
 * 5.6. 原点を移したときの一言(FR-331。赤くしない)。
 * 6. 保存できたなどの知らせ(FR-806)。
 * 6.5. 形状計算部のメモリが上限に近いことの警告(NFR-PF-6)。赤い帯で保存と開き直しを促す。
 *    進み具合と「中止」・中止の知らせ・保存の知らせは押しのけない(中止は既存の口のまま)。
 * 7. 案内 … 計算中の札、吸着の案内、拘束の道具の次の一手、加工の選択が進んだ具合と
 *    図形の測定値の道具の段階の案内(同じ高さ)、拘束の決まり具合
 *    (「あと N か所決まっていません」、FR-313)、道具ごとの次の一手。
 *
 * 選択の種類の札(`selectionKindLabel`)は、この優先順位のどれを選んでいても常に出す
 * (`[選ぶもの]` の札は状況の1文と独立)ので、内側の `resolveLine` には含めず
 * ここで一度だけ足す。
 */
/** 操作案内の有無を、計算表示と受動的な履歴ヒントで共用する。 */
function hasActiveToolGuide(input: StatusInput): boolean {
  return input.activeTool !== 'select'
    || input.constraintPickMessage != null
    || input.dragging === true
    || input.assemblyOperationStatus != null
    || input.assemblyMateActive === true
    || input.assemblyBoltedJointStatus != null
    || input.assemblyDragNotice === 'dragging';
}

export function describeStatus(input: StatusInput): StatusLine {
  const line = resolveLine(input);

  const showActivity = hasActiveToolGuide(input) && (line.kind === 'computing' || line.kind === 'progress');
  const guide = showActivity ? resolveGuide(input) : line;
  return {
    ...guide,
    // 案内を出しても、長い計算の進捗と中止を消さない(NFR-PF-4)。
    progress: line.progress,
    activity: showActivity ? {
      text: line.progress !== null
        ? fill(t('statusBar.activityProgress'), {
            done: String(line.progress.done), total: String(line.progress.total),
          })
        : t(input.isComputing && !input.kernelLoaded
          ? 'statusBar.activityPreparing' : 'statusBar.activityComputing'),
      detail: line.text,
    } : null,
    selectionKindLabel: selectionKindText(input.selectionKind),
    // つまみの札も 1 文とは独立に常に添える(FR-507)。
    rollbackLabel: rollbackText(input.rollback),
  };
}

function resolveLine(input: StatusInput): StatusLineWithoutSelectionKind {
  if (input.fileMessage !== null && input.fileMessage.failed) {
    return failureLine(null, messageText(input.fileMessage));
  }
  if (input.faceErrorKey !== null) {
    return failureLine('statusBar.faceError', t(input.faceErrorKey));
  }
  if (input.solidErrorKey !== null) {
    return failureLine('statusBar.solidError', t(input.solidErrorKey));
  }
  if (input.editErrorKey !== undefined && input.editErrorKey !== null) {
    return failureLine('statusBar.editError', t(input.editErrorKey));
  }
  if (input.appearanceErrorKey !== undefined && input.appearanceErrorKey !== null) {
    // 外観を割り当てられなかった断り(FR-1106〜1110)。いま押したボタンへの
    // 返事なので、他の断りと同じ高さに置く。理由の文はそれだけで通じる 1 文
    // (「この立体には 8 種類までしか…」)なので、頭の言葉は付けない。
    return failureLine(null, t(input.appearanceErrorKey));
  }
  if (input.measureErrorKey !== undefined && input.measureErrorKey !== null) {
    // 測れなかった断り(FR-1102)。外観と同じ扱いで、理由の文をそのまま出す。
    return failureLine(null, t(input.measureErrorKey));
  }
  if (input.printCheckErrorMessage !== undefined && input.printCheckErrorMessage !== null) {
    // 点検できなかった断り(FR-815)。測定と同じ扱いで、理由の文をそのまま出す。
    return failureLine(null, input.printCheckErrorMessage);
  }
  if (input.shapeErrorMessage !== undefined && input.shapeErrorMessage !== null) {
    return failureLine('statusBar.shapeError', input.shapeErrorMessage);
  }
  if (input.referenceErrorMessage !== undefined && input.referenceErrorMessage !== null) {
    return failureLine('statusBar.referenceError', input.referenceErrorMessage);
  }
  if (input.constraintErrorMessage !== undefined && input.constraintErrorMessage !== null) {
    // 拘束を付けられなかった断り(FR-313)。いま押したボタン・要素への返事なので、
    // 他の断りと同じ高さに置く。理由の文は拘束のコマンド / model が組み立てたものをそのまま出す。
    return failureLine('statusBar.constraintError', input.constraintErrorMessage);
  }
  if (input.dragRefusalKey !== undefined && input.dragRefusalKey !== null) {
    // 引っぱれなかった断り(FR-313)。いま押した点への返事なので、
    // 他の断りと同じ高さに置く。
    return failureLine('statusBar.dragError', t(input.dragRefusalKey));
  }
  switch (input.assemblyDragNotice) {
    case 'fixed': return failureLine(null, t('assemblyError.fixedComponentDrag'));
    case 'waiting': return failureLine(null, t('assembly.drag.waiting'));
    // 始められなかった理由ごとの文(W-01・R-12)。
    case 'operation': return failureLine(null, t('assembly.drag.operation'));
    case 'selectionKind': return failureLine(null, t('assembly.drag.selectionKind'));
    case 'tool': return failureLine(null, t('assembly.drag.tool'));
    case 'unavailable': return failureLine(null, t('assembly.drag.unavailable'));
    case 'failed': return failureLine(null, t('assembly.drag.failed'));
    // 利用者がこのドラッグで行っていない変化で取り消した時は、保存の文に隠さない(A-26)。
    case 'interrupted': return failureLine(null, t('assembly.drag.interrupted'));
  }
  if (input.timelineRefusalMessage !== undefined && input.timelineRefusalMessage !== null) {
    // 順序の入れ替えの断り(FR-507)。いま離したドラッグへの返事なので、
    // 他の断りと同じ高さに置く。理由の文は model が相手の名前つきで組み立てたものをそのまま出す。
    return failureLine('statusBar.timelineError', input.timelineRefusalMessage);
  }
  if (input.assemblyMateStatus?.failed === true
    && !dragNoticeHoldsLine(input.assemblyDragNotice)) {
    return failureLine(null, input.assemblyMateStatus.text);
  }
  if (input.assemblyBoltedJointStatus?.failed === true
    && !dragNoticeHoldsLine(input.assemblyDragNotice)) {
    return failureLine(null, input.assemblyBoltedJointStatus.text);
  }
  if (input.commandLineFailure !== undefined && input.commandLineFailure !== null) {
    // コマンドラインで打った 1 行への返事(FR-208)。他の断りと同じ扱いで、頭に「コマンド:」を付ける。
    return failureLine('commandLine.error', commandLineFailureText(input.commandLineFailure));
  }
  if (input.errorMessage !== null) {
    return failureLine('statusBar.error', input.errorMessage);
  }
  const failures = summarizeFailures(input.partErrors, input.sketchErrors);
  if (failures !== null) {
    return { kind: 'failure', text: failures, hint: null, progress: null };
  }
  if (input.cancelled) {
    return { kind: 'cancelled', text: t('statusBar.cancelled'), hint: null, progress: null };
  }
  if (input.progress !== null) {
    return {
      kind: 'progress',
      text: progressText(input.progress),
      // 中止は段と段の間でしか効かない。押しても止まらないように
      // 見えるのを避けるため、待たされることがあると先に伝えておく。
      hint: t('statusBar.progressHint'),
      progress: progressView(input.progress),
    };
  }
  if (input.editNoticeKey !== undefined && input.editNoticeKey !== null) {
    // 断りではないので赤くしない(FR-323 の「面の境界を入れ直してください」の案内)。
    return { kind: 'saved', text: t(input.editNoticeKey), hint: null, progress: null };
  }
  if (input.originNoticeMessage !== undefined && input.originNoticeMessage !== null) {
    // 原点を移したときの一言(FR-331)。これも断りではないので赤くしない。
    return { kind: 'saved', text: input.originNoticeMessage, hint: null, progress: null };
  }
  // 初回のつまみ案内は操作結果ではないので、保存通知や操作中の次の一手を覆わない。
  // 実際に差し込んだ通知などの優先順位は保つ。失敗・中止・進捗は既に上で選ぶ。
  if (input.timelineNoticeKey !== undefined && input.timelineNoticeKey !== null
    && (input.timelineNoticeKey !== 'timeline.hint'
      || (input.fileMessage === null && !hasActiveToolGuide(input)
        && !dragNoticeHoldsLine(input.assemblyDragNotice)))) {
    // つまみを末尾へ戻したことの知らせ(FR-507)。断りではないので赤くしない。
    return { kind: 'saved', text: t(input.timelineNoticeKey), hint: null, progress: null };
  }
  if (input.exchangeNotice !== undefined && input.exchangeNotice !== null) {
    // 書き出しの添え物。**赤くしない**——うまくいったときの知らせだから。
    return { kind: 'saved', text: input.exchangeNotice, hint: null, progress: null };
  }
  if (input.fileMessage !== null) {
    return { kind: 'saved', text: messageText(input.fileMessage), hint: null, progress: null };
  }
  if (input.inspectingPrint === true) {
    /*
      点検の最中(FR-815、NFR-PF-4)。**再計算の帯(`progress`)とは別の 1 文**にする——
      点検は段を持たないので「n 段目」を出せず、進み具合の細い帯も出さない。
      道具の案内より先に出して、押したことが伝わるようにする(NFR-UX-7)。
    */
    return { kind: 'computing', text: t('printCheck.running'), hint: null, progress: null };
  }
  /*
    形状計算部のメモリが上限に近い(NFR-PF-6)。放っておくと次の計算が上限に当たって失敗する
    おそれがあるので、保存と開き直しを促す。押した操作への返事ではないので断りの列より後ろに
    置き、進み具合と「中止」・中止の知らせ・保存の知らせよりも後ろにする(計算は既存の中止の口で
    止められ、保存できたことも見える)。色の外れの警告や道具の案内よりは先に出す。確保済みの量は
    開き直すまで減らないので、開き直して計算し直した後に消える。
  */
  const memoryWarning = kernelMemoryWarningText(input.kernelMemory);
  if (memoryWarning !== null) {
    return failureLine(null, memoryWarning);
  }
  /*
    選び直せなかった外観の割り当て(FR-1106「選び直せなかった割り当ては警告し、既定の外観に
    戻す」)。形が変わって色が外れたままなので、直すまで出し続ける。
    押した操作への返事ではないので断りの列より後ろに置くが、道具の案内よりは先に出す
    (放っておくと色が戻らないため、NFR-UX-7)。**割り当て自体は文書から消さない。**
  */
  const missingAppearances = input.appearanceMissingCount ?? 0;
  if (missingAppearances > 0) {
    return failureLine(
      null,
      fill(t('statusBar.appearanceMissing'), { count: String(missingAppearances) }),
    );
  }
  if (input.isComputing) {
    // 初回の計算だけ、幾何カーネル(約 50MB)の読み込みを含む旨に文言を分ける
    // (実測で初回は 3〜7 秒かかり、固まったように見えるため)。
    const key = input.kernelLoaded ? 'statusBar.loading' : 'statusBar.loadingKernel';
    return { kind: 'computing', text: t(key), hint: null, progress: null };
  }
  return resolveGuide(input);
}

/** 計算状態に左右されない、いま行う操作の案内。 */
function resolveGuide(input: StatusInput): StatusLineWithoutSelectionKind {
  switch (input.assemblyDragNotice) {
    case 'dragging':
      return { kind: 'guide', text: t('assembly.drag.dragging'), hint: null, progress: null };
    case 'limited':
      return { kind: 'guide', text: t('assembly.drag.limited'), hint: null, progress: null };
    case 'complete':
      return { kind: 'saved', text: t('assembly.drag.complete'), hint: null, progress: null };
    case 'cancelled':
      return { kind: 'cancelled', text: t('assembly.drag.cancelled'), hint: null, progress: null };
  }
  // 締結の打ちかけ中は、選ぶ順と予告の状態を他の組立の案内より先に出す(打ちかけ中は他の「組む」の道具を止めている)。
  if (input.assemblyBoltedJointStatus !== undefined && input.assemblyBoltedJointStatus !== null) {
    return { kind: 'guide', text: input.assemblyBoltedJointStatus.text, hint: null, progress: null };
  }
  if (input.assemblyOperationStatus !== undefined && input.assemblyOperationStatus !== null) {
    return { kind: 'guide', text: input.assemblyOperationStatus, hint: null, progress: null };
  }
  if (input.assemblyInterferenceCount !== undefined && input.assemblyInterferenceCount !== null) {
    return {
      kind: 'guide',
      text: t('assembly.status.interferenceCount').replace(
        '{count}',
        String(input.assemblyInterferenceCount),
      ),
      hint: null,
      progress: null,
    };
  }
  if (input.assemblyMateStatus !== undefined && input.assemblyMateStatus !== null) {
    return { kind: 'guide', text: input.assemblyMateStatus.text, hint: null, progress: null };
  }
  /*
    向きの吸着(FR-110)は点の吸着と同じ「いま合っている先」の知らせだが、角度や
    もとの要素の名前まで言えるので、材料があるときはそちらを先に出す(NFR-UX-7)。
  */
  const trackText =
    input.track === undefined || input.track === null ? null : trackGuideText(input.track);
  if (trackText !== null) {
    return { kind: 'snap', text: trackText, hint: null, progress: null };
  }
  if (input.snapKind !== null) {
    return {
      kind: 'snap',
      text: input.snapDivision === undefined ? t(SNAP_GUIDE_KEYS[input.snapKind])
        : t('statusBar.snap.memberDivision').replace('{division}', input.snapDivision),
      hint: null,
      progress: null,
    };
  }
  // 加工の道具は、部分形状(またはパターンなら立体、ばねなら始点の点)を選ぶにつれて
  // 具体的な案内へ進める。何も選んでいなければ null が返り、道具の基本案内
  // (guideKeyFor)へ後退する。
  const machiningText = machiningGuideText(
    input.activeTool,
    input.selectedSubShapeCount,
    input.selectedBodyCount,
    input.springOriginSelected,
    input.springStep,
  );
  /*
    図形の測定値の道具の段階の案内も、加工の道具と同じ高さに置く
    (選ぶにつれて具体的な案内へ進める点が同じ)。道具が違えば渡されても使わないので、
    加工などほかの道具の案内を押しのけない。
  */
  const mathGeometryText =
    input.activeTool === 'mathGeometry' &&
    input.mathGeometryGuide !== undefined &&
    input.mathGeometryGuide !== null
      ? input.mathGeometryGuide
      : null;
  /*
    拘束(FR-313)は 2 段に分けて出す。
    ①道具を選んでいるあいだは「次に何を押せばよいか」を最優先で出す(いま進んでいる操作)。
    ②そうでなければ、拘束の決まり具合(「あと N か所決まっていません」)を道具の案内の
      代わりに出す。拘束を使っている文書ではこちらのほうが知りたいことのため。
      加工の道具のように具体的な案内があるときはそちらを先に出す。
  */
  const constraintText =
    input.constraintPickMessage !== undefined && input.constraintPickMessage !== null
      ? input.constraintPickMessage
      : null;
  const summaryText =
    input.activeTool === 'select' && input.constraintSummaryText !== undefined && input.constraintSummaryText !== null
      ? input.constraintSummaryText
      : null;
  /*
    引っぱっている最中(FR-313)は「離すと決まります」を最優先で出す。
    いま手を動かしている操作の案内なので、拘束の決まり具合より先に立つ(NFR-UX-7)。
  */
  const draggingText = input.dragging === true ? t('statusBar.guide.dragging') : null;
  const specificText =
    draggingText ??
    constraintText ??
    numericStepGuideText(input.numericInputStep) ??
    machiningText ??
    mathGeometryText ??
    summaryText;
  /*
    準備の途中で捨てた 3D の押下(押した所を黙って捨てない)。いちばん弱い知らせなので、保存・進み・計算中・
    失敗の文・組立の段の案内・吸着や道具の具体的な案内のどれも隠さず、ほかに出す物が無い時だけ、
    道具の基本の案内の代わりに出す。
  */
  if (specificText === null && input.assemblyDragNotice === 'notReady') {
    return failureLine(null, t('assembly.drag.notReady'));
  }
  return {
    kind: 'guide',
    text: specificText ?? t(guideKeyFor(input.activeTool, input.selectedBodyCount)),
    // 3D スケッチ(FR-330)では、道具の案内に「立体の頂点を押すと、その頂点に
    // 付く点ができる」ことを添える。3D スケッチにしかない入り口で、押せることが画面から
    // だけでは分からないため(NFR-UX-7)。
    hint: freeSketchHint(input.workPlaneId, input.activeTool),
    progress: null,
  };
}

/** 3D スケッチで、立体の頂点を押せる道具のときだけ添える一言。それ以外は null。 */
function freeSketchHint(
  workPlaneId: WorkPlaneId | undefined,
  activeTool: NumericInputToolId,
): string | null {
  if (workPlaneId === undefined || !isFreeWorkPlaneId(workPlaneId)) {
    return null;
  }
  return picksSolidVertices(workPlaneId, activeTool) ? t('statusBar.guide.freeSketch') : null;
}
