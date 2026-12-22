/**
 * 置いた部品の材質と色を、置いた後に替える(W-03。一覧の L-30・L-31)。部品表の材質と質量は部品の材質(`materialId`)から、
 * 3D の色は部品の外観(`appearance`。部分組立なら中の部品へ引き継ぐ)から出るので、その 2 つの欄を書き換えた文書を 1 回入れる。
 * 欄は前からある物で、保存の形は変えない。
 *
 * - 材質: 密度の材料の一覧(`DENSITY_MATERIALS`)の id を書く。null は指定を外す(部品文書の材質、無ければ既定の材料に戻る。
 *   部品表の材質の決め方は model の `materialOf` 1 か所)。部分組立は中の部品ごとに材質を持つので選ばない。族が 1 個の質量を
 *   持つ部品(`catalogItemNominalMass` が null でない物)も選ばない(質量は族の値で、材質の密度が効かず、部品表の材質と質量が食い違うため)。
 * - 色: `#rrggbb` を外観の色へ書く(ほかの欄は今の外観、無ければ既定の外観のまま)。null は指定を外す(部品自身の外観で描く)。
 * - 変わらない時(同じ値・知らない材料・読めない色・部品が無い)は文書を入れない(元に戻すに空の段を作らない)。
 * - ほかの操作の途中(計算・置く・合わせる・引っぱる)は替えない(部品を回す欄と同じ条件)。
 */
import {
  catalogItemNominalMass, DEFAULT_APPEARANCE, findComponent, findDensityMaterial, replaceComponent, setComponentAppearance,
  type AssemblyComponent, type AssemblyDocument,
} from '@pointercad/model';

import { normalizeHexColor } from '../appearance/appearancePropertyValues.js';
import { useAppStore } from '../store/useAppStore.js';
import { componentRotationBusy } from './componentRotationOpen.js';
import { applyNestedComponentEdit } from './nestedComponentEdit.js';

export type ComponentLookChange =
  | { readonly kind: 'material'; readonly materialId: string | null }
  | { readonly kind: 'color'; readonly color: string | null };

/**
 * 材質を選べる部品か。部分組立は中の部品ごとの材質なので、組の行では選ばない。族が 1 個の質量を持つ部品は、質量を族の値で出し
 * 材質の密度が効かない(model の部品表・質量の nominalMassOf)ので選ばない。
 */
export function componentMaterialEditable(component: AssemblyComponent): boolean {
  const { source } = component;
  if (source.kind === 'subAssembly') return false;
  return source.kind !== 'standardPart' || catalogItemNominalMass(source) === null;
}

function withMaterial(document: AssemblyDocument, component: AssemblyComponent, materialId: string | null): AssemblyDocument {
  if (!componentMaterialEditable(component) || component.materialId === (materialId ?? undefined)) return document;
  if (materialId !== null && findDensityMaterial(materialId) === undefined) return document;
  // 外す時は欄に undefined を書く(保存の JSON からは欄ごと消える。setComponentAppearance と同じ流儀)。
  return replaceComponent(document, component.id, { ...component, materialId: materialId ?? undefined });
}

function withColor(document: AssemblyDocument, component: AssemblyComponent, source: string | null): AssemblyDocument {
  if (source === null) return component.appearance === undefined ? document : setComponentAppearance(document, component.id, undefined);
  const color = normalizeHexColor(source);
  if (color === null || component.appearance?.color === color) return document;
  return setComponentAppearance(document, component.id, { ...(component.appearance ?? DEFAULT_APPEARANCE), color });
}

/** 材質か色を替えた次の文書。変わらない時は同じ文書。 */
function componentLookDocument(document: AssemblyDocument, componentId: string, change: ComponentLookChange): AssemblyDocument {
  const component = findComponent(document, componentId);
  if (component === undefined) return document;
  return change.kind === 'material' ? withMaterial(document, component, change.materialId) : withColor(document, component, change.color);
}

/**
 * 欄の 1 回の操作(材質を選ぶ・色見本を押す・部品の色に戻す)。描いた時の文書が今の文書で、ほかの操作の途中でなく、
 * 何か変わる時だけ文書を 1 回入れる(元に戻す 1 回で戻る)。入れた時は true。
 */
export function applyComponentLook(document: AssemblyDocument, componentId: string, change: ComponentLookChange): boolean {
  const state = useAppStore.getState();
  if (state.assembly !== document || componentRotationBusy(state)) return false;
  const next = componentLookDocument(document, componentId, change);
  if (next === document) return false;
  state.applyAssembly(next);
  return true;
}

/**
 * 部分組立の中の部品(道 `path`。X-07 C)の欄の 1 回の操作。条件は applyComponentLook と同じで、替えた下の組立を
 * その配置だけへ書く(同じ部分組立のほかの配置は変わらない。nestedComponentEdit.ts)。入れた時は true。
 */
export function applyNestedComponentLook(document: AssemblyDocument, path: readonly string[], change: ComponentLookChange): boolean {
  const state = useAppStore.getState();
  if (state.assembly !== document || componentRotationBusy(state)) return false;
  return applyNestedComponentEdit(path, (owner, component) => componentLookDocument(owner, component.id, change));
}
