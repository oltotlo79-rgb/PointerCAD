/**
 * 組立の文脈の参照。置いた部品Aの基準点を、別に置いた部品Bの頂点・面の中心に合わせる。
 *
 * Bの今の形の点を、Bの配置で組立の座標へ写し、Aの配置の逆でAの部品の座標へ戻して、Aの部品文書の
 * 基準点(座標の式)へ書く。結び付けは組立に残し、「更新」で元から計算し直す。配置は文書の配置
 * (締結と同じ `rigidPlacementOf`)を使い、配置の計算は `placementMath.ts`・`rigidGroups.ts` の既存の関数だけを使う。
 *
 * 元の部品・元の参照・先の部品・先の基準点が無い、古い、または循環する時は、何も変えずに理由を返す。
 */

import { expressionValueFromNumber } from '@pointercad/expression';
import { findComponent } from './assemblyEdit.js';
import { contextPartGraph, contextReferencesHaveCycle, partRefOf, reaches, type ContextPartEdge, type ContextPartGraph } from './contextPartGraph.js';
import { rigidPlacementOf, validPlacement } from './fastening/frames.js';
import { partOf, type PartLibrary, replacePartDocument } from './partLibrary.js';
import { applyPlacementToPoint } from './placementMath.js';
import { inversePlacement } from './rigidGroups.js';
import type { JointOccurrencePath } from './jointOccurrence.js';
import type { AssemblyComponent, AssemblyDocument } from './types.js';
import { isSameSubShape, type SubShapeRef } from '../geometry/subShapeRef.js';
import type { SolidBody } from '../kernelBridge/solidContracts.js';
import type { SubShapeReferenceResolution } from '../kernelBridge/referenceResolution.js';
import { findReference, replaceReference } from '../part/createPartDocument.js';
import type { PartDocument, ReferencePointFeature } from '../part/types.js';
import { SKETCH_TOLERANCE_MM, type Vec3 } from '../sketch/vec3.js';
import { resolvePlaneSpec } from '../geometry/planeSpec.js';
import { withinMagnitude } from '../numericTolerance.js';

export { contextReferencesHaveCycle } from './contextPartGraph.js';

/** 結び付け1つ。先(A)の基準点は、元(B)の頂点か面の中心から決まる。 */
export interface ContextReferenceLink {
  readonly id: string;
  /** 先の置いた部品(A)。抱き込んだ部品だけ。 */
  readonly targetComponentId: string;
  /** 先が部分組立の中の部品の時だけ持つ、`targetComponentId` の下からの id の列。平面の結び付け(`plane`)だけが持つ。 */
  readonly targetPath?: readonly [string, ...string[]];
  /** Aの部品文書の基準点のフィーチャー id。 */
  readonly targetReferenceId: string;
  /** 元の置いた部品(B)。 */
  readonly sourceComponentId: string;
  /** 元が部分組立の中の部品の時だけ持つ、`sourceComponentId` の下からの id の列。平面の結び付け(`plane`)だけが持つ。 */
  readonly sourcePath?: readonly [string, ...string[]];
  /** Bの今の形の頂点、または面(中心を使う)。 */
  readonly source: SubShapeRef;
  /** Absent on the existing single-point links. */
  readonly plane?: ContextPlaneBinding;
}

/** 結び付けの先が、道(根からの部品の id の列)の部品か。 */
export function contextTargetsOccurrence(link: ContextReferenceLink, occurrencePath: JointOccurrencePath): boolean {
  const [rootId, ...rest] = occurrencePath, path = link.targetPath ?? [];
  return link.targetComponentId === rootId && path.length === rest.length && path.every((id, index) => id === rest[index]);
}

export interface ContextPlaneBinding {
  readonly targetPartRef: string;
  readonly targetPartId: string;
  readonly sourcePartRef: string;
  readonly sourcePartId: string;
  /** A deleted or replaced source cannot be resurrected by reissuing a serial feature ID. */
  readonly sourceInvalidated?: true;
  readonly pointIds: readonly [string, string, string];
}

export type ContextPlanePoints = readonly [Vec3, Vec3, Vec3];
type ContextPlaneResolver = (link: ContextReferenceLink) => ContextPlanePoints | null;

function contextReferenceTargetIds(link: ContextReferenceLink): readonly string[] {
  return [link.targetReferenceId, ...(link.plane?.pointIds ?? [])];
}

