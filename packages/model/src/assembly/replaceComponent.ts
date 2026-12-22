/** 部品の差し替えを予告してから一度に適用する純関数(FR-614)。 */
import { resolveReplacementSubShapeReference, resolveSubShapeReference, type SolidBody, type SubShapeReferenceResolution } from '../kernelBridge.js';
import { fingerprintKeyText, type SubShapeRef } from '../geometry/subShapeRef.js';
import { canonicalDrawingSourceText } from '../drawing/sourceLibrary.js';
import { replaceComponent as replaceComponentRecord } from './assemblyEdit.js';
import { nextComponentNameFor, type ReplacementPartNames } from './componentNames.js';
import type { JointOccurrencePath } from './jointOccurrence.js';
import { mateTargetOccurrencePath } from './nestedMateTargets.js';
import type {
  AssemblyDimension, AssemblyDocument, ComponentSource, Joint, Mate, MateTarget,
} from './types.js';

/** 新しい部品を再計算した結果。形の作成は呼び出し側が先に済ませる。 */
export interface ReplacementResolvedData {
  readonly bodies: readonly SolidBody[];
  readonly exactDimensionReferences?: true;
}

/** 予告と確定の間で持つ、不変な差し替え計画。 */
export interface ReplacementPlan {
  readonly before: AssemblyDocument;
  readonly after: AssemblyDocument;
  readonly componentId: string;
  readonly nextSource: ComponentSource;
  readonly matchedCount: number;
  readonly unmatchedCount: number;
  readonly affectedCount: number;
  /** 選び直せず、古い指紋を残した合致・ジョイント。 */
  readonly unresolvedIds: readonly string[];
  /** 表し方の切り替えで選び直せなかった組立寸法。拘束の件数に含めない。 */
  readonly unresolvedDimensionIds?: readonly string[];
}

interface RematchedTarget {
  readonly target: MateTarget;
  readonly affected: boolean;
  readonly matched: boolean;
}

type ResolveReplacementReference = (reference: SubShapeRef) => SubShapeReferenceResolution;

/** A representation change may retain an annotation only on its unchanged shape or proven origin. */
export function resolveUnchangedAssemblyDimensionReference(bodies: readonly SolidBody[],
  reference: SubShapeRef): SubShapeReferenceResolution {
  const matches = bodies.filter(({ featureId }) => featureId === reference.bodyFeatureId);
  const missing = { status: 'missing', originalReference: reference, candidates: [] } as const;
  if (matches.length !== 1 || !matches[0].isValid) return missing;
  const result = resolveSubShapeReference(matches[0], reference);
  if (result.status !== 'matched' || reference.origin !== undefined) return result;
  const expected = canonicalDrawingSourceText(reference.fingerprint);
  const exact = (candidate: SubShapeRef): boolean => canonicalDrawingSourceText(candidate.fingerprint) === expected;
  return exact(result.match.reference) && result.candidates.filter(({ reference: candidate }) => exact(candidate)).length === 1
    ? result : missing;
}

function dimensionReferenceResolver(resolved: ReplacementResolvedData, normal: ResolveReplacementReference): ResolveReplacementReference {
  return resolved.exactDimensionReferences !== true ? normal
    : (reference) => resolveUnchangedAssemblyDimensionReference(resolved.bodies, reference);
}

function rematchTarget(
  target: MateTarget,
  replaced: JointOccurrencePath,
  resolveReference: ResolveReplacementReference,
): RematchedTarget {
  const path = mateTargetOccurrencePath(target);
  if (path.length < replaced.length || !replaced.every((id, index) => id === path[index])) {
    return { target, affected: false, matched: true };
  }
  if (target.kind === 'origin') {
    return { target, affected: true, matched: true };
  }
  // 差し替えた部分組立の中の部品を指していた相手は、新しい形の上では選び直せない。古い相手のまま残して知らせる。
  if (path.length > replaced.length) {
    return { target, affected: true, matched: false };
  }
  const resolution = resolveReference(target.ref);
  return resolution.status !== 'matched'
    ? { target, affected: true, matched: false }
    : { target: { ...target, ref: resolution.match.reference }, affected: true, matched: true };
}

function rematchMate(
  item: Mate,
  replaced: JointOccurrencePath,
  resolveReference: ResolveReplacementReference,
): { readonly item: Mate; readonly affected: boolean; readonly matched: boolean } {
  const a = rematchTarget(item.a, replaced, resolveReference);
  const b = rematchTarget(item.b, replaced, resolveReference);
  const oppositeA = item.oppositeA === undefined ? undefined : rematchTarget(item.oppositeA, replaced, resolveReference);
  const oppositeB = item.oppositeB === undefined ? undefined : rematchTarget(item.oppositeB, replaced, resolveReference);
  return {
    item: a.target === item.a && b.target === item.b && oppositeA?.target === item.oppositeA && oppositeB?.target === item.oppositeB ? item : { ...item, a: a.target, b: b.target,
      ...(oppositeA === undefined ? {} : { oppositeA: oppositeA.target }),
      ...(oppositeB === undefined ? {} : { oppositeB: oppositeB.target }) },
    affected: a.affected || b.affected || oppositeA?.affected === true || oppositeB?.affected === true,
    matched: a.matched && b.matched && oppositeA?.matched !== false && oppositeB?.matched !== false,
  };
}

