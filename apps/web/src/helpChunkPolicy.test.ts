import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertDeferredSmallHelp, smallHelpChunk } from './helpChunkPolicy.js';

// Independent current publication shape: sixteen separate raw documents cost fifteen extra files.
const topics = ['explode', 'bom', 'standard-parts', 'appearance-glass', 'assembly-place',
  'surface-finish', 'named-view', 'drawing-note', 'text-sketch', 'dimension-arrange',
  'appearance-pattern', 'dimension-auto', 'joint', 'text-outline', 'drawing-layer', 'interference'];
const moduleId = (topic: string) => `C:/repo/packages/help-content/docs/ja/${topic}.md?raw`;
function fixture() {
  return {
    'index.js': { type: 'chunk' as const, isEntry: true, imports: [] as string[], modules: { '/apps/web/src/bootstrap.ts': {} } },
    'main.js': { type: 'chunk' as const, isEntry: true, imports: [] as string[], modules: { '/apps/web/src/main.ts': {} } },
    'help.js': { type: 'chunk' as const, name: 'help-small-topics', imports: [] as string[],
      modules: Object.fromEntries(topics.map(topic => [moduleId(topic), {}])) },
  };
}

describe('Deferred help packaging preserves the complete edition within the existing file limit', () => {
  it('groups sixteen existing raw documents without selecting UI, Workers, eager or other raw imports', () => {
    expect(topics).toHaveLength(16);
    for (const topic of topics) {
      expect(readFileSync(new URL(`../../../packages/help-content/docs/ja/${topic}.md`, import.meta.url), 'utf8').length).toBeGreaterThan(0);
      expect(smallHelpChunk(moduleId(topic))).toBe('help-small-topics');
      expect(smallHelpChunk(moduleId(topic).replaceAll('/', '\\'))).toBe('help-small-topics');
    }
    for (const id of ['/packages/ui/src/help/HelpHost.tsx', '/packages/kernel/src/kernel.worker.ts',
      '/packages/help-content/docs/ja/bom.md', '/packages/help-content/docs/ja/bom.md?url',
      '/packages/help-content/docs/ja/bom.md?raw&import', '/packages/help-content/docs/ja/bom.md?rawx',
      '/packages/help-content/docs/ja/images/bom.png?url',
      '/packages/help-content/docs/ja/nested/bom.md?raw']) expect(smallHelpChunk(id)).toBeUndefined();
    // 2 群に名前の無い本文は、2 群ではなく残りの群へ入る(下の「残りの本文」の検査)。
    expect(smallHelpChunk('/packages/help-content/docs/ja/assembly.md?raw')).toBe('help-other-topics');
    expect(() => assertDeferredSmallHelp(fixture())).not.toThrow();
  });
  it('rejects the actual old separate-document shape and preserves all source documents', () => {
    const old = Object.fromEntries(topics.map(topic => [`${topic}.js`, {
      type: 'chunk' as const, name: topic, imports: [], modules: { [moduleId(topic)]: {} },
    }]));
    expect(() => assertDeferredSmallHelp({ ...old, 'index.js': fixture()['index.js'] })).toThrow('one deferred chunk');
    const currentPhysicalFiles = 644 + 357 + 9 + 1;
    expect(currentPhysicalFiles).toBe(1011);
    expect(currentPhysicalFiles - (Object.keys(old).length - 1)).toBe(996);
    expect(Object.keys(fixture()['help.js'].modules)).toHaveLength(16);
  });
  it('rejects missing, extra, UI/Worker or transitive dependencies in the combined data chunk', () => {
    const missing = fixture(); delete missing['help.js'].modules[moduleId('bom')];
    expect(() => assertDeferredSmallHelp(missing)).toThrow('exactly');
    for (const id of ['/packages/ui/src/help/HelpHost.tsx', '/packages/kernel/src/kernel.worker.ts',
      '/packages/help-content/docs/ja/assembly.md?raw']) {
      const added = fixture(); added['help.js'].modules[id] = {};
      expect(() => assertDeferredSmallHelp(added)).toThrow('exactly');
    }
    const dependency = fixture(); dependency['help.js'].imports.push('main.js');
    expect(() => assertDeferredSmallHelp(dependency)).toThrow('no dependencies');
  });
  it('allows only the exact observed compiler namespace runtime while retaining data purity and zero imports', () => {
    const compiler = fixture(); compiler['help.js'].modules['\0rolldown/runtime.js'] = {};
    expect(() => assertDeferredSmallHelp(compiler)).not.toThrow();
    for (const id of ['\0rolldown/runtime.js?extra', '\0rolldown/fake-runtime.js',
      '\0vite/preload-helper.js', '/packages/ui/src/help/HelpHost.tsx',
      '/packages/kernel/src/kernel.worker.ts']) {
      const invalid = fixture(); invalid['help.js'].modules['\0rolldown/runtime.js'] = {};
      invalid['help.js'].modules[id] = {};
      expect(() => assertDeferredSmallHelp(invalid)).toThrow('exactly');
    }
    const missing = fixture(); missing['help.js'].modules['\0rolldown/runtime.js'] = {};
    delete missing['help.js'].modules[moduleId('bom')];
    expect(() => assertDeferredSmallHelp(missing)).toThrow('exactly');
    const imported = fixture(); imported['help.js'].modules['\0rolldown/runtime.js'] = {};
    imported['help.js'].imports.push('main.js');
    expect(() => assertDeferredSmallHelp(imported)).toThrow('no dependencies');
    const eager = fixture(); eager['help.js'].modules['\0rolldown/runtime.js'] = {};
    eager['main.js'].imports.push('help.js');
    expect(() => assertDeferredSmallHelp(eager)).toThrow('initial static dependency');
  });
  it('rejects a direct or indirect initial static import while allowing deferred chunks', () => {
    const direct = fixture(); direct['main.js'].imports.push('help.js');
    expect(() => assertDeferredSmallHelp(direct)).toThrow('initial static dependency');
    const indirect = fixture(); indirect['index.js'].imports.push('main.js'); indirect['main.js'].imports.push('help.js');
    expect(() => assertDeferredSmallHelp(indirect)).toThrow('initial static dependency');
    const application = { ...fixture(), 'main.js': { ...fixture()['main.js'], isEntry: false,
      facadeModuleId: 'C:/repo/apps/web/src/main.ts', imports: ['help.js'] } };
    expect(() => assertDeferredSmallHelp(application)).toThrow('initial static dependency');
  });
});

