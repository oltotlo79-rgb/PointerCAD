/**
 * 置いた部分組立を、元のファイルの今の中身で取り込み直す計画(X-17)。純関数だけ。
 *
 * 置いた行が指す定義の中身だけを入れ替え、根の行(位置・名前・固定)と、合致・ジョイント・寸法の相手は書き替えない。
 * 同じ定義を使う配置は全部新しい中身になる(部品の取り込み直しと同じ)。中の部品は根からの道(部品の id の並び)で対応を
 * 見る。id は残っている物の最大の次を振るので、消して足した別の部品が同じ id になり得る。道の各段で同じ部品か
 * (`isSameComponent`)も比べる。相手が消えた合致などは消さずに残し、名前を返して画面が知らせる。中の部品への固定と作図面の
 * 結び付けは、相手が消えると外れ、相手の場所に別の部品が入ると相手が替わるので、別に返して入れる前に知らせる。
 */
import {
  canonicalDrawingSourceText, detectSubAssemblyProblem, findComponent, isSameComponent, mateTargetOccurrencePath,
  pruneAttachedComponents, pruneContextPlaneLinks, SUB_ASSEMBLY_CYCLE_TEXT,
  type AssemblyComponent, type AssemblyDocument, type AssemblyDocumentBundle, type ContextReferenceLink, type Joint, type MateTarget,
  type PartLibrary,
} from '@pointercad/model';

import type { showPlaneLinkNotice } from '../file/planeLinkNotice.js';
import { failureMessage } from '../i18n/failureMessage.js';
import { adoptAssemblyBundle, isCurrentAssemblyFile } from './replaceCommands.js';

/** 取り込み直すと相手が無くなる物 1 つ。`connection` は中の部品を直接つないだボルト・溶接、`drive` は中の輪に掛けたベルト・チェーン。 */
interface SubAssemblyRefreshLoss {
  readonly kind: 'mate' | 'joint' | 'dimension' | 'connection' | 'drive';
  readonly name: string;
  /** `gone` = 相手の部品が無い。`changed` = 同じ id に別の部品が入っている。 */
  readonly reason: 'gone' | 'changed';
}

/** 取り込み直すと外れるか、相手が替わる、部品の固定と作図面の結び付け 1 つ。 */
interface SubAssemblyRefreshRelink {
  readonly kind: 'attachment' | 'contextLink';
  readonly name: string;
  /** `detached` = 外れる。`changed` = 残るが相手が替わる(固定は同じ場所に入った部品へ付き、結び付けは元の面に付いて動かなくなる)。 */
  readonly outcome: 'detached' | 'changed';
  /** `gone`・`changed` は相手が無くなる物と同じ。`reimported` = 同じ部品だが、取り込み直すので部品の参照が新しくなる。 */
  readonly reason: SubAssemblyRefreshLoss['reason'] | 'reimported';
}

export interface SubAssemblyRefreshPlan {
  /** 新しい中身を入れ、使われなくなった前の部品と部分組立を外した一式。根の組立は変えない。 */
  readonly library: PartLibrary;
  readonly assemblyRef: string;
  /** 選んだファイルの組立の名前。 */
  readonly fileAssemblyName: string;
  /** 中身が今と同じ。適用しない。 */
  readonly unchanged: boolean;
  /** この定義を使う配置の数(入れ子の中の配置も数える)。 */
  readonly occurrenceCount: number;
  /** 部分組立の直下の部品の数。 */
  readonly keptCount: number;
  readonly addedCount: number;
  readonly removedCount: number;
  /** 直下に在る、中の部分組立の数。中身は選んだファイルに保存されている物になる。 */
  readonly innerSubAssemblyCount: number;
  readonly losses: readonly SubAssemblyRefreshLoss[];
  /** 中の部品への固定と、中の部品が元か先の作図面の結び付けのうち、外れるか相手が替わる物。 */
  readonly relinks: readonly SubAssemblyRefreshRelink[];
  /** 中のジョイントが無くなるか、同じ番号の別のジョイントになる、段をまたぐ連動(歯車・カム)の id。 */
  readonly changedCouplings: readonly string[];
}