function planeSourceExists(library: PartLibrary, source: AssemblyComponent, link: ContextReferenceLink): boolean {
  const binding = link.plane, origin = link.source.origin;
  if (binding === undefined || origin === undefined || partRefOf(source) !== binding.sourcePartRef) return false;
  const part = library.parts.get(binding.sourcePartRef);
  return part?.id === binding.sourcePartId && part.solids.some(feature => feature.id === link.source.bodyFeatureId)
    && part.solids.some(feature => feature.id === origin.identity.featureId);
}

function planePointIds(part: PartDocument, link: ContextReferenceLink): ContextPlaneBinding['pointIds'] | null {
  const binding = link.plane;
  if (binding === undefined || part.id !== binding.targetPartId) return null;
  const feature = findReference(part, link.targetReferenceId);
  if (feature?.kind !== 'referencePlane' || feature.plane.kind !== 'threePoints') return null;
  const { p1, p2, p3 } = feature.plane;
  const points = [p1, p2, p3];
  return points.every((point, index) => point.kind === 'point' && point.pointId === binding.pointIds[index]
    && findReference(part, point.pointId)?.kind === 'referencePoint') ? binding.pointIds : null;
}

/** 結び付けの端の道が同じか。道が無い物(根の部品)どうしも同じ。 */
function samePath(first: ContextReferenceLink['targetPath'], second: ContextReferenceLink['targetPath']): boolean {
  return first?.length === second?.length && (first ?? []).every((id, index) => id === second?.[index]);
}

/** The root component of one end. A path below it needs a subassembly; what is inside is the library's (`pruneContextPlaneLinks`). */
function linkEndRoot(components: ReadonlyMap<string, AssemblyComponent>, id: string,
  path: ContextReferenceLink['targetPath']): AssemblyComponent | undefined {
  const root = components.get(id);
  return path !== undefined && root?.source.kind !== 'subAssembly' ? undefined : root;
}

/** 根の部品から `path` を下へたどった部品と、途中と先のどれかが抑制されているか。どこかの階に無ければ undefined。 */
function contextOccurrence(document: AssemblyDocument, library: PartLibrary, componentId: string,
  path: readonly string[] = []): { readonly component: AssemblyComponent; readonly suppressed: boolean } | undefined {
  let component = findComponent(document, componentId);
  let suppressed = component?.suppressed === true;
  for (const id of path) {
    const source: AssemblyComponent['source'] | undefined = component?.source;
    const owner = source?.kind === 'subAssembly' ? library.assemblies?.get(source.assemblyRef) : undefined;
    component = owner === undefined ? undefined : findComponent(owner, id);
    suppressed ||= component?.suppressed === true;
  }
  return component === undefined ? undefined : { component, suppressed };
}

/** The plane link after the edit: null when its target is gone, marked when its source shape is gone. */
function currentPlaneLink(library: PartLibrary, target: AssemblyComponent, source: AssemblyComponent | undefined,
  link: ContextReferenceLink): ContextReferenceLink | null {
  const binding = link.plane;
  if (binding === undefined) return link;
  if (source === undefined || partRefOf(target) !== binding.targetPartRef) return null;
  const part = library.parts.get(binding.targetPartRef);
  if (part === undefined || planePointIds(part, link) === null) return null;
  return binding.sourceInvalidated === true || planeSourceExists(library, source, link) ? link
    : { ...link, plane: { ...binding, sourceInvalidated: true } };
}

/**
 * A point link whose source component is gone: the reader leaves it out, but an edit keeps it, so that the form can still name
 * the reason (`sourceComponentMissing`) and the user can choose another source. `removeComponent` removes the links of what it
 * deletes, and a plane link always goes with its source (`currentPlaneLink`).
 */
type LostPointSource = 'leaveOut' | 'keep';

/**
 * The links of the document that can stay when a saved file is opened. An edit follows the same rule, except for a point link
 * whose source is missing (`LostPointSource`). In the order of the list, a link is left out when its target is missing or not a part, its
 * source is missing, both ends are the same occurrence, its plane belongs to another part than the target has now, or an
 * earlier kept link has the same id or decides the same point. Of a cycle of parts, only the link that closes it is left out.
 * The document does not hold the parts of a subassembly, so a target inside one is the part that the plane link names.
 * The order alone decides, so the same document always gives the same links, and the kept links are all kept again.
 */