// Reduced from the actual whole-application graph: both initial application
// chunks and deferred raw documents import one compiler-only leaf. Sharing a
// dependency does not make the document chunk an initial dependency.
function sharedRuntimeFixture(runtimeFile = 'assets/rolldown-runtime-hePW80VL.js') {
  const bundle = fixture();
  bundle['index.js'].imports.push('main.js');
  bundle['main.js'].imports.push(runtimeFile);
  bundle['help.js'].imports.push(runtimeFile);
  const runtime = {
    type: 'chunk' as const, isEntry: false, facadeModuleId: null,
    imports: [] as string[], dynamicImports: [] as string[],
    modules: { ['\0rolldown/runtime.js']: {} } as Record<string, unknown>,
  };
  return { bundle, runtime, emitted: { ...bundle, [runtimeFile]: runtime } };
}

describe('Whole-application shared compiler runtime preserves deferred help', () => {
  it('accepts the observed shared-runtime graph independently of its hashed filename', () => {
    for (const file of ['assets/rolldown-runtime-hePW80VL.js', 'assets/renamed-compiler.js']) {
      const { emitted } = sharedRuntimeFixture(file);
      expect(() => assertDeferredSmallHelp(emitted)).not.toThrow();
    }
  });
  it('rejects unresolved imports, filename impostors, extra modules and non-leaf runtimes', () => {
    const missing = sharedRuntimeFixture();
    expect(() => assertDeferredSmallHelp(missing.bundle)).toThrow('no dependencies');
    for (const id of ['\0rolldown/runtime.js?extra', '/packages/ui/src/help/HelpHost.tsx']) {
      const replaced = sharedRuntimeFixture();
      delete replaced.runtime.modules['\0rolldown/runtime.js'];
      replaced.runtime.modules[id] = {};
      expect(() => assertDeferredSmallHelp(replaced.emitted)).toThrow('no dependencies');
      const absorbed = sharedRuntimeFixture();
      absorbed.runtime.modules[id] = {};
      expect(() => assertDeferredSmallHelp(absorbed.emitted)).toThrow('no dependencies');
    }
    for (const edge of ['imports', 'dynamicImports'] as const) {
      const nonLeaf = sharedRuntimeFixture();
      nonLeaf.runtime[edge].push('main.js');
      expect(() => assertDeferredSmallHelp(nonLeaf.emitted)).toThrow('no dependencies');
    }
    const entry = sharedRuntimeFixture(); entry.runtime.isEntry = true;
    expect(() => assertDeferredSmallHelp(entry.emitted)).toThrow('no dependencies');
    const incomplete = sharedRuntimeFixture();
    const { dynamicImports: omitted, ...unknownEdges } = incomplete.runtime;
    expect(omitted).toEqual([]);
    expect(() => assertDeferredSmallHelp({ ...incomplete.emitted,
      'assets/rolldown-runtime-hePW80VL.js': unknownEdges })).toThrow('no dependencies');
  });
  it('still rejects missing or extra documents and dynamic application dependencies', () => {
    const missing = sharedRuntimeFixture(); delete missing.bundle['help.js'].modules[moduleId('bom')];
    expect(() => assertDeferredSmallHelp(missing.emitted)).toThrow('exactly');
    const extra = sharedRuntimeFixture(); extra.bundle['help.js'].modules[moduleId('assembly')] = {};
    expect(() => assertDeferredSmallHelp(extra.emitted)).toThrow('exactly');
    const dynamic = sharedRuntimeFixture();
    expect(() => assertDeferredSmallHelp({ ...dynamic.emitted,
      'help.js': { ...dynamic.bundle['help.js'], dynamicImports: ['main.js'] } })).toThrow('no dependencies');
  });
  it('still rejects direct, transitive and application-facade eager help paths', () => {
    const direct = sharedRuntimeFixture(); direct.bundle['index.js'].imports.push('help.js');
    expect(() => assertDeferredSmallHelp(direct.emitted)).toThrow('initial static dependency');
    const indirect = sharedRuntimeFixture(); indirect.bundle['main.js'].imports.push('help.js');
    expect(() => assertDeferredSmallHelp(indirect.emitted)).toThrow('initial static dependency');
    const facade = sharedRuntimeFixture();
    expect(() => assertDeferredSmallHelp({ ...facade.emitted,
      'late-main.js': { type: 'chunk', isEntry: false, facadeModuleId: 'C:/repo/apps/web/src/main.ts',
        imports: ['help.js'], modules: {} } })).toThrow('initial static dependency');
  });
});

