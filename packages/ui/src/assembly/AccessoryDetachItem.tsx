/**
 * 組立の木の部品の右クリックのメニューの「付属の部品を外す」(A3)。付属の組を付けた本体の時だけ出す。押すと付属の部品を消し、記録も消える
 * (removeComponent の道。元に戻す 1 回で戻る)。木の関数の行数を増やさないよう、別の部品にした。
 * `path` を渡すと、部分組立の中の部品の付属を、その配置だけから外す(X-20。ほかの配置の付属は残る)。
 */
import { accessoryIdsOf, nestedComponentEditScope } from '@pointercad/model';

import { t } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { useAppStore } from '../store/useAppStore.js';
import { applyNestedComponentEdit, outerRecordsUseComponent } from './nestedComponentEdit.js';
import { removeComponents } from './placeComponent.js';
import { deleteAssemblyComponents } from './placeComponentActions.js';

/** 付属を付けた本体。`path` は部分組立の中の本体だけが持つ(根から本体までの部品の id)。 */
interface AccessoryHost {
  readonly componentId: string;
  readonly path?: readonly string[];
}

function hostAccessoryIds(state: AppState, { componentId, path }: AccessoryHost): readonly string[] {
  if (state.assembly === null) return [];
  const owner = path === undefined ? state.assembly : nestedComponentEditScope(state.assembly, state.assemblyLibrary, path)?.owner;
  return owner === undefined ? [] : accessoryIdsOf(owner, componentId);
}

/** 部分組立の中の本体の付属を、その配置だけから外す。外側の組立の記録が付属を指す時は、外さずに知らせる。 */
function detachNestedAccessories(path: readonly string[], ids: readonly string[]): void {
  const { assembly, assemblyLibrary, setFileMessage } = useAppStore.getState();
  if (assembly === null) return;
  const container = path.slice(0, -1);
  if (ids.some((id) => outerRecordsUseComponent(assembly, assemblyLibrary, [...container, id]))) {
    setFileMessage({ key: 'assembly.accessory.detachReferenced', failed: true });
    return;
  }
  if (!applyNestedComponentEdit(path, (owner) => removeComponents(owner, ids))) return;
  const removed = new Set(ids.map((id) => [...container, id].join('/')));
  const after = useAppStore.getState();
  after.setSelection(after.selection.filter((id) => !removed.has(id)));
  if (after.hoveredElementId !== null && removed.has(after.hoveredElementId)) after.setHovered(null);
}

export function AccessoryDetachItem({ onDone, ...host }: AccessoryHost & { readonly onDone: () => void }):
React.JSX.Element | null {
  const count = useAppStore((state) => hostAccessoryIds(state, host).length);
  if (count === 0) return null;
  return (<button title={t('controlGuide.button.assemblyDetachAccessories')} type="button" role="menuitem" className="pcad-button pcad-menu__item"
    onClick={() => {
      const ids = hostAccessoryIds(useAppStore.getState(), host);
      if (host.path === undefined) deleteAssemblyComponents(ids);
      else detachNestedAccessories(host.path, ids);
      onDone();
    }}>
    {t('assembly.accessory.detach').replace('{count}', String(count))}
  </button>);
}