export function openableContextLinks(document: AssemblyDocument): readonly ContextReferenceLink[] {
  return stayingLinks(document, 'leaveOut');
}

function stayingLinks(document: AssemblyDocument, lostPointSource: LostPointSource): readonly ContextReferenceLink[] {
  const links = document.contextReferences ?? [];
  const kept = linksInOrder(document, links, lostPointSource, () => false);
  return contextReferencesHaveCycle(document, kept)
    ? linksInOrder(document, links, lostPointSource, cycleCloser(document, links)) : kept;
}

/** `closes` is asked last, and only for a link that can stay otherwise. A link that it leaves out takes no id and no point. */
function linksInOrder(document: AssemblyDocument, links: readonly ContextReferenceLink[], lostPointSource: LostPointSource,
  closes: (index: number) => boolean): readonly ContextReferenceLink[] {
  const components = new Map(document.components.map(component => [component.id, component]));
  const ids = new Set<string>(), targets = new Set<string>();
  return links.filter((link, index) => {
    const target = linkEndRoot(components, link.targetComponentId, link.targetPath);
    const partRef = target === undefined ? null : link.targetPath === undefined ? partRefOf(target) : link.plane?.targetPartRef ?? null;
    const keys = contextReferenceTargetIds(link).map(id => JSON.stringify([partRef, id]));
    const keepsLostSource = lostPointSource === 'keep' && link.plane === undefined;
    if (partRef === null || (!keepsLostSource && linkEndRoot(components, link.sourceComponentId, link.sourcePath) === undefined)
      || (link.sourceComponentId === link.targetComponentId && samePath(link.sourcePath, link.targetPath))
      || (link.plane !== undefined && link.plane.targetPartRef !== partRef)
      || ids.has(link.id) || new Set(keys).size !== keys.length || keys.some(key => targets.has(key))
      || closes(index)) return false;
    ids.add(link.id);
    for (const key of keys) targets.add(key);
    return true;
  });
}

/**
 * Tells whether the link at the index closes a cycle with the links asked before it that did not; one that does not is added.
 * The edges are named by the index, because the ids of a saved file can repeat.
 */
function cycleCloser(document: AssemblyDocument, links: readonly ContextReferenceLink[]): (index: number) => boolean {
  const all = contextPartGraph(document, links.map((link, index) => ({ ...link, id: String(index) })));
  const edgeOf = new Map([...all.edges].flatMap(([targetPart, list]) => list.map(edge => [edge.linkId, { targetPart, edge }] as const)));
  const edges = new Map<string, ContextPartEdge[]>();
  return index => {
    const found = edgeOf.get(String(index));
    if (found === undefined) return false;
    const { targetPart, edge } = found;
    if (reaches({ partOf: all.partOf, edges }, edge.sourcePart, targetPart, null)) return true;
    const list = edges.get(targetPart);
    if (list === undefined) edges.set(targetPart, [edge]);
    else list.push(edge);
    return false;
  };
}

/**
 * Deleting an owner or a generated element removes the relation in the same parent edit. The part library decides the state
 * of a plane link (its work plane and its source shape); `stayingLinks` decides the rest.
 */
export function pruneContextPlaneLinks(document: AssemblyDocument, library: PartLibrary): AssemblyDocument {
  const links = document.contextReferences;
  if (links === undefined) return document;
  const components = new Map(document.components.map(component => [component.id, component]));
  const placed = (id: string, path: ContextReferenceLink['targetPath']): AssemblyComponent | undefined =>
    path === undefined ? components.get(id) : contextOccurrence(document, library, id, path)?.component;
  const current = links.flatMap((link): readonly ContextReferenceLink[] => {
    const target = placed(link.targetComponentId, link.targetPath);
    const next = target === undefined ? null : currentPlaneLink(library, target, placed(link.sourceComponentId, link.sourcePath), link);
    return next === null ? [] : [next];
  });
  const kept = stayingLinks({ ...document, contextReferences: current }, 'keep');
  return kept.length === links.length && kept.every((link, index) => link === links[index])
    ? document : { ...document, contextReferences: kept };
}

/** The same for every embedded subassembly. The same library when nothing changes. */
export function pruneLibraryContextLinks(library: PartLibrary): PartLibrary {
  const before = [...library.assemblies ?? []];
  const after = before.map(([ref, document]) => [ref, pruneContextPlaneLinks(document, library)] as const);
  return after.every(([, document], index) => document === before[index]?.[1]) ? library : { ...library, assemblies: new Map(after) };
}

