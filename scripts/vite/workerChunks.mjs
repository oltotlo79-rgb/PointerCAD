/**
 * Worker の組立ての出力の分け方(apps/web/vite.config.ts と apps/desktop/vite.renderer.config.ts の worker)。
 *
 * Worker ごとに、出力を「入口」と「後から読む物」の 2 本までにする。
 * - 入口から静的な読み込みでたどれるモジュールは、入口と同じ名前の塊(= 入口のファイル)に入れる。
 * - たどれないモジュール(`import()` でだけ読まれる物と、その物だけが読む物)は `worker-deferred` に入れる。
 * 規格部品の族の表(packages/model の catalog/registry の `load`)は族ごとに `import()` で読むので、分け方を決めないと
 * 族ごと・族の表どうしの共有ごとに別のファイルになり、族を足すたびに配る資産の数が増える(配る先の 1 回 1,000 ファイルの
 * 上限。scripts/vite/offlineDistribution.mjs)。この分け方なら、族を足しても Worker のファイルの数は変わらない。
 *
 * **後から読む物は後から読むまま。** `worker-deferred` は入口から静的にたどれない物だけで作り、たどれる物は引き込まない
 * (`includeDependenciesRecursively: false`)。引き込むと入口がこの塊を静的に読み、族の表の全部が Worker の起動の時に
 * 読まれる。入口から静的にたどれる物は、今までも Worker の起動の時に読まれていた物(入口と、入口が静的に読む共有の塊)。
 * 仮想のモジュール(`\0` で始まる組立ての部品)は対象にしない(組立ての実行部は今までどおり組立てが置く)。
 */
export const DEFERRED_WORKER_CHUNK = 'worker-deferred';

// 1 回の分け方の呼び出し(rolldown が 1 つの組立ての中で作る文脈)ごとに、分かった事を覚える。
// initial は「入口から静的にたどれる物 → その入口の塊の名前」、deferred は「たどれない物」。
const knowledge = new WeakMap();

function knowledgeOf(graph) {
  let known = knowledge.get(graph);
  if (known === undefined) {
    known = { initial: new Map(), deferred: new Set() };
    knowledge.set(graph, known);
  }
  return known;
}

/** 入口の塊の名前。rolldown の既定の名前(`[name]`)と同じく、入口のファイルの名前から拡張子を除いた物。 */
function entryChunkName(id) {
  const base = id.split(/[\\/]/u).at(-1) ?? id;
  return base.replace(/\.[cm]?[jt]sx?$/u, '');
}

/**
 * 入口から静的な読み込みでたどれるなら、その入口の塊の名前を返す。静的に読む側(importers)を上へたどる。
 * たどれない時は、たどった物の全部もたどれない(祖先が同じ物の中に収まる)ので、全部を覚えて null を返す。
 */
function initialChunkOf(id, graph, known) {
  const seen = new Set([id]);
  const pending = [id];
  while (pending.length > 0) {
    const current = pending.pop();
    const info = graph.getModuleInfo(current);
    if (info === null) continue;
    const name = info.isEntry ? entryChunkName(current) : known.initial.get(current);
    if (name !== undefined) {
      known.initial.set(id, name);
      return name;
    }
    for (const importer of info.importers) {
      if (seen.has(importer) || known.deferred.has(importer)) continue;
      seen.add(importer);
      pending.push(importer);
    }
  }
  for (const visited of seen) known.deferred.add(visited);
  return null;
}

function workerChunkName(id, graph) {
  const known = knowledgeOf(graph);
  if (known.deferred.has(id)) return DEFERRED_WORKER_CHUNK;
  return known.initial.get(id) ?? initialChunkOf(id, graph, known) ?? DEFERRED_WORKER_CHUNK;
}

const realModule = id => !id.startsWith('\0');

/** `worker.rolldownOptions.output` に渡す分け方。 */
export function workerOutputOptions() {
  return {
    codeSplitting: {
      groups: [{ name: workerChunkName, test: realModule, includeDependenciesRecursively: false }],
    },
  };
}
