/**
 * 部分組立の中の部品を指す合致・寸法の相手(`MateTarget.path`)の読み書き(X-07)。
 *
 * 相手の `componentId` は根の部品のままなので、動く主を数える所(解き手・削除・剛体の組)は path を見ない。形と位置・
 * 「同じ部品か」・保存の版を見る所だけが、ここの関数で道の全体を読む。道で部品を指す記録の一覧(occurrenceReferences)もここに置く。部品の id は '/' を含み得るので、道は配列で扱う。
 */
import type { SubShapeRef } from '../geometry/subShapeRef.js';
import type { JointOccurrencePath } from './jointOccurrence.js';
import type { AssemblyDocument, MateTarget } from './types.js';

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

/** 道を持つ記録の種類と、部分組立の中の部品を指す時に要る保存の版(null は、道を持つ事では版が決まらない記録)。 */
const NESTED_RECORD_SCHEMAS = {
  mate: 'nestedMateTarget', dimension: 'nestedMateTarget',
  joint: 'nestedOccurrence', drive: 'nestedOccurrence', contextTarget: 'nestedOccurrence', contextSource: 'nestedOccurrence',
  attachment: 'nestedOccurrence', bolt: null, weld: null,
} as const satisfies Readonly<Record<string, 'nestedMateTarget' | 'nestedOccurrence' | null>>;

/** 道(根からの部品の id の列)で部品を指す記録の種類。contextTarget は作業面の結び付けの先、contextSource はその元。 */
export type OccurrenceReferenceKind = keyof typeof NESTED_RECORD_SCHEMAS;

/** 記録が指す部品 1 つ。根の部品なら `path` は長さ 1。 */
interface OccurrenceReference {
  readonly kind: OccurrenceReferenceKind;
  readonly path: JointOccurrencePath;
  /** 抑制した合致・ジョイント・固定した部品の物。 */
  readonly suppressed: boolean;
}

type OccurrenceRecords = Partial<Pick<AssemblyDocument,
  'mates' | 'assemblyDimensions' | 'joints' | 'jointOccurrenceConnections' | 'drives' | 'contextReferences' | 'components'>>;

/**
 * 組立 1 つの記録が道で指す部品の全部。部分組立の中の部品を指せる記録の種類は、ここだけに並べる(保存の版・先に解く部分組立・
 * 外側の記録に使われているか・形の表し方の切り替えが、同じ一覧を読む)。
 */
export function occurrenceReferences(records: OccurrenceRecords): readonly OccurrenceReference[] {
  const found: OccurrenceReference[] = [];
  const add = (kind: OccurrenceReferenceKind, path: JointOccurrencePath, suppressed = false): void => { found.push({ kind, path, suppressed }); };
  const addTargets = (kind: OccurrenceReferenceKind, targets: readonly (MateTarget | undefined)[], suppressed = false): void => {
    for (const target of targets) if (target !== undefined) add(kind, mateTargetOccurrencePath(target), suppressed);
  };
  for (const { a, b, oppositeA, oppositeB, suppressed } of records.mates ?? []) addTargets('mate', [a, b, oppositeA, oppositeB], suppressed);
  for (const { a, b, suppressed } of records.joints ?? []) addTargets('joint', [a, b], suppressed);
  for (const { a, b } of records.assemblyDimensions ?? []) addTargets('dimension', [a, b]);
  for (const { bodyWeld, firstPath, secondPath } of records.jointOccurrenceConnections ?? []) {
    for (const path of [firstPath, secondPath]) add(bodyWeld === undefined ? 'bolt' : 'weld', path);
  }
  for (const { componentId, path = [] } of (records.drives ?? []).flatMap(({ members }) => members)) add('drive', [componentId, ...path]);
  for (const link of records.contextReferences ?? []) {
    add('contextTarget', [link.targetComponentId, ...(link.targetPath ?? [])]);
    add('contextSource', [link.sourceComponentId, ...(link.sourcePath ?? [])]);
  }
  for (const { attachedTo, suppressed } of records.components ?? []) {
    if (attachedTo !== undefined) add('attachment', attachedTo.path, suppressed);
  }
  return found;
}

/**
 * 抑制していない合致・ジョイント・固定した部品が、中の部品を指している部分組立(根の部品の id)。相手を解く前に、中を先に解く
 * 部分組立を選ぶのに使う。部分組立の中の部品を指す物が無ければ空。
 */
export function nestedMateTargetRoots(document: AssemblyDocument): ReadonlySet<string> {
  return new Set(occurrenceReferences({ mates: document.mates, joints: document.joints, components: document.components })
    .filter(({ path, suppressed }) => path.length > 1 && !suppressed).map(({ path }) => path[0]));
}

/** 版 `schema` の要る記録が在るか。固定の記録は、道の長さによらず版 36 で足した欄。 */
function needsNestedSchema(records: OccurrenceRecords, schema: 'nestedMateTarget' | 'nestedOccurrence'): boolean {
  return occurrenceReferences(records)
    .some(({ kind, path }) => NESTED_RECORD_SCHEMAS[kind] === schema && (path.length > 1 || kind === 'attachment'));
}

/** 合致か寸法の記入が、部分組立の中の部品を指すか(保存の版 `ASSEMBLY_EXTENSION_SCHEMAS.nestedMateTarget` が要る)。 */
export function usesNestedMateTarget(document: Pick<AssemblyDocument, 'mates' | 'assemblyDimensions'>): boolean {
  return needsNestedSchema({ mates: document.mates, assemblyDimensions: document.assemblyDimensions }, 'nestedMateTarget');
}

/**
 * 合致・寸法のほかの記録(ジョイント・ベルトとチェーン・作業面の結び付け・部品の固定)が、部分組立の中の部品を指すか
 * (保存の版 `ASSEMBLY_EXTENSION_SCHEMAS.nestedOccurrence` が要る)。
 */
export function usesNestedOccurrence(
  document: Pick<AssemblyDocument, 'components' | 'joints' | 'drives' | 'contextReferences'>,
): boolean {
  return needsNestedSchema({ components: document.components, joints: document.joints, drives: document.drives,
    contextReferences: document.contextReferences }, 'nestedOccurrence');
}
