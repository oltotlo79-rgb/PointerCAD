import { describe, expect, it } from 'vitest';

import {
  SIMPLE_RENDERING_STATE_KEYS, simpleRenderingInputsChanged, simpleRenderingOutputChanged, type SimpleRenderingInputs,
} from './viewportCanvasStoreViews.js';

// 簡易表示の前段で読む欄を、表示側と変更判定が同じ SIMPLE_RENDERING_STATE_KEYS から使う。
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

  it('前段で必要な欄のどれかが変わると検出し、どれも同じなら検出しない', () => {
    expect(simpleRenderingInputsChanged(base, { ...base })).toBe(false);
    expect(SIMPLE_RENDERING_STATE_KEYS.filter((key) => key !== 'assemblyDrag')).toEqual(CHECKED_KEYS);
    for (const key of CHECKED_KEYS) {
      const changed: SimpleRenderingInputs = { ...base, [key]: CHANGED[key] };
      expect(simpleRenderingInputsChanged(changed, base), key).toBe(true);
      expect(simpleRenderingInputsChanged(base, changed), key).toBe(true);
    }
  });

  it('部品を置く操作の開始と終了だけで簡易表示を切り替え、操作中の入力では作り直さない', () => {
    const simple = { ...base, assemblyRendering: CHANGED.assemblyRendering };
    const placing = { ...simple, assemblyPlacement: CHANGED.assemblyPlacement };
    const editingPlacement = { ...placing, assemblyPlacement: {
      kind: 'choosing' as const, requestId: 'request-2', documentId: 'document-1',
    } };
    const alsoPicking = { ...editingPlacement, assemblyComponentPick: CHANGED.assemblyComponentPick };
    expect(simpleRenderingOutputChanged(placing, simple)).toBe(true);
    expect(simpleRenderingOutputChanged(editingPlacement, placing)).toBe(false);
    expect(simpleRenderingOutputChanged(alsoPicking, editingPlacement)).toBe(false);
    expect(simpleRenderingOutputChanged(simple, alsoPicking)).toBe(true);
    expect(simpleRenderingOutputChanged({ ...simple, activeDocumentId: 'document-2' }, simple)).toBe(true);
  });

  it('継承後に部品の表示が変わる指定だけで作り直す', () => {
    const choice = (overrides: readonly (readonly [string, 'real' | 'simple'])[]) => ({
      ...base, assemblyRendering: { documentId: 'document-1', all: 'real' as const, overrides: new Map(overrides) },
    });
    const parent = choice([['parent', 'simple']]);
    const redundant = choice([['parent/child', 'simple'], ['parent', 'simple']]);
    const changed = choice([['parent/child', 'real'], ['parent', 'simple']]);
    expect(simpleRenderingOutputChanged(choice([['parent', 'real']]), base)).toBe(false);
    expect(simpleRenderingOutputChanged(redundant, parent)).toBe(false);
    expect(simpleRenderingOutputChanged(changed, redundant)).toBe(true);
    expect(simpleRenderingOutputChanged(parent, changed)).toBe(true);
  });
});
