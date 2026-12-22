/**
 * 3D の画面で押した物を、道具の欄へ入れる頼み(配置の補助 P-A の残りと G1。寸法で動かすの基準と向き、規格部品を置く点から始め、
 * ほかの道具も同じ入口を使う)。
 * - 頼む道具は、受け取る欄の種類を渡す。種類ごとに、受ける物が「部品」か「面・辺」か「点」かが決まる(REQUESTERS の表)。
 *   部品の種類(アルミフレーム・鋼材・機械要素・部品のファイル)では分けない(拾いは、部品は部品の選択と同じ scene.pickComponent、
 *   面・辺は合致と同じ pickAssemblyMateTarget、点は一筆書きと同じ frameStrokeHitAt)。
 * - 頼みの間は、3D の画面の押下を部品の選択・ドラッグ・合致へ渡さずここへ渡す(attachAssemblyInteraction)。部品を受ける頼みは、
 *   選ぶ種類の設定(面・辺)によらず部品を拾う。何も無い所の押下は何もしない(選択も空にしない)。
 * - 部品を受ける頼み: 候補の部品なら欄へ入れて頼みを閉じる。候補でない部品なら印を立て、頼みは開いたまま(押し直せる)。
 * - 面・辺を受ける頼み(向き): 平らな面は法線、まっすぐな辺は辺の向き、円柱の面・円の辺・円錐の面は軸の向き(世界の向き。合致と同じ解き方
 *   resolveMateTarget)を欄へ入れて閉じる。向きの取れない物(頂点・球の面など)は印を立て、頼みは開いたまま。
 * - 点を受ける頼み(G1 置く点): 頼んだ時に渡した置く物(規格部品・族の行・部品のファイル・複写する部品)を、押した点に部品の原点が
 *   来るように置く(部品のファイルは X・Y・Z の欄へ入れる。複写は同じ部品を足す。R-05)。置けない時は印を立て、頼みは開いたまま。
 * - 点を受ける頼みは、置く物の種類によらず、置く前の回し(R-01。placementRotation.ts)を頼みの中に持ち、置く時にその向きで置く(R-05)。
 *   部品のファイルは、押した時に欄と一緒に回しを置く窓の状態へ移す(窓の「置く」は、頼みが開いていればその今の回しで置く)。
 *   複写は元の部品の向きに回しを重ねる。複写の頼みは、選択を替える・部品を置く窓を開くと消す(endCopyPick)。
 *   回しは頼みと一緒に消える(Esc・置いた・道具を閉じた)ので、文書と履歴は変えない。
 * - 頼んだ道具が閉じた後・別の文書へ移った後に残った頼みは、無いものとして扱う(activeComponentPick)。頼み自体は文書にも履歴にも書かない。
 */
import { exactExpressionValueFromNumber, expressionValueFromNumber } from '@pointercad/expression';
import {
  findComponent, multiplyQuaternion, resolveMateTarget, withinMagnitude, type AccessoryChoices, type AccessorySetId, type AssemblyDocument,
  type MateTarget, type Placement, type Quaternion, type ThreadRepresentation, type Vec3,
} from '@pointercad/model';

import type { PickerJumpTarget } from '../assembly/catalogSearch.js';
import { rememberPlacedPart } from '../assembly/recentStandardParts.js';
import { hasMechanicalMountSite, mountedMechanicalBatch, type MechanicalMountSite } from '../assembly/mechanicalBatchMount.js';
import { isFlangedHousingMountFamily, mechanicalContactFor, mountedMechanicalDocument, supportsMechanicalMount, supportsMechanicalMountShaft,
  supportsStandardBearingMount, type MechanicalMountChoice } from '../assembly/mechanicalMount.js';
import {
  currentSideSeatFace, mountedSideSeatDocument, sideSeatGeometryForChoice, supportsSideSeat, type SideSeatRequest,
} from '../assembly/sideSeatMount.js';
import { duplicateComponent, placementAtPoint, placementFromSources, placementNumbers, ZERO_PLACEMENT_SOURCES, type PlacementSources } from '../assembly/placeComponent.js';
import {
  addPlacementTurn, clearedPlacementRotation, commitPendingPlacementTurn, NO_PLACEMENT_ROTATION, placementRotationQuaternion,
  setPendingPlacementTurn, settledPlacementRotation, withoutLastPlacementTurn, type PlacementRotation, type PlacementRotationUpdate,
  placementRotationWithAngles, type PlacementTurn,
} from '../assembly/placementRotation.js';
import type { PlacementPreviewGeometry } from '../assembly/placementPreviewGeometry.js';
import { requiresVerifiedCatalogPlacement } from '../assembly/measuredSpringPlacement.js';
import type { StandardPartCategory } from '../assembly/standardPartPicker.js';
import type { AppState } from './appState.js';
import { editingDocumentKind } from './documentKind.js';