/**
 * The links of `before` that the edit to `after` loses once pruned, named as before the edit so that the screen can tell the
 * user: the target component, and its work plane or reference point. `library` holds the parts of `after`, and also those
 * of `before` unless the edit replaces a part: then `previous` holds the parts, and the names, of `before`.
 */
export function contextLinksLostBy(before: AssemblyDocument, after: AssemblyDocument, library: PartLibrary,
  previous: PartLibrary = library): readonly { readonly componentName: string; readonly referenceName: string | undefined }[] {
  const links = before.contextReferences ?? [];
  if (links.length === 0) return [];
  const kept = new Set((pruneContextPlaneLinks(after, library).contextReferences ?? []).map(link => link.id));
  return links.filter(link => !kept.has(link.id)).map(link => {
    const root = findComponent(before, link.targetComponentId);
    const target = link.targetPath === undefined ? root
      : contextOccurrence(before, previous, link.targetComponentId, link.targetPath)?.component;
    const part = target?.source.kind === 'part' ? previous.parts.get(target.source.partRef) : undefined;
    const names = [root?.name ?? link.targetComponentId, ...(link.targetPath === undefined || target === undefined ? [] : [target.name])];
    return { componentName: names.join(' / '),
      referenceName: part === undefined ? undefined : findReference(part, link.targetReferenceId)?.name };
  });
}

interface ContextReferenceContext {
  readonly document: AssemblyDocument;
  /** 置いた部品の今の部品文書。 */
  readonly partDocument: (component: AssemblyComponent) => PartDocument | null;
  /** 置いた部品の今の形で、参照の点を部品の座標で返す。選べない・曖昧なら `null`。 */
  readonly resolvePoint: (component: AssemblyComponent, reference: SubShapeRef) => Vec3 | null;
  /** 組立にある結び付け(循環の確かめに使う)。 */
  readonly links: readonly ContextReferenceLink[];
}

export type ContextReferenceRejectionCode =
  | 'targetComponentMissing' | 'sourceComponentMissing' | 'targetNotEmbeddedPart' | 'samePart'
  | 'targetReferenceMissing' | 'targetReferenceNotPoint' | 'sourceUnresolved' | 'invalidPlacement' | 'cyclicReference'
  | 'unsupportedSource' | 'targetPartShared' | 'duplicateTarget';

export interface ContextReferenceRejection {
  readonly code: ContextReferenceRejectionCode;
  readonly linkId: string;
}

/** 書いた結果。部品の版を変えるのは `partRef` の部品文書だけ。 */
export interface ContextReferenceUpdate {
  readonly partRef: string;
  readonly part: PartDocument;
  /** Aの部品の座標での点。 */
  readonly point: Vec3;
}

function reject(code: ContextReferenceRejectionCode, link: ContextReferenceLink): ContextReferenceRejection {
  return { code, linkId: link.id };
}

function activeComponent(document: AssemblyDocument, id: string): AssemblyComponent | undefined {
  const component = findComponent(document, id);
  return component === undefined || component.suppressed ? undefined : component;
}

/** 平面の結び付けの端の部品。どこかの階で抑制されていれば undefined。 */
function activeOccurrence(document: AssemblyDocument, library: PartLibrary, id: string,
  path: ContextReferenceLink['targetPath']): AssemblyComponent | undefined {
  const occurrence = contextOccurrence(document, library, id, path);
  return occurrence === undefined || occurrence.suppressed ? undefined : occurrence.component;
}

/** 結び付けの先の部品の参照。部分組立の中の部品なら、平面の結び付けが持つ参照。 */
function targetPartRefOf(document: AssemblyDocument, link: ContextReferenceLink): string | null {
  if (link.targetPath !== undefined) return link.plane?.targetPartRef ?? null;
  const component = findComponent(document, link.targetComponentId);
  return component === undefined ? null : partRefOf(component);
}

/**
 * 元の部品の点が、先の部品の点から(ほかの結び付けをたどって)決まるなら循環。元と先が同じ部品(別の配置を含む)も循環。
 * 同じ id の結び付けの辺は使わない(置き換えの前の自分自身を数えない)。
 */