/**
 * 取り込み直しの窓の状態。保存・Undo へは入れない。どの段も、作った時の文書・一式が今の物と同じ間だけ有効。
 * `confirm` = 確かめを待つ計画。`applied` = 入れた後。形の計算が済むと、前は見つかっていた相手が無くなった合致・
 * ジョイントの名を出すため、入れる前に見つからなかった物を覚えておく。
 */
export type SubAssemblyRefreshState = {
  readonly documentId: string;
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
} & (
  | { readonly stage: 'confirm'; readonly componentId: string; readonly componentName: string; readonly fileName: string;
      readonly plan: SubAssemblyRefreshPlan;
      /** 選んだファイルを読む時に外した平面の結び付け。入れた時に、済んだ知らせと一緒に出す。 */
      readonly droppedPlaneLinks: Parameters<typeof showPlaneLinkNotice>[0] }
  | { readonly stage: 'applied'; readonly before: UnresolvedReferences }
);

/** 今の形で相手が見つからない合致・ジョイントの id。 */
interface UnresolvedReferences {
  readonly mates: ReadonlySet<string>;
  readonly joints: ReadonlySet<string>;
}

type SubAssemblyRefreshResult =
  | { readonly ok: true; readonly plan: SubAssemblyRefreshPlan }
  | { readonly ok: false; readonly message: string };

/** 組立と、その組立の部品・部分組立を引く一式。 */
interface Tree {
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
}

/** 道の各段の部品。途中で切れる道は null。 */
function componentsAlong({ document, library }: Tree, path: readonly string[]): readonly AssemblyComponent[] | null {
  const found: AssemblyComponent[] = [];
  let owner: AssemblyDocument | undefined = document;
  for (const id of path) {
    const component: AssemblyComponent | undefined = owner === undefined ? undefined : findComponent(owner, id);
    if (component === undefined) return null;
    found.push(component);
    owner = component.source.kind === 'subAssembly' ? library.assemblies?.get(component.source.assemblyRef) : undefined;
  }
  return found;
}

/** 道の相手が、取り込み直しで無くなるか。前から辿れない道は、取り込み直しのせいではないので数えない。 */
function lossReason(before: Tree, after: Tree, path: readonly string[]): SubAssemblyRefreshLoss['reason'] | null {
  const previous = componentsAlong(before, path);
  if (previous === null) return null;
  const next = componentsAlong(after, path);
  if (next === null) return 'gone';
  return previous.every((component, index) => isSameComponent(component, before.library, next[index], after.library))
    ? null : 'changed';
}

/** `before` の組立が持つ、部分組立の中を指す物のうち、`after` で相手が無くなる物。 */
function lossesOf(before: Tree, after: Tree): readonly SubAssemblyRefreshLoss[] {
  const { document } = before;
  const losses: SubAssemblyRefreshLoss[] = [];
  const add = (kind: SubAssemblyRefreshLoss['kind'], name: string, paths: readonly (readonly string[])[]): void => {
    // 1 段の道は `before` の組立の自分の部品で、取り込み直しでは変わらない。
    const reasons = paths.filter((path) => path.length > 1).map((path) => lossReason(before, after, path))
      .filter((reason) => reason !== null);
    if (reasons.length > 0) losses.push({ kind, name, reason: reasons.includes('gone') ? 'gone' : 'changed' });
  };
  const targets = (items: readonly (MateTarget | undefined)[]): readonly (readonly string[])[] =>
    items.filter((item) => item !== undefined).map(mateTargetOccurrencePath);
  for (const mate of document.mates) add('mate', mate.name, targets([mate.a, mate.b, mate.oppositeA, mate.oppositeB]));
  for (const joint of document.joints) add('joint', joint.name, targets([joint.a, joint.b]));
  for (const dimension of document.assemblyDimensions ?? []) add('dimension', dimension.name, targets([dimension.a, dimension.b]));
  for (const connection of document.jointOccurrenceConnections ?? []) {
    const generated = document.components.find((component) => connection.componentIds.includes(component.id));
    add('connection', generated?.name ?? '', [connection.firstPath, connection.secondPath]);
  }
  for (const drive of document.drives ?? []) {
    const made = document.components.find(({ id }) => drive.componentIds.includes(id));
    add('drive', made?.name ?? '', drive.members.map(({ componentId, path }) => [componentId, ...path ?? []]));
  }
  return losses;
}

