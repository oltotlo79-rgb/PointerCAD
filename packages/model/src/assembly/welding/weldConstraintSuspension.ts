import { rigidGroupMemberIds } from '../rigidGroups.js';
import type { AssemblyDocument } from '../types.js';

const CONSTRAINT_KINDS = ['mate', 'joint', 'gear', 'rackPinion', 'leadScrew', 'cam', 'crossLevelGear', 'crossLevelCam'] as const;
export type WeldConstraintKind = (typeof CONSTRAINT_KINDS)[number];

export interface WeldConstraintRef {
  readonly kind: WeldConstraintKind;
  readonly id: string;
}

export interface WeldConstraintConflict extends WeldConstraintRef {
  /** Names of the constraint itself or its driving joints. Never display the internal ID in their place. */
  readonly names: readonly string[];
}

export interface WeldConstraintSuspensionPlan {
  readonly document: AssemblyDocument;
  readonly owners: readonly [string, string];
  readonly conflicts: readonly WeldConstraintConflict[];
}

export interface WeldConstraintSuspensionChoice {
  readonly plan: WeldConstraintSuspensionPlan;
  readonly selected: readonly WeldConstraintRef[];
}

export type WeldConstraintSuspensionResult = {
  readonly ok: true;
  readonly document: AssemblyDocument;
  readonly suspended: readonly WeldConstraintRef[];
} | {
  readonly ok: false;
  readonly document: AssemblyDocument;
  readonly reason: 'missing-owner' | 'preview-changed' | 'selection-required';
};

interface Suspendable { readonly id: string; readonly suppressed: boolean }

function sharedOwnerSet(document: AssemblyDocument, owners: readonly [string, string]): ReadonlySet<string> | null {
  const first = rigidGroupMemberIds(document, owners[0]);
  const second = rigidGroupMemberIds(document, owners[1]);
  const ids = new Set([...first, ...second]);
  const actual = new Set<string>();
  for (const part of document.components) {
    if (!ids.has(part.id)) continue;
    if (part.suppressed || actual.has(part.id)) return null;
    actual.add(part.id);
  }
  if (actual.size !== ids.size) return null;
  // A weld inside one motion owner or an already rigid group adds no new relative motion restriction.
  return first.includes(owners[1]) ? new Set() : ids;
}

function driverConflicts<T extends Suspendable>(
  kind: WeldConstraintKind | ((row: T) => WeldConstraintKind), rows: readonly T[] | undefined,
  affectedJointNames: ReadonlyMap<string, string>,
  drivers: (record: T) => readonly string[], suppressed = false,
): WeldConstraintConflict[] {
  return (rows ?? []).flatMap((record) => {
    if (record.suppressed !== suppressed) return [];
    const names = drivers(record).flatMap((id) => {
      const name = affectedJointNames.get(id);
      return name === undefined ? [] : [name];
    });
    return names.length === 0 ? [] : [{ kind: typeof kind === 'string' ? kind : kind(record), id: record.id, names }];
  });
}

function relatedJointConstraints(
  document: AssemblyDocument, names: ReadonlyMap<string, string>, suppressed: boolean,
): WeldConstraintConflict[] {
  return [
    ...driverConflicts((row) => row.kind, document.mechanismCouplings, names, (row) => [row.jointAId, row.jointBId], suppressed),
    ...driverConflicts('cam', document.camCouplings, names, (row) => [row.camJointId, row.followerJointId], suppressed),
    ...driverConflicts('crossLevelGear', document.crossLevelGearCouplings, names, (row) => [row.parentJointId], suppressed),
    ...driverConflicts('crossLevelCam', document.crossLevelCamCouplings, names, (row) => [row.camJointId], suppressed),
  ];
}

