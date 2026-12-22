import {
  addComponent, applyAccessorySet, createComponentFor, DEFAULT_APPEARANCE,
  type AccessoryChoices, type AccessorySetId, type AssemblyDocument, type ComponentSource, type Placement, type Quaternion, type SolidBody, type Vec3,
  type ThreadRepresentation,
} from '@pointercad/model';
import { commitCatalogItemChoice } from '../assembly/catalogFamilyChoices.js';
import { verifiedCatalogPlacementMatches, requiresVerifiedCatalogPlacement } from '../assembly/measuredSpringPlacement.js';
import { placementAtPoint } from '../assembly/placeComponent.js';
import { slottedPlacementHosts, steelPlacementHosts } from '../assembly/slottedPlacementPriority.js';
import { frameMembersDocument, type FrameMembersPlacement, type FrameMembersRequest } from '../assembly/frameMembersPlacement.js';
import { commitStandardPartChoice, type StandardPartCategory } from '../assembly/standardPartPicker.js';
import type { AppState } from './appState.js';
import { endComponentPickFor } from './componentPickActions.js';

interface CatalogPlacementOptions {
  readonly accessory?: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices } | undefined;
  readonly at?: PlacementTarget | undefined;
  readonly rotation?: Quaternion | undefined;
  readonly bodies?: readonly SolidBody[];
}

export interface StandardPartPlacementSlice {
  readonly openStandardPartPicker: () => boolean;
  readonly closeStandardPartPicker: () => void;
  readonly placeStandardPart: (
    category: StandardPartCategory,
    choiceKey: string,
    lengthSource: string,
    dimensionSeries?: 'annexJA' | 'main',
    threadSeries?: 'coarse' | 'fine',
    /**
     * 付属の組と、置く点(部品の原点が来る所。G1 の 3D の画面で押した点。無ければ今までどおり原点)と、置く向き(R-01 の置く前の回し。
     * 置く点がある時だけ使う。無ければ回さない)と、ねじ山を持つ 4 種の形の表し方(X-15e。呼び手が選んだ時の置く時の設定を渡す。
     * 無ければ省いた形)。引数は 6 つまで(max-params)。
     */
    options?: { readonly accessory?: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices }; readonly at?: PlacementTarget;
      readonly rotation?: Quaternion; readonly representation?: ThreadRepresentation },
  ) => boolean;
  /**
   * 選ぶ画面の機械要素(登録口の族)の行を、長さなどの指定の値で置く。族が未読込・行が無い・値が範囲の外の時は置かずに false。
   * 置く向き `rotation`(R-01)は置く点 `at` がある時だけ使う。
   */
  readonly placeCatalogItem: (familyId: string, itemKey: string, values?: Readonly<Record<string, string>>,
    accessory?: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices }, at?: PlacementTarget, rotation?: Quaternion) => boolean;
  readonly placeCatalogItemWithGeometry: (familyId: string, itemKey: string,
    values: Readonly<Record<string, string>> | undefined, options: CatalogPlacementOptions) => boolean;
  /** 長さを持つ族の行を、線の列に沿って 1 本ずつ並べる(J-01)。全部を 1 回で入れる(Undo 1 回)。作れない時は何も置かずに理由。 */
  readonly placeFrameMembers: (request: FrameMembersRequest) => FrameMembersPlacement;
}

/** 置いた部品に付属の組を足す口(A4。今の 8 分類の窓のボルトの組)。付けられない時は null(置かない)。 */
function accessoryExtender(accessory: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices } | undefined):
  ((document: AssemblyDocument, componentId: string) => AssemblyDocument | null) | undefined {
  return accessory === undefined ? undefined : (document, componentId) => {
    const applied = applyAccessorySet(document, componentId, accessory.setId, accessory.choices);
    return applied.ok ? applied.value.document : null;
  };
}

/** 置く点と向き(G1 の押した点と、R-01 の置く前の回し。向きが無ければ回さない)。 */
type PlacementTarget = Vec3 | Placement;

/** 点指定は従来の形式に変換し、数値欄の確定は評価した式と向きをそのまま使う。 */
function poseOf(at: PlacementTarget | undefined, rotation: Quaternion | undefined): Placement | undefined {
  return at === undefined || 'position' in at ? at : placementAtPoint(at, rotation);
}

/**
 * 選ぶ画面で選んだ部品(規格部品・族の部品)を 1 つ置く。窓が閉じている・アセンブリが無い時は置かない。
 * 確定後も窓と選択を残す。次の Enter を同じ 1 操作としてもう 1 個置ける(NFR-UX-4)。
 * 族の部品は行の密度の材質を部品の材質に付ける(部品表の材質と質量。K-06)。材質を持たない選び方(今の規格部品)は前と同じ形。
 */
