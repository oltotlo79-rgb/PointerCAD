import { describe, expect, it } from 'vitest';

import { createAssemblyDocument, DEFAULT_COMPONENT_PLACEMENT } from '../createAssemblyDocument.js';
import { EMPTY_PART_LIBRARY, type PartLibrary } from '../partLibrary.js';
import type { AssemblyComponent, AssemblyDocument } from '../types.js';
import { setComponentSuppressed, setVisible } from '../assemblyEdit.js';
import { nestedComponentEditScope, writeScopedAssembly, type ScopeBranch } from './scopedAssemblyCommit.js';

function sub(id: string, assemblyRef: string): AssemblyComponent {
  return { id, name: id, source: { kind: 'subAssembly', assemblyRef }, placement: DEFAULT_COMPONENT_PLACEMENT,
    fixed: false, visible: true, suppressed: false };
}

function assembly(name: string, components: readonly AssemblyComponent[]): AssemblyDocument {
  return { ...createAssemblyDocument(name), components };
}

function library(entries: Readonly<Record<string, AssemblyDocument>>): PartLibrary {
  return { ...EMPTY_PART_LIBRARY, assemblies: new Map(Object.entries(entries)) };
}

function refOf(document: AssemblyDocument | undefined, componentId: string): string | undefined {
  const source = document?.components.find(component => component.id === componentId)?.source;
  return source?.kind === 'subAssembly' ? source.assemblyRef : undefined;
}

/** 確定を n 回くり返す(毎回、前の確定の文書と library から範囲を作り直す)。 */
function commitTimes(
  root: AssemblyDocument, start: PartLibrary, path: readonly string[], times: number,
): { readonly root: AssemblyDocument; readonly library: PartLibrary; readonly sizes: readonly number[]; readonly last: AssemblyDocument } {
  let document = root;
  let current = start;
  let last = root;
  const sizes: number[] = [];
  for (let round = 1; round <= times; round += 1) {
    const branches: ScopeBranch[] = [];
    let parent = document;
    for (const componentId of path) {
      branches.push({ parent, componentId });
      const next = current.assemblies?.get(refOf(parent, componentId) ?? '');
      if (next === undefined) throw new Error(`範囲の ${componentId} の定義が無い`);
      parent = next;
    }
    last = assembly(`直した ${String(round)}`, parent.components);
    const written = writeScopedAssembly(document, current, branches, last);
    document = written.document;
    current = { ...current, assemblies: written.assemblies };
    sizes.push(written.assemblies.size);
  }
  return { root: document, library: current, sizes, last };
}

describe('範囲の確定で下の組立の写しを溜めない(isolatedWeldScope.ts の commit)', () => {
  it('1 か所だけから指される下の組立は、確定を 3 回くり返しても同じ ref を書き換え、数が増えない', () => {
    const inner = assembly('下', []);
    const root = assembly('根', [sub('component-1', 'assembly-a')]);
    const result = commitTimes(root, library({ 'assembly-a': inner }), ['component-1'], 3);

    expect(result.sizes).toEqual([1, 1, 1]);
    expect(refOf(result.root, 'component-1')).toBe('assembly-a');
    expect(result.library.assemblies?.get('assembly-a')).toBe(result.last);
  });

  it('ほかの部品からも指される下の組立は、初回だけ写しを作り、ほかの置き場所の中身を変えず、2 回目からは写しを書き換える', () => {
    const inner = assembly('下', []);
    const root = assembly('根', [sub('component-1', 'assembly-a'), sub('component-2', 'assembly-a')]);
    const result = commitTimes(root, library({ 'assembly-a': inner }), ['component-1'], 3);

    expect(result.sizes).toEqual([2, 2, 2]);
    expect(refOf(result.root, 'component-2')).toBe('assembly-a');
    expect(result.library.assemblies?.get('assembly-a')).toBe(inner);
    const copy = refOf(result.root, 'component-1');
    expect(copy).not.toBe('assembly-a');
    expect(result.library.assemblies?.get(copy ?? '')).toBe(result.last);
  });

  it('2 階の入れ子で外側が 1 か所・内側が 2 か所から指される時は、内側だけ初回に写し、外側は書き換える', () => {
    const inner = assembly('内', []);
    const outer = assembly('外', [sub('part-k1', 'assembly-in'), sub('part-k2', 'assembly-in')]);
    const root = assembly('根', [sub('component-1', 'assembly-out')]);
    const result = commitTimes(root, library({ 'assembly-out': outer, 'assembly-in': inner }), ['component-1', 'part-k1'], 3);

    expect(result.sizes).toEqual([3, 3, 3]);
    expect(refOf(result.root, 'component-1')).toBe('assembly-out');
    const nextOuter = result.library.assemblies?.get('assembly-out');
    expect(refOf(nextOuter, 'part-k2')).toBe('assembly-in');
    expect(result.library.assemblies?.get('assembly-in')).toBe(inner);
    expect(result.library.assemblies?.get(refOf(nextOuter, 'part-k1') ?? '')).toBe(result.last);
  });

  it('外側がほかの部品からも指される時は、両方の階を初回だけ写し、ほかの置き場所の外側と内側を変えない', () => {
    const inner = assembly('内', []);
    const outer = assembly('外', [sub('part-k1', 'assembly-in')]);
    const root = assembly('根', [sub('component-1', 'assembly-out'), sub('component-2', 'assembly-out')]);
    const result = commitTimes(root, library({ 'assembly-out': outer, 'assembly-in': inner }), ['component-1', 'part-k1'], 3);

    expect(result.sizes).toEqual([4, 4, 4]);
    expect(refOf(result.root, 'component-2')).toBe('assembly-out');
    expect(result.library.assemblies?.get('assembly-out')).toBe(outer);
    expect(result.library.assemblies?.get('assembly-in')).toBe(inner);
  });
});

