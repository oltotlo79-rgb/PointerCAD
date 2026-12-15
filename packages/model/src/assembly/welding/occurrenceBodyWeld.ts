import { resolveSubShapeReference } from '../../kernelBridge/referenceResolution.js';
import type { SubShapeRef } from '../../geometry/subShapeRef.js';
import type { SolidBody } from '../../kernelBridge/solidContracts.js';
import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { createAssemblyDocument, nextComponentId } from '../createAssemblyDocument.js';
import { rigidPlacementOf, validPlacement } from '../fastening/frames.js';
import { resolveJointOccurrence, type JointOccurrencePath, type ResolvedJointOccurrence } from '../jointOccurrence.js';
import { storedWeldPose, type CommitJointOccurrenceResult, type JointOccurrenceCommandContext, type JointOccurrencePair } from '../jointOccurrenceSelection.js';
import { canonicalTextOf, type PartLibrary } from '../partLibrary.js';
import { composePlacement } from '../placementMath.js';
import { MAX_SUB_ASSEMBLY_DEPTH, type ResolvedAssembly } from '../resolveAssembly.js';
import { joinRigidGroup, relativePlacement } from '../rigidGroups.js';
import {
  ASSEMBLY_BODY_WELD_SCHEMA, bodyWeldTargetsAreDistinct, type AssemblyComponent,
  type AssemblyDocument, type JointOccurrenceConnection, type OccurrenceBodyWeld,
} from '../types.js';
import { bodyWeldOccurrenceScope } from './isolatedWeldScope.js';
import { removeWeldBeadsForReplacement } from './weldReplacementRemoval.js';

export function sameWeldOccurrence(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, index) => id === second[index]);
}

function eligibleBody(occurrence: ResolvedJointOccurrence, bodies: readonly SolidBody[], featureId: string) {
  const matches = bodies.filter(body => body.featureId === featureId);
  const body = matches[0];
  const steps = occurrence.resolvedPart.steps.filter(step => step.featureId === featureId && step.visible
    && occurrence.resolvedPart.liveBodyIds.includes(step.featureId));
  const step = steps[0];
  if (matches.length !== 1 || body === undefined || !body.isValid
    || (body.bodyKind !== undefined && body.bodyKind !== 'solid')
    || steps.length !== 1 || step === undefined || step.key.trim() === '') return null;
  return { body, stepKey: step.key };
}

function exactBody(occurrence: ResolvedJointOccurrence, bodies: readonly SolidBody[], ref: SubShapeRef) {
  const eligible = eligibleBody(occurrence, bodies, ref.bodyFeatureId);
  if (eligible === null) return null;
  const { body } = eligible;
  const match = resolveSubShapeReference(body, ref);
  return match.status === 'matched' && match.match.reference.bodyFeatureId === body.featureId
    ? { ...eligible, match: match.match } : null;
}

/** Readiness only. The normal preview still checks picked faces, exact contact and affected constraints. */
export function hasReachableWeldTargets(context: JointOccurrenceCommandContext): boolean {
  const count = (document: AssemblyDocument, resolved: ResolvedAssembly,
    prefix: readonly string[], ancestors: ReadonlySet<string>): number => {
    if (resolved.errors.length > 0) return 0;
    let available = 0;
    for (const component of document.components) {
      if (!component.visible || component.suppressed) continue;
      const path = [...prefix, component.id];
      const source = component.source;
      if (source.kind === 'subAssembly') {
        const branch = resolved.subAssemblies?.get(component.id);
        if (path.length <= MAX_SUB_ASSEMBLY_DEPTH && !ancestors.has(source.assemblyRef)
          && branch?.assemblyRef === source.assemblyRef && context.inputs.subAssemblies.get(source.assemblyRef) === branch.assembly
          && context.inputs.library.assemblies?.get(source.assemblyRef) === branch.assembly) {
          available += count(branch.assembly, branch.resolved, path, new Set([...ancestors, source.assemblyRef]));
        }
      } else if (source.kind !== 'standardPart' || source.catalog !== 'filletWeld') {
        const selected = resolveJointOccurrence(context.inputs, path, context.view);
        if (!selected.ok) continue;
        const occurrence = selected.occurrence, bodies = context.bodiesOf(occurrence);
        if (bodies === null) continue;
        const keys = new Set<string>();
        for (const body of bodies) {
          if (body.faces.length === 0) continue;
          const eligible = eligibleBody(occurrence, bodies, body.featureId);
          if (eligible !== null) keys.add(eligible.stepKey);
          if (keys.size === 2 || (available === 1 && keys.size === 1)) break;
        }
        available += source.kind === 'part' ? keys.size : Math.min(keys.size, 1);
      }
      if (available >= 2) return 2;
    }
    return available;
  };
  return count(context.inputs.document, context.view.resolved, [], new Set()) >= 2;
}