function cyclic(document: AssemblyDocument, links: readonly ContextReferenceLink[], link: ContextReferenceLink): boolean {
  const graph = contextPartGraph(document, links);
  const targetPart = graph.partOf(link.targetComponentId), sourcePart = graph.partOf(link.sourceComponentId);
  return targetPart !== null && sourcePart !== null && reaches(graph, sourcePart, targetPart, link.id);
}

/** 端の部品と参照の一致は、呼ぶ側(withContextPlaneLink)が先に確かめる。 */
function contextPlaneWouldCycle(document: AssemblyDocument, library: PartLibrary, link: ContextReferenceLink,
  binding: ContextPlaneBinding): boolean {
  const root = contextPartGraph(document, (document.contextReferences ?? []).filter(other => other.id !== link.id));
  const edges = new Map<string, ContextPartEdge[]>();
  const append = (graph: ContextPartGraph): void => {
    for (const [part, more] of graph.edges) {
      const list = edges.get(part);
      if (list === undefined) edges.set(part, [...more]);
      else for (const edge of more) list.push(edge);
    }
  };
  append(root);
  const scanned = new Set<string>(), pending = [document];
  while (pending.length > 0) {
    const assembly = pending.pop();
    if (assembly === undefined) break;
    for (const component of assembly.components) {
      if (component.source.kind !== 'subAssembly' || scanned.has(component.source.assemblyRef)) continue;
      const ref = component.source.assemblyRef, child = library.assemblies?.get(ref);
      if (child === undefined) return true;
      scanned.add(ref);
      append(contextPartGraph(child, child.contextReferences ?? []));
      pending.push(child);
    }
  }
  return reaches({ partOf: root.partOf, edges }, binding.sourcePartRef, binding.targetPartRef, null);
}

/**
 * 結び付けを元から計算し直し、Aの部品文書の基準点へ書く。断る時は文書を作らない(呼び出し側の文書は変えない)。
 */
export function applyContextReference(
  context: ContextReferenceContext, link: ContextReferenceLink,
): ContextReferenceUpdate | ContextReferenceRejection {
  if (link.plane !== undefined) return reject('unsupportedSource', link);
  const target = activeComponent(context.document, link.targetComponentId);
  if (target === undefined) return reject('targetComponentMissing', link);
  const source = activeComponent(context.document, link.sourceComponentId);
  if (source === undefined) return reject('sourceComponentMissing', link);
  const partRef = partRefOf(target);
  if (partRef === null) return reject('targetNotEmbeddedPart', link);
  // 同じ部品を元と先にすると、点を書くたびに元の形も動く。
  if (partRefOf(source) === partRef) return reject('samePart', link);
  // 先の部品文書を他の置いた部品も使っていれば、書くと選んでいない配置まで動く。選んだ配置を
  // 独立した部品にするまで断る(抑制した配置も同じ一式を指すので数える)。
  if (context.document.components.some((component) => component.id !== target.id && partRefOf(component) === partRef)) {
    return reject('targetPartShared', link);
  }
  // 別の結び付けが同じ基準点を決めていれば、どちらが正か決まらない。
  if (context.links.some((other) => other.id !== link.id && contextReferenceTargetIds(other).includes(link.targetReferenceId)
    && targetPartRefOf(context.document, other) === partRef)) {
    return reject('duplicateTarget', link);
  }
  if (link.source.fingerprint.kind !== 'vertex' && link.source.fingerprint.kind !== 'face') {
    return reject('unsupportedSource', link);
  }
  if (cyclic(context.document, context.links, link)) return reject('cyclicReference', link);
  const part = context.partDocument(target);
  const feature = part === null ? undefined : findReference(part, link.targetReferenceId);
  if (part === null || feature === undefined) return reject('targetReferenceMissing', link);
  if (feature.kind !== 'referencePoint') return reject('targetReferenceNotPoint', link);
  if (!validPlacement(target.placement) || !validPlacement(source.placement)) return reject('invalidPlacement', link);
  const local = context.resolvePoint(source, link.source);
  if (local === null || !local.every(Number.isFinite)) return reject('sourceUnresolved', link);
  const world = applyPlacementToPoint(rigidPlacementOf(source.placement), local);
  const point = applyPlacementToPoint(inversePlacement(rigidPlacementOf(target.placement)), world);
  if (!point.every(Number.isFinite)) return reject('invalidPlacement', link);
  const next: ReferencePointFeature = { ...feature, definition: { kind: 'coordinate', at: {
    mode: 'absolute', x: expressionValueFromNumber(point[0]), y: expressionValueFromNumber(point[1]),
    z: expressionValueFromNumber(point[2]),
  } } };
  return { partRef, part: replaceReference(part, feature.id, next), point };
}