function part(id: string, change: Partial<Pick<AssemblyComponent, 'visible' | 'suppressed'>> = {}): AssemblyComponent {
  return { id, name: id, source: { kind: 'part', partRef: 'part-1' }, placement: DEFAULT_COMPONENT_PLACEMENT,
    fixed: false, visible: true, suppressed: false, ...change };
}

function leafOf(document: AssemblyDocument | undefined, componentId: string): AssemblyComponent | undefined {
  return document?.components.find(component => component.id === componentId);
}

describe('部分組立の中の部品 1 つをその配置だけ直す(nestedComponentEditScope。X-07 C)', () => {
  it('同じ定義がほかの配置にも在る時は、その配置の定義だけを写して直し、ほかの配置の定義は変えない', () => {
    const mid = assembly('中', [part('arm')]);
    const root = assembly('根', [sub('A', 'assembly-mid'), sub('B', 'assembly-mid')]);
    const scope = nestedComponentEditScope(root, library({ 'assembly-mid': mid }), ['A', 'arm']);

    expect(scope?.owner).toBe(mid);
    expect(scope?.component.id).toBe('arm');
    const next = scope?.commit(setVisible(mid, 'arm', false));
    expect(refOf(next?.document, 'B')).toBe('assembly-mid');
    expect(next?.library.assemblies?.get('assembly-mid')).toBe(mid);
    const copy = refOf(next?.document, 'A');
    expect(copy).not.toBe('assembly-mid');
    expect(leafOf(next?.library.assemblies?.get(copy ?? ''), 'arm')?.visible).toBe(false);
    expect(next?.library.assemblies?.size).toBe(2);
  });

  it('1 か所だけから指される定義は、同じ ref のまま書き換え、写しを作らない', () => {
    const mid = assembly('中', [part('arm')]);
    const root = assembly('根', [sub('A', 'assembly-mid')]);
    const next = nestedComponentEditScope(root, library({ 'assembly-mid': mid }), ['A', 'arm'])
      ?.commit(setVisible(mid, 'arm', false));

    expect(refOf(next?.document, 'A')).toBe('assembly-mid');
    expect(next?.library.assemblies?.size).toBe(1);
    expect(leafOf(next?.library.assemblies?.get('assembly-mid'), 'arm')?.visible).toBe(false);
  });

  it('抑制した部品と部分組立も直す相手にでき、抑制を解いて書ける', () => {
    const inner = assembly('内', []);
    const mid = assembly('中', [part('arm', { suppressed: true }), sub('M', 'assembly-in')]);
    const root = assembly('根', [sub('A', 'assembly-mid')]);
    const lib = library({ 'assembly-mid': mid, 'assembly-in': inner });
    const suppressed = nestedComponentEditScope(root, lib, ['A', 'arm']);

    expect(suppressed?.component.suppressed).toBe(true);
    const next = suppressed?.commit(setComponentSuppressed(mid, 'arm', false));
    expect(leafOf(next?.library.assemblies?.get('assembly-mid'), 'arm')?.suppressed).toBe(false);
    expect(nestedComponentEditScope(root, lib, ['A', 'M'])?.component.source).toEqual({ kind: 'subAssembly', assemblyRef: 'assembly-in' });
  });

  it('根の部品だけの道・途中の階が抑制か定義が無い・部品が無い時は null', () => {
    const mid = assembly('中', [part('arm')]);
    const lib = library({ 'assembly-mid': mid });
    const root = assembly('根', [sub('A', 'assembly-mid'), { ...sub('S', 'assembly-mid'), suppressed: true }, sub('X', 'assembly-none')]);

    expect(nestedComponentEditScope(root, lib, ['A'])).toBeNull();
    expect(nestedComponentEditScope(root, lib, ['S', 'arm'])).toBeNull();
    expect(nestedComponentEditScope(root, lib, ['X', 'arm'])).toBeNull();
    expect(nestedComponentEditScope(root, lib, ['A', 'missing'])).toBeNull();
  });

  it('直した結果が部分組立の循環になる時は、書かずに null を返す', () => {
    const mid = assembly('中', [part('arm')]);
    const root = assembly('根', [sub('A', 'assembly-mid')]);
    const scope = nestedComponentEditScope(root, library({ 'assembly-mid': mid }), ['A', 'arm']);

    expect(scope?.commit(assembly('中', [part('arm'), sub('loop', 'assembly-mid')]))).toBeNull();
  });
});