function rematchJoint(
  item: Joint,
  replaced: JointOccurrencePath,
  resolveReference: ResolveReplacementReference,
): { readonly item: Joint; readonly affected: boolean; readonly matched: boolean } {
  const a = rematchTarget(item.a, replaced, resolveReference);
  const b = rematchTarget(item.b, replaced, resolveReference);
  return {
    item: a.target === item.a && b.target === item.b ? item : { ...item, a: a.target, b: b.target },
    affected: a.affected || b.affected,
    matched: a.matched && b.matched,
  };
}

function rematchDimension(item: AssemblyDimension, replaced: JointOccurrencePath, resolveReference: ResolveReplacementReference) {
  const a = rematchTarget(item.a, replaced, resolveReference);
  if (item.kind === 'radius') return { item: a.target === item.a ? item : { ...item, a: a.target }, matched: a.matched };
  const b = rematchTarget(item.b, replaced, resolveReference);
  return { item: a.target === item.a && b.target === item.b ? item : { ...item, a: a.target, b: b.target },
    matched: a.matched && b.matched };
}

/** 差し替えた部品を指す合致・ジョイント・寸法を選び直した結果。 */
interface OccurrenceRematch {
  readonly document: AssemblyDocument;
  readonly matchedCount: number;
  readonly unmatchedCount: number;
  /** 選び直せず、古い指紋を残した合致・ジョイント。 */
  readonly unresolvedIds: readonly string[];
  /** 選び直せず、古い指紋を残した寸法の記入。合致・ジョイントの件数に含めない。 */
  readonly unresolvedDimensionIds: readonly string[];
}

/**
 * 根から `replaced` の道に在る部品を差し替えた時の、`assembly`(根の組立)の合致・ジョイント・寸法の選び直し。部品の行は
 * 変えない。部分組立の中の部品の差し替えでは、下の組立へ書いた後の根の文書に当てる。選び直せなかった参照は消さず、
 * 古い指紋のまま残す。
 */
export function rematchReplacedOccurrence(
  assembly: AssemblyDocument,
  replaced: JointOccurrencePath,
  resolved: ReplacementResolvedData,
): OccurrenceRematch {
  const references = new Map<string, SubShapeReferenceResolution>();
  const resolveReference: ResolveReplacementReference = (reference) => {
    const key = fingerprintKeyText(reference), cached = references.get(key);
    if (cached !== undefined) return { ...cached, originalReference: reference };
    const resolution = resolveReplacementSubShapeReference(resolved.bodies, reference);
    references.set(key, resolution);
    return resolution;
  };

  let matchedCount = 0;
  let unmatchedCount = 0;
  const unresolvedIds: string[] = [];
  const count = (id: string, affected: boolean, matched: boolean): void => {
    if (!affected) return;
    if (matched) matchedCount += 1;
    else {
      unmatchedCount += 1;
      unresolvedIds.push(id);
    }
  };
  const mates = assembly.mates.map((mate) => {
    const result = rematchMate(mate, replaced, resolveReference);
    count(mate.id, result.affected, result.matched);
    return result.item;
  });
  const joints = assembly.joints.map((joint) => {
    const result = rematchJoint(joint, replaced, resolveReference);
    count(joint.id, result.affected, result.matched);
    return result.item;
  });
  // 寸法は注記として照合する。拘束参照の確認件数には足さない。
  const unresolvedDimensionIds: string[] = [];
  const resolveDimension = dimensionReferenceResolver(resolved, resolveReference);
  const assemblyDimensions = assembly.assemblyDimensions?.map((dimension) => {
    const outcome = rematchDimension(dimension, replaced, resolveDimension);
    if (!outcome.matched) unresolvedDimensionIds.push(dimension.id);
    return outcome.item;
  });
  return {
    document: { ...assembly, mates, joints, ...(assemblyDimensions === undefined ? {} : { assemblyDimensions }) },
    matchedCount, unmatchedCount, unresolvedIds, unresolvedDimensionIds,
  };
}

/**
 * 差し替え後の文書と、指紋を選び直せた本数を作る。元の文書は一切書き換えない。
 * 部品が無ければ `null`。選び直せなかった参照は消さず、古い指紋のまま残す。
 */
export function planReplacement(
  assembly: AssemblyDocument,
  componentId: string,
  nextPart: ComponentSource,
  resolved: ReplacementResolvedData,
  names?: ReplacementPartNames,
): ReplacementPlan | null {
  const component = assembly.components.find((candidate) => candidate.id === componentId);
  if (component === undefined) return null;

  const { document: rematched, matchedCount, unmatchedCount, unresolvedIds, unresolvedDimensionIds } =
    rematchReplacedOccurrence(assembly, [componentId], resolved);
  const { mates, joints, assemblyDimensions } = rematched;
  const name = names === undefined ? component.name
    : nextComponentNameFor(component.name, names, assembly.components.map((item) => item.name));
  const replaced = replaceComponentRecord(assembly, componentId, { ...component, source: nextPart, name });
  const after = { ...replaced, mates, joints, ...(assemblyDimensions === undefined ? {} : { assemblyDimensions }) };
  return {
    before: assembly,
    after,
    componentId,
    nextSource: nextPart,
    matchedCount,
    unmatchedCount,
    affectedCount: matchedCount + unmatchedCount,
    unresolvedIds,
    ...(resolved.exactDimensionReferences !== true || unresolvedDimensionIds.length === 0 ? {} : { unresolvedDimensionIds }),
  };
}

/** 予告済みの差し替えを Undo 1 段へ渡せる 1 文書として確定する。 */
export function applyReplacement(plan: ReplacementPlan): AssemblyDocument {
  return plan.after;
}
