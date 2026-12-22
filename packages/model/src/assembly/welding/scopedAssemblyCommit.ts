/**
 * 入れ子の中だけを直す範囲(isolatedWeldScope.ts)の確定で、下の組立の定義を library へ書く。
 *
 * 経路の上から、どの階の定義も 1 か所だけから指される(根と library の全部の組立の部品の行を数える)時は、その ref を
 * 書き換える。確定を何回くり返しても library の組立の数は増えない。どこかの階がほかの部品からも指される時は、その階から
 * 下だけ新しい ref の写しにする(ほかの置き場所の中身を変えない)。写しはその後 1 か所だけから指されるので、次の確定からは
 * 書き換えになる。取り消し・やり直しは、文書と library の組(ui の assemblySlice.ts の AssemblySnapshot)で戻る。
 */

import type { AssemblyComponent, AssemblyDocument } from '../types.js';
import type { PartLibrary } from '../partLibrary.js';
import { detectSubAssemblyProblem } from '../subAssembly.js';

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

/** 部分組立の中の部品 1 つを、その配置だけ直す範囲(nestedComponentEditScope)。 */
export interface NestedComponentEditScope {
  /** 部品を直接持つ下の組立(経路の最後の部分組立の定義)。 */
  readonly owner: AssemblyDocument;
  /** 直す部品(owner の中の行。抑制した部品と部分組立も含む)。 */
  readonly component: AssemblyComponent;
  /** 直した owner を経路の各階へ書いた根の文書と一式。部分組立の作りが壊れる時(detectSubAssemblyProblem)は null。 */
  readonly commit: (updated: AssemblyDocument) => { readonly document: AssemblyDocument; readonly library: PartLibrary } | null;
}

/**
 * 部分組立の中の部品 `path`(根からの部品の id の列。最後が直す部品)を、その配置だけ直す範囲(X-07 C。部品の一覧の入れ子の
 * 行の区画と品書き)。途中の階は、1 行だけ在り・抑制されておらず・library に定義が在る部分組立に限る。最後の部品は抑制して
 * いてもよい(抑制を解くため)・部分組立でもよい。書き方は溶接・締結と同じ writeScopedAssembly(同じ定義をほかの配置も
 * 使う階だけを写す)。保存の形は変えない(部分組立の定義は今も library.assemblies として保存する)。
 */
export function nestedComponentEditScope(
  root: AssemblyDocument, library: PartLibrary, path: readonly string[],
): NestedComponentEditScope | null {
  const leafId = path.at(-1);
  if (path.length < 2 || leafId === undefined) return null;
  const branches: ScopeBranch[] = [];
  let owner = root;
  for (const componentId of path.slice(0, -1)) {
    const rows = owner.components.filter(component => component.id === componentId);
    const branch = rows.length === 1 ? rows[0] : undefined;
    if (branch === undefined || branch.suppressed || branch.source.kind !== 'subAssembly') return null;
    const child = library.assemblies?.get(branch.source.assemblyRef);
    if (child === undefined) return null;
    branches.push({ parent: owner, componentId });
    owner = child;
  }
  const leaves = owner.components.filter(component => component.id === leafId);
  const component = leaves.length === 1 ? leaves[0] : undefined;
  if (component === undefined) return null;
  return {
    owner, component,
    commit: (updated) => {
      const { document, assemblies } = writeScopedAssembly(root, library, branches, updated);
      return detectSubAssemblyProblem(document, assemblies) === null ? { document, library: { ...library, assemblies } } : null;
    },
  };
}
