import { evaluateExpression, type ExpressionError, type ExpressionValue } from '@pointercad/expression';
import {
  assemblyExpressionContext,
  dotVec3,
  findComponent,
  mateTargetOccurrencePath,
  resolveMateTarget,
  resolveSubShapeReference,
  sameMateTargetOccurrence,
  nextMateId,
  ORIENTED_MATE_SCHEMA_VERSION, ORIENTED_PLANE_MATE_SCHEMA_VERSION,
  nextJointId,
  type AssemblyDocument,
  type Mate,
  type Joint,
  type JointKind,
  ASSEMBLY_FEATURE_SCHEMA, type MateKind,
  type MateTarget,
  type MateTargetKind,
  type SolidBody,
  type SubShapeRef,
} from '@pointercad/model';
import { t, type MessageKey } from '../i18n/t.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { parseSubShapeId, subShapeElementId } from '../solid/subShapeSelection.js';

export interface AssemblyMateDraft {
  readonly documentId: string;
  readonly kind: MateKind;
  readonly targets: readonly MateTarget[];
  readonly targetKinds: readonly MateTargetKind[];
  readonly source: string;
  readonly flipped: boolean;
  readonly alignmentSign?: Mate['alignmentSign'];
  readonly editingMateId: string | null;
  readonly mode?: 'selection' | 'command';
  readonly alignmentChosen?: boolean;
  readonly issue?: string | null;
  /** 指定時は同じ2対象の収集UIをジョイント作成に使う。 */
  readonly jointKind?: JointKind;
  /** 空欄は下限なし。入力した式は再編集できるよう原文を保存する。 */
  readonly minSource: string;
  /** 空欄は上限なし。入力した式は再編集できるよう原文を保存する。 */
  readonly maxSource: string;
}

export type MateCommandOutcome =
  | { readonly ok: true; readonly document: AssemblyDocument; readonly mate: Mate }
  | { readonly ok: false; readonly reason: 'targets' | 'sameComponent' | 'kind' | 'value' | 'stale'; readonly error?: ExpressionError; readonly message?: string };

export type JointCommandOutcome =
  | { readonly ok: true; readonly document: AssemblyDocument; readonly joint: Joint }
  | { readonly ok: false; readonly reason: 'targets' | 'sameComponent' | 'kind' | 'range' | 'stale'; readonly error?: ExpressionError; readonly message?: string };

export function createMateDraft(documentId: string, kind: MateKind): AssemblyMateDraft {
  return { documentId, kind, targets: [], targetKinds: [], source: defaultMateSource(kind), flipped: false,
    editingMateId: null, mode: 'command', minSource: '', maxSource: '' };
}

export function editMateDraft(documentId: string, mate: Mate): AssemblyMateDraft {
  return {
    documentId,
    kind: mate.kind,
    targets: [mate.a, mate.b, ...(mate.oppositeB === undefined ? [] : [mate.oppositeB]), ...(mate.oppositeA === undefined ? [] : [mate.oppositeA])],
    targetKinds: [],
    source: mate.value?.source ?? '',
    flipped: mate.flipped,
    ...(mate.alignmentSign === undefined ? {} : { alignmentSign: mate.alignmentSign }),
    editingMateId: mate.id,
    mode: 'command',
    alignmentChosen: true,
    minSource: mate.limits?.min?.source ?? '',
    maxSource: mate.limits?.max?.source ?? '',
  };
}

interface CenterPickStep {
  readonly pointAllowed?: true;
  readonly component: 'any' | 'differentFromFirst' | 'first' | 'second';
  readonly guide: MessageKey;
}