function samePlaneSource(previous: ContextReferenceLink, next: ContextReferenceLink): boolean {
  return previous.sourceComponentId === next.sourceComponentId && samePath(previous.sourcePath, next.sourcePath)
    && previous.plane?.sourceInvalidated === next.plane?.sourceInvalidated
    && previous.plane?.sourcePartRef === next.plane?.sourcePartRef
    && previous.plane?.sourcePartId === next.plane?.sourcePartId
    && isSameSubShape(previous.source, next.source);
}

/** Check the persisted identity and reservations before attaching or updating a plane. */
export function withContextPlaneLink(
  document: AssemblyDocument, library: PartLibrary, link: ContextReferenceLink,
): AssemblyDocument | ContextReferenceRejection {
  const binding = link.plane;
  if (binding === undefined || link.source.origin?.shapeKind !== 'face'
    || link.source.fingerprint.kind !== 'face' || link.source.fingerprint.surfaceKind !== 'plane') {
    return reject('unsupportedSource', link);
  }
  const target = activeOccurrence(document, library, link.targetComponentId, link.targetPath);
  if (target === undefined) return reject('targetComponentMissing', link);
  const source = activeOccurrence(document, library, link.sourceComponentId, link.sourcePath);
  if (source === undefined) return reject('sourceComponentMissing', link);
  const part = library.parts.get(binding.targetPartRef);
  if (partRefOf(target) !== binding.targetPartRef || part === undefined || planePointIds(part, link) === null) {
    return reject('targetReferenceMissing', link);
  }
  if (binding.sourceInvalidated === true || !planeSourceExists(library, source, link)) {
    return reject('sourceUnresolved', link);
  }
  if (binding.sourcePartRef === binding.targetPartRef) return reject('samePart', link);
  // 部分組立の中の配置まで数えるのは、確定の入口(ui の contextReferenceCommand.ts・partEditActions.ts)。ここでは根の配置だけを見る。
  if (document.components.some(component => (link.targetPath !== undefined || component.id !== target.id)
    && partRefOf(component) === binding.targetPartRef)) {
    return reject('targetPartShared', link);
  }
  const existing = document.contextReferences ?? [];
  const previous = existing.find(other => other.id === link.id);
  if (previous !== undefined && (previous.plane === undefined || previous.targetComponentId !== link.targetComponentId
    || !samePath(previous.targetPath, link.targetPath)
    || previous.targetReferenceId !== link.targetReferenceId || previous.plane.targetPartRef !== binding.targetPartRef
    || previous.plane.targetPartId !== binding.targetPartId
    || previous.plane.pointIds.some((id, index) => id !== binding.pointIds[index]))) return reject('duplicateTarget', link);
  const targets = new Set(contextReferenceTargetIds(link));
  if (targets.size !== 4 || existing.some(other => other.id !== link.id
    && targetPartRefOf(document, other) === binding.targetPartRef
    && contextReferenceTargetIds(other).some(id => targets.has(id)))) return reject('duplicateTarget', link);
  if (contextPlaneWouldCycle(document, library, link, binding)) return reject('cyclicReference', link);
  if (previous !== undefined && samePlaneSource(previous, link)) return document;
  return { ...document, contextReferences: previous === undefined ? [...existing, link]
    : existing.map(other => other === previous ? link : other) };
}

function movePlanePoint(part: PartDocument, pointId: string, position: Vec3): PartDocument {
  const feature = findReference(part, pointId);
  if (feature?.kind !== 'referencePoint') return part;
  const current = feature.definition;
  if (current.kind === 'coordinate' && current.at.mode === 'absolute'
    && [current.at.x, current.at.y, current.at.z].every((coordinate, index) =>
      withinMagnitude(coordinate.value - position[index], SKETCH_TOLERANCE_MM))) return part;
  return replaceReference(part, pointId, { ...feature, definition: { kind: 'coordinate', at: {
    mode: 'absolute', x: expressionValueFromNumber(position[0]), y: expressionValueFromNumber(position[1]),
    z: expressionValueFromNumber(position[2]),
  } } });
}

