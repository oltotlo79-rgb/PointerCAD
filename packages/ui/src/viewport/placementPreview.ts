/**
 * 3D の画面で点を選んで置く間の予告(一筆書き・点で置く頼み)。吸着の印と、置く途中の仮の姿(R-01)を出す。
 * - 吸着の印は今までどおり店の snapIndicator(この canvas が出した物だけを消す。sketchInteractionIndicators.ts)。
 * - 仮の姿は場面の層へ直に渡す(店に入れない。動かすたびに頼みが替わると、頼みを読む画面が描き直されるため)。押せば置かれる点は
 *   ここが覚え、頼みの違いが置く前の回しだけの時(placementPreviewChange が 'turn')は、その点のまま向きだけを直す。
 * - 数値欄がある場合は、仮の姿を常に確定に使う位置に出す。ポインターが指す候補点は吸着の印で示し、
 *   押すとその点が数値欄に入る。数値欄を使わずに即時配置する時は、仮の姿を押せば置かれる候補点に出す。
 * - 規格部品・族の行に対応する表示が無い場合は見積もりの箱を破線で描く。部品ファイルは向きの印だけ。
 * - 仮の姿が前と同じ時は、層へ渡さず描き直しも頼まない。
 * - ポインタが画面を出た・ホイール・焦点が外れた・Shift や Alt を押した時は、吸着の印だけを消し、仮の姿と最後の点は残す(R-02。
 *   置く前に Shift+X などで回すと、最後の点のまま向きが直る)。押す点が変わる操作(吸着を止める修飾など)は今どおり全部片付ける。
 */
import type { Vec3 } from '@pointercad/model';

import { placementRotationAtCommit } from '../assembly/placeComponentActions.js';
import { placementFromSources, placementNumbers, ZERO_PLACEMENT_SOURCES } from '../assembly/placeComponent.js';
import { NO_PLACEMENT_ROTATION, placementRotationWithAngles } from '../assembly/placementRotation.js';
import { placementPreviewMeshes } from '../assembly/placementPreviewGeometry.js';
import { placementBodiesBox, placementEstimatedBox, placementFileBox, placementGhostBox, placementShownBodies } from '../assembly/placementGhost.js';
import type { AppState } from '../store/appState.js';
import { activeComponentPick, adjustedPlacementPose, placementTurnedRotation, type ComponentPickSlice } from '../store/componentPickActions.js';
import type { SnapIndicator } from '../store/sketchSlice.js';
import type { PlacementGhost } from './createPlacementGhostLayer.js';
import type { ViewportScene } from './createViewportScene.js';
import type { SketchInteractionIndicators } from './sketchInteractionIndicators.js';

/** 動かした所の当たり: 押せば置かれる点(一筆書きの間・当たりが無い時は null)と、吸着の印。 */
interface PlacementPreviewHit {
  readonly point: Vec3 | null;
  readonly indicator: SnapIndicator | null;
}

type GhostScene = Partial<Pick<ViewportScene, 'setPlacementGhost'>>;
type ComponentPick = ComponentPickSlice['assemblyComponentPick'];

/** 同じ仮の姿か(同じ箱の物・同じ見積もりの印・同じ点・同じ向きの数)。 */
function sameGhost(a: PlacementGhost | null, b: PlacementGhost | null): boolean {
  if (a === null || b === null) return a === b;
  return a.box === b.box && a.meshes === b.meshes && a.estimated === b.estimated && a.origin.every((value, axis) => value === b.origin[axis])
    && a.rotation.every((value, index) => value === b.rotation[index]);
}

/**
 * 点に出す仮の姿。点で置く頼みの時だけ(ほかは null)。向きは置く向き(複写は元の向きに回しを重ねる)。
 * 箱は表示の網からの箱を先に使い、無い時だけ見積もりの箱を使う(見積もりの時だけ `estimated`)。
 */
function ghostAt(state: AppState, point: Vec3 | null): PlacementGhost | null {
  const pick = activeComponentPick(state);
  const file = state.assemblyPlacement;
  if (file?.kind === 'ready' && state.assembly !== null) {
    const numeric = placementFromSources(state.assembly, file.sources);
    const angles = placementFromSources(state.assembly, file.angleSources ?? ZERO_PLACEMENT_SOURCES);
    if (!numeric.ok || !angles.ok) return null;
    const rotation = placementRotationWithAngles(placementRotationAtCommit(state) ?? NO_PLACEMENT_ROTATION, placementNumbers(angles.placement));
    const ready = file.previewGeometry?.phase === 'ready' ? file.previewGeometry.bodies : undefined;
    const meshes = placementPreviewMeshes(ready);
    const actualBox = placementBodiesBox(ready);
    const canCompute = state.assemblyReplacementRunner?.resolvePlacementPreview !== undefined;
    const fallback = actualBox === null && (!canCompute || file.previewGeometry?.phase === 'unavailable')
      ? placementFileBox(file.document) : null;
    return { origin: placementNumbers(numeric.placement), rotation, box: actualBox ?? fallback,
      ...(fallback === null ? {} : { estimated: true }), ...(meshes === undefined ? {} : { meshes }) };
  }
  if (pick?.purpose !== 'placementPoint') return null;
  const adjusted = adjustedPlacementPose(state, pick);
  if (pick.placementAdjustment !== undefined && adjusted === null) return null;
  const origin = adjusted === null ? point : placementNumbers(adjusted);
  if (origin === null) return null;
  const view = state.assemblyView;
  const rotation = adjusted?.rotation ?? placementTurnedRotation(state, pick);
  const shown = placementGhostBox(pick.placement, view?.bodies ?? null, view?.resolved.partKeys);
  const estimate = shown === null ? placementEstimatedBox(pick.placement) : null;
  const visible = placementShownBodies(pick.placement, view?.bodies ?? null, view?.resolved.partKeys);
  const prepared = pick.previewGeometry?.phase === 'ready' ? pick.previewGeometry.bodies : undefined;
  const meshes = placementPreviewMeshes(visible) ?? placementPreviewMeshes(prepared);
  return { origin, rotation, box: shown ?? estimate, ...(estimate === null ? {} : { estimated: true }),
    ...(meshes === undefined ? {} : { meshes }) };
}