export interface ComponentPickSlice {
  /**
   * 頼み: 頼んだ文書、受け取る欄、押してよい部品の id(部品を受ける頼みだけ)、置く物(点を受ける頼みだけ)、最後に押した物を断った印。
   * 頼みが無ければ null。
   */
  readonly assemblyComponentPick: {
    readonly documentId: string;
    readonly purpose: 'dimensionMoveReference' | 'dimensionMoveDirection' | 'placementPoint' | 'placementMount';
    readonly candidates: readonly string[];
    readonly placement:
      | { readonly kind: 'standardPart'; readonly category: StandardPartCategory; readonly choiceKey: string; readonly lengthSource: string;
        readonly dimensionSeries: 'annexJA' | 'main'; readonly threadSeries: 'coarse' | 'fine';
        /** ねじ山を持つ 4 種の形の表し方(X-15e。頼んだ時の置く時の設定。無ければ省いた形)。 */
        readonly representation?: ThreadRepresentation;
        readonly mountReversed?: boolean; readonly mountMultiple?: boolean;
        readonly accessory: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices } | undefined; readonly recent: PickerJumpTarget }
      | { readonly kind: 'catalogItem'; readonly familyId: string; readonly itemKey: string;
        readonly values: Readonly<Record<string, string>> | undefined;
        readonly mountReversed?: boolean;
        readonly mountMultiple?: boolean;
        readonly mountSideDistance?: number;
        readonly reviewMountSeat?: boolean;
        readonly accessory: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices } | undefined; readonly recent: PickerJumpTarget }
      | { readonly kind: 'partFile' }
      /** 複写して置く(R-05。右の欄の部品の節の釦)。元の部品の id。 */
      | { readonly kind: 'copy'; readonly componentId: string }
      | null;
    readonly mountSeat?: SideSeatRequest['seat'];
    readonly mountEnd?: SideSeatRequest['end'];
    readonly mountSideOrigin?: Vec3;
    readonly mountAxis?: MateTarget;
    readonly mountBatch?: readonly MechanicalMountSite[];
    readonly mountDocument?: AssemblyDocument;
    /** 置く前の回し(R-01。点で置く頼みの時。置く物の種類によらない〔R-05〕)。無ければ回さない。 */
    readonly placementRotation?: PlacementRotation;
    readonly previewGeometry?: PlacementPreviewGeometry;
    readonly placementAdjustment?: { readonly position: PlacementSources; readonly angles: PlacementSources };
    readonly notice: 'notCandidate' | 'notDirection' | 'notPlaced' | null;
  } | null;
  /**
   * 頼む。同じ欄の頼みが開いていれば閉じる(釦の押し直し)。部品を受ける頼みで候補が空の時・点を受ける頼みで置く物が無い時・
   * 頼む道具が開いていない時は頼まない。
   */
  readonly toggleComponentPick: (purpose: NonNullable<ComponentPickSlice['assemblyComponentPick']>['purpose'],
    candidates: readonly string[], placement?: NonNullable<ComponentPickSlice['assemblyComponentPick']>['placement'], adjustable?: boolean) => void;
  readonly updatePlacementAdjustment: (field: 'position' | 'angles', index: 0 | 1 | 2, source: string) => void;
  readonly confirmAdjustedPlacement: () => boolean;
  /** 3D の画面で押した部品を渡す(部品を受ける頼み)。候補なら欄へ入れて true。候補でない時は印を立てて false。頼みが無い時は false。 */
  readonly answerComponentPick: (componentId: string) => boolean;
  /** 3D の画面で押した面・辺を渡す(面・辺を受ける頼み)。向きが取れれば欄へ入れて true。取れない時は印を立てて false。 */
  readonly answerComponentPickTarget: (target: MateTarget | null) => boolean;
  /** 3D の画面で押した点を渡す(点を受ける頼み)。置けたら true(頼みを閉じる)。置けない時は印を立てて false。 */
  readonly answerComponentPickPoint: (point: Vec3) => boolean;
  /** 頼みを閉じる(欄は変えない)。 */
  readonly cancelComponentPick: () => void;
  readonly resetMechanicalMountAxis: () => void;
  readonly removeMechanicalMountSite: (index: number) => void;
  readonly confirmSideSeatMount: () => boolean;
  readonly confirmMechanicalMountSeat: () => boolean;
  readonly confirmMechanicalMountBatch: () => boolean;
  /** 置く前の回しを 1 つ足す(R-02 のキーの 90°・R-03 の右クリックの輪)。回せる頼みが無い・角度が有限でない・360° の倍の時は false。 */
  readonly turnPlacement: (turn: PlacementTurn) => boolean;
  /** 数で打っている途中の回しを置き換える(R-03 の数の欄。null で消す)。予告と置く向きに入る。回せる頼みが無い・変わらない時は false。 */
  readonly previewPlacementTurn: (turn: PlacementTurn | null) => boolean;
  /** 数で打っている途中の回しを決める(R-03 の数の欄の Enter)。途中の回しが無い・360° の倍の時は false。 */
  readonly commitPlacementTurn: () => boolean;
  /** 置く前の回しを 1 つ戻す(途中の回しがあればそれを消す)。戻す物が無い時は false。 */
  readonly undoPlacementTurn: () => boolean;
  /** 置く前の回しを全部外す。回していない時は false。 */
  readonly resetPlacementTurns: () => boolean;
}

