import { jointOccurrencePath } from '@pointercad/model';

import { fieldProblem, indexPath, joinPath, readArray, type Checked } from '../guards.js';

/** 部分組立の中の部品までの id の列(根の部品の下から)。 */
type OccurrencePath = readonly [string, ...string[]];

/** 部品の id の列の欄(1 つ以上。どれも空でない)。id は '/' を含み得るので、区切らずに読む。 */
export function readOccurrencePath(source: Record<string, unknown>, key: string, parentPath: string): Checked<OccurrencePath> {
  const list = readArray(source, key, parentPath);
  if (!list.ok) return list;
  const path = joinPath(parentPath, key);
  const ids: string[] = [];
  for (const [index, id] of list.value.entries()) {
    if (typeof id !== 'string' || id === '') return fieldProblem(indexPath(path, index), 'type');
    ids.push(id);
  }
  const occurrence = jointOccurrencePath(ids);
  return occurrence === null ? fieldProblem(path, 'type') : { ok: true, value: occurrence };
}

/** 2 つの道が同じか。欄が無い物(根の部品)どうしも同じ。 */
export function sameOccurrencePath(first: OccurrencePath | undefined, second: OccurrencePath | undefined): boolean {
  if (first === undefined || second === undefined) return first === second;
  return first.length === second.length && first.every((id, index) => id === second[index]);
}