/**
 * 頼みの違いが置く前の回しだけか(ほかの欄は同じ物。回しを変える操作は `{ ...pick, placementRotation }` で作る)。
 * 欄の値は同じ物かだけを見るので、型は unknown として持つ(欄を名指しせず、欄が増えても比べ漏れない)。
 */
function onlyTurned(pick: ComponentPick, before: ComponentPick): boolean {
  if (pick === null || before === null) return false;
  const now = new Map<string, unknown>(Object.entries(pick)), was = new Map<string, unknown>(Object.entries(before));
  now.delete('placementRotation');
  was.delete('placementRotation');
  now.delete('placementAdjustment');
  was.delete('placementAdjustment');
  now.delete('previewGeometry');
  was.delete('previewGeometry');
  return now.size === was.size && [...now].every(([key, value]) => was.has(key) && Object.is(value, was.get(key)));
}

/**
 * 店が変わった時の予告の扱い。'clear' は片付ける(今までの条件。回し以外で頼みが変わった時も。選択が変わった時は、複写の頼み〔R-05〕が
 * 無いものになるので片付ける)、'turn' は頼みの違いが置く前の回しだけなので、最後の点のまま向きだけを直す(吸着の印は消さない)。
 * どちらでもない時は null。
 */
export function placementPreviewChange(state: AppState, previous: AppState): 'clear' | 'turn' | 'refresh' | null {
  const file = state.assemblyPlacement;
  const adjusted = activeComponentPick(state)?.placementAdjustment;
  const adjusting = file?.kind === 'ready' || adjusted !== undefined;
  const previousFile = previous.assemblyPlacement;
  const previousAdjustment = previous.assemblyComponentPick?.placementAdjustment;
  const pickChanged = state.assemblyComponentPick !== previous.assemblyComponentPick;
  const turned = pickChanged && onlyTurned(state.assemblyComponentPick, previous.assemblyComponentPick);
  if ((pickChanged && !turned) || state.frameStroke !== previous.frameStroke
    || state.activeDocumentId !== previous.activeDocumentId || state.assemblyView !== previous.assemblyView
    || state.assembly !== previous.assembly || state.standardPartPickerOpen !== previous.standardPartPickerOpen
    || state.assemblyPlacement?.kind !== previous.assemblyPlacement?.kind
    || state.partEdit !== previous.partEdit || state.selection !== previous.selection || state.displaySettings !== previous.displaySettings
    || state.snapEnabled !== previous.snapEnabled || state.snapKinds !== previous.snapKinds) return adjusting ? 'refresh' : 'clear';
  if (file !== previousFile || adjusted?.position !== previousAdjustment?.position) return adjusting ? 'refresh' : null;
  return turned ? 'turn' : null;
}

/** 1 つの canvas の予告の持ち主。`requestDraw` は仮の姿が変わった時だけ呼ぶ(無ければ描き直しを頼まない)。 */
export function createPlacementPreview(indicators: SketchInteractionIndicators, scene: GhostScene, requestDraw: (() => void) | undefined) {
  let lastPoint: Vec3 | null = null;
  let shown: PlacementGhost | null = null;
  const publish = (ghost: PlacementGhost | null): void => {
    if (sameGhost(shown, ghost)) return;
    shown = ghost;
    scene.setPlacementGhost?.(ghost);
    requestDraw?.();
  };
  return {
    /** 動かした所の当たりで、吸着の印と仮の姿を出し直す。 */
    show: (state: AppState, hit: PlacementPreviewHit): void => {
      if (hit.indicator === null) indicators.clearOwnedIndicators();
      else indicators.showSnap(hit.indicator);
      lastPoint = hit.point;
      publish(ghostAt(state, lastPoint));
    },
    /** 置く前の回しだけが変わった時: 最後の点のまま向きだけを直す(吸着の印は変えない)。 */
    turn: (state: AppState): void => { publish(ghostAt(state, lastPoint)); },
    refresh: (state: AppState): void => {
      lastPoint = null;
      publish(ghostAt(state, null));
    },
    /** 吸着の印だけを消す(仮の姿と最後の点は残す)。 */
    clearIndicator: (): void => { indicators.clearOwnedIndicators(); },
    /** 吸着の印と仮の姿を片付ける(点も忘れる)。 */
    clear: (): void => {
      indicators.clearOwnedIndicators();
      lastPoint = null;
      publish(null);
    },
  };
}