/** 結び付けの名(先の部品の、根からの名と、作図面の名)。 */
function contextLinkName(tree: Tree, link: ContextReferenceLink): string {
  const target = componentsAlong(tree, [link.targetComponentId, ...link.targetPath ?? []]);
  const source = target?.at(-1)?.source;
  const plane = (source?.kind === 'part' ? tree.library.parts.get(source.partRef) : undefined)?.references
    .find(({ id }) => id === link.targetReferenceId)?.name;
  return [...target?.map(({ name }) => name) ?? [link.targetComponentId], ...(plane === undefined ? [] : [plane])].join(' / ');
}

/**
 * `before` の組立の、中の部品への固定と作図面の結び付けのうち、`after` で外れるか相手が替わる物。
 *
 * 結び付けは部品の参照ごと覚えていて、取り込み直した部品は同じ部品でも参照が新しくなる。残る物は、文書を入れる時と同じ決まり
 * (`pruneContextPlaneLinks`)に聞く。
 */
function relinksOf(before: Tree, after: Tree): readonly SubAssemblyRefreshRelink[] {
  const { document } = before;
  const attachments = document.components.flatMap(({ name, attachedTo }): SubAssemblyRefreshRelink[] => {
    const reason = attachedTo === undefined ? null : lossReason(before, after, attachedTo.path);
    return reason === null ? [] : [{ kind: 'attachment', name, outcome: reason === 'gone' ? 'detached' : 'changed', reason }];
  });
  const kept = new Map((pruneContextPlaneLinks(document, after.library).contextReferences ?? []).map((link) => [link.id, link] as const));
  const links = (document.contextReferences ?? []).flatMap((link): SubAssemblyRefreshRelink[] => {
    const next = kept.get(link.id);
    if (next === link) return [];
    const reason = lossReason(before, after, [link.targetComponentId, ...link.targetPath ?? []])
      ?? lossReason(before, after, [link.sourceComponentId, ...link.sourcePath ?? []]) ?? 'reimported';
    return [{ kind: 'contextLink', name: contextLinkName(before, link), outcome: next === undefined ? 'detached' : 'changed', reason }];
  });
  return [...attachments, ...links];
}

/** 道の先の部分組立の中のジョイントと、それを持つ組立。 */
function jointInside(tree: Tree, path: readonly string[], jointId: string): { readonly joint: Joint; readonly owner: Tree } | null {
  const source = componentsAlong(tree, path)?.at(-1)?.source;
  const document = source?.kind === 'subAssembly' ? tree.library.assemblies?.get(source.assemblyRef) : undefined;
  const joint = document?.joints.find(({ id }) => id === jointId);
  return document === undefined || joint === undefined ? null : { joint, owner: { document, library: tree.library } };
}

/** `before` の組立が持つ段をまたぐ連動のうち、中のジョイントが無くなるか、種類かつなぐ部品が違う別のジョイントになる物の id。 */
function changedCouplingsOf(before: Tree, after: Tree): readonly string[] {
  const { crossLevelGearCouplings = [], crossLevelCamCouplings = [] } = before.document;
  return [...crossLevelGearCouplings, ...crossLevelCamCouplings].filter(({ childPath, childJointId }) => {
    const previous = jointInside(before, childPath, childJointId);
    if (previous === null) return false;
    const next = jointInside(after, childPath, childJointId);
    if (next === null || next.joint.kind !== previous.joint.kind) return true;
    return ([[previous.joint.a, next.joint.a], [previous.joint.b, next.joint.b]] as const).some(([old, current]) => {
      const path = mateTargetOccurrencePath(old), nextPath = mateTargetOccurrencePath(current);
      return path.length !== nextPath.length || path.some((id, index) => id !== nextPath[index])
        || lossReason(previous.owner, next.owner, path) !== null;
    });
  }).map(({ id }) => id);
}

