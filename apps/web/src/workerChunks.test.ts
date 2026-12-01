import { describe, expect, it } from 'vitest';
import { DEFERRED_WORKER_CHUNK, workerOutputOptions } from '../../../scripts/vite/workerChunks.mjs';

// rolldown の文脈のうち、分け方が読む部分(workerChunks.d.mts の WorkerModuleGraph)。
type WorkerModuleGraph = Parameters<ReturnType<typeof workerOutputOptions>['codeSplitting']['groups'][0]['name']>[1];
const ENTRY = 'C:/repo/packages/ui/src/file/pcadSave.worker.ts';
const at = (name: string): string => (name === 'E' ? ENTRY : `C:/repo/packages/model/src/${name}.ts`);

// 静的な読み込みだけを持つ小さな組立ての図(import() は importers に現れない)。名前は at() で実のパスにする。
function graph(staticImports: Readonly<Record<string, readonly string[]>>): WorkerModuleGraph {
  const importers = new Map<string, string[]>(Object.keys(staticImports).map(name => [at(name), []]));
  for (const [name, imported] of Object.entries(staticImports)) {
    for (const target of imported) importers.get(at(target))?.push(at(name));
  }
  return { getModuleInfo: id => {
    const found = importers.get(id);
    return found === undefined ? null : { isEntry: id === ENTRY, importers: found };
  } };
}

// 入口 E → A → (H, R, C1)。R は族の表 F1・F2 を import() で読む。F1・F2 だけが P を読み、P と Q は輪。
// C1 と C2 は入口からたどれる輪。H は入口からも F1 からも読まれる。
const DOCUMENT_WORKER = { E: ['A'], A: ['H', 'R', 'C1'], H: [], R: [], C1: ['C2'], C2: ['C1'],
  F1: ['P', 'H'], F2: ['P'], P: ['Q'], Q: ['P'] };

describe('Worker の出力を、入口と後から読む物の 2 本までにする', () => {
  it('入口から静的にたどれる物(輪・共有の物を含む)は入口の塊、たどれない物は後から読む塊に入れる', () => {
    const [group] = workerOutputOptions().codeSplitting.groups;
    const modules = graph(DOCUMENT_WORKER);
    // 後から読む物を先に聞いても、先に分かった事で答えが変わらない。
    const order = ['Q', 'F1', 'P', 'H', 'F2', 'C2', 'E', 'A', 'R', 'C1'];
    const names = Object.fromEntries(order.map(name => [name, group.name(at(name), modules)]));
    expect(names).toEqual({ Q: DEFERRED_WORKER_CHUNK, F1: DEFERRED_WORKER_CHUNK, P: DEFERRED_WORKER_CHUNK, F2: DEFERRED_WORKER_CHUNK,
      H: 'pcadSave.worker', C2: 'pcadSave.worker', E: 'pcadSave.worker', A: 'pcadSave.worker', R: 'pcadSave.worker',
      C1: 'pcadSave.worker' });
  });

  it('組立てごとに入口からの道が違えば、同じモジュールでも別に決める', () => {
    const [group] = workerOutputOptions().codeSplitting.groups;
    expect(group.name(at('H'), graph(DOCUMENT_WORKER))).toBe('pcadSave.worker');
    expect(group.name(at('H'), graph({ E: ['R'], R: [], F1: ['H'], H: [] }))).toBe(DEFERRED_WORKER_CHUNK);
  });

  it('入口からたどれる物を後から読む塊へ引き込まず、組立ての仮想のモジュールは対象にしない', () => {
    const [group] = workerOutputOptions().codeSplitting.groups;
    expect(group.includeDependenciesRecursively).toBe(false);
    expect(group.test('\0rolldown/runtime.js')).toBe(false);
    expect(group.test(at('assembly/catalog/families/plainWasher'))).toBe(true);
  });
});
