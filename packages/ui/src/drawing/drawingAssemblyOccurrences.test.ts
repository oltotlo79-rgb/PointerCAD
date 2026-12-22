import { createAssemblyDocument, createEmptyPartDocument, EMPTY_PART_LIBRARY,
  resolveAssembly, type AssemblyComponent, type Placement } from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { flattenAssemblyGeometry } from '../viewport/createAssemblyLayer.js';

function placed(id: string, source: AssemblyComponent['source'], placement: Placement): AssemblyComponent {
  return { id, name: id, source, placement, fixed: false, visible: true, suppressed: false };
}

function at(x: number): Placement {
  const zero = { source: '0', display: '0', value: 0 };
  return { position: [{ source: String(x), display: String(x), value: x }, zero, zero], rotation: [0, 0, 0, 1] };
}

describe('図面の実配置の照合', () => {
  it('衝突する配置の実投影の座標と経路をそれぞれ保ち、図面へ渡す名前は同じになる', () => {
    const bolt = { kind: 'part', partRef: 'bolt-part' } as const;
    const child = { ...createAssemblyDocument('sub'), components: [placed('bolt', bolt, at(3))] };
    const document = { ...createAssemblyDocument('root'), components: [
      placed('outer', { kind: 'subAssembly', assemblyRef: 'sub' }, at(20)), placed('outer/bolt', bolt, at(60)),
      placed('single', bolt, at(5))] };
    const library = { ...EMPTY_PART_LIBRARY, parts: new Map([['bolt-part', createEmptyPartDocument()]]), assemblies: new Map([['sub', child]]) };
    const resolved = resolveAssembly(document, { library, subAssemblies: library.assemblies });
    const flat = flattenAssemblyGeometry(document, resolved, resolved.placements, undefined, true);
    expect(flat.occurrencePaths?.get('outer/bolt')).toBeNull();
    expect(flat.components.map(({ id }) => {
      const path = flat.exactOccurrencePaths?.get(id);
      return { path, name: path?.join('/'), x: flat.placements.get(id)?.position[0] };
    })).toEqual([{ path: ['outer', 'bolt'], name: 'outer/bolt', x: 23 }, { path: ['outer/bolt'], name: 'outer/bolt', x: 60 },
      { path: ['single'], name: 'single', x: 5 }]);
  });
});