const CENTER_PICK_STEPS: Readonly<Partial<Record<MateKind, readonly CenterPickStep[]>>> = {
  symmetric: [
    { pointAllowed: true, component: 'any', guide: 'assembly.mate.symmetricFirst' },
    { component: 'differentFromFirst', guide: 'assembly.mate.centerSecond' },
    { component: 'second', guide: 'assembly.mate.centerThird' },
  ],
  width: [
    { component: 'any', guide: 'assembly.mate.widthFirst' },
    { component: 'differentFromFirst', guide: 'assembly.mate.centerSecond' },
    { component: 'second', guide: 'assembly.mate.centerThird' },
    { component: 'first', guide: 'assembly.mate.widthFourth' },
  ],
};

const PERPENDICULAR_GUIDES = ['assembly.mate.perpendicularFirst', 'assembly.mate.perpendicularSecond'] as const;

function compatibleCenterTarget(step: CenterPickStep, target: MateTarget, kind: MateTargetKind | undefined,
  targets: readonly MateTarget[]): boolean {
  if (kind !== 'plane' && !(step.pointAllowed && kind === 'point')) return false;
  switch (step.component) {
    case 'any': return true;
    case 'differentFromFirst': return targets[0] !== undefined && targets[0].componentId !== target.componentId;
    case 'first': return sameMateTargetOccurrence(targets[0], target);
    case 'second': return sameMateTargetOccurrence(targets[1], target);
  }
}

function perpendicularTargetKind(kind: MateTargetKind | undefined): boolean {
  return kind === 'plane' || kind === 'axis' || kind === 'cylinder';
}

function perpendicularPair(first: MateTargetKind | undefined, second: MateTargetKind | undefined): boolean {
  return first !== undefined && second !== undefined && availableMateKinds(first, second).includes('perpendicular');
}

export function usesGuidedMateSelection(draft: AssemblyMateDraft): boolean {
  return draft.jointKind === undefined && (CENTER_PICK_STEPS[draft.kind] !== undefined
    || (draft.kind === 'perpendicular' && draft.mode === 'command'));
}

function guidedPrefixValid(draft: AssemblyMateDraft): boolean {
  const { targets, targetKinds } = draft;
  const center = CENTER_PICK_STEPS[draft.kind];
  if (center !== undefined) {
    return new Set(targets.map(assemblyTargetId)).size === targets.length && targets.every((target, index) => {
      const step = center[index];
      return step !== undefined && compatibleCenterTarget(step, target, targetKinds[index], targets);
    });
  }
  return targets.length === 0 || (targets.length === 1 ? perpendicularTargetKind(targetKinds[0])
    : targets.length === 2 && targets[0].componentId !== targets[1].componentId && perpendicularPair(targetKinds[0], targetKinds[1]));
}

export function initialMateGuideKey(kind: 'perpendicular' | 'symmetric' | 'width'): MessageKey {
  return kind === 'perpendicular' ? PERPENDICULAR_GUIDES[0] : CENTER_PICK_STEPS[kind]?.[0]?.guide ?? 'assembly.mate.pickFirst';
}

/** Use the same ordered picks for the status bar and the popup. */
export function mateTargetGuideKey(draft: AssemblyMateDraft): MessageKey {
  const count = draft.targets.length;
  if (usesGuidedMateSelection(draft)) {
    if (!guidedPrefixValid(draft)) return 'assembly.mate.fixGuidedTargets';
    const steps = CENTER_PICK_STEPS[draft.kind];
    if (steps !== undefined) return steps[count]?.guide ?? 'assembly.mate.centerReady';
    if (draft.kind === 'perpendicular' && count < PERPENDICULAR_GUIDES.length) {
      return PERPENDICULAR_GUIDES[count] ?? 'assembly.mate.pickFirst';
    }
  }
  return count === 0 ? 'assembly.mate.pickFirst' : count === 1 ? 'assembly.mate.pickSecond'
    : count === 2 ? 'assembly.mate.ready' : 'assembly.mate.needTwo';
}

function requiredMateTargetCount(draft: AssemblyMateDraft): number {
  return draft.jointKind === undefined ? mateTargetCount(draft.kind) : 2;
}

export function hasRequiredMateTargets(draft: AssemblyMateDraft): boolean {
  return draft.targets.length === requiredMateTargetCount(draft);
}

