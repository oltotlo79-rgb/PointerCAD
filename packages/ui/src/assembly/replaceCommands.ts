import { writeAssemblyDocument } from '@pointercad/io';
import {
  SUB_ASSEMBLY_CYCLE_TEXT,
  addComponent,
  applyReplacement,
  createComponentFor,
  detectSubAssemblyProblem,
  jointOccurrencePath,
  nestedComponentEditScope,
  planReplacement,
  rematchReplacedOccurrence,
  usesNestedMateTarget,
  usesNestedOccurrence,
  type AssemblyComponent,
  type AssemblyDocument,
  type AssemblyDocumentBundle,
  type ComponentSource,
  type EmbeddedPartAttachments,
  type PartDocument,
  type PartLibrary,
  type ReplacementPlan,
  type ReplacementPartNames,
  type SolidBody,
} from '@pointercad/model';

import { failureMessage } from '../i18n/failureMessage.js';

export type PlaceSubAssemblyResult =
  | {
      readonly ok: true;
      readonly document: AssemblyDocument;
      readonly library: PartLibrary;
      readonly component: AssemblyComponent;
    }
  | { readonly ok: false; readonly message: string };

function sameStoredAssembly(left: AssemblyDocument, right: AssemblyDocument): boolean {
  const savedAt = '1970-01-01T00:00:00.000Z';
  return writeAssemblyDocument(left, { savedAt }) === writeAssemblyDocument(right, { savedAt });
}

function nextRef(prefix: string, occupied: Set<string>): string {
  let serial = 1;
  while (occupied.has(`${prefix}${serial}`)) serial += 1;
  const ref = `${prefix}${serial}`;
  occupied.add(ref);
  return ref;
}

function remapDocument(
  document: AssemblyDocument,
  partRefs: ReadonlyMap<string, string>,
  assemblyRefs: ReadonlyMap<string, string>,
): AssemblyDocument {
  // 組立の文脈の平面の結び付けも部品の参照を持つ。古い参照が残ると、保存したファイルが読込の確かめで開けなくなる。
  const contextReferences = document.contextReferences?.map((link) => link.plane === undefined ? link : { ...link, plane: {
    ...link.plane,
    targetPartRef: partRefs.get(link.plane.targetPartRef) ?? link.plane.targetPartRef,
    sourcePartRef: partRefs.get(link.plane.sourcePartRef) ?? link.plane.sourcePartRef,
  } });
  return {
    ...document,
    ...(contextReferences === undefined ? {} : { contextReferences }),
    components: document.components.map((component) => {
      const source = component.source;
      if (source.kind === 'part') {
        return { ...component, source: { ...source, partRef: partRefs.get(source.partRef) ?? source.partRef } };
      }
      if (source.kind === 'subAssembly') {
        return { ...component, source: { ...source, assemblyRef: assemblyRefs.get(source.assemblyRef) ?? source.assemblyRef } };
      }
      return component;
    }),
  };
}

/** 選んだ `.pcada` が、今開いている組立そのもの(同じ保存ファイル)か。 */
export function isCurrentAssemblyFile(
  document: AssemblyDocument, bundle: AssemblyDocumentBundle, currentFileDocument: AssemblyDocument | undefined,
): boolean {
  // `AssemblyDocument.id` は文書内のローカルIDで、新規文書はどれも `assembly-1` になる。
  // 同じ保存ファイルを選んだときだけ、呼び手が最後に保存した文書を渡して内容で照合する。
  return bundle.document === document
    || (currentFileDocument !== undefined && sameStoredAssembly(bundle.document, currentFileDocument));
}

/**
 * `.pcada` 一式の部品と中の部分組立を、今の一式と重ならない参照で足す。返す `document` は一式の根の組立を同じ参照へ
 * 写した物で、一式へはまだ入れていない(置く時は新しい参照へ、取り込み直す時は今の参照へ呼び手が入れる)。
 */
