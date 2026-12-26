/** ベルトの輪が部分組立の中の部品の時に、輪の位置を引く先。画面の解けた組立を先に、無い時は部品の一式の部分組立の文書から引く。 */
import type { DriveSubAssemblies, PartLibrary, ResolvedAssembly } from '@pointercad/model';

export function driveOccurrences(resolved: ResolvedAssembly | undefined, library: PartLibrary): DriveSubAssemblies | undefined {
  return resolved === undefined ? library.assemblies : { solved: resolved, documents: library.assemblies };
}