type ComponentPick = NonNullable<ComponentPickSlice['assemblyComponentPick']>;
type PickPart = Extract<ComponentPick['placement'], { readonly kind: 'catalogItem' | 'standardPart' }>;

/** 置く物が規格部品か族の行か(選ぶ窓から置く物。部品のファイル・複写・無しの時は偽)。 */
function isPickPart(placement: ComponentPick['placement']): placement is PickPart {
  return placement?.kind === 'standardPart' || placement?.kind === 'catalogItem';
}

function reviewsMechanicalSeat(placement: ComponentPick['placement']): boolean {
  return placement?.kind === 'catalogItem' && placement.familyId === 'cam-follower-stud-metric'
    && placement.itemKey === 'D19' && placement.reviewMountSeat === true && placement.mountMultiple !== true && placement.mountSideDistance === undefined;
}

function picksFlangedHousing(placement: ComponentPick['placement']): boolean {
  return placement?.kind === 'catalogItem' && isFlangedHousingMountFamily(placement.familyId);
}

function mechanicalChoice(placement: PickPart): MechanicalMountChoice {
  return placement.kind === 'standardPart' ? { standardBearing: placement.choiceKey }
    : { familyId: placement.familyId, itemKey: placement.itemKey, values: placement.values };
}

type SetState = (patch: Partial<AppState>) => void;
type Requester =
  | { readonly accepts: 'component'; readonly open: (state: AppState, pick: Omit<ComponentPick, 'notice'>) => boolean;
    readonly deliver: (state: AppState, componentId: string) => void }
  | { readonly accepts: 'faceOrEdge'; readonly open: (state: AppState, pick: Omit<ComponentPick, 'notice'>) => boolean;
    readonly deliver: (state: AppState, direction: Vec3) => void }
  | { readonly accepts: 'point'; readonly open: (state: AppState, pick: Omit<ComponentPick, 'notice'>) => boolean;
    readonly deliver: (state: AppState, point: Vec3, pick: ComponentPick, set: SetState, get: () => AppState) => boolean };

/** 向き・座標の成分の文字(式の欄が読み戻せる、指数表記の無い書き方。0 とみなす小ささは 0)。 */
const componentText = (value: number): string => (withinMagnitude(value, 1e-12) ? '0' : expressionValueFromNumber(value).source);

/** 寸法で動かすの打ちかけが、頼んだ文書で開いているか。 */
const dimensionMoveOpen = (state: AppState, pick: Omit<ComponentPick, 'notice'>): boolean =>
  state.assemblyDimensionMoveDraft?.documentId === pick.documentId;

/**
 * 置く向き(R-01・R-05): 置く前の回しの四元数。複写は元の部品の(文書の)向きに回しを左から重ねる(置いた後に回す
 * componentRotation.ts の turnedComponent と同じ順)。仮の姿と、複写を置く時が使う。
 */
export function placementTurnedRotation(state: AppState, pick: ComponentPick): Quaternion {
  const turned = placementRotationQuaternion(pick.placementRotation ?? NO_PLACEMENT_ROTATION);
  const placement = pick.placement;
  const source = placement?.kind === 'copy' && state.assembly !== null ? findComponent(state.assembly, placement.componentId) : undefined;
  return source === undefined ? turned : multiplyQuaternion(turned, source.placement.rotation);
}

/** 部品のファイル: 押した点を置く窓の X・Y・Z の欄へ入れる。回した頼みなら、決めた形の回しも窓の状態へ移す(R-05)。 */
function placeFileAt(state: AppState, point: Vec3, pick: ComponentPick, set: SetState): boolean {
  const current = state.assemblyPlacement;
  if (current === null || current.kind !== 'ready') return false;
  set({ assemblyComponentPick: null, assemblyPlacement: { ...current, sources: [componentText(point[0]), componentText(point[1]), componentText(point[2])],
    ...(pick.placementRotation === undefined ? {} : { placementRotation: settledPlacementRotation(pick.placementRotation) }) } });
  return true;
}

/** 複写(R-05): 元の部品と同じ部品を、押した点に部品の原点が来るように置く向きで足し(Undo 1 回で戻る)、選択を新しい部品へ移す。 */
function placeCopyAt(state: AppState, point: Vec3, pick: ComponentPick, componentId: string, get: () => AppState): boolean {
  if (state.assembly === null) return false;
  const copied = duplicateComponent(state.assembly, componentId, placementAtPoint(point, placementTurnedRotation(state, pick)));
  if (copied.component === null) return false;
  state.applyAssembly(copied.document);
  const current = get();
  if (current.activeDocumentId === pick.documentId && current.assemblyUndoStack?.past.at(-1) === state.assemblyUndoStack?.present) {
    current.setSelection([copied.component.id]);
  }
  return true;
}

/** 点を受ける頼み(G1): 置く物の種類ごとに、押した点へ置く(部品のファイルは欄へ入れる。複写は同じ部品を足す)。 */
export function adjustedPlacementPose(state: AppState, pick: ComponentPick): Placement | null {
  if (state.assembly === null || pick.placementAdjustment === undefined) return null;
  const position = placementFromSources(state.assembly, pick.placementAdjustment.position);
  const angles = placementFromSources(state.assembly, pick.placementAdjustment.angles);
  if (!position.ok || !angles.ok) return null;
  return {
    position: position.placement.position,
    rotation: placementRotationWithAngles(pick.placementRotation ?? NO_PLACEMENT_ROTATION, placementNumbers(angles.placement)),
  };
}