/** The same owner boundary that the insertion path already protects, with separately selectable dependents. */
export function planWeldConstraintSuspension(
  document: AssemblyDocument, owners: readonly [string, string],
): WeldConstraintSuspensionPlan | null {
  const activeOwners = sharedOwnerSet(document, owners);
  if (activeOwners === null) return null;
  if (activeOwners.size === 0) return { document, owners: [...owners], conflicts: [] };
  const touches = (row: AssemblyDocument['mates'][number] | AssemblyDocument['joints'][number]): boolean =>
    !row.suppressed && (activeOwners.has(row.a.componentId) || activeOwners.has(row.b.componentId));
  const mates = document.mates.filter(touches);
  const joints = document.joints.filter(touches);
  const jointNames = new Map(joints.map((joint) => [joint.id, joint.name]));
  const conflicts: WeldConstraintConflict[] = [
    ...mates.map(({ id, name }): WeldConstraintConflict => ({ kind: 'mate', id, names: [name] })),
    ...joints.map(({ id, name }): WeldConstraintConflict => ({ kind: 'joint', id, names: [name] })),
    ...relatedJointConstraints(document, jointNames, false),
  ];
  return { document, owners: [...owners], conflicts };
}

function refKey(ref: WeldConstraintRef): string {
  return `${ref.kind}:${ref.id}`;
}

function constraintSections(document: AssemblyDocument): Readonly<Record<WeldConstraintKind, readonly Suspendable[]>> {
  const mechanics = document.mechanismCouplings ?? [];
  return {
    mate: document.mates, joint: document.joints,
    gear: mechanics.filter((row) => row.kind === 'gear'),
    rackPinion: mechanics.filter((row) => row.kind === 'rackPinion'),
    leadScrew: mechanics.filter((row) => row.kind === 'leadScrew'),
    cam: document.camCouplings ?? [], crossLevelGear: document.crossLevelGearCouplings ?? [],
    crossLevelCam: document.crossLevelCamCouplings ?? [],
  };
}

/** A generated-bead replacement must never silently remove a constraint that refers to an older bead. */
export function preservesWeldConstraints(expected: AssemblyDocument, result: AssemblyDocument): boolean {
  const before = constraintSections(expected), after = constraintSections(result);
  const orderedMechanisms = expected.mechanismCouplings ?? [];
  return orderedMechanisms.every((row, index) => row === result.mechanismCouplings?.[index])
    && CONSTRAINT_KINDS.every((kind) => before[kind].length === after[kind].length
      && before[kind].every((row, index) => row === after[kind][index]));
}

function setSuppressedRows<T extends Suspendable>(
  rows: readonly T[], kind: WeldConstraintKind | ((row: T) => WeldConstraintKind),
  chosen: ReadonlySet<string>, suppressed: boolean,
): readonly T[] {
  const selected = (row: T): boolean => chosen.has(refKey({ kind: typeof kind === 'string' ? kind : kind(row), id: row.id }));
  if (!rows.some(selected)) return rows;
  return rows.map((row) => (selected(row) ? { ...row, suppressed } : row));
}

/** Only the confirmed IDs change, preserving every saved reference and the order of every remaining row. */
function withSuppression(document: AssemblyDocument, selected: ReadonlySet<string>, suppressed: boolean): AssemblyDocument {
  const { mechanismCouplings, camCouplings, crossLevelGearCouplings, crossLevelCamCouplings } = document;
  return {
    ...document,
    mates: setSuppressedRows(document.mates, 'mate', selected, suppressed),
    joints: setSuppressedRows(document.joints, 'joint', selected, suppressed),
    ...(mechanismCouplings === undefined ? {} : {
      mechanismCouplings: setSuppressedRows(mechanismCouplings, (row) => row.kind, selected, suppressed),
    }),
    ...(camCouplings === undefined ? {} : { camCouplings: setSuppressedRows(camCouplings, 'cam', selected, suppressed) }),
    ...(crossLevelGearCouplings === undefined ? {} : {
      crossLevelGearCouplings: setSuppressedRows(crossLevelGearCouplings, 'crossLevelGear', selected, suppressed),
    }),
    ...(crossLevelCamCouplings === undefined ? {} : {
      crossLevelCamCouplings: setSuppressedRows(crossLevelCamCouplings, 'crossLevelCam', selected, suppressed),
    }),
  };
}