interface Reachable {
  readonly parts: ReadonlySet<string>;
  readonly assemblies: ReadonlySet<string>;
}

/** 組立から辿れる部品と部分組立の参照。抑制した行も辿る(抑制を解くと使うため)。 */
export function reachableFrom({ document, library }: Tree): Reachable {
  const parts = new Set<string>(), assemblies = new Set<string>(), pending = [document];
  for (const current of pending) {
    for (const { source } of current.components) {
      if (source.kind === 'part') parts.add(source.partRef);
      if (source.kind !== 'subAssembly' || assemblies.has(source.assemblyRef)) continue;
      assemblies.add(source.assemblyRef);
      const nested = library.assemblies?.get(source.assemblyRef);
      if (nested !== undefined) pending.push(nested);
    }
  }
  return { parts, assemblies };
}

/** 前の中身だけが使っていて、どこからも使われなくなった部品と部分組立を外す。ほかの使われていない物には触らない。 */
function withoutAbandoned(library: PartLibrary, previous: Reachable, current: Reachable): PartLibrary {
  const keepsPart = (ref: string): boolean => !previous.parts.has(ref) || current.parts.has(ref);
  return {
    partFiles: library.partFiles.filter((file) => keepsPart(file.ref)),
    parts: new Map([...library.parts].filter(([ref]) => keepsPart(ref))),
    attachments: new Map([...library.attachments].filter(([ref]) => keepsPart(ref))),
    assemblies: new Map([...library.assemblies ?? []].filter(([ref]) =>
      !previous.assemblies.has(ref) || current.assemblies.has(ref))),
  };
}

/**
 * 参照の名前によらない中身の文字列。部品は取り込んだ時の内容と添付のハッシュで表す。ハッシュの無い部品・見つからない
 * 部分組立・循環が在れば null(同じとは言えない)。
 */
function contentTextOf({ document, library }: Tree, ancestors: ReadonlySet<string> = new Set()): string | null {
  const contents: string[] = [];
  for (const { source } of document.components) {
    if (source.kind === 'part') {
      const file = library.partFiles.find((candidate) => candidate.ref === source.partRef);
      if (file === undefined) return null;
      contents.push(`${file.contentHash}:${file.attachmentsDigest}`);
    } else if (source.kind === 'subAssembly') {
      const nested = ancestors.has(source.assemblyRef) ? undefined : library.assemblies?.get(source.assemblyRef);
      const text = nested === undefined ? null
        : contentTextOf({ document: nested, library }, new Set([...ancestors, source.assemblyRef]));
      if (text === null) return null;
      contents.push(text);
    } else contents.push('');
  }
  // 保存の版は使った機能で決まり、読み書きだけで変わり得るので比べない。
  const components = document.components.map((component) => component.source.kind === 'standardPart' ? component
    : { ...component, source: { kind: component.source.kind } });
  const contextReferences = document.contextReferences?.map((link) => link.plane === undefined ? link
    : { ...link, plane: { ...link.plane, targetPartRef: '', sourcePartRef: '' } });
  return canonicalDrawingSourceText([{ ...document, schemaVersion: 0, components,
    ...(contextReferences === undefined ? {} : { contextReferences }) }, contents]);
}

