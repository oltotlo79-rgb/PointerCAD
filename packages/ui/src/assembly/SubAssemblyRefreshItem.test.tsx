/** 部分組立の中の部分組立の行に出す、直す順の案内(X-17)。 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expressionValueFromNumber } from '@pointercad/expression';
import {
  createAssemblyDocument, EMPTY_PART_LIBRARY, type AssemblyComponent, type AssemblyDocument,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { NestedSubAssemblyRefreshItem } from './SubAssemblyRefreshItem.js';

const ZERO = expressionValueFromNumber(0);
function unit(id: string, name: string, assemblyRef: string): AssemblyComponent {
  return { id, name, source: { kind: 'subAssembly', assemblyRef }, placement: { position: [ZERO, ZERO, ZERO], rotation: [0, 0, 0, 1] },
    fixed: false, visible: true, suppressed: false };
}
const assembly = (name: string, components: readonly AssemblyComponent[]): AssemblyDocument =>
  ({ ...createAssemblyDocument(name), components });

beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  // 根 → 外(A) → 中(M) → 内(L)。
  useAppStore.getState().openAssembly(assembly('parent', [unit('A', '外', 'outer')]), { ...EMPTY_PART_LIBRARY, assemblies: new Map([
    ['outer', assembly('outer', [unit('M', '中', 'middle')])], ['middle', assembly('middle', [unit('L', '内', 'inner')])],
    ['inner', assembly('inner', [])]]) });
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('中の部分組立の取り込み直しの案内', () => {
  it('2 段の道は、外のファイルで中を直してから根で外を取り込み直す', () => {
    const html = renderToStaticMarkup(<NestedSubAssemblyRefreshItem path={['A', 'M']} />);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('内側から順に直します。「外」の元のファイルを開き、「中」を取り込み直して保存します。'
      + '最後に、この組立で「外」を取り込み直します。');
  });

  it('3 段の道は、内側のファイルから順に並べる', () => {
    expect(renderToStaticMarkup(<NestedSubAssemblyRefreshItem path={['A', 'M', 'L']} />)).toContain('内側から順に直します。'
      + '「中」の元のファイルを開き、「内」を取り込み直して保存します。「外」の元のファイルを開き、「中」を取り込み直して保存します。'
      + '最後に、この組立で「外」を取り込み直します。');
  });

  it('根の行と、途中で切れた道には出さない', () => {
    expect(renderToStaticMarkup(<NestedSubAssemblyRefreshItem path={['A']} />)).toBe('');
    expect(renderToStaticMarkup(<NestedSubAssemblyRefreshItem path={['A', 'gone', 'L']} />)).toBe('');
  });
});