/** Stage suspension in the weld transaction. An unchecked, extra, stale or duplicate row never changes the document. */
export function applyWeldConstraintSuspension(
  document: AssemblyDocument, owners: readonly [string, string], choice?: WeldConstraintSuspensionChoice,
): WeldConstraintSuspensionResult {
  const current = planWeldConstraintSuspension(document, owners);
  if (current === null) return { ok: false, document, reason: 'missing-owner' };
  const planned = current.conflicts.map(refKey);
  const previous = choice?.plan;
  if (previous !== undefined && (previous.document !== document || previous.owners[0] !== owners[0]
      || previous.owners[1] !== owners[1] || previous.conflicts.length !== planned.length
      || previous.conflicts.some((row, index) => refKey(row) !== planned[index]))) {
    return { ok: false, document, reason: 'preview-changed' };
  }
  const selected = new Set(choice?.selected.map(refKey));
  if (selected.size !== (choice?.selected.length ?? 0) || selected.size !== planned.length
      || planned.some((key) => !selected.has(key))) return { ok: false, document, reason: 'selection-required' };
  if (selected.size === 0) return { ok: true, document, suspended: [] };
  const sections = constraintSections(document);
  if (current.conflicts.some(({ kind, id }) => sections[kind].filter((row) => row.id === id).length !== 1)) {
    return { ok: false, document, reason: 'preview-changed' };
  }
  const suspended = current.conflicts.map(({ kind, id }) => ({ kind, id }));
  return { ok: true, document: withSuppression(document, selected, true), suspended };
}

/** Open/reopen shows the actual saved rows, including their original names and IDs. */
export function suspendedWeldConstraints(
  document: AssemblyDocument, selected: WeldConstraintRef,
): readonly WeldConstraintConflict[] {
  if (selected.kind !== 'mate' && selected.kind !== 'joint') return [];
  const source = selected.kind === 'mate' ? document.mates : document.joints;
  const matches = source.filter(({ id }) => id === selected.id);
  const row = matches[0];
  if (matches.length !== 1 || row === undefined) return [];
  return [
    ...(row.suppressed ? [{ ...selected, names: [row.name] }] : []),
    ...(selected.kind === 'joint' ? relatedJointConstraints(document, new Map([[row.id, row.name]]), true) : []),
  ];
}

export type WeldConstraintResumeResult =
  | { readonly ok: true; readonly document: AssemblyDocument }
  | { readonly ok: false; readonly reason: 'unavailable' | 'rigid-group' };

/** Re-enable just the chosen saved row. The normal mechanism validators still admit any coupling change. */
export function resumeWeldConstraint(document: AssemblyDocument, ref: WeldConstraintRef): WeldConstraintResumeResult {
  const sections = constraintSections(document);
  const matches = sections[ref.kind].filter(({ id }) => id === ref.id);
  if (matches.length !== 1 || matches[0]?.suppressed !== true) return { ok: false, reason: 'unavailable' };
  const joint = ref.kind === 'joint' ? document.joints.find(({ id }) => id === ref.id) : undefined;
  const primary = ref.kind === 'mate' ? document.mates.find(({ id }) => id === ref.id) : joint;
  if (primary !== undefined) {
    if (joint?.fixedDatumId === undefined) {
      const active = sharedOwnerSet(document, [primary.a.componentId, primary.b.componentId]);
      if (active === null) return { ok: false, reason: 'unavailable' };
      if (active.size === 0) return { ok: false, reason: 'rigid-group' };
    } else {
      const active = sharedOwnerSet(document, [joint.a.componentId, joint.a.componentId]);
      const datums = document.jointDatums?.filter(({ id }) => id === joint.fixedDatumId);
      if (active === null || datums?.length !== 1) return { ok: false, reason: 'unavailable' };
    }
  }
  return { ok: true, document: withSuppression(document, new Set([refKey(ref)]), false) };
}