function bodyOccurrence(occurrence: ResolvedJointOccurrence, body: SolidBody): ResolvedJointOccurrence {
  return { ...occurrence, occurrenceKey: JSON.stringify(['body-weld', occurrence.leafComponent.id, body.featureId]) };
}

function geometryComponent(occurrence: ResolvedJointOccurrence): AssemblyComponent {
  return { ...occurrence.leafComponent, id: occurrence.occurrenceKey, placement: storedWeldPose(occurrence.worldPlacement),
    fixed: true, visible: true, suppressed: false, rigidGroupId: undefined };
}

export function prepareOccurrenceBodyWeld(context: JointOccurrenceCommandContext, path: JointOccurrencePath,
  weld: OccurrenceBodyWeld) {
  if (!bodyWeldTargetsAreDistinct(weld)) return null;
  const resolved = resolveJointOccurrence(context.inputs, path, context.view);
  if (!resolved.ok || resolved.occurrence.leafComponent.source.kind !== 'part') return null;
  const occurrence = resolved.occurrence, bodies = context.bodiesOf(occurrence);
  if (bodies === null) return null;
  const first = exactBody(occurrence, bodies, weld.firstFace);
  const edge = exactBody(occurrence, bodies, weld.edge);
  const second = exactBody(occurrence, bodies, weld.secondFace);
  if (first === null || edge === null || second === null || first.body === second.body
    || first.stepKey === second.stepKey || (edge.body !== first.body && edge.body !== second.body)) return null;
  const firstTarget = bodyOccurrence(occurrence, first.body), secondTarget = bodyOccurrence(occurrence, second.body);
  const geometryDocument = { ...createAssemblyDocument('body weld geometry evaluation'),
    components: [geometryComponent(firstTarget), geometryComponent(secondTarget)] };
  const revisions = new Map(context.inputs.library.partFiles.map(file => [file.ref, `${file.contentHash}:${file.attachmentsDigest}`]));
  const pair: JointOccurrencePair = { first: firstTarget, second: secondTarget, geometryDocument, revisions,
    ownerPlacements: new Map() };
  const selection: OccurrenceBodyWeld = { shape: weld.shape, firstFace: first.match.reference,
    edge: edge.match.reference, secondFace: second.match.reference };
  if (!bodyWeldTargetsAreDistinct(selection)) return null;
  const stamp = canonicalTextOf([occurrence.path, occurrence.sourceKey, occurrence.worldPlacement, selection,
    first.stepKey, edge.stepKey, second.stepKey, first.match.geometry, edge.match.geometry, second.match.geometry]);
  return { pair, occurrence, first, edge, second, selection, stamp,
    bodiesOf: (component: AssemblyComponent) => component.id === firstTarget.occurrenceKey ? [first.body]
      : component.id === secondTarget.occurrenceKey ? [second.body] : null };
}

export type BodyWeldCommitResult = Extract<CommitJointOccurrenceResult, { readonly ok: false }>
  | (Extract<CommitJointOccurrenceResult, { readonly ok: true }> & { readonly library?: PartLibrary });

type Bead = Pick<AssemblyComponent, 'source' | 'placement' | 'materialId'>;
type PreparedBodyWeld = NonNullable<ReturnType<typeof prepareOccurrenceBodyWeld>>;