type MateTargetPick =
  | { readonly ok: true; readonly draft: AssemblyMateDraft }
  | { readonly ok: false; readonly guide: MessageKey };

export function chooseMateTarget(draft: AssemblyMateDraft, target: MateTarget, targetKind: MateTargetKind): MateTargetPick {
  const index = draft.targets.length;
  const guided = usesGuidedMateSelection(draft);
  const center = guided ? CENTER_PICK_STEPS[draft.kind] : undefined;
  if (guided && !guidedPrefixValid(draft)) return { ok: false, guide: 'assembly.mate.fixGuidedTargets' };
  if (center !== undefined) {
    const step = center[index];
    if (step === undefined) return { ok: false, guide: 'assembly.mate.guidedTargetLimit' };
    if (!compatibleCenterTarget(step, target, targetKind, draft.targets)
      || draft.targets.some(item => assemblyTargetId(item) === assemblyTargetId(target))) {
      return { ok: false, guide: mateTargetGuideKey(draft) };
    }
  } else {
    if (draft.mode !== 'selection' && index >= requiredMateTargetCount(draft)) {
      return { ok: false, guide: guided ? 'assembly.mate.guidedTargetLimit' : 'assembly.mate.needTwo' };
    }
    if (draft.targets.some(item => item.componentId === target.componentId)) {
      return { ok: false, guide: 'assembly.mate.differentComponents' };
    }
    if (guided && !(index === 0 ? perpendicularTargetKind(targetKind) : perpendicularPair(draft.targetKinds[0], targetKind))) {
      return { ok: false, guide: mateTargetGuideKey(draft) };
    }
  }
  return { ok: true, draft: { ...draft, targets: [...draft.targets, target], targetKinds: [...draft.targetKinds, targetKind] } };
}

export function appendMateTarget(draft: AssemblyMateDraft, target: MateTarget, targetKind: MateTargetKind): AssemblyMateDraft | null {
  const result = chooseMateTarget(draft, target, targetKind);
  return result.ok ? result.draft : null;
}

export function mateTargetCount(kind: MateKind): number {
  return CENTER_PICK_STEPS[kind]?.length ?? 2;
}

export function availableMateKinds(a: MateTargetKind, b: MateTargetKind): readonly MateKind[] {
  if (a === 'point' && b === 'point') return ['coincident', 'distance'];
  if ((a === 'point' && b === 'plane') || (a === 'plane' && b === 'point')) return ['coincident', 'distance'];
  if (a === 'plane' && b === 'plane') return ['coincident', 'parallel', 'distance', 'angle', 'perpendicular'];
  if ((a === 'cylinder' && b === 'plane') || (a === 'plane' && b === 'cylinder')) return ['tangent', 'perpendicular'];
  if ((a === 'axis' || a === 'cylinder') && (b === 'axis' || b === 'cylinder')) return ['concentric', 'parallel', 'angle', 'perpendicular'];
  if ((a === 'axis' && b === 'plane') || (a === 'plane' && b === 'axis')) return ['parallel', 'angle', 'perpendicular'];
  return [];
}

export function mateKindNeedsValue(kind: MateKind, kinds: readonly MateTargetKind[] = []): boolean {
  return kind === 'distance' || kind === 'angle' || (kind === 'coincident' && kinds.length === 2 && kinds.every((value) => value === 'plane'));
}

export function defaultMateSource(kind: MateKind): string { return kind === 'angle' ? '90' : '0'; }

/**
 * 部品内IDをcomponentと組にする。保存指紋の座標は変換しない。部分組立の中の部品は、根からの道の id を 1 段ずつ並べる
 * (id は '/' を含み得るので、段ごとに符号化する)。
 */
export function assemblyTargetId(target: MateTarget): string {
  const element = target.kind === 'origin' ? `@${target.element}`
    : subShapeElementId(target.ref.bodyFeatureId, target.ref.fingerprint.kind, target.ref.index);
  return `assembly-target:${[...mateTargetOccurrencePath(target), element].map((part) => encodeURIComponent(part)).join('/')}`;
}

