/**
 * 10 巻を超えるらせんを分けて作る(形の作り方の変更)のに伴う、前の版の参照の選び直しの印。
 *
 * 前の版は長いらせんを 1 本の辺で作っていたので、その形から選んで保存した名前(意味起点)の無い
 * 部分形状の参照は、分けて作った形では指紋が別の面・辺へ一致しうる。そこで開く時に、長いらせんから出た
 * 立体を指す参照へ印(`reselect: 'helixSplit'`)を付け、再計算で「見つからない」にして選び直しを求める。
 * 印を付けるのは io(`helixSplitReselect.ts`)で、ここは「どの立体が長いらせんから出たか」と印の数だけを持つ。
 */
import { splitsHelix } from '@pointercad/kernel';

import { isRecord } from '../valueGuards.js';
import { activateConfiguration } from './configurations.js';
import { resolveSpringLength } from './resolvePart.js';
import { historyDependencies } from './timelineOrder.js';
import type { PartDocument, SolidFeature } from './types.js';

/** そのフィーチャーが、分けて作る長いらせん(ばね・実らせんのねじ)を含む形を作るか。値は保存された値で決める。 */
function makesLongHelix(feature: SolidFeature): boolean {
  switch (feature.kind) {
    case 'spring': {
      // 端の形を測ったばねは 1 本の辺のまま作る(kernel の makeMeasuredSpring)ので、分けない。
      if (feature.catalogEnds !== undefined) return false;
      const solved = resolveSpringLength(
        { length: feature.length.value, pitch: feature.pitch.value, turns: feature.turns.value }, feature.derived);
      return solved.ok && splitsHelix(solved.turns);
    }
    case 'threadShaft':
      return feature.modeled && splitsHelix(feature.length.value / feature.pitch.value);
    case 'threadHole':
      return feature.representation === 'modeled' && splitsHelix(feature.threadLength.value / feature.pitch.value);
    default:
      return false;
  }
}

/** 巻数しだいで分けて作るらせんを持ちうるフィーチャー。 */
function mayMakeHelix(feature: SolidFeature): boolean {
  return (feature.kind === 'spring' && feature.catalogEnds === undefined) || (feature.kind === 'threadShaft' && feature.modeled)
    || (feature.kind === 'threadHole' && feature.representation === 'modeled');
}

/**
 * 長いらせんのフィーチャー。構成(設計表)で巻数が変わる部品は、どれか 1 つの構成で 10 巻を超えれば長い(前の版はどの構成でも
 * 1 本の辺で作り、参照は構成をまたいで共有されるので、どの構成で選んだ参照も移りうる)。数式の定義を持つ構成は同期に評価
 * できないので、らせんを持ちうるフィーチャーを全部長いとみなす(黙って移る側に倒さない)。
 */
function longHelixIds(document: PartDocument): Set<string> {
  const long = new Set(document.solids.filter(makesLongHelix).map((feature) => feature.id));
  if (document.configurations.length === 0 || !document.solids.some(mayMakeHelix)) return long;
  for (const configuration of document.configurations) {
    const activated = activateConfiguration(document, configuration.id);
    const features = activated.ok ? activated.document.solids.filter(makesLongHelix) : document.solids.filter(mayMakeHelix);
    for (const feature of features) long.add(feature.id);
  }
  return long;
}

/**
 * 長いらせんを含む形を作ったフィーチャーと、それに(履歴の依存で)つながるフィーチャーの id。
 * 依存は消費だけでなく参照も含むので、印は多めに付く(別の面へ付くより、選び直しを求める側に倒す)。
 */
export function helixSplitBodies(document: PartDocument): ReadonlySet<string> {
  const long = longHelixIds(document);
  // 長いらせんの無い部品(ほとんど全部)は依存の表を作らずに返す(保存のたびに呼ばれるため)。
  if (long.size === 0) return long;
  const dependencies = historyDependencies(document);
  const memo = new Map<string, boolean>();
  const visit = (id: string): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    // 循環(解決の時に断られる文書)で止まらないよう、調べ始めに仮の値を置く。
    memo.set(id, long.has(id));
    const result = long.has(id) || (dependencies.get(id) ?? []).some(visit);
    memo.set(id, result);
    return result;
  };
  return new Set([...dependencies.keys()].filter(visit));
}

/**
 * 文書(部品・組立・図面。配列で複数を渡してよい)の中の、選び直しの印の付いた部分形状の参照の数
 * (開いた時の知らせと、印を持てる版〔部品・図面 30、組立 34〕未満の保存に印が在るかの確かめに使う)。大きな配列でも引数の数の
 * 上限に当たらないよう 1 つずつ積む。
 */
export function countHelixSplitMarks(document: unknown): number {
  let count = 0;
  const pending: unknown[] = [document];
  while (pending.length > 0) {
    const current = pending.pop();
    if (Array.isArray(current)) {
      for (const item of current) pending.push(item);
    } else if (isRecord(current)) {
      if (current['reselect'] === 'helixSplit' && typeof current['bodyFeatureId'] === 'string') count += 1;
      for (const item of Object.values(current)) pending.push(item);
    }
  }
  return count;
}