function placePickedPart(get: () => AppState, set: (partial: Pick<AppState, 'standardPartPickerOpen'>) => void,
  picked: { readonly source: ComponentSource; readonly name: string; readonly materialId?: string; readonly placementColor?: string },
  extend: (document: AssemblyDocument, componentId: string) => AssemblyDocument | null = (document) => document, pose?: Placement): boolean {
  const state = get();
  if (!state.standardPartPickerOpen || state.assembly === null) return false;
  const component = createComponentFor(state.assembly, picked.source,
    pose === undefined ? { partName: picked.name } : { partName: picked.name, placement: pose });
  // 付属の組(A2)は、置いた部品と同じ 1 つの文書で足す(元に戻す 1 回で両方戻る)。付けられない時は置かない。
  const next = extend(addComponent(state.assembly, {
    ...component,
    ...(picked.materialId === undefined ? {} : { materialId: picked.materialId }),
    ...(picked.placementColor === undefined ? {} : { appearance: { ...DEFAULT_APPEARANCE, color: picked.placementColor } }),
  }), component.id);
  if (next === null) return false;
  state.applyAssembly(next);
  const current = get();
  if (current.activeDocumentId === state.activeDocumentId
    && current.assemblyUndoStack?.past.at(-1) === state.assemblyUndoStack?.present) {
    set({ standardPartPickerOpen: true });
  }
  return true;
}

/** 選ぶ画面の族の行を、長さなどの指定の値で置く(`placeCatalogItem`)。 */
function placeCatalogItemFor(get: () => AppState, set: (partial: Pick<AppState, 'standardPartPickerOpen'>) => void,
  familyId: string, itemKey: string, values: Readonly<Record<string, string>> | undefined,
  extra: CatalogPlacementOptions): boolean {
  const selected = commitCatalogItemChoice(familyId, itemKey, values);
  if (!selected.ok || (requiresVerifiedCatalogPlacement(familyId)
    && !verifiedCatalogPlacementMatches(selected.value.source, extra.bodies))) return false;
  const accessory = extra.accessory;
  return placePickedPart(get, set, selected.value, accessory === undefined ? undefined : (document, componentId) => {
    const applied = applyAccessorySet(document, componentId, accessory.setId, accessory.choices);
    return applied.ok ? applied.value.document : null;
  }, poseOf(extra.at, extra.rotation));
}

/** 長さを持つ族の行を線の列に沿って並べる(`placeFrameMembers`、J-01)。全部を 1 回で入れるので Undo 1 回で戻る。 */
function placeFrameMembersFor(get: () => AppState, set: (partial: Pick<AppState, 'standardPartPickerOpen'>) => void,
  request: FrameMembersRequest): FrameMembersPlacement {
  const state = get();
  if (!state.standardPartPickerOpen || state.assembly === null) return { ok: false, reason: 'unavailable', lineIndex: null };
  if (request.retainPlacedSlottedMembers && (state.isComputing || state.assemblyView?.sourceDocument !== state.assembly)
    && state.assembly.components.length > 0) return { ok: false, reason: 'unavailable', lineIndex: null };
  const existing = request.retainPlacedSlottedMembers && state.assemblyView
    ? (request.member.kind === 'steel' ? steelPlacementHosts : slottedPlacementHosts)(
      state.assembly, state.assemblyView.resolved.placements) : [];
  const planned = frameMembersDocument(state.assembly, request, existing);
  if (!planned.ok) return planned;
  get().applyAssembly(planned.document);
  // 1 本ずつ置く時と同じく、置いた後も窓を残す(文書を入れると窓が閉じるため)。
  set({ standardPartPickerOpen: true });
  return { ok: true, componentIds: planned.componentIds };
}

export function createStandardPartPlacementActions(set: (patch: Partial<AppState>) => void, get: () => AppState): StandardPartPlacementSlice {
  return {
    openStandardPartPicker: () => {
      const state = get();
      if (state.assembly === null || state.assemblyPlacement !== null
        || state.assemblyMateDraft !== null || state.assemblyDrag !== null || state.isComputing) return false;
      // 閉じた窓から開く時は、置く点・付ける面の頼み(前の窓の残り・複写の頼み。R-05)を消す。窓を頼みごと閉じない所(締結・溶接・溝などの
      // 道具、鋼材を置く窓、履歴が空の時の元に戻す)があり、開き直すと前の回しのまま生き返るため。開いている窓の頼みは残す。
      set({ standardPartPickerOpen: true, assemblyExplodeDraft: null, assemblyExplodeError: null,
        ...(state.standardPartPickerOpen ? {} : endComponentPickFor(state, ['placementPoint', 'placementMount'])) });
      return true;
    },
    closeStandardPartPicker: () => {
      const state = get();
      set({ standardPartPickerOpen: false, ...endComponentPickFor(state, ['placementPoint', 'placementMount']) });
    },
    placeStandardPart: (category, choiceKey, lengthSource, dimensionSeries, threadSeries, options) => {
      const selected = commitStandardPartChoice(category, choiceKey, lengthSource, dimensionSeries, threadSeries,
        options?.representation);
      return selected.ok && placePickedPart(get, set, selected.value, accessoryExtender(options?.accessory), poseOf(options?.at, options?.rotation));
    },
    placeCatalogItem: (familyId, itemKey, values, accessory, at, rotation) =>
      placeCatalogItemFor(get, set, familyId, itemKey, values, { accessory, at, rotation }),
    placeCatalogItemWithGeometry: (familyId, itemKey, values, options) =>
      placeCatalogItemFor(get, set, familyId, itemKey, values, options),
    placeFrameMembers: (request) => placeFrameMembersFor(get, set, request),
  };
}
