/** 選んでいる行から、ベルト・チェーンを掛ける 2 つの輪を決める。部品の一覧で選んだ、部分組立の中の部品の行でもよい。 */
import type { AssemblyDocument, JointOccurrencePath } from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';
import { driveBeltComponentPair, type DriveBeltDraft } from './driveBeltDraft.js';
import { nestedComponentPathOf } from './nestedComponentPath.js';

/** 選んでいる行がちょうど 2 つで、どちらも根の部品か部分組立の中の部品の時の組(選んだ順)。ほかは null。 */
export function driveBeltPair(document: AssemblyDocument, view: AssemblyView | null, selection: readonly string[]):
  Pick<DriveBeltDraft, 'componentIds' | 'paths'> | null {
  const roots = driveBeltComponentPair(document, selection);
  if (roots !== null) return { componentIds: roots };
  if (selection.length !== 2) return null;
  const [first, second] = selection;
  const pathOf = (rowId: string): JointOccurrencePath | null => document.components.some(({ id, suppressed }) => id === rowId && !suppressed)
    ? [rowId] : nestedComponentPathOf(document, view, rowId);
  const [a, b] = [pathOf(first), pathOf(second)];
  return first === second || a === null || b === null ? null : { componentIds: [first, second], paths: [a, b] };
}
