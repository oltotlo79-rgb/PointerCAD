/**
 * 置いた部品の形の表し方(実際の形・省いた形)を替える(X-15c。2026-12-07 の利用者の指示「個別もしくは全体で簡易表示かリアルな
 * 表示を切り替えれるようにすること」)。
 *
 * 替えるのは、族に「形の表し方」の欄が在る規格部品(族の部品 `catalogItem`)と、旧い形式のねじの 4 種(六角ボルト・六角ナット・
 * 六角穴付きボルト・なべ小ねじ。X-15e)だけ。部品の id・名前・位置・材質は変えず、保存の元の
 * 欄だけを替える。形が替わるので、合致・ジョイント・寸法の面の指紋は、差し替え(replaceComponent.ts の planReplacement)と同じ道で
 * 新しい形の上で選び直す。選び直せない参照は消さず、古い指紋のまま残す(呼び手が確かめを出す)。それ以外の記録のうち、部品の面・辺・
 * 点の指紋を持つ物(ボルト締結の穴・アセンブリの中の参照の元・すみ肉溶接の面)は選び直さないので、それに指される部品は替えずに
 * 残す(splitRepresentationChanges)。部品の id だけを持つ記録は、表し方を替えても指し先が変わらないので数えない。入れ子の組立の
 * 中身は別の文書なので替えない。
 */
import type { ThreadRepresentation } from '../part/types.js';
import {
  modeledRepresentationField, REPRESENTATION_KEY, representationDefaultOf, representationOf, threadRepresentationOf, withRepresentationValue,
} from './catalog/lengthOption.js';
import { PRODUCT_CATALOG_REGISTRY, type CatalogRegistry } from './catalog/registry.js';
import { catalogItemRejection, createCatalogItemSource } from './catalog/source.js';
import { planReplacement, type ReplacementPlan, type ReplacementResolvedData } from './replaceComponent.js';
import type { StandardPartSource } from './resolveAssembly.js';
// 旧い形式のねじの 4 種(形の表し方の欄を持つ種類)は、形を作る側の 1 か所の宣言から読む(X-15e)。
import { buildStandardPartFromSource, LEGACY_THREADED_CATALOGS } from './standard/buildStandardPart.js';
import type { AssemblyComponent, AssemblyDocument, MateTarget } from './types.js';

// 書き出さない(ほかのファイルは名前で読まない。使われない書き出しを増やさない)。
interface RepresentationChange {
  readonly componentId: string;
  /** 表し方の欄だけを替えた保存の元。 */
  readonly source: StandardPartSource;
}

/** Keep the standard source and every authored option apart from the registered representation choice. */
function standardPartSourceWithoutRepresentation(source: StandardPartSource): StandardPartSource {
  if (!Object.hasOwn(source.options, REPRESENTATION_KEY)) return source;
  const options = Object.fromEntries(Object.entries(source.options).filter(([key]) => key !== REPRESENTATION_KEY));
  return { ...source, options };
}

/**
 * 置いた部品の今の形の表し方(保存に欄が無ければ族の既定。旧い形式のねじの 4 種は省いた形)。欄の無い族の部品・読み込んでいない族・
 * ほかの旧い形式は null。
 */
export function componentRepresentation(component: AssemblyComponent,
  registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY): ThreadRepresentation | null {
  const source = component.source;
  if (source.kind !== 'standardPart') return null;
  if (LEGACY_THREADED_CATALOGS.has(source.catalog)) return threadRepresentationOf(source.options);
  if (source.catalog !== 'catalogItem') return null;
  const family = registry.loaded(source.options.family ?? '');
  const absent = family === undefined ? null : representationDefaultOf(family.options);
  return absent === null ? null : representationOf(source.options, absent);
}

/**
 * 結合の入れ替え(板を別の候補へ替える。frameJointSwap.ts)で置き直す溝用のナット・ボルトの形の表し方。作り直す前の部品
 * `componentIds` の今の表し方を保つ(部品ごとに替えた後に入れ替えても、省いた形へ戻さない)。1 つでも実際の形なら実際の形、表し方を
 * 持つ部品が無ければ undefined(呼び手の既定のまま)。ボルト締結を直す時は、部品ごとの `withKeptFastenerRepresentations` を使う。
 */
export function keptFastenerRepresentation(document: AssemblyDocument, componentIds: readonly string[],
  registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY): ThreadRepresentation | undefined {
  const kept = document.components.flatMap((component) => {
    const representation = componentIds.includes(component.id) ? componentRepresentation(component, registry) : null;
    return representation === null ? [] : [representation];
  });
  return kept.length === 0 ? undefined : kept.includes('modeled') ? 'modeled' : 'simplified';
}

/**
 * 規格部品の種類の鍵(族の部品は族の id まで。呼び・長さ・表し方は入れない)。規格部品でない物は null。締結を作り直す前と後の部品を、
 * 同じ種類の中の並びの順で対にする時と、別の一式の同じ行を比べる時(componentIdentity.ts)に使う。
 */