function beadPlacementAtOwner(occurrence: ResolvedJointOccurrence, placement: AssemblyComponent['placement']) {
  const raw = occurrence.leafComponent.placement;
  if (!validPlacement(raw) || !validPlacement(placement)) return null;
  const saved = rigidPlacementOf(raw);
  const local = storedWeldPose(composePlacement(saved, relativePlacement(occurrence.worldPlacement, rigidPlacementOf(placement))));
  return validPlacement(local) ? local : null;
}

function editPrevious(document: AssemblyDocument, hostId: string, replace: JointOccurrenceConnection | null) {
  if (replace === null) return { document, reserved: document };
  const host = document.components.find(component => component.id === hostId);
  if (!document.jointOccurrenceConnections?.includes(replace) || replace.bodyWeld === undefined
    || !sameWeldOccurrence(replace.firstPath, [hostId]) || !sameWeldOccurrence(replace.secondPath, [hostId])
    || host?.rigidGroupId === undefined || host.rigidGroupId === '' || !replace.componentIds.length
    || replace.componentIds.some(id => !document.components.some(component => component.id === id && !component.suppressed
      && component.rigidGroupId === host.rigidGroupId && component.source.kind === 'standardPart'
      && component.source.catalog === 'filletWeld'))) return null;
  const edited = removeWeldBeadsForReplacement(document, replace.componentIds, replace);
  return edited === null ? null : { document: edited, reserved: document };
}

export function installOccurrenceBodyWeld(context: JointOccurrenceCommandContext, prepared: PreparedBodyWeld,
  beads: readonly Bead[], replace: JointOccurrenceConnection | null = null): BodyWeldCommitResult {
  const root = context.inputs.document;
  const refuse = (): BodyWeldCommitResult => ({ ok: false, document: root, reason: 'invalid-generated-components' });
  const current = prepareOccurrenceBodyWeld(context, prepared.occurrence.path, prepared.selection);
  if (current === null || current.stamp !== prepared.stamp || beads.length === 0) return refuse();
  const scope = current.occurrence.path.length === 1 ? null : bodyWeldOccurrenceScope(context, current.occurrence.path);
  if (current.occurrence.path.length > 1 && scope === null) return refuse();
  const local = scope?.context ?? context;
  const host = current.occurrence.leafComponent;
  const localPath: JointOccurrencePath = [host.id];
  const localResult = resolveJointOccurrence(local.inputs, localPath, local.view);
  if (!localResult.ok || localResult.occurrence.leafComponent !== host) return refuse();
  const prior = editPrevious(local.inputs.document, host.id, replace);
  if (prior === null) return refuse();
  let next = prior.document, reserved = prior.reserved;
  const componentIds: string[] = [];
  for (const bead of beads) {
    if (bead.source.kind !== 'standardPart' || bead.source.catalog !== 'filletWeld') return refuse();
    const inOwner = scope === null ? bead.placement
      : storedWeldPose(relativePlacement(scope.worldAnchor, rigidPlacementOf(bead.placement)));
    const placement = beadPlacementAtOwner(localResult.occurrence, inOwner);
    if (placement === null) return refuse();
    const component = { ...createComponentFor(next, bead.source, { placement }), id: nextComponentId(reserved),
      materialId: bead.materialId };
    next = addComponent(next, component);
    reserved = { ...reserved, components: [...reserved.components, component] };
    componentIds.push(component.id);
  }
  const grouped = joinRigidGroup(next, [host.id, ...componentIds]);
  const connection: JointOccurrenceConnection = { kind: 'weld', firstPath: localPath, secondPath: localPath,
    componentIds, bodyWeld: current.selection };
  const document = { ...grouped, schemaVersion: ASSEMBLY_BODY_WELD_SCHEMA,
    jointOccurrenceConnections: [...(grouped.jointOccurrenceConnections ?? []), connection] };
  if (scope === null) return { ok: true, document, componentIds, connection };
  const updated = scope.commit(document);
  return updated === null ? refuse() : { ok: true, ...updated, componentIds, connection };
}
