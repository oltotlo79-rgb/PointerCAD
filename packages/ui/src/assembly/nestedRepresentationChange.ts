/**
 * 「組立の全部」の形の表し方の切り替え(X-15c)を、部分組立の中の規格部品にも効かせる(X-20)。
 *
 * 根から届く部分組立の定義を 1 回ずつ見て、定義の中の部品を替える。同じ定義を使う配置は全部替わる(「全部」の操作なので、配置ごとの
 * 写しは作らない。釦の前の文〔representationPlacementNames〕が、替わる配置を先に知らせる)。替えずに残す部品の決まりは根の部品と同じ
 * (splitRepresentationChanges)で、外側の組立の溶接・作業面の結び付けが道で指す部品も残す。外側の組立の合致・ジョイント・寸法が道で指す面は、新しい形の上で
 * 選び直す。選び直せない参照が在る時は今ある予告の窓で確かめ、無ければ 1 回の Undo で文書と一式を入れる。保存の形は変えない。
 */
import {
  buildStandardPartFromSource, componentRepresentation, emptyEmbeddedPartAttachments, occurrenceReferences, partKeyOf,
  planRepresentationChange, rematchReplacedOccurrence, representationChanges, splitRepresentationChanges,
  type AssemblyDocument, type JointOccurrencePath, type OccurrenceReferenceKind, type PartLibrary, type ReplacementPlan, type RepresentationReferenceKind,
  type SolidBody, type ThreadRepresentation,
} from '@pointercad/model';

import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { boltedJointRebuildNotice } from './boltedJointRebuild.js';
import { cancelMate } from './mateActions.js';
import { startRepresentationChange } from './replaceActions.js';

type Outcome = Awaited<ReturnType<typeof startRepresentationChange>>;
type Change = ReturnType<typeof representationChanges>[number];
/** 替えた部品の新しい形(部品 id ごと)。 */
type ChangedBodies = ReadonlyMap<string, readonly SolidBody[]>;

const KIND_ORDER: readonly RepresentationReferenceKind[] = ['boltedJoint', 'contextReference', 'weld'];

/**
 * 外側の組立の記録が道で指す中の部品の形を替える時の扱い(根の部品と同じ)。rematch は新しい形の上で選び直す。keep は部品の形を
 * 持たない記録なので何もしない。ほかは、替えずに残す理由の種類。
 */
const OUTER_REFERENCE_RULES: Readonly<Record<OccurrenceReferenceKind, 'rematch' | 'keep' | RepresentationReferenceKind>> = {
  mate: 'rematch', joint: 'rematch', dimension: 'rematch', weld: 'weld', contextSource: 'contextReference',
  bolt: 'keep', contextTarget: 'keep', drive: 'keep', attachment: 'keep',
};

/** 部品を直接持つ組立。根の `ref` は null。`rows` は、最初に見つけた置き場までの部品の id(知らせの後に選ぶ行)。 */
interface Owner {
  readonly ref: string | null;
  readonly document: AssemblyDocument;
  readonly rows: readonly string[];
}
interface OwnerChanges {
  readonly owner: Owner;
  readonly free: readonly Change[];
  readonly held: number;
  readonly kinds: readonly RepresentationReferenceKind[];
}

function childDefinition(document: AssemblyDocument, library: PartLibrary, componentId: string):
  { readonly ref: string; readonly document: AssemblyDocument } | null {
  const source = document.components.find(({ id }) => id === componentId)?.source;
  const child = source?.kind === 'subAssembly' ? library.assemblies?.get(source.assemblyRef) : undefined;
  return source?.kind !== 'subAssembly' || child === undefined ? null : { ref: source.assemblyRef, document: child };
}

/** 根と、根から届く部分組立の定義(定義ごとに 1 回。根が先)。 */
function reachableOwners(root: Owner, library: PartLibrary): readonly Owner[] {
  const owners: Owner[] = [root];
  const seen = new Set<string | null>([root.ref]);
  // 走査の途中で足した定義も続けて見る。
  for (const owner of owners) {
    for (const { id } of owner.document.components) {
      const child = childDefinition(owner.document, library, id);
      if (child === null || seen.has(child.ref)) continue;
      seen.add(child.ref);
      owners.push({ ...child, rows: [...owner.rows, id] });
    }
  }
  return owners;
}

/** `owner` から道 `path` を辿った先の部品を直接持つ定義の ref。辿れない時は undefined。 */
function leafOwnerRef(owner: Owner, library: PartLibrary, path: JointOccurrencePath): string | null | undefined {
  let current: { readonly ref: string | null; readonly document: AssemblyDocument } = owner;
  for (const id of path.slice(0, -1)) {
    const child = childDefinition(current.document, library, id);
    if (child === null) return undefined;
    current = child;
  }
  return current.ref;
}

const leafKey = (ref: string | null, componentId: string): string => JSON.stringify([ref, componentId]);

