import { jointOccurrencePath, resolveJointOccurrence, resolveJointOccurrenceLeaf } from '../jointOccurrence.js';
import { relativePlacement } from '../rigidGroups.js';
import { detectSubAssemblyProblem } from '../subAssembly.js';
import type { JointOccurrenceCommandContext } from '../jointOccurrenceSelection.js';
import type { AssemblyDocument } from '../types.js';
import type { ResolvedAssembly } from '../resolveAssembly.js';
import type { RigidPlacement } from '../placementMath.js';
import type { PartLibrary } from '../partLibrary.js';
import { writeScopedAssembly, type ScopeBranch } from './scopedAssemblyCommit.js';

function localView(resolved: ResolvedAssembly, origin: RigidPlacement): ResolvedAssembly {
  const placements = new Map([...resolved.placements].map(([id, value]) => [id, relativePlacement(origin, value)]));
  const subAssemblies = new Map([...resolved.subAssemblies ?? []].map(([id, nested]) => [id, {
    ...nested, placement: relativePlacement(origin, nested.placement), resolved: localView(nested.resolved, origin),
  }]));
  return { ...resolved, placements, subAssemblies };
}

/**
 * 解いた時の部分組立の表にだけ在る定義を足した一式。範囲の確定は一式の定義を書き換えるので、足りない定義のままでは中の部品どうしの
 * 締結・溶接を書けない。足りている一式はそのまま返す。
 */
function libraryWithDefinitions({ library, subAssemblies }: JointOccurrenceCommandContext['inputs']): PartLibrary {
  const missing = [...subAssemblies].filter(([ref]) => library.assemblies?.has(ref) !== true);
  return missing.length === 0 ? library : { ...library, assemblies: new Map([...library.assemblies ?? [], ...missing]) };
}

export function occurrenceEditScope(
  context: JointOccurrenceCommandContext, first: readonly string[], second: readonly string[],
) {
  if (first[0] !== second[0] || JSON.stringify(first) === JSON.stringify(second)) return null;
  return weldScope(context, first, second);
}

/**
 * 同じ葉を含む最も近い組だけを、選んだ配置のために編集する。
 * leafKind は葉の形の求め。'exact' は溶接の面と辺を持つ葉だけ(溶接の確定)。'anyBody' は三角形の網だけの葉も受ける
 * (網を形のある部品へ差し替える案内。X-07 A)。どちらも、葉へ行く階の決まり(1 か所だけの行・抑制なし・同じ定義)は同じ。
 */
export function bodyWeldOccurrenceScope(context: JointOccurrenceCommandContext, leaf: readonly string[],
  leafKind: 'exact' | 'anyBody' = 'exact') {
  return weldScope(context, leaf, leaf, leafKind);
}

function weldScope(context: JointOccurrenceCommandContext, first: readonly string[], second: readonly string[],
  leafKind: 'exact' | 'anyBody' = 'exact') {
  const { inputs, view } = context;
  if (inputs.document !== view.source.document || inputs.library !== view.source.library
    || inputs.subAssemblies !== view.source.subAssemblies) return null;
  const resolves = (path: readonly string[]): boolean => (leafKind === 'exact'
    ? resolveJointOccurrence(inputs, path, view) : resolveJointOccurrenceLeaf(inputs, path, view)).ok;
  if (!resolves(first) || !resolves(second)) return null;
  let resolved = view.resolved;
  let document = inputs.document;
  let origin: RigidPlacement | undefined;
  const branches: ScopeBranch[] = [];
  for (const [index, id] of first.slice(0, -1).entries()) {
    if (index >= second.length - 1 || id !== second[index]) break;
    const nested = resolved.subAssemblies?.get(id);
    const rows = document.components.filter(component => component.id === id);
    const component = rows[0];
    const definition = nested === undefined ? undefined : inputs.library.assemblies?.get(nested.assemblyRef);
    if (rows.length !== 1 || component?.source.kind !== 'subAssembly' || component.suppressed
      || nested?.assemblyRef !== component.source.assemblyRef || resolved.errors.length > 0
      || inputs.subAssemblies.get(nested.assemblyRef) !== nested.assembly
      || (definition !== undefined && definition !== nested.assembly)) return null;
    branches.push({ parent: document, componentId: id });
    origin = nested.placement;
    document = nested.assembly;
    resolved = nested.resolved;
  }
  if (origin === undefined || resolved.errors.length > 0) return null;
  const localInputs = { ...inputs, document };
  return {
    worldAnchor: origin, ownerPath: branches.map(branch => branch.componentId),
    localPath: (path: readonly string[]) => branches.every((branch, index) => path[index] === branch.componentId)
      ? jointOccurrencePath(path.slice(branches.length)) : null,
    context: { ...context, inputs: localInputs, view: { source: localInputs, resolved: localView(resolved, origin) } },
    commit: (updated: AssemblyDocument): { readonly document: AssemblyDocument; readonly library: PartLibrary } | null => {
      // 1 か所だけから指される階は同じ ref を書き換える(確定をくり返しても使われない写しを library に溜めない)。
      const library = libraryWithDefinitions(inputs);
      const { document: next, assemblies } = writeScopedAssembly(inputs.document, library, branches, updated);
      return detectSubAssemblyProblem(next, assemblies) === null ? { document: next, library: { ...library, assemblies } } : null;
    },
  };
}
