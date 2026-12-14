import { describe, expect, it } from 'vitest';

import { SIMPLE_RENDERING_STATE_KEYS, simpleRenderingInputsChanged, type SimpleRenderingInputs } from './viewportCanvasStoreViews.js';

// 簡易表示を外す条件(viewportCanvasStoreViews.ts の simpleRootsForRendering)が読む欄と、表示を作り直す合図
// (viewportCanvasStoreSync.ts の syncAssemblyDisplay)は、同じ SIMPLE_RENDERING_STATE_KEYS から作る。
// 条件の関数の引数は Pick<AppState, その表> なので、表に無い欄を条件に足すと型検査で落ちる。
const base: SimpleRenderingInputs = {
  activeDocumentId: 'document-1', selectionKind: 'body',
  assemblyDrag: null, assemblyPlacement: null, assemblyComponentPick: null,
};

// 簡易表示の選び(assemblyRendering)は省ける欄で、base では選んでいない。欄ごとの、base と違う値。引く操作の状態は作り物にする大きさでない(組立の文書・準備した合致を持つ)ので外し、
// 同じ比べを通る残りの欄で確かめる。表に欄が増えて、ここに無ければ型検査で落ちる。
type CheckedKey = Exclude<(typeof SIMPLE_RENDERING_STATE_KEYS)[number], 'assemblyDrag'>;
const CHANGED: { readonly [K in CheckedKey]: SimpleRenderingInputs[K] } = {
  assemblyRendering: { documentId: 'document-1', all: 'simple', overrides: new Map<string, 'real' | 'simple'>() },
  activeDocumentId: 'document-2',
  selectionKind: 'face',
  assemblyPlacement: { kind: 'choosing', requestId: 'request-1', documentId: 'document-1' },
  assemblyComponentPick: { documentId: 'document-1', purpose: 'placementPoint', candidates: [], placement: { kind: 'partFile' }, notice: null },
};
const CHECKED_KEYS: readonly CheckedKey[] = ['assemblyRendering', 'activeDocumentId', 'selectionKind', 'assemblyPlacement', 'assemblyComponentPick'];

describe('簡易表示を外す条件と、表示を作り直す合図', () => {
  it('置く操作・部品を選ぶ操作・引く操作の始まりと終わりを合図に含む', () => {
    expect(SIMPLE_RENDERING_STATE_KEYS).toEqual(expect.arrayContaining(['assemblyPlacement', 'assemblyComponentPick', 'assemblyDrag']));
  });

  it('条件が読む欄のどれか 1 つが変わると作り直し、どれも同じなら作り直さない', () => {
    expect(simpleRenderingInputsChanged(base, { ...base })).toBe(false);
    expect(SIMPLE_RENDERING_STATE_KEYS.filter((key) => key !== 'assemblyDrag')).toEqual(CHECKED_KEYS);
    for (const key of CHECKED_KEYS) {
      const changed: SimpleRenderingInputs = { ...base, [key]: CHANGED[key] };
      expect(simpleRenderingInputsChanged(changed, base), key).toBe(true);
      expect(simpleRenderingInputsChanged(base, changed), key).toBe(true);
    }
  });
});