/** `componentId` は表示の行の id(部分組立の中の部品は、根からの道を '/' でつないだ物)。 */
export function parseAssemblyTargetId(id: string): { readonly componentId: string; readonly elementId: string } | null {
  if (!id.startsWith('assembly-target:')) return null;
  const parts = id.slice('assembly-target:'.length).split('/');
  if (parts.length < 2 || parts.includes('')) return null;
  try {
    const decoded = parts.map((part) => decodeURIComponent(part));
    const elementId = decoded[decoded.length - 1];
    const componentId = decoded.slice(0, -1).join('/');
    return (parseSubShapeId(elementId) !== null || /^@(origin|x|y|z|xy|xz|yz)$/u.test(elementId))
      ? { componentId, elementId } : null;
  } catch { return null; }
}

export function resolveCurrentMateTarget(document: AssemblyDocument, view: AssemblyView, target: MateTarget,
  onMatch?: (reference: SubShapeRef, body: SolidBody) => void,
  resolveReference?: (bodies: readonly SolidBody[], reference: SubShapeRef) => ReturnType<typeof resolveSubShapeReference>):
  ReturnType<typeof resolveMateTarget> {
  const component = findComponent(document, target.componentId);
  if (component === undefined || component.suppressed) return {
    ok: false, code: 'missingComponent', message: t('assembly.mate.targetMissing'),
    text: { key: 'assembly.mate.targetMissing', parameters: {} },
  };
  return resolveMateTarget(target, view.resolved, { subShape: (partKey, reference) => {
    const bodies = view.bodies.get(partKey) ?? [];
    const body = bodies.find((item) => item.featureId === reference.bodyFeatureId);
    if (body === undefined) return null;
    const resolution = resolveReference === undefined ? resolveSubShapeReference(body, reference)
      : resolveReference(bodies, reference);
    if (resolution.status !== 'matched') return null;
    onMatch?.(resolution.match.reference, body);
    return resolution.match.geometry;
  } });
}

/** 現在の法線を使い、coincidentの既定を向かい合わせへ揃える。 */
export function refreshMateDraft(document: AssemblyDocument, view: AssemblyView, draft: AssemblyMateDraft): AssemblyMateDraft {
  const resolved = draft.targets.map((target) => resolveCurrentMateTarget(document, view, target));
  const targetKinds = resolved.flatMap((result) => result.ok ? [result.target.kind] : []);
  const a = resolved[0];
  const b = resolved[1];
  const kind = draft.mode === 'selection' && targetKinds.length === 2
    ? availableMateKinds(targetKinds[0], targetKinds[1])[0] ?? draft.kind : draft.kind;
  const normals = a?.ok === true && b?.ok === true && a.target.kind === 'plane' && b.target.kind === 'plane'
    ? [a.target.direction, b.target.direction] : [];
  const [na, nb] = normals;
  const flipped = kind === 'coincident' && !draft.alignmentChosen && na != null && nb != null
    ? dotVec3(na, nb) >= 0 : draft.flipped;
  return { ...draft, kind, targetKinds, flipped, source: kind === draft.kind ? draft.source : defaultMateSource(kind) };
}

function valueFromSource(
  document: AssemblyDocument,
  kind: MateKind,
  source: string,
  kinds: readonly MateTargetKind[],
): { readonly ok: true; readonly value: ExpressionValue | undefined } | { readonly ok: false; readonly error: ExpressionError } {
  if (!mateKindNeedsValue(kind, kinds)) return { ok: true, value: undefined };
  const entered = source.trim() === '' ? '0' : source;
  const result = evaluateExpression(entered, assemblyExpressionContext(document));
  if (!result.ok) return result;
  if (kind === 'distance' && result.value.value < 0) {
    return { ok: false, error: { code: 'outOfRange', message: t('assembly.mate.negativeDistance'), position: -1 } };
  }
  if (kind === 'angle' && (result.value.value <= 1 || result.value.value >= 179)) {
    return { ok: false, error: { code: 'outOfRange', message: t('assembly.mate.angleRange'), position: -1 } };
  }
  return { ok: true, value: result.value };
}