export function adoptAssemblyBundle(
  library: PartLibrary, bundle: AssemblyDocumentBundle,
): { readonly library: PartLibrary; readonly document: AssemblyDocument } {
  const occupiedParts = new Set([
    ...library.parts.keys(),
    ...library.partFiles.map((file) => file.ref),
  ]);
  const partRefs = new Map<string, string>();
  for (const ref of bundle.embeddedDocuments.keys()) partRefs.set(ref, nextRef('part-', occupiedParts));

  const occupiedAssemblies = new Set(library.assemblies?.keys() ?? []);
  const assemblyRefs = new Map<string, string>();
  for (const ref of bundle.embeddedAssemblies.keys()) {
    assemblyRefs.set(ref, nextRef('assembly-', occupiedAssemblies));
  }

  const parts = new Map(library.parts);
  const attachments = new Map(library.attachments);
  for (const [ref, embedded] of bundle.embeddedDocuments) {
    const mapped = partRefs.get(ref);
    if (mapped === undefined) continue;
    parts.set(mapped, embedded.document);
    attachments.set(mapped, embedded.attachments);
  }
  const importedFiles = bundle.partFiles.flatMap((file) => {
    const ref = partRefs.get(file.ref);
    return ref === undefined ? [] : [{ ...file, ref }];
  });
  const assemblies = new Map(library.assemblies ?? []);
  for (const [ref, embedded] of bundle.embeddedAssemblies) {
    const mapped = assemblyRefs.get(ref);
    if (mapped !== undefined) assemblies.set(mapped, remapDocument(embedded.document, partRefs, assemblyRefs));
  }
  return {
    library: { partFiles: [...library.partFiles, ...importedFiles], parts, attachments, assemblies },
    document: remapDocument(bundle.document, partRefs, assemblyRefs),
  };
}

/** `.pcada` 一式の参照を現在の名前空間へ写し、1つの剛体として末尾へ置く。 */
export function placeSubAssemblyBundle(
  document: AssemblyDocument,
  library: PartLibrary,
  bundle: AssemblyDocumentBundle,
  currentFileDocument?: AssemblyDocument,
): PlaceSubAssemblyResult {
  if (isCurrentAssemblyFile(document, bundle, currentFileDocument)) {
    return { ok: false, message: failureMessage(SUB_ASSEMBLY_CYCLE_TEXT) };
  }

  const adopted = adoptAssemblyBundle(library, bundle);
  const assemblies = new Map(adopted.library.assemblies);
  const rootRef = nextRef('assembly-', new Set(assemblies.keys()));
  assemblies.set(rootRef, adopted.document);

  const nextLibrary: PartLibrary = { ...adopted.library, assemblies };
  const component = createComponentFor(document, { kind: 'subAssembly', assemblyRef: rootRef }, {
    partName: bundle.document.name,
  });
  const nextDocument = addComponent(document, component);
  const problem = detectSubAssemblyProblem(nextDocument, assemblies);
  if (problem !== null) return { ok: false, message: failureMessage(problem.text) };
  return { ok: true, document: nextDocument, library: nextLibrary, component };
}

export interface PreparedReplacement {
  readonly plan: ReplacementPlan;
  readonly requiresConfirmation: boolean;
  readonly catalogBatchCount?: number;
  readonly endCapLengthChange?: { readonly before: number; readonly after: number };
  /** 形の表し方を替えた部品の全部(X-15c。確定の後の締結の作り直しの知らせに使う)。無ければ `plan.componentId` の 1 つ。 */
  readonly changedComponentIds?: readonly string[];
  /** 部分組立の中の部品の差し替えで、外側の組立がその部品を指す合致の数(`plan` は部品を持つ組立の数だけ)。無ければ 0。 */
  readonly outerReferences?: { readonly affectedCount: number; readonly unmatchedCount: number };
}

