/** 部品の一覧の行 ID から、部分組立の中の部品の道を引く(店を読まない純関数。店の操作からも読む)。 */
import { jointOccurrencePath, type AssemblyDocument, type JointOccurrencePath } from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';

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
