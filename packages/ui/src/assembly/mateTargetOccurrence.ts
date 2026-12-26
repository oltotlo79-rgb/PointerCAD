/**
 * 合致・寸法の相手が指す部品を、部分組立の中まで解いた木で辿る(X-07)。
 *
 * 文書は根の部品しか持たないので、中の部品の名・配置・形の鍵は解いた結果(`subAssemblies`)から読む。
 */
import {
  composePlacement, mateTargetOccurrencePath, relativePlacement,
  type AssemblyComponent, type AssemblyDocument, type JointOccurrencePath, type MateTarget, type ResolvedAssembly, type RigidPlacement,
} from '@pointercad/model';

type NestedAssembly = ReturnType<NonNullable<ResolvedAssembly['subAssemblies']>['get']>;

/** 道の先の部品。根の部品(長さ 1 の道)なら、文書の部品と解いた配置の物そのもの。 */
interface AssemblyOccurrence {
  readonly component: AssemblyComponent;
  /** 世界座標での配置。抑制・解けない時は無い。 */
  readonly placement: RigidPlacement | undefined;
  readonly partKey: string | undefined;
  /** 自分と、道の途中の部分組立が全部表示されている時だけ真。 */
  readonly visible: boolean;
  /** 部品の中身を引けなかった(その部品の理由が解いた結果に在る)。 */
  readonly failed: boolean;
}

/** 道の部品を辿る。途中の部分組立が無い・抑制された時は null(道の先の部品が抑制された時は、その部品を返す)。 */
export function assemblyOccurrenceAt(document: AssemblyDocument, resolved: ResolvedAssembly | undefined,
  path: JointOccurrencePath): AssemblyOccurrence | null {
  const [rootId, ...rest] = path;
  const root = document.components.find((item) => item.id === rootId);
  if (root === undefined) return null;
  let component: AssemblyComponent = root;
  let owner = resolved;
  let placement = resolved?.placements.get(rootId);
  let visible = root.visible;
  for (const id of rest) {
    const nested: NestedAssembly = owner?.subAssemblies?.get(component.id);
    const next: AssemblyComponent | undefined = nested?.assembly.components.find((item) => item.id === id);
    if (nested === undefined || next === undefined) return null;
    const child = nested.resolved.placements.get(id);
    // 根の配置だけを差し替えた結果(引っぱる途中など)では、中の配置は前の親のままなので、今の親へ合成し直す。
    placement = placement === undefined || child === undefined ? undefined
      : nested.placement === placement ? child : composePlacement(placement, relativePlacement(nested.placement, child));
    owner = nested.resolved;
    component = next;
    visible = visible && next.visible;
  }
  const leafId = component.id;
  return { component, placement, partKey: owner?.partKeys.get(leafId), visible,
    failed: owner?.errors.some((error) => error.componentId === leafId) === true };
}

/** 相手の部品の形の鍵(部分組立の中の部品なら、その部分組立を解いた結果から読む)。引けない時は無い。 */
export function mateTargetPartKey(resolved: ResolvedAssembly, target: MateTarget): string | undefined {
  const path = mateTargetOccurrencePath(target);
  let owner: ResolvedAssembly | undefined = resolved;
  for (const id of path.slice(0, -1)) owner = owner?.subAssemblies?.get(id)?.resolved;
  return owner?.partKeys.get(path[path.length - 1]);
}

/** 相手の部品の名(occurrenceComponentName)。 */
export function mateTargetComponentName(document: AssemblyDocument | null, resolved: ResolvedAssembly | undefined, target: MateTarget): string {
  return occurrenceComponentName(document, resolved, mateTargetOccurrencePath(target));
}

/** 道の先の部品の名。部分組立の中の部品は「外の部品 / 中の部品」。名を引けない階は id を出す。 */
export function occurrenceComponentName(document: AssemblyDocument | null, resolved: ResolvedAssembly | undefined,
  path: JointOccurrencePath): string {
  let components = document?.components;
  let owner = resolved;
  const names: string[] = [];
  for (const id of path) {
    names.push(components?.find((item) => item.id === id)?.name ?? id);
    const nested: NestedAssembly = owner?.subAssemblies?.get(id);
    components = nested?.assembly.components;
    owner = nested?.resolved;
  }
  return names.join(' / ');
}