// 独立した62本文の実一覧。元の16本文/全expectは変更しない。
const newlyGroupedTopics = ['script-tools', 'tracking', 'drawing-table', 'replace-subassembly', 'appearance-color', 'sphere-grid', 'origin', 'pattern', 'drawing-section', 'scripts', 'sheet-metal-flange', 'sheet-metal-bend-relief', 'shapes', 'local-data', 'fillet-chamfer', 'offline-use', 'project-intersect', 'startup-checks', 'work-plane-custom', 'radial-menu', 'sketch-intersections', 'reference-geometry', 'history-notes', 'units', 'edit-curves', 'cam', 'mass-properties', 'primitive', 'solid-combine', 'template', 'drawing-views', 'copy-array', 'drawing-bom', 'sketch-fillet', 'sheet-metal-flat', 'dimension', 'font-licenses', 'import', 'command-line', 'dxf', 'selection', 'select-subshape', 'print-check', 'numeric-input', 'shortcuts'];
const additionalTopics = ['dimension-tolerance', 'component-licenses', 'work-plane', 'ellipse', 'spline', 'snap', 'section-view', 'print-save-as', 'help-reader', 'web-version', 'dimension-series', 'face-and-color', 'edit-sketch', 'drawing-export', 'mate', 'drawing-scale', 'spring', ...newlyGroupedTopics];
function twoGroups() {
  return { ...fixture(), 'additional.js': {
    type: 'chunk' as const, name: 'help-small-topics-additional', imports: [] as string[],
    modules: Object.fromEntries(additionalTopics.map(topic => [moduleId(topic), {}])),
  } };
}
describe('追加の小本文も内容を欠かさず遅延した一群にする', () => {
  it('実Web出力で独立していた45本文を欠落なく既存の追加群へまとめる', () => {
    expect(newlyGroupedTopics).toHaveLength(45);
    expect(new Set(newlyGroupedTopics).size).toBe(45);
    for (const topic of newlyGroupedTopics) {
      expect(readFileSync(new URL(`../../../packages/help-content/docs/ja/${topic}.md`, import.meta.url), 'utf8').length).toBeGreaterThan(0);
      expect(smallHelpChunk(moduleId(topic))).toBe('help-small-topics-additional');
      for (const suffix of ['?url', '?raw&import', '?rawx']) {
        expect(smallHelpChunk(moduleId(topic).replace('?raw', suffix))).toBeUndefined();
      }
    }
    // The old 17-topic emitted graph is incomplete after selecting all 62 topics.
    const old = twoGroups();
    for (const topic of newlyGroupedTopics) delete old['additional.js'].modules[moduleId(topic)];
    expect(() => assertDeferredSmallHelp(old, true)).toThrow('exactly');
    expect(() => assertDeferredSmallHelp(twoGroups(), true)).not.toThrow();
  });

  it('実62本文を別のchunkへまとめ、元の16本文と選択を混同しない', () => {
    expect(additionalTopics).toHaveLength(62);
    expect(new Set([...topics, ...additionalTopics]).size).toBe(78);
    for (const topic of additionalTopics) {
      expect(readFileSync(new URL(`../../../packages/help-content/docs/ja/${topic}.md`, import.meta.url), 'utf8').length).toBeGreaterThan(0);
      expect(smallHelpChunk(moduleId(topic))).toBe('help-small-topics-additional');
      expect(smallHelpChunk(moduleId(topic).replaceAll('/', '\\'))).toBe('help-small-topics-additional');
    }
    expect(() => assertDeferredSmallHelp(twoGroups(), true)).not.toThrow();
  });
  it('実Webで追加群の全欠落・部分欠落・余分本文・元群との混在を拒否する', () => {
    expect(() => assertDeferredSmallHelp(fixture(), true)).toThrow('one deferred chunk');
    const missing = twoGroups(); delete missing['additional.js'].modules[moduleId('spring')];
    expect(() => assertDeferredSmallHelp(missing, true)).toThrow('exactly');
    const extra = twoGroups(); extra['additional.js'].modules[moduleId('assembly')] = {};
    expect(() => assertDeferredSmallHelp(extra, true)).toThrow('exactly');
    const mixed = twoGroups(); mixed['additional.js'].modules[moduleId('bom')] = {};
    expect(() => assertDeferredSmallHelp(mixed, true)).toThrow('one deferred chunk');
    const partial = twoGroups(); delete partial['additional.js'].modules[moduleId('spring')];
    expect(() => assertDeferredSmallHelp(partial)).toThrow('exactly');
    const duplicate = twoGroups(); delete duplicate['additional.js'].modules[moduleId('spring')];
    duplicate['additional.js'].modules[moduleId('mate').replaceAll('/', '\\')] = {};
    expect(() => assertDeferredSmallHelp(duplicate, true)).toThrow('exactly');
    for (const id of ['/packages/model/src/index.ts', '/packages/expression/src/index.ts']) {
      const calculation = twoGroups(); delete calculation['additional.js'].modules[moduleId('spring')];
      calculation['additional.js'].modules[id] = {};
      expect(() => assertDeferredSmallHelp(calculation, true)).toThrow('exactly');
    }
  });
  it('追加群も初期/間接/アプリfacadeの静的依存とUI/Worker吸収を拒否する', () => {
    for (const entry of ['index.js', 'main.js'] as const) {
      const eager = twoGroups(); eager[entry].imports.push('additional.js');
      expect(() => assertDeferredSmallHelp(eager, true)).toThrow('initial static dependency');
    }
    const absorbed = twoGroups(); absorbed['additional.js'].modules['/packages/ui/src/help/HelpHost.tsx'] = {};
    expect(() => assertDeferredSmallHelp(absorbed, true)).toThrow('exactly');
    const worker = twoGroups(); worker['additional.js'].modules['/packages/kernel/src/kernel.worker.ts'] = {};
    expect(() => assertDeferredSmallHelp(worker, true)).toThrow('exactly');
    const dynamic = twoGroups(); dynamic['additional.js'].imports.push('main.js');
    expect(() => assertDeferredSmallHelp(dynamic, true)).toThrow('no dependencies');
  });
  it('追加群のisolated compiler runtimeだけを許し、偽物を拒否する', () => {
    const base = sharedRuntimeFixture();
    const extra = twoGroups()['additional.js']; extra.imports.push('assets/rolldown-runtime-hePW80VL.js');
    expect(() => assertDeferredSmallHelp({ ...base.emitted, 'additional.js': extra }, true)).not.toThrow();
    const fake = { ...base.runtime, modules: { '/packages/ui/src/help/HelpHost.tsx': {} } };
    expect(() => assertDeferredSmallHelp({ ...base.emitted, 'assets/rolldown-runtime-hePW80VL.js': fake, 'additional.js': extra }, true)).toThrow('no dependencies');
  });
});