/** 定義 `assemblyRef` を使う配置の数。循環する枝は数えない。 */
function occurrenceCountOf({ document, library }: Tree, assemblyRef: string, ancestors: ReadonlySet<string> = new Set()): number {
  let count = 0;
  for (const { source } of document.components) {
    if (source.kind !== 'subAssembly' || ancestors.has(source.assemblyRef)) continue;
    if (source.assemblyRef === assemblyRef) { count += 1; continue; }
    const nested = library.assemblies?.get(source.assemblyRef);
    if (nested !== undefined) {
      count += occurrenceCountOf({ document: nested, library }, assemblyRef, new Set([...ancestors, source.assemblyRef]));
    }
  }
  return count;
}

/**
 * 根の部品 `componentId`(置いた部分組立)を、選んだファイルの一式で取り込み直す計画。根の部品が無い・部分組立でない・
 * 定義が無い時は null。`currentFileDocument` は、選んだファイルが今開いているファイルと同じ名前の時だけ渡す(置く時と同じ)。
 */
export function planSubAssemblyRefresh(
  document: AssemblyDocument, library: PartLibrary, componentId: string,
  bundle: AssemblyDocumentBundle, currentFileDocument?: AssemblyDocument,
): SubAssemblyRefreshResult | null {
  const source = findComponent(document, componentId)?.source;
  const previous = source?.kind === 'subAssembly' ? library.assemblies?.get(source.assemblyRef) : undefined;
  if (source?.kind !== 'subAssembly' || previous === undefined) return null;
  if (isCurrentAssemblyFile(document, bundle, currentFileDocument)) {
    return { ok: false, message: failureMessage(SUB_ASSEMBLY_CYCLE_TEXT) };
  }
  const { assemblyRef } = source;
  const adopted = adoptAssemblyBundle(library, bundle);
  const assemblies = new Map(adopted.library.assemblies);
  assemblies.set(assemblyRef, adopted.document);
  const written: PartLibrary = { ...adopted.library, assemblies };
  const problem = detectSubAssemblyProblem(document, assemblies);
  if (problem !== null) return { ok: false, message: failureMessage(problem.text) };

  const before: Tree = { document, library }, after: Tree = { document, library: written };
  const reachable = reachableFrom(before);
  const cleaned = withoutAbandoned(written, reachableFrom({ document: previous, library }), reachableFrom(after));
  // 根の組立の外れる固定は、文書を入れる時に外れる。ほかの部分組立が持つ物は一式の中なので、ここで外す。
  const nextLibrary: PartLibrary = { ...cleaned, assemblies: new Map([...cleaned.assemblies ?? []].map(([ref, owner]) =>
    [ref, ref !== assemblyRef && reachable.assemblies.has(ref) ? pruneAttachedComponents(owner, cleaned) : owner] as const)) };
  // 取り込み直す定義の外の組立(根と、ほかの部分組立)が、この定義の中を指す物を調べる。
  const owners = [document, ...[...library.assemblies ?? []]
    .filter(([ref]) => ref !== assemblyRef && reachable.assemblies.has(ref) && nextLibrary.assemblies?.has(ref) === true)
    .map(([, owner]) => owner)];
  const next = adopted.document;
  const kept = previous.components.filter((component) => {
    const same = findComponent(next, component.id);
    return same !== undefined && isSameComponent(component, library, same, written);
  }).length;
  const previousText = contentTextOf({ document: previous, library });
  return { ok: true, plan: {
    library: nextLibrary, assemblyRef, fileAssemblyName: bundle.document.name,
    unchanged: previousText !== null && previousText === contentTextOf({ document: next, library: written }),
    occurrenceCount: occurrenceCountOf(before, assemblyRef),
    keptCount: kept, addedCount: next.components.length - kept, removedCount: previous.components.length - kept,
    innerSubAssemblyCount: next.components.filter((component) => component.source.kind === 'subAssembly').length,
    losses: owners.flatMap((owner) => lossesOf({ document: owner, library }, { document: owner, library: written })),
    relinks: owners.flatMap((owner) => relinksOf({ document: owner, library }, { document: owner, library: written })),
    changedCouplings: owners.flatMap((owner) => changedCouplingsOf({ document: owner, library }, { document: owner, library: written })),
  } };
}
