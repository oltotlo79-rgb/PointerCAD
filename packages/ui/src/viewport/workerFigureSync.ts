import { useAppStore } from '../store/useAppStore.js';
import type { ViewportScene } from './createViewportScene.js';
import type { ViewportLifetime } from './viewportLifetime.js';
import { workerFigureViews } from './workerFigureViews.js';

/*
 * 作業員(X-12)を 3D の画面へ渡す結線。文書・置く途中の下書き・組立の表示が変わるたびに、描く作業員を scene へ渡す。
 * 表示の予算で描けなかった作業員(理由の符号つき)はストアへ書き、知らせの文は assemblyPlacementNotices.ts が理由から引く。
 * viewportCanvasInputs.ts から中身を変えずに分けた(予算を超えた時の流れを、単体で製品の関数のまま確かめるため)。
 */

/** 描く作業員を scene へ渡し続け、描けなかった作業員をストアへ書く。3D の画面を閉じると、購読と知らせを片付ける。 */
export function attachWorkerFigures(scene: Pick<ViewportScene, 'setWorkerFigures'>, lifetime: ViewportLifetime,
  requestDraw: () => void): void {
  if (scene.setWorkerFigures === undefined) return;
  let shown = false;
  const update = (state: ReturnType<typeof useAppStore.getState>): void => {
    const figures = workerFigureViews(state);
    if (!shown && figures.length === 0) return;
    shown = figures.length > 0;
    const refused = scene.setWorkerFigures?.(figures) ?? [];
    // 描けなかった作業員が変わった時だけ書く(この購読が見る欄ではないので、書いても描き直しは起きない)。
    const current = useAppStore.getState().workerFigureRefusals;
    if (refused.length !== current.length
      || refused.some((item, index) => item.id !== current[index].id || item.reason !== current[index].reason)) {
      useAppStore.setState({ workerFigureRefusals: refused });
    }
    requestDraw();
  };
  update(useAppStore.getState());
  // 3D の画面を閉じたら、その画面の描けなかった知らせも残さない。
  lifetime.register('worker figure refusals', () => {
    if (useAppStore.getState().workerFigureRefusals.length > 0) useAppStore.setState({ workerFigureRefusals: [] });
  });
  lifetime.register('worker figures', useAppStore.subscribe((state, previous) => {
    if (state.assembly !== previous.assembly || state.workerPoseDraft !== previous.workerPoseDraft
      || state.partEdit !== previous.partEdit || state.drawing !== previous.drawing || state.assemblyView !== previous.assemblyView
      || state.assemblyDragOverlay !== previous.assemblyDragOverlay || state.assemblyMotionPlacements !== previous.assemblyMotionPlacements
      || state.assemblyPresentationPose !== previous.assemblyPresentationPose) update(state);
  }));
}
