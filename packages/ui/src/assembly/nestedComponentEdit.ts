/**
 * 部品の一覧で選んだ、部分組立の中の部品の行を、その配置だけで変える(X-07 C)。区画の材質・色の欄と、行の品書きの
 * 表示・抑制・差し替えが使う。書き方は溶接・締結と同じ model の nestedComponentEditScope(writeScopedAssembly)で、
 * 同じ部分組立がほかにも置かれている時は、その配置の部分組立だけを写して変える(ほかの配置は変わらない)。
 * 元に戻す 1 回で戻る(文書と一式を 1 回入れる)。保存の形は変えない(部分組立の定義は今も一式の assemblies に保存する)。
 */
import {
  jointOccurrencePath, nestedComponentEditScope, setComponentSuppressed, setVisible,
  type AssemblyComponent, type AssemblyDocument, type JointOccurrencePath, type NestedComponentEditScope,
} from '@pointercad/model';
import type { AssemblyView } from '../store/assemblySlice.js';
import { useAppStore } from '../store/useAppStore.js';

/**
 * 部品の一覧の行 ID が指す、部分組立の中の部品の道(根から部品までの部品の id。長さ 2 以上)。行 ID は道を '/' で
 * つないだ物(assemblyTreeRows.ts の componentRowsOf)で、道は解いた木から取り、文字列を分けて作らない。抑制した部品の
 * 行も道を返す(抑制を解くため)。2 つの道が同じ行 ID になる時(根の部品を含む)、根の部品の行、今の組立の物でない
 * 表示では null。
 */
export function nestedComponentPathOf(document: AssemblyDocument, view: AssemblyView | null, rowId: string):
  JointOccurrencePath | null {
  if (view === null || view.sourceDocument !== document) return null;
  const matches: JointOccurrencePath[] = [];
  const visit = (assembly: AssemblyDocument, resolved: AssemblyView['resolved'], prefix: readonly string[]): void => {
    for (const component of assembly.components) {
      const path = jointOccurrencePath([...prefix, component.id]);
      if (path === null) continue;
      if (path.join('/') === rowId) matches.push(path);
      if (component.suppressed || component.source.kind !== 'subAssembly') continue;
      const nested = resolved.subAssemblies?.get(component.id);
      if (nested !== undefined) visit(nested.assembly, nested.resolved, path);
    }
  };
  visit(document, view.resolved, []);
  const only = matches.length === 1 ? matches[0] : undefined;
  return only !== undefined && only.length > 1 ? only : null;
}

/** 今の組立で、道 `path` の部品をその配置だけ直す範囲。組立が無い・道を辿れない時は null。 */
function currentNestedComponentScope(path: readonly string[]): NestedComponentEditScope | null {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  return assembly === null ? null : nestedComponentEditScope(assembly, assemblyLibrary, path);
}

/**
 * 道 `path` の部品を `edit` で直した下の組立を、その配置だけへ書いて 1 回入れる(元に戻す 1 回で戻る)。変わらない時・
 * 道を辿れない時・部分組立の作りが壊れる時は入れない。入れた時は true。
 */
export function applyNestedComponentEdit(path: readonly string[],
  edit: (owner: AssemblyDocument, component: AssemblyComponent) => AssemblyDocument): boolean {
  const scope = currentNestedComponentScope(path);
  if (scope === null) return false;
  const updated = edit(scope.owner, scope.component);
  if (updated === scope.owner) return false;
  const next = scope.commit(updated);
  if (next === null) return false;
  useAppStore.getState().applyAssembly(next.document, next.library);
  return true;
}

/** 品書きの「表示しない・表示する」(根の部品の toggleAssemblyComponentVisible と同じ条件)。 */
export function toggleNestedComponentVisible(path: readonly string[]): boolean {
  return applyNestedComponentEdit(path, (owner, component) => setVisible(owner, component.id, !component.visible));
}

/** 品書きの「抑制・抑制を解く」(根の部品の toggleAssemblyComponentSuppressed と同じ条件)。 */
export function toggleNestedComponentSuppressed(path: readonly string[]): boolean {
  return applyNestedComponentEdit(path, (owner, component) => setComponentSuppressed(owner, component.id, !component.suppressed));
}
