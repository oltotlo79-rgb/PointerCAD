/**
 * 部品の一覧で選んだ、部分組立の中の部品の行を、その配置だけで変える(X-07 C)。区画の材質・色の欄と、行の品書きの
 * 表示・抑制・差し替えが使う。書き方は溶接・締結と同じ model の nestedComponentEditScope(writeScopedAssembly)で、
 * 同じ部分組立がほかにも置かれている時は、その配置の部分組立だけを写して変える(ほかの配置は変わらない)。
 * 元に戻す 1 回で戻る(文書と一式を 1 回入れる)。保存の形は変えない(部分組立の定義は今も一式の assemblies に保存する)。
 */
import {
  nestedComponentEditScope, occurrenceReferences, setComponentSuppressed, setVisible,
  type AssemblyComponent, type AssemblyDocument, type NestedComponentEditScope, type PartLibrary,
} from '@pointercad/model';
import { lostReferenceMessageAlong } from '../file/lostReferenceNotice.js';
import { useAppStore } from '../store/useAppStore.js';

export { nestedComponentPathOf } from './nestedComponentPath.js';

/**
 * 部品を直接持つ下の組立より外側の組立(根と、道の途中の部分組立)の記録が、道 `path` の部品を指すか
 * (記録の種類は model の occurrenceReferences)。
 * 部品を直接持つ組立の中の記録は数えない(呼ぶ側が、根の部品と同じ見方で確かめる)。
 */
export function outerRecordsUseComponent(document: AssemblyDocument, library: PartLibrary, path: readonly string[]): boolean {
  let owner: AssemblyDocument | undefined = document;
  for (const [depth, id] of path.slice(0, -1).entries()) {
    if (owner === undefined) return false;
    const rest = path.slice(depth);
    const points = (other: readonly string[]): boolean => other.length === rest.length && other.every((step, index) => step === rest[index]);
    if (occurrenceReferences(owner).some((reference) => points(reference.path))) return true;
    const source: AssemblyComponent['source'] | undefined = owner.components.find((component) => component.id === id)?.source;
    owner = source?.kind === 'subAssembly' ? library.assemblies?.get(source.assemblyRef) : undefined;
  }
  return false;
}

/** 今の組立で、道 `path` の部品をその配置だけ直す範囲。組立が無い・道を辿れない時は null。 */
function currentNestedComponentScope(path: readonly string[]): NestedComponentEditScope | null {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  return assembly === null ? null : nestedComponentEditScope(assembly, assemblyLibrary, path);
}

/**
 * 道 `path` の部品を `edit` で直した下の組立を、その配置だけへ書いて 1 回入れる(元に戻す 1 回で戻る)。変わらない時・
 * 道を辿れない時・部分組立の作りが壊れる時は入れない。アセンブリの中の参照が外れる時は名を知らせる。入れた時は true。
 */
export function applyNestedComponentEdit(path: readonly string[],
  edit: (owner: AssemblyDocument, component: AssemblyComponent) => AssemblyDocument): boolean {
  const { assembly, assemblyLibrary } = useAppStore.getState();
  const scope = currentNestedComponentScope(path);
  if (assembly === null || scope === null) return false;
  const updated = edit(scope.owner, scope.component);
  if (updated === scope.owner) return false;
  const next = scope.commit(updated);
  if (next === null) return false;
  useAppStore.getState().applyAssembly(next.document, next.library);
  useAppStore.getState().setFileMessage(lostReferenceMessageAlong({ document: assembly, library: assemblyLibrary }, next, path));
  return true;
}

/** 品書きの「表示しない・表示する」(根の部品の toggleAssemblyComponentVisible と同じ条件)。 */
export function toggleNestedComponentVisible(path: readonly string[]): boolean {
  return applyNestedComponentEdit(path, (owner, component) => setVisible(owner, component.id, !component.visible));
}

/** 品書きの「抑制・抑制を解く」(根の部品の toggleAssemblyComponentSuppressed と同じ条件)。 */
export function toggleNestedComponentSuppressed(path: readonly string[]): boolean {
  return applyNestedComponentEdit(path, (owner, component) => setComponentSuppressed(owner, component.id, !component.suppressed));
}
