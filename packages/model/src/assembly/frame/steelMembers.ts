/**
 * 置いた規格の鋼材のうち、直線の部材として扱える物(N-27。接合チェックの部材の一覧に、アルミフレームの族の部材と並べて入れる)。
 *
 * 鋼材の形は、断面を部品の XY 面にかき、Z = 0 から +Z へ長さだけ押し出した物(buildStandardPart.ts の buildSteelProduct。
 * 族の部材と同じ決まり。frameMembers.ts の冒頭)なので、族の部材と同じ形(軸の始点と終点・断面の局所 x・y の世界の向き・
 * 断面の外形)で表せる。鋼材には溝が無いので、溝の線は空、溝の呼びの幅と印は null。
 * 入れる物: 鋼材の行から置いた部品(形鋼・平鋼・丸鋼・鋼管・角形鋼管など。`steelProductFromSource` が行を返し、
 * `steelSectionBounds` が断面の外形を返す物)。入れない物: 隠した・抑制した部品、表示中の配置の無い部品、長さの式が読めないか
 * 扱える長さの外の部品、機械要素(鋼材の行でない規格部品)。形を作らない純関数(kernel を使わない)。
 */
import { applyPlacementToDirection, applyPlacementToPoint, type RigidPlacement } from '../placementMath.js';
import { DEFAULT_STANDARD_SECTION_LENGTH } from '../standard/buildStandardPart.js';
import { steelLength, steelProductFromSource } from '../standard/steelCatalog.js';
import { steelSectionBounds } from '../standard/steelSectionBounds.js';
import type { AssemblyDocument } from '../types.js';
import type { PlacedFrameMember } from './frameJoints.js';

/** 組立の鋼材の部材の全部(文書の部品の並びの順)。配置は表示中の配置を渡す。 */
export function placedSteelMembers(document: AssemblyDocument, placements: ReadonlyMap<string, RigidPlacement>):
readonly PlacedFrameMember[] {
  return document.components.flatMap((component): PlacedFrameMember[] => {
    const source = component.source;
    const placement = placements.get(component.id);
    if (source.kind !== 'standardPart' || placement === undefined || component.suppressed || !component.visible) return [];
    const product = steelProductFromSource(source);
    const bounds = product === undefined ? null : steelSectionBounds(product);
    // 長さの式と扱える範囲は形の台本と同じ読み方(buildSteelProduct)。範囲の下限は正なので、読めた長さは正。
    const length = steelLength(source.options.length ?? DEFAULT_STANDARD_SECTION_LENGTH);
    if (bounds === null || length === null) return [];
    return [{ componentId: component.id, start: applyPlacementToPoint(placement, [0, 0, 0]),
      end: applyPlacementToPoint(placement, [0, 0, length.value]), xAxis: applyPlacementToDirection(placement, [1, 0, 0]),
      yAxis: applyPlacementToDirection(placement, [0, 1, 0]), bounds, slotLines: [], slotSpec: null }];
  });
}