/**
 * 部分組立の中の部品の差し替え(X-07 C)。計画(`plan.before`)は部品を持つ下の組立に立て、確定の時に `root`(予告を
 * 作った時の根の文書)から道 `path` を辿って、その配置の部分組立だけへ書く(nestedComponentEditScope)。
 */
export interface NestedReplacement {
  readonly root: AssemblyDocument;
  readonly path: readonly string[];
  /** 新しい部品の形。外側の組立の合致・寸法を選び直す。 */
  readonly bodies: readonly SolidBody[];
}

/**
 * 部分組立の中の部品 `path` を差し替えて書いた文書で、根と道の途中の部分組立が、その部品を指す合致・ジョイント・寸法を新しい形の上で
 * 選び直す(部品を直接持つ組立の分は差し替えの計画が済ませている)。選び直せない相手は古い指紋のまま残す。
 */
export function rematchOuterReferences(
  written: { readonly document: AssemblyDocument; readonly library: PartLibrary },
  path: readonly string[], bodies: readonly SolidBody[],
): { readonly document: AssemblyDocument; readonly library: PartLibrary; readonly affectedCount: number; readonly unmatchedCount: number } {
  let { document, library } = written;
  let affectedCount = 0;
  let unmatchedCount = 0;
  for (let depth = 0; depth < path.length - 1; depth += 1) {
    const replaced = jointOccurrencePath(path.slice(depth));
    const scope = depth === 0 ? null : nestedComponentEditScope(document, library, path.slice(0, depth + 1));
    const owner = depth === 0 ? document : scope?.owner;
    if (replaced === null || owner === undefined || !(usesNestedMateTarget(owner) || usesNestedOccurrence(owner))) continue;
    const rematch = rematchReplacedOccurrence(owner, replaced, { bodies });
    affectedCount += rematch.matchedCount + rematch.unmatchedCount;
    unmatchedCount += rematch.unmatchedCount;
    const next = scope === null ? { document: rematch.document, library } : scope.commit(rematch.document);
    if (next !== null) ({ document, library } = next);
  }
  return { document, library, affectedCount, unmatchedCount };
}

export type AssemblyReplacementPreview = { readonly documentId: string; readonly library: PartLibrary;
  readonly nested?: NestedReplacement } & (
  | { readonly prepared: PreparedReplacement; readonly refusal?: never }
  | { readonly prepared: null; readonly refusal: { readonly before: AssemblyDocument; readonly componentId: string;
      readonly key: 'assembly.replace.catalogBatchUnavailable' | 'assembly.replace.endCapUnavailable' } }
);

/** カーネルを所有する入口が差し出す、新しい部品を予告用に一度だけ計算する口。 */
export interface AssemblyReplacementRunner {
  /** Wait for already queued previews and prove their native owners were returned. */
  readonly settlePlacementPreviews?: (mode: 'observe' | 'confirm-return') => Promise<boolean>;
  readonly resolvePlacementPreview?: (
    document: PartDocument,
    attachments: EmbeddedPartAttachments,
    requestId: string,
    shouldCancel: () => boolean,
  ) => Promise<readonly SolidBody[]>;
  readonly resolve: (
    document: PartDocument,
    attachments: EmbeddedPartAttachments,
    requestId: string,
  ) => Promise<readonly SolidBody[]>;
}

/** 新しい形との対応を調べ、選び直せない参照があるときだけ確認を要求する。 */
export function prepareComponentReplacement(
  document: AssemblyDocument,
  componentId: string,
  source: ComponentSource,
  bodies: readonly SolidBody[],
  names?: ReplacementPartNames,
): PreparedReplacement | null {
  const plan = planReplacement(document, componentId, source, { bodies }, names);
  return plan === null ? null : { plan, requiresConfirmation: plan.unmatchedCount > 0 };
}

/** 予告済みの計画だけを確定する。予告の前後で計画を作り直さない。 */
export function confirmComponentReplacement(prepared: PreparedReplacement): AssemblyDocument {
  return applyReplacement(prepared.plan);
}
