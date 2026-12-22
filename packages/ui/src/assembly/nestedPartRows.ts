/**
 * 部分組立の中に在る部品を、組立の中で直す(X-07)。部品の一覧・描画で選んだ行 ID から置いた部品までの道を引き、
 * 直す間に背景の部品を置く基準を決める。道は解いた木(flattenAssemblyGeometry の occurrencePaths)から取り、
 * 行 ID の文字列を '/' で分けて作らない(部品の id は '/' を含み得る)。保存の形は変えない(道は保存しない)。
 */
import type { JointOccurrencePath, RigidPlacement } from '@pointercad/model';
import type { AppState } from '../store/appState.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import type { AssemblyPartEdit } from '../store/partEditActions.js';
import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';

const nestedPartPaths = new WeakMap<AssemblyView, ReadonlyMap<string, JointOccurrencePath>>();

/**
 * 部分組立の中に在る、部品のファイルを置いた行の道。根の部品・規格部品・部分組立の行、2 つの道が同じ行 ID になる行
 * (occurrencePaths が null)、今の組立の物でない表示では null。描画と同じ展開を、表示ごとに 1 回だけ作る。
 */
export function nestedPartOccurrencePath(state: Pick<AppState, 'assembly' | 'assemblyView'>, rowId: string): JointOccurrencePath | null {
  const { assembly, assemblyView: view } = state;
  if (assembly === null || view === null || view.sourceDocument !== assembly) return null;
  let paths = nestedPartPaths.get(view);
  if (paths === undefined) {
    const geometry = flattenAssemblyGeometry(assembly, view.resolved);
    const found = new Map<string, JointOccurrencePath>();
    for (const component of geometry.components) {
      const path = geometry.occurrencePaths?.get(component.id);
      if (component.source.kind === 'part' && path !== undefined && path !== null && path.length > 1) found.set(component.id, path);
    }
    paths = found;
    nestedPartPaths.set(view, paths);
  }
  return paths.get(rowId) ?? null;
}

/**
 * 組立の中で部品を直す間、背景の部品を置く基準(直す部品の世界の位置)。根の部品は解いた位置、部分組立の中の部品は
 * 展開した位置(行 ID で引く。親の部分組立の位置まで合わせた物)。
 */
export function partEditAnchor(edit: Pick<AssemblyPartEdit, 'componentId' | 'occurrencePath'>,
  rootPlacements: ReadonlyMap<string, RigidPlacement>, flattenedPlacements: ReadonlyMap<string, RigidPlacement>): RigidPlacement | undefined {
  return edit.occurrencePath === undefined ? rootPlacements.get(edit.componentId) : flattenedPlacements.get(edit.componentId);
}
