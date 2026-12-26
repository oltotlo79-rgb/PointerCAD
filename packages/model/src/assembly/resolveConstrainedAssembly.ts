import { RigidWorkSequence } from './constraints/cooperativeRigid.js';
import { drainRigidSteps, UNLIMITED_RIGID_WORK, type RigidWorkBudget, type RigidWorkPoint } from './constraints/solveRigid.js';
import { createSubShapeReferenceResolver, type SolidBody } from '../kernelBridge.js';
import { fixedDatumJointFrames, jointFramePairFromTargets, type JointFramePair } from './joints/jointFrames.js';
import { mateTargetFailureText, resolveMatePair, resolveMateTarget, type MateTargetOutcome, type ResolveMateTargetOptions } from './constraints/mateTargets.js';
import type { MateResidualTargetPair } from './constraints/mateResiduals.js';
import { diagnoseMatesSteps, solveMatesSteps } from './constraints/solveMates.js';
import { placeAttachedComponents } from './attachedComponents.js';
import { nestedMateTargetRoots } from './nestedMateTargets.js';
import { resolveAssembly, type ResolveAssemblyOptions, type ResolvedAssembly, type ResolvedSubAssembly } from './resolveAssembly.js';
import type { AssemblyDocument, MateTarget } from './types.js';
import type { FailureText } from '../failureText.js';

/** 解いた結果。断る時の messages は、組立の誤りと合致の断りの文の鍵と値(FailureText)。 */
export type ConstrainedAssemblyResult = { readonly ok: true; readonly resolved: ResolvedAssembly }
  | { readonly ok: false; readonly reason: 'source' | 'constraints'; readonly messages: readonly (string | FailureText)[]; readonly internalFailure?: FailureText };

/** 元文書を変更せず、各階層の合致を解いてから子の配置を親へ合成する。 */
export function resolveConstrainedAssembly(document: AssemblyDocument,
  bodies: ReadonlyMap<string, readonly SolidBody[]>, options: ResolveAssemblyOptions): ConstrainedAssemblyResult;
/** A supplied work budget selects cooperative steps through the existing public entry point. */
export function resolveConstrainedAssembly(document: AssemblyDocument,
  bodies: ReadonlyMap<string, readonly SolidBody[]>, options: ResolveAssemblyOptions,
  budget: RigidWorkBudget): Generator<RigidWorkPoint, ConstrainedAssemblyResult, void>;
export function resolveConstrainedAssembly(document: AssemblyDocument,
  bodies: ReadonlyMap<string, readonly SolidBody[]>, options: ResolveAssemblyOptions,
  budget?: RigidWorkBudget): ConstrainedAssemblyResult | Generator<RigidWorkPoint, ConstrainedAssemblyResult, void> {
  const steps = resolveConstrainedAssemblySteps(document, bodies, options, budget ?? UNLIMITED_RIGID_WORK);
  return budget === undefined ? drainRigidSteps(steps) : steps;
}

/**
 * Face/edge lookup of mate/joint targets on the recomputed part bodies: the body of the part key with the saved
 * feature id, matched by the shared sub-shape resolver (one reference cache per call). Only a unique match gives
 * geometry; a missing body or a reference that no longer matches gives null. Shared by the resolver below and the
 * ui subassembly occurrence drives (`assemblyOccurrenceDriveSlice.ts`).
 */
export function createBodyMateTargetOptions(bodies: ReadonlyMap<string, readonly SolidBody[]>): ResolveMateTargetOptions {
  const resolveReference = createSubShapeReferenceResolver();
  return {
    subShape: (key, ref) => {
      const body = bodies.get(key)?.find((item) => item.featureId === ref.bodyFeatureId);
      const resolution = body === undefined ? null : resolveReference(body, ref);
      return resolution?.status === 'matched' ? resolution.match.geometry : null;
    },
  };
}

/**
 * Mate/joint target resolution against the recomputed part bodies, with one sub-shape reference cache per call.
 * Shared by the constrained solve below and the ui assembly recompute (`attachAssembly.ts`). `resolved` is read
 * when the resolver is created; both callers resolve every target before they replace their placements.
 */
export function createBodyMateTargetResolver(resolved: ResolvedAssembly,
  bodies: ReadonlyMap<string, readonly SolidBody[]>): (target: MateTarget) => MateTargetOutcome {
  const options = createBodyMateTargetOptions(bodies);
  return (target: MateTarget) => resolveMateTarget(target, resolved, options);
}

interface SubAssemblySolveInput {
  readonly resolved: ResolvedAssembly;
  readonly bodies: ReadonlyMap<string, readonly SolidBody[]>;
  readonly options: ResolveAssemblyOptions;
  readonly budget: RigidWorkBudget;
  /** 中を解く部分組立(根の部品の id)。省くと全部。 */
  readonly only?: ReadonlySet<string>;
}

type SubAssemblySolveResult = { readonly ok: true; readonly subAssemblies: ReadonlyMap<string, ResolvedSubAssembly> }
  | Extract<ConstrainedAssemblyResult, { readonly ok: false }>;

