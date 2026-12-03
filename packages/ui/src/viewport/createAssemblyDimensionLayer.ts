/**
 * 組立の 3D の寸法記入(N-30)の表示層。記入 1 つにつき、測る道具の層(`createMeasureLayer.ts`)を 1 つ使う
 * (寸法線・両端の丸・値の札の描き方を 2 か所に書かない。平面の基準の案内 `planarBasisLayers` と同じ使い回し)。
 *
 * 層の数は記入の数まで増やし、記入が減ったら余りの層を空にする(作り直さない)。同じ並びを渡し直した時は何も触らない
 * (NFR-PF-1)。値・線の位置・札の文字は呼ぶ側が決める(この場は値を計算しない)。
 */
import * as THREE from 'three';

import { createMeasureLayer, type MeasureLayer, type MeasureLayerInput } from './createMeasureLayer.js';
import { DEFAULT_THEME_COLORS, type ThemeColors } from './themeColors.js';

export interface AssemblyDimensionLayer {
  readonly group: THREE.Group;
  /** 出す寸法の並びを差し替える。空で全部消す。同じ並びを渡し直したときは何も触らない。 */
  update(marks: readonly MeasureLayerInput[]): void;
  setThemeColors(colors: ThemeColors): void;
  /** 値の札の画面上の大きさをそろえる(測る道具の札と同じ約 13px)。 */
  updateScreenScale(distance: number, viewportHeightPixels: number, uiScalePercent: number): void;
  dispose(): void;
}

export function createAssemblyDimensionLayer(): AssemblyDimensionLayer {
  const group = new THREE.Group();
  group.name = 'assembly-dimensions';
  const pool: MeasureLayer[] = [];
  let colors: ThemeColors = DEFAULT_THEME_COLORS;
  let screen: readonly [number, number, number] | null = null;
  let last: readonly MeasureLayerInput[] = [];

  function layerAt(index: number): MeasureLayer {
    const existing = pool[index];
    if (existing !== undefined) return existing;
    const layer = createMeasureLayer();
    layer.setThemeColors(colors);
    if (screen !== null) layer.updateScreenScale(screen[0], screen[1], screen[2]);
    group.add(layer.group);
    pool.push(layer);
    return layer;
  }

  return {
    group,
    update(marks): void {
      if (marks === last) return;
      last = marks;
      marks.forEach((mark, index) => { layerAt(index).update(mark); });
      for (const layer of pool.slice(marks.length)) layer.update(null);
    },
    setThemeColors(next): void {
      colors = next;
      for (const layer of pool) layer.setThemeColors(next);
    },
    updateScreenScale(distance, viewportHeightPixels, uiScalePercent): void {
      screen = [distance, viewportHeightPixels, uiScalePercent];
      for (const layer of pool) layer.updateScreenScale(distance, viewportHeightPixels, uiScalePercent);
    },
    dispose(): void {
      last = [];
      for (const layer of pool) {
        group.remove(layer.group);
        layer.dispose();
      }
      pool.length = 0;
    },
  };
}