export function standardPartRole(component: AssemblyComponent): string | null {
  const source = component.source;
  if (source.kind !== 'standardPart') return null;
  return source.catalog === 'catalogItem' ? `catalogItem:${source.options.family ?? ''}` : source.catalog;
}

/** 部品 `ids` を役ごとに、`ids` の並びの順で集める(文書に無い id・規格部品でない部品は入れない)。 */
function partsByRole(document: AssemblyDocument, ids: readonly string[]): ReadonlyMap<string, readonly AssemblyComponent[]> {
  const roles = new Map<string, AssemblyComponent[]>();
  for (const id of ids) {
    const component = document.components.find((candidate) => candidate.id === id);
    const role = component === undefined ? null : standardPartRole(component);
    if (component !== undefined && role !== null) roles.set(role, [...(roles.get(role) ?? []), component]);
  }
  return roles;
}

/**
 * 締結を作り直した後の部品 `afterIds` に、作り直す前の部品 `beforeIds` のうち同じ役・同じ番の部品の表し方を戻す(X-15e。ボルト締結を
 * 直す時。根の締結も入れ子の組立の中の締結も同じ。2026-12-19 の統括の決定: 前に在った部品は前の表し方を保ち、新しく出来た部品だけ置く時の設定のまま)。
 * 役ごとの部品の数が前と違う役は、対を決められないので戻さない。戻すのは
 * 表し方の欄だけ(作り直した締結の部品は合致・ジョイントを持たない。boltedJointEdit.ts の jointPartsIssue が確かめる)。
 */
export function withKeptFastenerRepresentations(before: AssemblyDocument, beforeIds: readonly string[], after: AssemblyDocument,
  afterIds: readonly string[], registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY): AssemblyDocument {
  const previous = partsByRole(before, beforeIds);
  const sources = new Map([...partsByRole(after, afterIds)].flatMap(([role, parts]) => {
    const old = previous.get(role);
    if (old === undefined || old.length !== parts.length) return [];
    return parts.flatMap((part, index) => {
      const oldPart = old[index];
      const kept = oldPart === undefined ? null : componentRepresentation(oldPart, registry);
      const change = kept === null ? null : changeOf(part, kept, registry);
      return change === null ? [] : [[change.componentId, change.source] as const];
    });
  }));
  if (sources.size === 0) return after;
  return { ...after, components: after.components.map((component) => {
    const source = sources.get(component.id);
    return source === undefined ? component : { ...component, source };
  }) };
}

/**
 * 旧い形式のねじの部品の切り替え(X-15e): 表し方の欄だけを足す・外す(実際の形の時だけ書く。createStandardPartSource と同じく最後の欄)。
 * 版(catalogRevision・generatorRevision)とほかの欄は元のまま。形が作れない元は替えない。
 */
function legacyChangeOf(componentId: string, source: StandardPartSource,
  representation: ThreadRepresentation): RepresentationChange | null {
  const base = standardPartSourceWithoutRepresentation(source);
  const next: StandardPartSource = { ...base, options: { ...base.options, ...modeledRepresentationField(representation) } };
  return buildStandardPartFromSource(next) === null ? null : { componentId, source: next };
}

function changeOf(component: AssemblyComponent, representation: ThreadRepresentation,
  registry: CatalogRegistry): RepresentationChange | null {
  const current = componentRepresentation(component, registry);
  const source = component.source;
  if (current === null || current === representation || source.kind !== 'standardPart') return null;
  if (LEGACY_THREADED_CATALOGS.has(source.catalog)) return legacyChangeOf(component.id, source, representation);
  const family = registry.loaded(source.options.family ?? '');
  const row = family?.rows.find(({ key }) => key === source.options.item);
  if (family === undefined || row === undefined || catalogItemRejection(source, registry) !== null) return null;
  const created = createCatalogItemSource(family, row, withRepresentationValue(source.options, representation));
  const next: StandardPartSource = { ...source, options: created.options };
  return catalogItemRejection(next, registry) === null ? { componentId: component.id, source: next } : null;
}

/**
 * 表し方を `representation` へ替える部品と、替えた後の元(並びは組立の部品の並び)。`componentIds` が null なら組立の直下の全部の部品。
 * 欄の無い族・読み込んでいない族・作れない部品・既に同じ表し方の部品は入れない。
 */
export function representationChanges(document: AssemblyDocument, componentIds: readonly string[] | null,
  representation: ThreadRepresentation, registry: CatalogRegistry = PRODUCT_CATALOG_REGISTRY): readonly RepresentationChange[] {
  const wanted = componentIds === null ? null : new Set(componentIds);
  return document.components.flatMap((component) => {
    if (wanted !== null && !wanted.has(component.id)) return [];
    const change = changeOf(component, representation, registry);
    return change === null ? [] : [change];
  });
}

/** 部品の面・辺・点の指紋を持ち、差し替えの計画(planReplacement)が新しい形の上で選び直さない記録の種類。 */
export type RepresentationReferenceKind = 'boltedJoint' | 'contextReference' | 'weld';