export function commitMate(document: AssemblyDocument, draft: AssemblyMateDraft): MateCommandOutcome {
  const [a, b] = draft.targets;
  const [ka, kb] = draft.targetKinds;
  const count = mateTargetCount(draft.kind);
  const oppositeB = count > 2 ? draft.targets[2] : undefined;
  const oppositeA = count === 4 ? draft.targets[3] : undefined;
  if (!hasRequiredMateTargets(draft) || a === undefined || b === undefined) return { ok: false, reason: 'targets' };
  if (a.componentId === b.componentId) return { ok: false, reason: 'sameComponent' };
  if (draft.targets.some((target) => { const component = findComponent(document, target.componentId); return component === undefined || component.suppressed; })) return { ok: false, reason: 'stale' };
  const centerSteps = CENTER_PICK_STEPS[draft.kind];
  const validKinds = centerSteps === undefined
    ? ka !== undefined && kb !== undefined && availableMateKinds(ka, kb).includes(draft.kind)
    : guidedPrefixValid(draft);
  if (!validKinds) return { ok: false, reason: 'kind' };
  const bounded = (draft.kind === 'angle' || draft.kind === 'distance')
    && (draft.minSource.trim() !== '' || draft.maxSource.trim() !== '');
  const context = assemblyExpressionContext(document);
  const min = bounded && draft.minSource.trim() !== '' ? evaluateExpression(draft.minSource, context) : undefined;
  const max = bounded && draft.maxSource.trim() !== '' ? evaluateExpression(draft.maxSource, context) : undefined;
  if (min?.ok === false) return { ok: false, reason: 'value', error: min.error };
  if (max?.ok === false) return { ok: false, reason: 'value', error: max.error };
  const lower = min?.value.value ?? 0;
  const upper = max?.value.value ?? (draft.kind === 'angle' ? 180 : Infinity);
  if (bounded && (lower < 0 || (draft.kind === 'angle' && upper > 180) || lower > upper)) {
    return { ok: false, reason: 'value', error: { code: 'outOfRange', message: t('assembly.mate.invalidLimits'), position: -1 } };
  }
  const evaluated = bounded ? { ok: true as const, value: undefined } : valueFromSource(document, draft.kind, draft.source, draft.targetKinds);
  if (!evaluated.ok) return { ok: false, reason: 'value', error: evaluated.error };
  const previous = draft.editingMateId === null ? undefined : document.mates.find((mate) => mate.id === draft.editingMateId);
  if (draft.editingMateId !== null && previous === undefined) return { ok: false, reason: 'stale' };
  const oriented = draft.kind === 'concentric'
    || (draft.kind === 'coincident' && draft.targetKinds.length === 2 && draft.targetKinds.every((kind) => kind === 'plane'));
  const alignmentSign = oriented ? draft.alignmentSign : undefined;
  if (alignmentSign !== undefined && alignmentSign !== 1 && alignmentSign !== -1) return { ok: false, reason: 'value' };
  const mate: Mate = {
    id: previous?.id ?? nextMateId(document),
    name: previous?.name ?? t('assembly.mate.defaultName').replace('{count}', String(document.mates.length + 1)),
    kind: draft.kind,
    a,
    b,
    ...(oppositeA === undefined ? {} : { oppositeA }),
    ...(oppositeB === undefined ? {} : { oppositeB }),
    ...(evaluated.value === undefined ? {} : { value: evaluated.value }),
    ...(bounded ? { limits: { ...(min === undefined ? {} : { min: min.value }), ...(max === undefined ? {} : { max: max.value }) } } : {}),
    flipped: draft.flipped,
    ...(alignmentSign === undefined ? {} : { alignmentSign }),
    suppressed: previous?.suppressed ?? false,
  };
  const mates = previous === undefined
    ? [...document.mates, mate]
    : document.mates.map((item) => item.id === previous.id ? mate : item);
  const schemaVersion = draft.kind === 'perpendicular' || count > 2 || bounded ? ASSEMBLY_FEATURE_SCHEMA : alignmentSign === undefined
    ? document.schemaVersion : Math.max(document.schemaVersion, draft.kind === 'coincident' ? ORIENTED_PLANE_MATE_SCHEMA_VERSION : ORIENTED_MATE_SCHEMA_VERSION);
  return { ok: true, document: { ...document, schemaVersion, mates }, mate };
}