function placeCatalogAt(state: AppState, placement: Extract<PickPart, { readonly kind: 'catalogItem' }>,
  target: Placement | Vec3, rotation: Quaternion | undefined, preview: PlacementPreviewGeometry | undefined): boolean {
  if (!requiresVerifiedCatalogPlacement(placement.familyId)) {
    return state.placeCatalogItem(placement.familyId, placement.itemKey, placement.values, placement.accessory, target, rotation);
  }
  return preview?.phase === 'ready' && state.placeCatalogItemWithGeometry(placement.familyId, placement.itemKey, placement.values,
    { accessory: placement.accessory, at: target, rotation, bodies: preview.bodies });
}

function placeAt(state: AppState, point: Vec3, pick: ComponentPick, set: SetState, get: () => AppState, adjusted?: Placement): boolean {
  const placement = pick.placement;
  if (placement === null) return false;
  if (placement.kind === 'partFile') return placeFileAt(state, point, pick, set);
  if (placement.kind === 'copy') return placeCopyAt(state, point, pick, placement.componentId, get);
  // 置く前の回し(R-01)があればその向きで置く(無ければ今までどおり回さない)。
  const rotation = pick.placementRotation === undefined ? undefined : placementRotationQuaternion(pick.placementRotation);
  const target = adjusted ?? point;
  const placed = placement.kind === 'standardPart'
    ? state.placeStandardPart(placement.category, placement.choiceKey, placement.lengthSource, placement.dimensionSeries,
      placement.threadSeries, { accessory: placement.accessory, at: target, rotation,
        ...(placement.representation === undefined ? {} : { representation: placement.representation }) })
    : placeCatalogAt(state, placement, target, rotation, pick.previewGeometry);
  // 置けた物を最近使った物に覚える(選ぶ窓の「置く」と同じ。K-07b)。
  if (placed) rememberPlacedPart(placement.recent);
  return placed;
}

/**
 * 右の区画に部品の節が出ている部品の id。組立を開いていて(組立の中で部品を編む間は除く)、強さの区画を開いておらず、表示があり、
 * 選択が文書の部品 1 つの時(AppShell.tsx・AssemblyPropertyPanel.tsx の出る条件と同じ)。ほかは null。部品を回す欄を開く頼み(R-04)と、
 * 複写して置く頼み(R-05)が、出ない欄・釦への頼みを作らないために使う。
 */
export function panelComponentId(state: AppState): string | null {
  if (editingDocumentKind(state) !== 'assembly' || state.strengthSession !== null) return null;
  const document = state.assembly;
  const id = state.selection.length === 1 ? state.selection[0] : undefined;
  if (document === null || state.assemblyView === null || id === undefined) return null;
  return findComponent(document, id) === undefined ? null : id;
}

/**
 * 点で置く頼みが開いているか: 部品のファイルは置く窓が欄を受ける時、複写は右の区画にその部品の節が出ていて選ぶ窓も置く窓も
 * 開いていない時(釦が出ている時。R-05)、規格部品・族の行は選ぶ窓が開いている時。複写の頼みは、選択を替える時・置く窓や強さの区画を
 * 開く時・部品を編み始める時(endCopyPick)と、閉じた選ぶ窓を開く時(endComponentPickFor)に店から消す。ここの条件は、それ以外の変化
 * (表示)と、選択を店の操作を通さずに書く所の守り。
 */
function placementPointOpen(state: AppState, { placement }: Omit<ComponentPick, 'notice'>): boolean {
  if (placement === null) return false;
  if (placement.kind === 'partFile') return state.assemblyPlacement?.kind === 'ready';
  if (placement.kind !== 'copy') return state.standardPartPickerOpen;
  return panelComponentId(state) === placement.componentId && !state.standardPartPickerOpen && state.assemblyPlacement === null;
}

/**
 * 欄の種類ごとの、受ける物・頼んだ道具が開いているか・受けた物をその道具の欄へ入れる動作(道具を足す時は、ここへ 1 行足す)。
 * 寸法で動かすの向きは、斜め(成分で)の時だけ受ける(軸へ戻すと頼みは無いものになる)。置く点は、置く物の窓(複写は釦)が開いている時だけ受ける。
 */
const REQUESTERS: Readonly<Record<ComponentPick['purpose'], Requester>> = {
  dimensionMoveReference: {
    accepts: 'component',
    open: dimensionMoveOpen,
    deliver: (state, componentId) => { state.updateDimensionMoveDraft({ reference: componentId }); },
  },
  dimensionMoveDirection: {
    accepts: 'faceOrEdge',
    open: (state, pick) => dimensionMoveOpen(state, pick) && state.assemblyDimensionMoveDraft?.direction === 'vector',
    deliver: (state, direction) => {
      state.updateDimensionMoveDraft({ vector: [componentText(direction[0]), componentText(direction[1]), componentText(direction[2])] });
    },
  },
  placementMount: {
    accepts: 'faceOrEdge',
    open: (state, { placement }) => {
      if (!state.standardPartPickerOpen || !isPickPart(placement)) return false;
      if (placement.kind === 'standardPart') {
        return placement.category === 'deepGrooveBallBearing' && supportsStandardBearingMount(placement.choiceKey);
      }
      return placement.mountSideDistance === undefined
        ? supportsMechanicalMount(placement.familyId, placement.itemKey)
        : supportsSideSeat(placement.familyId, placement.itemKey);
    },
    deliver: () => undefined,
  },
  placementPoint: { accepts: 'point', open: placementPointOpen, deliver: placeAt },
};