/** 外側の組立の記録が道で指していて、替えずに残す部分組立の中の部品と、その理由の種類。 */
type HeldLeaves = ReadonlyMap<string, readonly RepresentationReferenceKind[]>;

function outerHeldLeaves(owners: readonly Owner[], library: PartLibrary): HeldLeaves {
  const leaves = new Map<string, readonly RepresentationReferenceKind[]>();
  for (const owner of owners) {
    for (const { kind, path } of occurrenceReferences(owner.document)) {
      const rule = OUTER_REFERENCE_RULES[kind];
      const ref = path.length < 2 || rule === 'rematch' || rule === 'keep' ? undefined : leafOwnerRef(owner, library, path);
      if (ref === undefined || rule === 'rematch' || rule === 'keep') continue;
      const key = leafKey(ref, path[path.length - 1] ?? path[0]);
      leaves.set(key, [...(leaves.get(key) ?? []), rule]);
    }
  }
  return leaves;
}

function ownerChanges(owner: Owner, representation: ThreadRepresentation, outerHeld: HeldLeaves): OwnerChanges {
  const split = splitRepresentationChanges(owner.document, representationChanges(owner.document, null, representation));
  const free = split.free.filter(({ componentId }) => !outerHeld.has(leafKey(owner.ref, componentId)));
  const outerKinds = split.free.flatMap(({ componentId }) => outerHeld.get(leafKey(owner.ref, componentId)) ?? []);
  return { owner, free, held: split.held.length + split.free.length - free.length, kinds: [...split.kinds, ...outerKinds] };
}

/** `owner` の合致・ジョイント・寸法が、道で指している部分組立の中の部品(道ごとに 1 回)。 */
function nestedTargetPaths(document: AssemblyDocument): readonly JointOccurrencePath[] {
  const paths = new Map<string, JointOccurrencePath>();
  for (const { kind, path } of occurrenceReferences(document)) {
    if (path.length > 1 && OUTER_REFERENCE_RULES[kind] === 'rematch') paths.set(JSON.stringify(path), path);
  }
  return [...paths.values()];
}

/** 部品を替えた後の組立 1 つと、選び直しの数。 */
interface WrittenOwner {
  readonly after: AssemblyDocument;
  readonly matched: number;
  readonly unresolvedIds: readonly string[];
  readonly unresolvedDimensionIds: readonly string[];
}

/** 組立 1 つの中の部品を替え、部分組立の中の替えた部品を道で指す合致・寸法も選び直す。作れない時は null。 */
function writeOwner({ owner, free }: OwnerChanges, library: PartLibrary, changed: ReadonlyMap<string | null, ChangedBodies>): WrittenOwner | null {
  const own = changed.get(owner.ref);
  const plan = free.length === 0 ? null
    : planRepresentationChange(owner.document, free, free.map(({ componentId }) => ({ bodies: own?.get(componentId) ?? [] })));
  if (free.length > 0 && plan === null) return null;
  let after = plan?.after ?? owner.document;
  let matched = plan?.matchedCount ?? 0;
  const unresolved = new Set(plan?.unresolvedIds), unresolvedDimensions = new Set(plan?.unresolvedDimensionIds);
  for (const path of nestedTargetPaths(owner.document)) {
    const ref = leafOwnerRef(owner, library, path);
    const bodies = ref === undefined ? undefined : changed.get(ref)?.get(path[path.length - 1] ?? path[0]);
    if (bodies === undefined) continue;
    const rematch = rematchReplacedOccurrence(after, path, { bodies, exactDimensionReferences: true });
    after = rematch.document;
    matched += rematch.matchedCount;
    for (const id of rematch.unresolvedIds) unresolved.add(id);
    for (const id of rematch.unresolvedDimensionIds) unresolvedDimensions.add(id);
  }
  return { after, matched, unresolvedIds: [...unresolved], unresolvedDimensionIds: [...unresolvedDimensions] };
}

/** 全部の組立の書き換えを、根の 1 つの計画と新しい一式にまとめる。 */
function combinedPlan(changes: readonly OwnerChanges[], library: PartLibrary, changed: ReadonlyMap<string | null, ChangedBodies>):
  { readonly plan: ReplacementPlan; readonly library: PartLibrary } | null {
  const first = changes.find(({ free }) => free.length > 0), root = changes[0];
  const [change] = first?.free ?? [];
  if (first === undefined || root === undefined || change === undefined) return null;
  const assemblies = new Map(library.assemblies);
  const unresolvedIds: string[] = [], unresolvedDimensionIds: string[] = [];
  let after = root.owner.document;
  let matchedCount = 0;
  for (const item of changes) {
    const written = writeOwner(item, library, changed);
    if (written === null) return null;
    if (item.owner.ref === null) after = written.after;
    else assemblies.set(item.owner.ref, written.after);
    matchedCount += written.matched;
    unresolvedIds.push(...written.unresolvedIds);
    unresolvedDimensionIds.push(...written.unresolvedDimensionIds);
  }
  return { library: { ...library, assemblies }, plan: { before: root.owner.document, after,
    componentId: [...first.owner.rows, change.componentId].join('/'), nextSource: change.source, matchedCount,
    unmatchedCount: unresolvedIds.length, affectedCount: matchedCount + unresolvedIds.length, unresolvedIds,
    ...(unresolvedDimensionIds.length === 0 ? {} : { unresolvedDimensionIds }) } };
}

