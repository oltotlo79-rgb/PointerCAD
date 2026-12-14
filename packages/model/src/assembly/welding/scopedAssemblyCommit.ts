/**
 * 入れ子の中だけを直す範囲(isolatedWeldScope.ts)の確定で、下の組立の定義を library へ書く。
 *
 * 経路の上から、どの階の定義も 1 か所だけから指される(根と library の全部の組立の部品の行を数える)時は、その ref を
 * 書き換える。確定を何回くり返しても library の組立の数は増えない。どこかの階がほかの部品からも指される時は、その階から
 * 下だけ新しい ref の写しにする(ほかの置き場所の中身を変えない)。写しはその後 1 か所だけから指されるので、次の確定からは
 * 書き換えになる。取り消し・やり直しは、文書と library の組(ui の assemblySlice.ts の AssemblySnapshot)で戻る。
 */

import type { AssemblyDocument } from '../types.js';
import type { PartLibrary } from '../partLibrary.js';

/** 範囲の 1 階: 親の組立と、その中の下の組立の部品の id。 */
export interface ScopeBranch {
  readonly parent: AssemblyDocument;
  readonly componentId: string;
}

function referenceCounts(root: AssemblyDocument, assemblies: ReadonlyMap<string, AssemblyDocument>): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const document of [root, ...assemblies.values()]) {
    for (const component of document.components) {
      if (component.source.kind !== 'subAssembly') continue;
      counts.set(component.source.assemblyRef, (counts.get(component.source.assemblyRef) ?? 0) + 1);
    }
  }
  return counts;
}

function branchRef(branch: ScopeBranch): string | undefined {
  const source = branch.parent.components.find(component => component.id === branch.componentId)?.source;
  return source?.kind === 'subAssembly' ? source.assemblyRef : undefined;
}

/** 直した一番内側の組立(`updated`)を、経路の各階へ書いた根の文書と組立の定義の表。 */
export function writeScopedAssembly(
  root: AssemblyDocument, library: PartLibrary, branches: readonly ScopeBranch[], updated: AssemblyDocument,
): { readonly document: AssemblyDocument; readonly assemblies: Map<string, AssemblyDocument> } {
  const assemblies = new Map(library.assemblies);
  const counts = referenceCounts(root, assemblies);
  const exclusive: boolean[] = [];
  for (const branch of branches) {
    const ref = branchRef(branch);
    exclusive.push((exclusive.at(-1) ?? true) && ref !== undefined && counts.get(ref) === 1);
  }
  let next = updated;
  for (const [index, branch] of [...branches.entries()].reverse()) {
    const current = branchRef(branch);
    if (exclusive[index] === true && current !== undefined) {
      assemblies.set(current, next);
      next = branch.parent;
      continue;
    }
    let serial = assemblies.size + 1;
    while (assemblies.has(`assembly-${String(serial)}`)) serial += 1;
    const assemblyRef = `assembly-${String(serial)}`;
    assemblies.set(assemblyRef, next);
    next = { ...branch.parent, components: branch.parent.components.map(component =>
      component.id === branch.componentId ? { ...component, source: { kind: 'subAssembly', assemblyRef } } : component) };
  }
  return { document: next, assemblies };
}