/** 今の頼み。頼んだ道具が閉じた・別の文書へ移った時は null。3D の画面の押下と窓の表示が使う。 */
export function activeComponentPick(state: AppState): ComponentPickSlice['assemblyComponentPick'] {
  const pick = state.assemblyComponentPick;
  if (pick?.purpose === 'placementMount' && picksFlangedHousing(pick.placement)
    && pick.mountDocument !== state.assembly) return null;
  return pick !== null && pick.documentId === state.activeDocumentId && REQUESTERS[pick.purpose].open(state, pick) ? pick : null;
}

/** 今の頼みが受ける物(部品か、面・辺か、点か)。頼みが無ければ null。3D の画面の押下が、何を拾うかを決めるのに使う。 */
export function componentPickAccepts(state: AppState): 'component' | 'faceOrEdge' | 'point' | null {
  const pick = activeComponentPick(state);
  return pick === null ? null : REQUESTERS[pick.purpose].accepts;
}

/**
 * 点で置く頼みが、置く族の形の確かめを待っているか。確かめが要る族は、確かめた形が無いと置けない(placeCatalogAt)。
 * まだ始めていない間(計算中に頼みを開いた時)も待つ。確かめに失敗した時と、形を作る口が無い時は待たない(押すと置けない理由が出る)。
 */
export function awaitsPlacementShape(state: AppState): boolean {
  const pick = activeComponentPick(state);
  if (pick?.purpose !== 'placementPoint' || pick.placement?.kind !== 'catalogItem'
    || !requiresVerifiedCatalogPlacement(pick.placement.familyId)) return false;
  const phase = pick.previewGeometry?.phase;
  return state.assemblyReplacementRunner?.resolvePlacementPreview !== undefined && (phase === undefined || phase === 'loading');
}

/** 道具を閉じる時に、その道具の頼みも閉じる欄(ほかの欄の頼みは残す)。 */
export function endComponentPickFor(state: AppState, purposes: readonly ComponentPick['purpose'][]):
Partial<Pick<ComponentPickSlice, 'assemblyComponentPick'>> {
  const pick = state.assemblyComponentPick;
  return pick !== null && purposes.includes(pick.purpose) ? { assemblyComponentPick: null } : {};
}

/**
 * 複写の頼み(R-05)を店から消す欄。選択を替える時(`nextSelection` が今の選択と中身で違う時)と、頼みが隠れる場面に入る時(省く)に消す。
 * 選び直す・窓を閉じても頼みは生き返らない。同じ選択の選び直しと、置く途中の回し・右クリックの輪・角度の欄(選択を変えない)では消えない。
 * 複写の頼みが無ければ何も消さない。selectionSlice の選択を替える操作と、placeComponentActions の startPlaceComponent、
 * partEditActions の beginAssemblyPartEdit、measureSlice の toggleStrength(開く時)が広げて使う。
 */
export function endCopyPick(state: AppState, nextSelection?: readonly string[]): Partial<Pick<ComponentPickSlice, 'assemblyComponentPick'>> {
  if (state.assemblyComponentPick?.placement?.kind !== 'copy') return {};
  const unchanged = nextSelection !== undefined && nextSelection.length === state.selection.length
    && nextSelection.every((id, index) => id === state.selection[index]);
  return unchanged ? {} : { assemblyComponentPick: null };
}

/** 組立を閉じる・開き直す・編集した時に戻す欄。assemblySlice の片付けが広げて使う。 */
export function emptyComponentPickState(): Pick<ComponentPickSlice, 'assemblyComponentPick'> {
  return { assemblyComponentPick: null };
}

/** 押した面・辺の世界の向き(平らな面の法線、まっすぐな辺・円柱・円・円錐の軸)。取れなければ null。 */
function targetDirection(state: AppState, target: MateTarget): Vec3 | null {
  const view = state.assemblyView;
  if (view === null) return null;
  const outcome = resolveMateTarget(target, view.resolved);
  return outcome.ok && outcome.target.kind !== 'point' ? outcome.target.direction : null;
}

/** 置く前の回しを持てる頼み: 点で置く頼み(置く物の種類によらない。規格部品・族の行・部品のファイル・複写。R-05)。無ければ null。 */
function turnablePick(state: AppState): ComponentPick | null {
  const pick = activeComponentPick(state);
  return pick?.purpose === 'placementPoint' ? pick : null;
}