/**
 * 種類ごとの「部品 `id` の指紋を持つ記録が在るか」(並びは知らせの並び)。指紋を持つ欄だけを見る:
 * ボルト締結は選んだ穴の部品(first・second の componentId と holeFace・matingFace)、アセンブリの中の参照は元の部品
 * (sourceComponentId と source)、すみ肉溶接は面と辺を選んだ配置(bodyWeld の在る記録の firstPath・secondPath の先頭)。
 * 部品の id だけを持つ欄(締結・溶接が足した部品の componentIds、参照の先、分解の段、手動の直交、梁の解析の入力、機構とカムの
 * 連結)は見ない(古い指紋のまま別の面へ付く事が無い)。
 */
const FINGERPRINT_REFERENCES: readonly (readonly [RepresentationReferenceKind,
  (document: AssemblyDocument, id: string) => boolean])[] = [
  ['boltedJoint', (document, id) => (document.boltedJoints ?? [])
    .some(({ first, second }) => first.componentId === id || second.componentId === id)],
  ['contextReference', (document, id) => (document.contextReferences ?? [])
    .some(({ sourceComponentId }) => sourceComponentId === id)],
  ['weld', (document, id) => (document.jointOccurrenceConnections ?? [])
    .some(({ bodyWeld, firstPath, secondPath }) => bodyWeld !== undefined && (firstPath[0] === id || secondPath[0] === id))],
];

/**
 * 替える部品を、指紋を持つ記録に指されていない物(`free`。替える)と指されている物(`held`。替えずに残す)に分ける(並びは `changes`
 * の並び)。`kinds` は `held` を指す記録の種類。呼び手は `free` だけを替え、`held` の数と種類を知らせる(古い指紋のまま黙って
 * 別の面へ付く道を作らない。ばねの寸法の変更 MeasuredSpringOptions と同じ向き)。
 */
export function splitRepresentationChanges(document: AssemblyDocument, changes: readonly RepresentationChange[]): {
  readonly free: readonly RepresentationChange[];
  readonly held: readonly RepresentationChange[];
  readonly kinds: readonly RepresentationReferenceKind[];
} {
  const isHeld = ({ componentId }: RepresentationChange): boolean =>
    FINGERPRINT_REFERENCES.some(([, refers]) => refers(document, componentId));
  return {
    free: changes.filter((change) => !isHeld(change)),
    held: changes.filter(isHeld),
    kinds: FINGERPRINT_REFERENCES.filter(([, refers]) => changes.some(({ componentId }) => refers(document, componentId)))
      .map(([kind]) => kind),
  };
}

/** 替える部品のどれかを指す合致・ジョイント(差し替えの計画の「選び直しの対象」と同じ数え方)。 */
function touchedConstraintIds(document: AssemblyDocument, componentIds: ReadonlySet<string>): ReadonlySet<string> {
  const touches = (target: MateTarget | undefined): boolean => target !== undefined && componentIds.has(target.componentId);
  return new Set([
    ...document.mates.filter((mate) => [mate.a, mate.b, mate.oppositeA, mate.oppositeB].some(touches)).map(({ id }) => id),
    ...document.joints.filter((joint) => touches(joint.a) || touches(joint.b)).map(({ id }) => id),
  ]);
}

/**
 * 替える部品ごとの新しい形(`resolved` は `changes` と同じ並び)で、差し替えの計画を部品の順に重ね、1 つの計画(Undo 1 段)にする。
 * 2 つの替える部品をつなぐ合致も 1 本と数える。`componentId`・`nextSource` は最初の部品。替える部品が無い・並びが合わない時は null。
 */
export function planRepresentationChange(document: AssemblyDocument, changes: readonly RepresentationChange[],
  resolved: readonly ReplacementResolvedData[]): ReplacementPlan | null {
  const first = changes[0];
  if (first === undefined || resolved.length !== changes.length) return null;
  let after = document;
  const unresolved = new Set<string>();
  const unresolvedDimensions = new Set<string>();
  for (const [index, change] of changes.entries()) {
    const data = resolved[index];
    const step = data === undefined ? null : planReplacement(after, change.componentId, change.source,
      { ...data, exactDimensionReferences: true });
    if (step === null) return null;
    after = step.after;
    for (const id of step.unresolvedIds) unresolved.add(id);
    for (const id of step.unresolvedDimensionIds ?? []) unresolvedDimensions.add(id);
  }
  const affectedCount = touchedConstraintIds(document, new Set(changes.map(({ componentId }) => componentId))).size;
  return { before: document, after, componentId: first.componentId, nextSource: first.source,
    matchedCount: affectedCount - unresolved.size, unmatchedCount: unresolved.size, affectedCount, unresolvedIds: [...unresolved],
    ...(unresolvedDimensions.size === 0 ? {} : { unresolvedDimensionIds: [...unresolvedDimensions] }) };
}
