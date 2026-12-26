/** 結び付けを部品の単位にまとめたグラフと、循環の確かめ(contextReference.ts が、開く時・編集の後・結び付けを足す時に使う)。 */
import type { ContextReferenceLink } from './contextReference.js';
import type { AssemblyComponent, AssemblyDocument } from './types.js';

/** 置いた部品の、抱き込んだ部品の参照。規格部品と部分組立は null。 */
export function partRefOf(component: AssemblyComponent): string | null {
  return component.source.kind === 'part' ? component.source.partRef : null;
}

/** 結び付けの辺 1 本。先の部品の点は、元の部品の形から決まる(辺の向きは先 → 元)。 */
export interface ContextPartEdge {
  readonly linkId: string;
  readonly sourcePart: string;
}

/**
 * 結び付けを部品の単位にまとめたグラフ。同じ部品の別の配置は同じ頂点になる。部品でない配置・無い配置を指す
 * 結び付けは辺にしない(どちらの確かめでも、たどれない)。配置から部品への対応は一度だけ作る。
 * 部分組立の中の部品を指す側は、中を引かずに、平面の結び付けが持つ部品の参照を使う。
 */
export interface ContextPartGraph {
  readonly partOf: (componentId: string) => string | null;
  readonly edges: ReadonlyMap<string, readonly ContextPartEdge[]>;
}

export function contextPartGraph(document: AssemblyDocument, links: readonly ContextReferenceLink[]): ContextPartGraph {
  // findComponent と同じく、同じ id が並べば前の配置を採る(抑制した配置も数える)。
  const parts = new Map<string, string | null>();
  for (const component of document.components) {
    if (!parts.has(component.id)) parts.set(component.id, partRefOf(component));
  }
  const partOf = (componentId: string): string | null => parts.get(componentId) ?? null;
  const edges = new Map<string, ContextPartEdge[]>();
  for (const link of links) {
    const targetPart = link.targetPath === undefined ? partOf(link.targetComponentId) : link.plane?.targetPartRef ?? null;
    const sourcePart = link.sourcePath === undefined ? partOf(link.sourceComponentId) : link.plane?.sourcePartRef ?? null;
    if (targetPart === null || sourcePart === null || (link.plane !== undefined
      && (link.plane.sourceInvalidated === true || link.plane.targetPartRef !== targetPart
        || link.plane.sourcePartRef !== sourcePart))) continue;
    const list = edges.get(targetPart);
    if (list === undefined) edges.set(targetPart, [{ linkId: link.id, sourcePart }]);
    else list.push({ linkId: link.id, sourcePart });
  }
  return { partOf, edges };
}

/** `from` から辺をたどって `to` に着くか。`excludedLinkId` の結び付けの辺は使わない。再帰しない。 */
export function reaches(graph: ContextPartGraph, from: string, to: string, excludedLinkId: string | null): boolean {
  const pending = [from];
  const seen = new Set<string>([from]);
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (part === to) return true;
    for (const edge of graph.edges.get(part) ?? []) {
      if (edge.linkId === excludedLinkId || seen.has(edge.sourcePart)) continue;
      seen.add(edge.sourcePart);
      pending.push(edge.sourcePart);
    }
  }
  return false;
}

/**
 * 結び付けの一覧が部品の単位で循環を含むか(開く時と編集の後の確かめ)。`cyclic` と同じグラフを 1 回だけ作り、
 * 3 色の深さ優先(今の道の上の頂点へ戻る辺が循環)を再帰せずにたどる。id が重ならない一覧では、どれか 1 本で
 * `cyclic` が真になることと同じ(`openableContextLinks` は id の重なりを先に外す)。形は計算しない。
 */
export function contextReferencesHaveCycle(document: AssemblyDocument, links: readonly ContextReferenceLink[]): boolean {
  const graph = contextPartGraph(document, links);
  const state = new Map<string, 'open' | 'done'>();
  for (const start of graph.edges.keys()) {
    if (state.has(start)) continue;
    state.set(start, 'open');
    const stack: { readonly part: string; next: number }[] = [{ part: start, next: 0 }];
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const edge = graph.edges.get(top.part)?.[top.next];
      if (edge === undefined) {
        state.set(top.part, 'done');
        stack.pop();
        continue;
      }
      top.next += 1;
      const seen = state.get(edge.sourcePart);
      if (seen === 'open') return true;
      if (seen === undefined) {
        state.set(edge.sourcePart, 'open');
        stack.push({ part: edge.sourcePart, next: 0 });
      }
    }
  }
  return false;
}