async function commitContextPlane(
  document: AssemblyDocument, library: PartLibrary, link: ContextReferenceLink, resolvePlane?: ContextPlaneResolver,
): Promise<ContextReferenceCommit | ContextReferenceRejection> {
  const next = withContextPlaneLink(document, library, link);
  if ('code' in next) return next;
  const binding = link.plane, points = resolvePlane?.(link);
  if (binding === undefined || points == null || points.some(point => !point.every(Number.isFinite))) {
    return reject('sourceUnresolved', link);
  }
  const part = library.parts.get(binding.targetPartRef);
  const feature = part === undefined ? undefined : findReference(part, link.targetReferenceId);
  if (part === undefined || feature?.kind !== 'referencePlane') return reject('targetReferenceMissing', link);
  const byId = new Map(binding.pointIds.map((id, index) => [id, points[index]]));
  const check = resolvePlaneSpec(feature.plane, {
    point: reference => reference.kind === 'point' ? byId.get(reference.pointId) ?? null : null,
    axis: () => null, workPlane: () => null,
  });
  if (!check.ok) return reject('invalidPlacement', link);
  const moved = binding.pointIds.reduce((current, id, index) => movePlanePoint(current, id, points[index]), part);
  const provenance = library.partFiles.find(file => file.ref === binding.targetPartRef);
  return { document: next, point: points[0], library: moved === part ? library
    : await replacePartDocument(library, binding.targetPartRef, moved, provenance === undefined ? {}
      : { importedAt: provenance.importedAt }) };
}

/** 確定の結果。`applyAssembly(document, library)` へそのまま渡す(1回が Undo の1段)。 */
export interface ContextReferenceCommit {
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
  readonly point: Vec3;
}

/**
 * 結び付けを作る・更新する確定。同じ id の結び付けは置き換え、無ければ足す。部品文書は
 * `replacePartDocument`(抱き込んだ部品の差し替えの正本)で書き換える。断る時は何も作らない。
 */
export async function commitContextReference(
  document: AssemblyDocument, library: PartLibrary, link: ContextReferenceLink,
  resolvePoint: ContextReferenceContext['resolvePoint'], resolvePlane?: ContextPlaneResolver,
): Promise<ContextReferenceCommit | ContextReferenceRejection> {
  if (link.plane !== undefined) return commitContextPlane(document, library, link, resolvePlane);
  const existing = document.contextReferences ?? [];
  if (existing.some(other => other.id === link.id && other.plane !== undefined)) return reject('duplicateTarget', link);
  const links = existing.some((other) => other.id === link.id)
    ? existing.map((other) => other.id === link.id ? link : other) : [...existing, link];
  const update = applyContextReference({ document, links, resolvePoint,
    partDocument: (component) => component.source.kind === 'part' ? partOf(library, component.source.partRef) ?? null : null,
  }, link);
  if ('code' in update) return update;
  return { document: { ...document, contextReferences: links },
    library: await replacePartDocument(library, update.partRef, update.part), point: update.point };
}

/**
 * 再計算済みのボディから点を引く既定の口。同じ id のボディがちょうど1つで、参照が今の形で
 * 一意に選べた時だけ、その頂点・面の中心(今の形の位置)を返す。
 *
 * 座標: 照合の幾何は `faces[].centroid`・`vertices[].position`(`subShapeMatching.ts`)で、kernel の
 * `buildSolidBodyMesh` は部分形状の一覧を枠なしで集める(`collectSubShapes` に枠を渡さない)。
 * `coordinateFrame`(local)は表示の配列 `positions`・`edgePositions` だけの原点なので、ここでは足さない。
 */
export function contextPointResolverFromBodies(
  bodiesOf: (component: AssemblyComponent) => readonly SolidBody[] | null,
  resolve: (body: SolidBody, reference: SubShapeRef) => SubShapeReferenceResolution,
): ContextReferenceContext['resolvePoint'] {
  return (component, reference) => {
    const matches = bodiesOf(component)?.filter((body) => body.featureId === reference.bodyFeatureId) ?? [];
    const body = matches.length === 1 ? matches[0] : undefined;
    if (body === undefined || !body.isValid) return null;
    const resolution = resolve(body, reference);
    if (resolution.status !== 'matched') return null;
    const geometry = resolution.match.geometry;
    return geometry.kind === reference.fingerprint.kind && geometry.position.every(Number.isFinite) ? geometry.position : null;
  };
}
