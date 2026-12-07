/**
 * 3D の画面で点を選んで置く間の予告(一筆書き・点で置く頼み)。吸着の印と、置く途中の仮の姿(R-01)を出す。
 * - 吸着の印は今までどおり店の snapIndicator(この canvas が出した物だけを消す。sketchInteractionIndicators.ts)。
 * - 仮の姿は場面の層へ直に渡す(店に入れない。動かすたびに頼みが替わると、頼みを読む画面が描き直されるため)。押せば置かれる点は
 *   ここが覚え、頼みの違いが置く前の回しだけの時(placementPreviewChange が 'turn')は、その点のまま向きだけを直す。
 * - 仮の姿を出すのは、点で置く頼みの時だけ(置く物の種類によらない。R-05。一筆書きの間は出さない)。同じ形の部品が表示に無い
 *   規格部品・族の行は、部品の元から見積もった箱を「見積もり」の印つきで出す(R-06。層が破線で描く)。部品のファイルと、見積もれない
 *   部品は形の箱が無く、向きの印だけ(placementGhost.ts)。
 * - 仮の姿が前と同じ時は、層へ渡さず描き直しも頼まない。
 * - ポインタが画面を出た・ホイール・焦点が外れた・Shift や Alt を押した時は、吸着の印だけを消し、仮の姿と最後の点は残す(R-02。
 *   置く前に Shift+X などで回すと、最後の点のまま向きが直る)。押す点が変わる操作(吸着を止める修飾など)は今どおり全部片付ける。
 */
import type { Vec3 } from '@pointercad/model';

import { placementEstimatedBox, placementGhostBox } from '../assembly/placementGhost.js';
import type { AppState } from '../store/appState.js';
import { activeComponentPick, placementTurnedRotation, type ComponentPickSlice } from '../store/componentPickActions.js';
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
  return a.box === b.box && a.estimated === b.estimated && a.origin.every((value, axis) => value === b.origin[axis])
    && a.rotation.every((value, index) => value === b.rotation[index]);
}

/**
 * 点に出す仮の姿。点で置く頼みの時だけ(ほかは null)。向きは置く向き(複写は元の向きに回しを重ねる)。
 * 箱は表示の網からの箱を先に使い、無い時だけ見積もりの箱を使う(見積もりの時だけ `estimated`)。
 */
function ghostAt(state: AppState, point: Vec3 | null): PlacementGhost | null {
  const pick = activeComponentPick(state);
  if (point === null || pick?.purpose !== 'placementPoint') return null;
  const view = state.assemblyView;
  const rotation = placementTurnedRotation(state, pick);
  const shown = placementGhostBox(pick.placement, view?.bodies ?? null, view?.resolved.partKeys);
  const estimate = shown === null ? placementEstimatedBox(pick.placement) : null;
  if (estimate !== null) return { origin: point, rotation, box: estimate, estimated: true };
  return { origin: point, rotation, box: shown };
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
  return now.size === was.size && [...now].every(([key, value]) => was.has(key) && Object.is(value, was.get(key)));
}

/**
 * 店が変わった時の予告の扱い。'clear' は片付ける(今までの条件。回し以外で頼みが変わった時も。選択が変わった時は、複写の頼み〔R-05〕が
 * 無いものになるので片付ける)、'turn' は頼みの違いが置く前の回しだけなので、最後の点のまま向きだけを直す(吸着の印は消さない)。
 * どちらでもない時は null。
 */
export function placementPreviewChange(state: AppState, previous: AppState): 'clear' | 'turn' | null {
  const pickChanged = state.assemblyComponentPick !== previous.assemblyComponentPick;
  const turned = pickChanged && onlyTurned(state.assemblyComponentPick, previous.assemblyComponentPick);
  if ((pickChanged && !turned) || state.frameStroke !== previous.frameStroke
    || state.activeDocumentId !== previous.activeDocumentId || state.assemblyView !== previous.assemblyView
    || state.assembly !== previous.assembly || state.standardPartPickerOpen !== previous.standardPartPickerOpen
    || state.assemblyPlacement?.kind !== previous.assemblyPlacement?.kind
    || state.partEdit !== previous.partEdit || state.selection !== previous.selection || state.displaySettings !== previous.displaySettings
    || state.snapEnabled !== previous.snapEnabled || state.snapKinds !== previous.snapKinds) return 'clear';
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
