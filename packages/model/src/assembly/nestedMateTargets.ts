/**
 * 部分組立の中の部品を指す合致・寸法の相手(`MateTarget.path`)の読み書き(X-07)。
 *
 * 相手の `componentId` は根の部品のままなので、動く主を数える所(解き手・削除・剛体の組)は path を見ない。形と位置・
 * 「同じ部品か」・保存の版を見る所だけが、ここの関数で道の全体を読む。部品の id は '/' を含み得るので、道は配列で扱う。
 */
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { JointOccurrencePath } from './jointOccurrence.js';
import type { AssemblyDocument, Mate, MateTarget } from './types.js';

/** 根から相手の部品までの部品の id の列。根の部品の相手は長さ 1。 */
export function mateTargetOccurrencePath(target: MateTarget): JointOccurrencePath {
  return target.kind === 'subShape' && target.path !== undefined ? [target.componentId, ...target.path] : [target.componentId];
}

/** 道の部品の面・辺・頂点を指す相手。長さ 1 の道(根の部品)なら path の欄を持たない。 */
export function mateTargetForOccurrence(occurrencePath: JointOccurrencePath, ref: SubShapeRef): MateTarget {
  const [componentId, ...rest] = occurrencePath;
  return rest.length === 0 ? { kind: 'subShape', componentId, ref }
    : { kind: 'subShape', componentId, path: [rest[0], ...rest.slice(1)], ref };
}

/** 2 つの相手が、同じ配置の同じ部品を指すか(どちらかが無ければ偽)。 */
export function sameMateTargetOccurrence(a: MateTarget | undefined, b: MateTarget | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const first = mateTargetOccurrencePath(a), second = mateTargetOccurrencePath(b);
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

function mateTargetsOf(mate: Mate): readonly MateTarget[] {
  return [mate.a, mate.b, ...(mate.oppositeA === undefined ? [] : [mate.oppositeA]),
    ...(mate.oppositeB === undefined ? [] : [mate.oppositeB])];
}

function isNestedTarget(target: MateTarget | undefined): boolean {
  return target?.kind === 'subShape' && target.path !== undefined;
}

/**
 * 抑制していない合致が、中の部品を指している部分組立(根の部品の id)。相手を解く前に、中を先に解く部分組立を選ぶのに使う。
 * 部分組立の中の部品を指す合致が無ければ空。
 */
export function nestedMateTargetRoots(document: AssemblyDocument): ReadonlySet<string> {
  return new Set(document.mates.filter((mate) => !mate.suppressed).flatMap(mateTargetsOf)
    .filter(isNestedTarget).map((target) => target.componentId));
}

/** 合致か寸法の記入が、部分組立の中の部品を指すか(保存の版 `ASSEMBLY_EXTENSION_SCHEMAS.nestedMateTarget` が要る)。 */
export function usesNestedMateTarget(document: Pick<AssemblyDocument, 'mates' | 'assemblyDimensions'>): boolean {
  return document.mates.some((mate) => mateTargetsOf(mate).some(isNestedTarget))
    || document.assemblyDimensions?.some((dimension) => isNestedTarget(dimension.a) || isNestedTarget(dimension.b)) === true;
}