/** 合致と同じ2対象から、残す動きの種類を持つジョイントを作る。 */
export function commitJoint(document: AssemblyDocument, draft: AssemblyMateDraft): JointCommandOutcome {
  const [a, b] = draft.targets;
  const kind = draft.jointKind;
  if (draft.targets.length !== 2 || a === undefined || b === undefined) return { ok: false, reason: 'targets' };
  if (a.componentId === b.componentId) return { ok: false, reason: 'sameComponent' };
  if (kind === undefined) return { ok: false, reason: 'kind' };
  // ジョイントの軸は根の部品だけ(部分組立の中の部品を指す軸は保存できない)。
  if ([a, b].some((target) => mateTargetOccurrencePath(target).length > 1)) {
    return { ok: false, reason: 'kind', message: t('assembly.joint.nestedTarget') };
  }
  if ([a, b].some((target) => {
    const component = findComponent(document, target.componentId);
    return component === undefined || component.suppressed;
  })) return { ok: false, reason: 'stale' };
  const range = jointRangeFromSource(document, draft.minSource, draft.maxSource);
  if (!range.ok) return range;
  const joint: Joint = {
    id: nextJointId(document),
    name: t('assembly.joint.defaultName').replace('{count}', String(document.joints.length + 1)),
    kind,
    a,
    b,
    minValue: range.minValue,
    maxValue: range.maxValue,
    suppressed: false,
  };
  return { ok: true, document: { ...document, joints: [...document.joints, joint] }, joint };
}

function jointRangeFromSource(
  document: AssemblyDocument,
  minSource: string,
  maxSource: string,
): { readonly ok: true; readonly minValue: ExpressionValue | null; readonly maxValue: ExpressionValue | null }
  | { readonly ok: false; readonly reason: 'range'; readonly error?: ExpressionError; readonly message?: string } {
  const context = assemblyExpressionContext(document);
  const evaluateBound = (source: string): { readonly ok: true; readonly value: ExpressionValue | null }
    | { readonly ok: false; readonly error: ExpressionError } => {
    if (source.trim() === '') return { ok: true, value: null };
    const result = evaluateExpression(source, context);
    return result.ok ? { ok: true, value: result.value } : result;
  };
  const min = evaluateBound(minSource);
  if (!min.ok) return { ok: false, reason: 'range', error: min.error };
  const max = evaluateBound(maxSource);
  if (!max.ok) return { ok: false, reason: 'range', error: max.error };
  if (min.value !== null && max.value !== null && min.value.value > max.value.value) {
    return { ok: false, reason: 'range', message: t('assembly.joint.invalidRange') };
  }
  return { ok: true, minValue: min.value, maxValue: max.value };
}

export function removeMate(document: AssemblyDocument, mateId: string): AssemblyDocument {
  const mates = document.mates.filter((mate) => mate.id !== mateId);
  return mates.length === document.mates.length ? document : { ...document, mates };
}

export function toggleMateFlipped(document: AssemblyDocument, mateId: string): AssemblyDocument {
  const mate = document.mates.find((item) => item.id === mateId);
  return mate === undefined ? document : {
    ...document,
    mates: document.mates.map((item) => item.id === mateId ? { ...item, flipped: !item.flipped } : item),
  };
}
