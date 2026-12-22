/**
 * 置く途中の仮の姿(R-01)の形の箱。置く点を選ぶ間に、置く物(規格部品・族の行)と同じ形の部品が今の組立の表示に既に在れば、
 * その表示の網から部品の座標の外接箱を作る(接合チェックと同じ作り方 partLocalBox)。在らなければ null。
 * 複写(R-05)は、元の部品の表示の鍵(表示の resolved.partKeys)の網から作る。
 * 表示に無い規格部品・族の行(初めて置く部品。R-06)は、置く時と同じ部品の元から見積もった箱(placementEstimatedBox)を別に出す。
 * 部品のファイルは、取り込む前の形が分からないので、どちらも null(仮の姿は向きの印だけ)。
 * 形の計算(kernel)は呼ばない。部品の元・見積もりは頼みの置く物ごとに 1 回、箱は表示のボディの並びごとに 1 回だけ作って覚える。
 */
import { partKeyOf, type PartBox, type PartDocument, type SolidBody, type StandardPartSource } from '@pointercad/model';

import type { ComponentPickSlice } from '../store/componentPickActions.js';
import { commitCatalogItemChoice } from './catalogFamilyChoices.js';
import { partLocalBox } from './frameJointCheckView.js';
import { estimatedDocumentBox, estimatedPartBox } from './placementEstimate.js';
import { commitStandardPartChoice } from './standardPartPicker.js';

type PickPlacement = NonNullable<ComponentPickSlice['assemblyComponentPick']>['placement'];
type PickPart = Extract<PickPlacement, { readonly kind: 'standardPart' | 'catalogItem' }>;

/** 置く物ごとの部品の元(選べない置く物は null)。頼みの置く物は開いている間は同じ物なので、物ごとに覚える。 */
const sources = new WeakMap<PickPart, StandardPartSource | null>();
/** 置く物ごとの形の鍵(選べない置く物は null)。 */
const partKeys = new WeakMap<PickPart, string | null>();
/** 置く物ごとの見積もりの箱(見積もれない置く物は null)。 */
const estimates = new WeakMap<PickPart, PartBox | null>();
/** 表示のボディの並びごとの外接箱(形の無い部品は null)。表示を作り直すと並びも替わる。 */
const boxes = new WeakMap<readonly SolidBody[], PartBox | null>();

/** 置く物の部品の元(置く時と同じ選び方で作る)。 */
export function placementSourceFor(placement: PickPart): StandardPartSource | null {
  const known = sources.get(placement);
  if (known !== undefined) return known;
  const selected = placement.kind === 'standardPart'
    ? commitStandardPartChoice(placement.category, placement.choiceKey, placement.lengthSource, placement.dimensionSeries, placement.threadSeries,
      placement.representation)
    : commitCatalogItemChoice(placement.familyId, placement.itemKey, placement.values);
  const source = selected.ok ? selected.value.source : null;
  sources.set(placement, source);
  return source;
}

/** 置く物の形の鍵(部品の元から)。 */
function partKeyFor(placement: PickPart): string | null {
  const known = partKeys.get(placement);
  if (known !== undefined) return known;
  const source = placementSourceFor(placement);
  const key = source === null ? null : partKeyOf(source);
  partKeys.set(placement, key);
  return key;
}

/**
 * 置く物の、部品の座標の外接箱。部品のファイル・置く物が無い・表示が無い・同じ形の部品が表示に無い時は null。
 * 複写は元の部品の表示の鍵(`shownPartKeys`。表示の resolved.partKeys)で探し、鍵が無い時も null。
 * 置く物の向き(置く前の回し)は掛けない(層が向きを掛けて描く)。
 */
export function placementGhostBox(placement: PickPlacement, bodies: ReadonlyMap<string, readonly SolidBody[]> | null,
  shownPartKeys?: ReadonlyMap<string, string>): PartBox | null {
  if (placement === null || placement.kind === 'partFile' || bodies === null) return null;
  const key = placement.kind === 'copy' ? shownPartKeys?.get(placement.componentId) ?? null : partKeyFor(placement);
  const shown = key === null ? undefined : bodies.get(key);
  if (shown === undefined) return null;
  return placementBodiesBox(shown);
}

/**
 * 規格部品・族の行の、部品の元から見積もった部品の座標の外接箱(R-06。表示の網が無い時に使う)。
 * 部品のファイル・複写・置く物が無い・選べない・見積もれない時は null。置く物の向きは掛けない。
 */
export function placementEstimatedBox(placement: PickPlacement): PartBox | null {
  if (placement === null || placement.kind === 'partFile' || placement.kind === 'copy') return null;
  const known = estimates.get(placement);
  if (known !== undefined) return known;
  const source = placementSourceFor(placement);
  const box = source === null ? null : estimatedPartBox(source);
  estimates.set(placement, box);
  return box;
}

const fileEstimates = new WeakMap<PartDocument, PartBox | null>();

export function placementFileBox(document: PartDocument): PartBox | null {
  if (!fileEstimates.has(document)) {
    try { fileEstimates.set(document, estimatedDocumentBox(document)); }
    catch { fileEstimates.set(document, null); }
  }
  return fileEstimates.get(document) ?? null;
}

export function placementBodiesBox(bodies: readonly SolidBody[] | undefined): PartBox | null {
  if (bodies === undefined) return null;
  if (!boxes.has(bodies)) boxes.set(bodies, partLocalBox(bodies));
  return boxes.get(bodies) ?? null;
}

export function placementShownBodies(placement: PickPlacement, bodies: ReadonlyMap<string, readonly SolidBody[]> | null,
  shownPartKeys?: ReadonlyMap<string, string>): readonly SolidBody[] | undefined {
  if (placement === null || placement.kind === 'partFile' || bodies === null) return undefined;
  const key = placement.kind === 'copy' ? shownPartKeys?.get(placement.componentId) ?? null : partKeyFor(placement);
  return key === null ? undefined : bodies.get(key);
}