/** 部品のファイルの点の頼みを開く時の回しの初め: 置く窓の状態へ移した回し(押し直すと続けて回せる。R-05)。ほかは無し。 */
function seededPlacementRotation(state: AppState, purpose: ComponentPick['purpose'],
  placement: ComponentPick['placement']): Pick<ComponentPick, 'placementRotation'> {
  const current = state.assemblyPlacement;
  return purpose === 'placementPoint' && placement?.kind === 'partFile' && current?.kind === 'ready'
    && current.placementRotation !== undefined ? { placementRotation: current.placementRotation } : {};
}

/** 置く前の回しを持てる頼みがあるか(R-02。置く前に回すキーの命令が効く時と、部品の窓の案内を出す時)。 */
export function canTurnPlacement(state: AppState): boolean {
  return turnablePick(state) !== null;
}

/** 置く前の回しを持てる頼みの、今の回し(R-03。数の欄が、途中の回しの有無と値を読む)。回せる頼みが無ければ null。 */
export function placementRotationOf(state: AppState): PlacementRotation | null {
  const pick = turnablePick(state);
  return pick === null ? null : pick.placementRotation ?? NO_PLACEMENT_ROTATION;
}

type PlacementRotationActions = Pick<ComponentPickSlice,
  'turnPlacement' | 'previewPlacementTurn' | 'commitPlacementTurn' | 'undoPlacementTurn' | 'resetPlacementTurns'>;

/** 置く前の回しを変える操作(R-01。キー・右クリックの輪・数の欄が呼ぶ)。頼みの中の回しだけを替え、文書と履歴は変えない。 */
function placementRotationActions(set: SetState, get: () => AppState): PlacementRotationActions {
  const update = (change: (rotation: PlacementRotation) => PlacementRotationUpdate): boolean => {
    const pick = turnablePick(get());
    const next = pick === null ? null : change(pick.placementRotation ?? NO_PLACEMENT_ROTATION);
    if (pick === null || next === null || !next.ok) return false;
    set({ assemblyComponentPick: { ...pick, placementRotation: next.rotation } });
    return true;
  };
  return {
    turnPlacement: (turn) => update((rotation) => addPlacementTurn(rotation, turn)),
    previewPlacementTurn: (turn) => update((rotation) => setPendingPlacementTurn(rotation, turn)),
    commitPlacementTurn: () => update(commitPendingPlacementTurn),
    undoPlacementTurn: () => update(withoutLastPlacementTurn),
    resetPlacementTurns: () => update(clearedPlacementRotation),
  };
}

function placementAdjustmentActions(set: SetState, get: () => AppState):
  Pick<ComponentPickSlice, 'updatePlacementAdjustment' | 'confirmAdjustedPlacement'> {
  return {
    updatePlacementAdjustment: (field, index, source) => {
      const pick = turnablePick(get());
      const adjustment = pick?.placementAdjustment;
      if (pick === null || adjustment === undefined) return;
      const fields: [string, string, string] = [...adjustment[field]];
      fields[index] = source;
      set({ assemblyComponentPick: { ...pick, placementAdjustment: { ...adjustment, [field]: fields }, notice: null } });
    },
    confirmAdjustedPlacement: () => {
      const state = get();
      const pick = turnablePick(state);
      if (pick === null || pick.placementAdjustment === undefined) return false;
      const pose = adjustedPlacementPose(state, pick);
      if (pose === null) return false;
      // Commit from this snapshot without notifying subscribers between validation and placement.
      if (placeAt(state, placementNumbers(pose), pick, set, get, pose)) return true;
      return refuseCurrentPlacement(state, pick, set, get);
    },
  };
}

function refuseCurrentPlacement(state: AppState, pick: ComponentPick, set: SetState, get: () => AppState): false {
  const current = get();
  // 形の確かめを待つ間は、指定の誤りの文を出さない(窓は形を準備している事を出している)。
  if (awaitsPlacementShape(current)) return false;
  if (current.assemblyComponentPick === pick && current.assembly === state.assembly) {
    set({ assemblyComponentPick: { ...pick, notice: 'notPlaced' } });
  }
  return false;
}