/**
 * 「組立の全部」で中の部品も替わる、根の部分組立の名前(部品の一覧の順)。部分組立の中に表し方を選べる部品が無ければ空。
 */
export function representationPlacementNames(document: AssemblyDocument, library: PartLibrary): readonly string[] {
  return document.components.flatMap((component) => {
    const child = childDefinition(document, library, component.id);
    const usable = child !== null && reachableOwners({ ...child, rows: [] }, library)
      .some((owner) => owner.document.components.some((item) => componentRepresentation(item) !== null));
    return usable ? [component.name] : [];
  });
}

/** 組立の全部(部分組立の中も)の形の表し方を替える。部分組立が無い組立では、今までの根だけの切り替えをそのまま使う。 */
export async function startRepresentationChangeEverywhere(representation: ThreadRepresentation): Promise<Outcome> {
  const before = useAppStore.getState();
  const { assembly, assemblyLibrary: library, activeDocumentId: documentId, assemblyReplacementRunner: runner } = before;
  if (assembly === null || runner === null || before.assemblyReplacementBusy
    || before.assemblyReplacementPreview !== null) return { result: 'none', held: 0, kinds: [] };
  const owners = reachableOwners({ ref: null, document: assembly, rows: [] }, library);
  if (owners.length === 1) return startRepresentationChange(null, representation);
  const outerHeld = outerHeldLeaves(owners, library);
  const changes = owners.map((owner) => ownerChanges(owner, representation, outerHeld));
  const held = changes.reduce((sum, item) => sum + item.held, 0);
  const outcome = (result: Outcome['result']): Outcome => ({ result, held,
    kinds: KIND_ORDER.filter((kind) => changes.some(({ kinds }) => kinds.includes(kind))) });
  if (changes.every(({ free }) => free.length === 0)) return outcome(held === 0 ? 'none' : 'referenced');
  cancelMate();
  // 待つ前に共通の判定を始め、形を解いた後は、文書の切り替え・編集・取り消し・同じ操作の後の始めが無い時だけ当てる。
  const request = beginDocumentRequest('assembly.representationChangeEverywhere', before);
  const requestId = crypto.randomUUID();
  const isCurrent = (): boolean => request.isCurrent() && useAppStore.getState().assemblyReplacementRequestId === requestId;
  useAppStore.setState({ assemblyReplacementBusy: true, assemblyReplacementRequestId: requestId });
  try {
    const shapes = new Map<string, readonly SolidBody[]>();
    const changed = new Map<string | null, Map<string, readonly SolidBody[]>>();
    for (const { owner, free } of changes) {
      const own = new Map<string, readonly SolidBody[]>();
      changed.set(owner.ref, own);
      for (const { componentId, source } of free) {
        const key = partKeyOf(source);
        let bodies = shapes.get(key);
        if (bodies === undefined) {
          const part = buildStandardPartFromSource(source);
          bodies = part === null ? []
            : await runner.resolve(part, emptyEmbeddedPartAttachments(), `${requestId}:${String(shapes.size)}`);
          if (!isCurrent()) return outcome('none');
          if (bodies.length === 0) return outcome('unavailable');
          shapes.set(key, bodies);
        }
        own.set(componentId, bodies);
      }
    }
    const next = combinedPlan(changes, library, changed);
    if (next === null) return outcome('unavailable');
    const changedComponentIds = changes[0]?.free.map(({ componentId }) => componentId) ?? [];
    if (next.plan.unmatchedCount > 0 || (next.plan.unresolvedDimensionIds?.length ?? 0) > 0) {
      useAppStore.setState({ assemblyReplacementPreview: { documentId, library: next.library,
        prepared: { plan: next.plan, requiresConfirmation: true, changedComponentIds } } });
      return outcome('confirm');
    }
    useAppStore.getState().applyAssembly(next.plan.after, next.library);
    const after = useAppStore.getState();
    useAppStore.setState({ assemblyBoltedJointRebuild: after.assembly === null ? null
      : boltedJointRebuildNotice(after.activeDocumentId, after.assembly, after.assemblyLibrary, changedComponentIds) });
    return outcome('applied');
  } catch {
    return outcome(isCurrent() ? 'unavailable' : 'none');
  } finally {
    if (useAppStore.getState().assemblyReplacementRequestId === requestId) {
      useAppStore.setState({ assemblyReplacementBusy: false, assemblyReplacementRequestId: null });
    }
  }
}