// 2 群に名前の無い本文(置き場の規則で残りの群)。実在する 2 本で確かめる。
const otherTopics = ['assembly', 'tutorial'];
function threeGroups() {
  return { ...twoGroups(), 'other.js': {
    type: 'chunk' as const, name: 'help-other-topics', imports: [] as string[],
    modules: Object.fromEntries(otherTopics.map(topic => [moduleId(topic), {}])),
  } };
}
describe('残りの本文は置き場の規則で 1 つの遅延した群にする', () => {
  it('2 群に名前の無い直下の本文を残りの群へ入れ、元の 2 群と混同しない', () => {
    for (const topic of otherTopics) {
      expect(readFileSync(new URL(`../../../packages/help-content/docs/ja/${topic}.md`, import.meta.url), 'utf8').length).toBeGreaterThan(0);
      expect(topics.includes(topic) || additionalTopics.includes(topic)).toBe(false);
      expect(smallHelpChunk(moduleId(topic))).toBe('help-other-topics');
      expect(smallHelpChunk(moduleId(topic).replaceAll('/', '\\'))).toBe('help-other-topics');
      for (const suffix of ['?url', '?raw&import', '?rawx']) expect(smallHelpChunk(moduleId(topic).replace('?raw', suffix))).toBeUndefined();
    }
    expect(() => assertDeferredSmallHelp(threeGroups(), true)).not.toThrow();
  });
  it('残りの群も分かれ・初期の静的依存・UIの吸収を拒否する', () => {
    const split = threeGroups(); delete split['other.js'].modules[moduleId('tutorial')];
    const alone = { ...split, 'tutorial.js': { type: 'chunk' as const, name: 'tutorial', imports: [] as string[],
      modules: { [moduleId('tutorial')]: {} } } };
    expect(() => assertDeferredSmallHelp(alone, true)).toThrow('one deferred chunk');
    const eager = threeGroups(); eager['main.js'].imports.push('other.js');
    expect(() => assertDeferredSmallHelp(eager, true)).toThrow('initial static dependency');
    const absorbed = threeGroups(); absorbed['other.js'].modules['/packages/ui/src/help/HelpHost.tsx'] = {};
    expect(() => assertDeferredSmallHelp(absorbed, true)).toThrow('exactly');
  });
});