export function createComponentPickActions(set: SetState, get: () => AppState): Omit<ComponentPickSlice, 'assemblyComponentPick'> {
  /** 断った印を立てる(頼みは開いたまま)。 */
  const refuse = (pick: ComponentPick, notice: NonNullable<ComponentPick['notice']>): false => {
    set({ assemblyComponentPick: { ...pick, notice } });
    return false;
  };
  return { ...placementRotationActions(set, get),
    ...placementAdjustmentActions(set, get),
    toggleComponentPick: (purpose, candidates, placement = null, adjustable = false) => {
      const state = get();
      const requester = REQUESTERS[purpose];
      const mountingBatch = purpose === 'placementMount' && isPickPart(placement) && placement.mountMultiple === true;
      const mountingSide = purpose === 'placementMount' && placement?.kind === 'catalogItem' && placement.mountSideDistance !== undefined;
      const mountingHousing = purpose === 'placementMount' && picksFlangedHousing(placement);
      const next = { documentId: state.activeDocumentId, purpose, candidates: [...candidates], placement,
        ...(mountingBatch ? { mountBatch: [] } : {}), ...seededPlacementRotation(state, purpose, placement),
        ...((mountingBatch || mountingSide || mountingHousing || (purpose === 'placementMount' && reviewsMechanicalSeat(placement))) && state.assembly !== null ? { mountDocument: state.assembly } : {}) };
      const active = activeComponentPick(state);
      const placementAdjustment = adjustable && purpose === 'placementPoint' && isPickPart(placement)
        ? { position: ZERO_PLACEMENT_SOURCES, angles: ZERO_PLACEMENT_SOURCES } : undefined;
      const closing = active?.purpose === purpose && (active.placementAdjustment !== undefined) === (placementAdjustment !== undefined) && (purpose !== 'placementMount' || ((active.mountBatch !== undefined) === mountingBatch
          && (active.placement?.kind === 'catalogItem' && active.placement.mountSideDistance !== undefined) === mountingSide
          && picksFlangedHousing(active.placement) === mountingHousing));
      const refused = (requester.accepts === 'component' && candidates.length === 0)
        || (requester.accepts === 'point' && placement === null) || !requester.open(state, next);
      const frameStroke = state.frameStroke;
      set({ assemblyComponentPick: closing || refused ? null : { ...next, notice: null, ...(placementAdjustment === undefined ? {} : { placementAdjustment }) },
        ...(!closing && !refused && (requester.accepts === 'point' || purpose === 'placementMount') && frameStroke?.active === true
          ? { frameStroke: { ...frameStroke, active: false } } : {}) });
    },
    answerComponentPick: (componentId) => {
      const pick = activeComponentPick(get());
      if (pick === null) return false;
      const requester = REQUESTERS[pick.purpose];
      if (requester.accepts !== 'component' || !pick.candidates.includes(componentId)) return refuse(pick, 'notCandidate');
      set({ assemblyComponentPick: null });
      requester.deliver(get(), componentId);
      return true;
    },
    answerComponentPickTarget: (target) => {
      const state = get();
      const pick = activeComponentPick(state);
      if (pick === null) return false;
      const requester = REQUESTERS[pick.purpose];
      if (pick.purpose === 'placementMount') {
        const { assembly, assemblyView: view, isComputing } = state;
        if (assembly === null || view === null || isComputing || target?.kind !== 'subShape'
          || (view.sourceDocument !== undefined && view.sourceDocument !== assembly)
          || !isPickPart(pick.placement)
          || (pick.mountBatch !== undefined && (view.sourceDocument !== assembly || pick.mountDocument !== assembly))) {
          return refuse(pick, 'notPlaced');
        }
        if (pick.placement.kind === 'catalogItem' && pick.placement.mountSideDistance !== undefined) {
          if (view.sourceDocument !== assembly || pick.mountDocument !== assembly
            || !currentSideSeatFace(assembly, view, target)) return refuse(pick, 'notPlaced');
          if (pick.mountSeat === undefined) {
            set({ assemblyComponentPick: { ...pick, mountSeat: target, notice: null } });
            return true;
          }
          const { familyId, itemKey, mountSideDistance } = pick.placement;
          const geometry = sideSeatGeometryForChoice(assembly, view, {
            familyId, itemKey, seat: pick.mountSeat, end: target, distance: mountSideDistance,
          });
          if (geometry === null) {
            const waiting = { ...pick };
            delete waiting.mountEnd;
            delete waiting.mountSideOrigin;
            return refuse(waiting, 'notPlaced');
          }
          set({ assemblyComponentPick: { ...pick, mountEnd: target, mountSideOrigin: geometry.origin, notice: null } });
          return true;
        }
        if (pick.mountAxis === undefined) {
          if (!supportsMechanicalMountShaft(assembly, view, mechanicalChoice(pick.placement), target)) {
            return refuse(pick, 'notPlaced');
          }
          set({ assemblyComponentPick: { ...pick, mountAxis: target, notice: null } });
          return true;
        }
        const placement = pick.placement;
        const next = mountedMechanicalDocument(assembly, view, {
          ...mechanicalChoice(placement), ...(placement.accessory === undefined ? {} : { accessory: placement.accessory }),
          axis: pick.mountAxis, seat: target, documentId: pick.documentId, reversed: placement.mountReversed === true,
        });
        if (reviewsMechanicalSeat(placement)) {
          const waiting = { ...pick };
          delete waiting.mountSeat;
          if (next === null || view.sourceDocument !== assembly || pick.mountDocument !== assembly) {
            return refuse(waiting, 'notPlaced');
          }
          set({ assemblyComponentPick: { ...waiting, mountSeat: target, notice: null } });
          return true;
        }
        if (next === null) return refuse(pick, 'notPlaced');
        if (pick.mountBatch !== undefined) {
          const geometry = mechanicalContactFor(assembly, view, pick.mountAxis, target);
          if (geometry === null) return refuse(pick, 'notPlaced');
          const { mountAxis, ...queued } = pick;
          const site: MechanicalMountSite = { axis: mountAxis, seat: target,
            contact: geometry.point, direction: geometry.axis };
          if (hasMechanicalMountSite(pick.mountBatch, site)) return refuse(pick, 'notPlaced');
          set({ assemblyComponentPick: { ...queued, mountBatch: [...pick.mountBatch, site], notice: null } });
          return true;
        }
        state.applyAssembly(next);
        set({ standardPartPickerOpen: true, assemblyComponentPick: null });
        rememberPlacedPart(placement.recent);
        return true;
      }
      const direction = requester.accepts !== 'faceOrEdge' || target === null ? null : targetDirection(state, target);
      if (requester.accepts !== 'faceOrEdge' || direction === null) return refuse(pick, 'notDirection');
      set({ assemblyComponentPick: null });
      requester.deliver(get(), direction);
      return true;
    },
    answerComponentPickPoint: (point) => {
      const state = get();
      const pick = activeComponentPick(state);
      if (pick === null) return false;
      const requester = REQUESTERS[pick.purpose];
      if (requester.accepts !== 'point') return refuse(pick, 'notPlaced');
      if (pick.placementAdjustment !== undefined) {
        set({ assemblyComponentPick: { ...pick, notice: null, placementAdjustment: {
          ...pick.placementAdjustment, position: [exactExpressionValueFromNumber(point[0]).source,
            exactExpressionValueFromNumber(point[1]).source, exactExpressionValueFromNumber(point[2]).source],
        } } });
        return true;
      }
      // 置く操作、または部品ファイルの座標転記で頼みも一緒に閉じる。
      return requester.deliver(state, point, pick, set, get) || refuseCurrentPlacement(state, pick, set, get);
    },
    resetMechanicalMountAxis: () => {
      const pick = activeComponentPick(get());
      if (pick?.purpose !== 'placementMount' || pick.mountAxis === undefined) return;
      const remaining = { ...pick, notice: null };
      delete remaining.mountAxis;
      delete remaining.mountSeat;
      set({ assemblyComponentPick: remaining });
    },
    removeMechanicalMountSite: (index) => {
      const pick = activeComponentPick(get());
      if (pick?.mountBatch === undefined || pick.mountBatch[index] === undefined) return;
      set({ assemblyComponentPick: { ...pick, mountBatch: pick.mountBatch.filter((_site, i) => i !== index), notice: null } });
    },
    confirmSideSeatMount: () => {
      const state = get();
      const pick = activeComponentPick(state);
      const { assembly, assemblyView: view, isComputing } = state;
      if (pick?.mountSeat === undefined || pick.mountEnd === undefined || pick.notice !== null
        || pick.placement?.kind !== 'catalogItem' || pick.placement.mountSideDistance === undefined
        || assembly === null || view === null || isComputing || view.sourceDocument !== assembly
        || pick.mountDocument !== assembly) return false;
      const { familyId, itemKey, values, recent, mountSideDistance } = pick.placement;
      const next = mountedSideSeatDocument(assembly, view, { familyId, itemKey, values, documentId: pick.documentId,
        seat: pick.mountSeat, end: pick.mountEnd, distance: mountSideDistance });
      if (next === null) return refuse(pick, 'notPlaced');
      state.applyAssembly(next);
      set({ standardPartPickerOpen: true, assemblyComponentPick: null });
      rememberPlacedPart(recent);
      return true;
    },
    confirmMechanicalMountSeat: () => {
      const state = get();
      const pick = activeComponentPick(state);
      const { assembly, assemblyView: view, isComputing } = state;
      if (pick?.purpose !== 'placementMount' || pick.mountAxis === undefined || pick.mountSeat === undefined
        || pick.notice !== null || pick.placement?.kind !== 'catalogItem' || !reviewsMechanicalSeat(pick.placement)
        || assembly === null || view === null || isComputing || view.sourceDocument !== assembly
        || pick.mountDocument !== assembly) return false;
      const { placement } = pick;
      const next = mountedMechanicalDocument(assembly, view, {
        ...mechanicalChoice(placement), ...(placement.accessory === undefined ? {} : { accessory: placement.accessory }),
        axis: pick.mountAxis, seat: pick.mountSeat, documentId: pick.documentId, reversed: placement.mountReversed === true,
      });
      if (next === null) return refuse(pick, 'notPlaced');
      state.applyAssembly(next);
      set({ standardPartPickerOpen: true, assemblyComponentPick: null });
      rememberPlacedPart(placement.recent);
      return true;
    },
    confirmMechanicalMountBatch: () => {
      const state = get();
      const pick = activeComponentPick(state);
      const view = state.assemblyView;
      const assembly = state.assembly;
      if (pick?.mountBatch === undefined || pick.mountAxis !== undefined || !isPickPart(pick.placement)
        || view === null || assembly === null || pick.mountDocument !== assembly || state.isComputing) return false;
      const placement = pick.placement;
      const next = mountedMechanicalBatch(assembly, view, { ...mechanicalChoice(placement), ...(placement.accessory === undefined ? {} : { accessory: placement.accessory }),
        reversed: placement.mountReversed === true, documentId: pick.documentId }, pick.mountBatch);
      if (next === null) return refuse(pick, 'notPlaced');
      state.applyAssembly(next);
      set({ standardPartPickerOpen: true, assemblyComponentPick: null });
      rememberPlacedPart(placement.recent);
      return true;
    },
    cancelComponentPick: () => { set({ assemblyComponentPick: null }); },
  };
}
