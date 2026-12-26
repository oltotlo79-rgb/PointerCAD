/**
 * 部品の変更で外れたアセンブリの中の参照(作図面・基準点の結び付け)を、名つきで知らせる文(X-24)。店を読まないので、
 * 店の動作からも画面の手続きからも使える。
 */
import { contextLinksLostBy, findComponent, type AssemblyComponent, type AssemblyDocument, type PartLibrary } from '@pointercad/model';

import { messageText } from '../i18n/failureMessage.js';
import { t } from '../i18n/t.js';
import type { FileMessage } from '../store/fileSlice.js';

const LISTED_NAMES = 3;

/** 名を並べる。多い時は先頭の 3 件と残りの数だけにする。 */
export function listedNames(names: readonly string[]): string {
  const shown = names.slice(0, LISTED_NAMES).join(t('inspection.listSeparator')), rest = names.length - LISTED_NAMES;
  return rest <= 0 ? shown
    : messageText({ key: 'file.planeLinksDropped.more', parameters: { names: shown, count: String(rest) } });
}

/** 外れた参照の知らせ。外れた物が無ければ null。文書を替えると知らせの欄は空になるので、確定の後に出す。 */
export function lostReferenceMessage(lost: ReturnType<typeof contextLinksLostBy>): FileMessage | null {
  if (lost.length === 0) return null;
  const names = lost.map(({ componentName: component, referenceName: plane }) => plane === undefined ? component
    : messageText({ key: 'file.planeLinksDropped.plane', parameters: { component, plane } }));
  return { key: 'file.contextLinksLost', failed: false, parameters: { count: String(names.length), references: listedNames(names) } };
}

/** 根の組立と、それが使う部品・部分組立の一式。 */
interface AssemblyTree {
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
}

/** 根から、道 `path` の部品を直接持つ組立までの文書(根が先頭)。道が途切れたらそこまで。 */
function ownersAlong({ document, library }: AssemblyTree, path: readonly string[]): readonly AssemblyDocument[] {
  const owners: AssemblyDocument[] = [document];
  let owner: AssemblyDocument | undefined = document;
  for (const id of path.slice(0, -1)) {
    const source: AssemblyComponent['source'] | undefined = findComponent(owner, id)?.source;
    owner = source?.kind === 'subAssembly' ? library.assemblies?.get(source.assemblyRef) : undefined;
    if (owner === undefined) break;
    owners.push(owner);
  }
  return owners;
}

/**
 * 部分組立の中の部品(道 `path`)を変えた時の、外れた参照の知らせ。外側の組立の結び付けも中の部品を指せるので、根・道の途中・
 * 直接の持ち主の組立を 1 回ずつ見る。その配置だけを変える確定は部分組立を写すので、前と後の文書は同じ道で引く。
 */
export function lostReferenceMessageAlong(before: AssemblyTree, after: AssemblyTree, path: readonly string[]): FileMessage | null {
  const edited = ownersAlong(after, path);
  return lostReferenceMessage(ownersAlong(before, path).flatMap((owner, depth) => {
    const next = edited.at(depth);
    return next === undefined ? [] : contextLinksLostBy(owner, next, after.library, before.library);
  }));
}