/** 部分組立の中の合致・ジョイントを、`resolved` の今の親の配置で解く。1 つでも解けなければ、その理由を返す。 */
function* solveSubAssembliesSteps(input: SubAssemblySolveInput,
  work: RigidWorkSequence): Generator<RigidWorkPoint, SubAssemblySolveResult, void> {
  const { resolved, bodies, options, budget, only } = input;
  const subAssemblies = new Map<string, ResolvedSubAssembly>();
  for (const [id, nested] of resolved.subAssemblies ?? []) {
    if (only !== undefined && !only.has(id)) {
      subAssemblies.set(id, nested);
      continue;
    }
    const parent = resolved.placements.get(id);
    if (parent === undefined) return { ok: false, reason: 'source', messages: [] };
    const next = yield* work.forward(resolveConstrainedAssemblySteps(nested.assembly, bodies, { ...options, parent,
      depth: (options.depth ?? 0) + 1, ancestors: [...(options.ancestors ?? []), nested.assemblyRef] }, budget));
    if (!next.ok) return next;
    subAssemblies.set(id, { ...nested, placement: parent, resolved: next.resolved });
  }
  return { ok: true, subAssemblies };
}

function* resolveConstrainedAssemblySteps(document: AssemblyDocument,
  bodies: ReadonlyMap<string, readonly SolidBody[]>, options: ResolveAssemblyOptions,
  budget: RigidWorkBudget): Generator<RigidWorkPoint, ConstrainedAssemblyResult, void> {
  const work = new RigidWorkSequence(budget);
  yield* work.boundary();
  let resolved = resolveAssembly(document, options);
  if (resolved.errors.length > 0) return { ok: false, reason: 'source', messages: resolved.errors.map((error) => error.text) };
  // 部分組立の中の部品を指す合致・ジョイントは、中を解いた後の位置で相手を読む。その部分組立だけを 1 回先に解き、親を解いた後に、
  // いつもの通り新しい親の配置で解き直す(くり返さない)。中の部品を指す合致・ジョイントが無い組立は、ここを通らない。
  const nestedRoots = nestedMateTargetRoots(document);
  if (nestedRoots.size > 0) {
    const inner = yield* solveSubAssembliesSteps({ resolved, bodies, options, budget, only: nestedRoots }, work);
    if (!inner.ok) return inner;
    resolved = placeAttachedComponents(document, { ...resolved, subAssemblies: inner.subAssemblies });
  }
  const targets = new Map<string, MateResidualTargetPair>();
  const jointFrames = new Map<string, JointFramePair>();
  const resolveTarget = createBodyMateTargetResolver(resolved, bodies);
  const messages: FailureText[] = [];
  for (const mate of document.mates.filter((item) => !item.suppressed)) {
    const { a, b } = resolveMatePair(mate, resolveTarget);
    if (!a.ok) messages.push(mateTargetFailureText(a.code));
    if (!b.ok) messages.push(mateTargetFailureText(b.code));
    if (a.ok && b.ok) targets.set(mate.id, { a: a.target, b: b.target });
    yield* work.checkpoint();
  }
  for (const joint of document.joints.filter((item) => !item.suppressed)) {
    if (joint.fixedDatumId !== undefined) {
      const frame = fixedDatumJointFrames(document, joint);
      if (frame !== null) jointFrames.set(joint.id, frame);
      yield* work.checkpoint();
      continue;
    }
    const a = resolveTarget(joint.a), b = resolveTarget(joint.b);
    if (!a.ok) messages.push(mateTargetFailureText(a.code));
    if (!b.ok) messages.push(mateTargetFailureText(b.code));
    if (a.ok && b.ok) {
      const pair = jointFramePairFromTargets(joint, { a: a.target, b: b.target }, resolved.placements);
      if (pair !== null) jointFrames.set(joint.id, pair);
    }
    yield* work.checkpoint();
  }
  if (messages.length > 0) return { ok: false, reason: 'constraints', messages };
  if (document.mates.some((item) => !item.suppressed) || document.joints.some((item) => !item.suppressed)) {
    const outcome = yield* work.forward(solveMatesSteps(document, targets, resolved.placements, { jointFrames }, budget));
    if (outcome.internalFailure !== undefined) {
      return { ok: false, reason: 'constraints', messages: [outcome.internalFailure], internalFailure: outcome.internalFailure };
    }
    const diagnosis = yield* work.forward(diagnoseMatesSteps(document, outcome, budget));
    if (!diagnosis.converged || !diagnosis.complete) return { ok: false, reason: 'constraints', messages: [] };
    resolved = { ...resolved, placements: outcome.placements };
  }
  const children = yield* solveSubAssembliesSteps({ resolved, bodies, options, budget }, work);
  if (!children.ok) return children;
  yield* work.boundary();
  return { ok: true, resolved: placeAttachedComponents(document,
    { ...resolved, subAssemblies: children.subAssemblies, solvedJointFrames: jointFrames }) };
}
