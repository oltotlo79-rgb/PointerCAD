import { readFileSync } from 'node:fs';
import React, { isValidElement, useLayoutEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { addComponent, createAssemblyDocument, createComponentFor, resolveAssembly } from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n/t.js';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { jointOccurrenceInputsOf } from '../viewport/pickJointOccurrence.js';
import { FilletWeldPopover } from './FilletWeldPopover.js';
import { WeldMeshReplacementPopover } from './WeldMeshReplacementPopover.js';
import type { WeldMeshGuide } from './weldMeshReplacement.js';
import type * as ImportedReactTypes from 'react';

// 案内の窓の焦点の検査が、描いた時に積まれた layout effect を受け取って自分で流す(MatePopover.test.tsx と同じ形)。
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof ImportedReactTypes>();
  return { ...react, useLayoutEffect: vi.fn(react.useLayoutEffect) };
});

interface KeyInput {
  readonly key: string;
  readonly nativeEvent: Pick<KeyboardEvent, 'key' | 'keyCode' | 'isComposing'>;
  readonly preventDefault: () => void;
  readonly stopPropagation: () => void;
}
interface FormHandlers {
  readonly onKeyDown: (event: KeyInput) => void;
  readonly onSubmit: (event: { readonly preventDefault: () => void }) => void;
  readonly onCompositionStart: () => void;
  readonly onCompositionEnd: () => void;
  readonly onPointerDownCapture: () => void;
}
function formHandlers(): FormHandlers {
  let handlers: FormHandlers | undefined;
  function Probe(): null {
    const tree = FilletWeldPopover();
    if (isValidElement<FormHandlers>(tree)) handlers = tree.props;
    return null;
  }
  renderToStaticMarkup(<Probe />);
  if (handlers === undefined) throw new Error('FilletWeldPopover form missing');
  return handlers;
}
function key(form: FormHandlers, value: string, keyCode = 0, isComposing = false) {
  const preventDefault = vi.fn(), stopPropagation = vi.fn();
  form.onKeyDown({ key: value, nativeEvent: { key: value, keyCode, isComposing }, preventDefault, stopPropagation });
  return { preventDefault, stopPropagation };
}
beforeEach(() => {
  resetTestStore();
  vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  let document = createAssemblyDocument('assembly');
  for (const partRef of ['a', 'b']) document = addComponent(document, createComponentFor(document, { kind: 'part', partRef }));
  useAppStore.getState().openAssembly(document);
  expect(useAppStore.getState().beginFilletWeld()).toBe(true);
  // 窓の手続きの検査用に、確定できる予告を置く。実際の形・確定・Undo は filletWeldStore.test と Root の E2E。
  useAppStore.setState({ assemblyFilletWeldPreview: { kind: 'plan', result: { ok: true, plan: {
    weldId: 'weld-1', firstComponentId: 'component-1', secondComponentId: 'component-2',
    frame: { origin: [0, 34, 10], xAxis: [0, 1, 0], yAxis: [0, 0, 1], zAxis: [1, 0, 0] }, contactLength: 100,
    legOnSecond: 6, legOnFirst: 8, segments: [{ start: 10, length: 20 }, { start: 40, length: 15 }], materialId: 'steel',
    interiorAngle: null, totalLength: 35, nominalVolume: 840, sourceIdentities: {}, replacedComponentIds: [],
    contact: [{ segment: 0, side: 'first', componentId: 'component-1', coveredRatio: 1 }],
  } } } });
});
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('FilletWeldPopover real React form handlers (node, synthetic events)', () => {
  it.each([
    ['Enter', 13, true], ['Escape', 27, true], ['Enter', 229, false], ['Escape', 229, false], ['Process', 0, false],
  ] as const)('does not commit/cancel or prevent IME key defaults for %s code %i composing %s', (value, code, composing) => {
    const form = formHandlers(), before = useAppStore.getState();
    const commit = vi.spyOn(before, 'commitFilletWeld').mockReturnValue(true);
    const cancel = vi.spyOn(before, 'cancelFilletWeld');
    const event = key(form, value, code, composing);
    const submitDefault = vi.fn();
    form.onSubmit({ preventDefault: submitDefault });
    expect(commit).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(submitDefault).toHaveBeenCalledOnce();
    const after = useAppStore.getState();
    expect(after.assembly).toBe(before.assembly);
    expect(after.assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(after.assemblyFilletWeldDraft).toBe(before.assemblyFilletWeldDraft);
  });

  it('compositionend before implicit submit does not turn the confirming Enter into commit; the next normal Enter does', () => {
    const form = formHandlers(), before = useAppStore.getState();
    const commit = vi.spyOn(before, 'commitFilletWeld').mockReturnValue(true);
    form.onCompositionStart();
    const event = key(form, 'Enter', 13, false);
    form.onCompositionEnd();
    form.onSubmit({ preventDefault: vi.fn() });
    expect(commit).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
    expect(useAppStore.getState().assemblyFilletWeldDraft).toBe(before.assemblyFilletWeldDraft);
    expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    key(form, 'Enter', 13);
    form.onSubmit({ preventDefault: vi.fn() });
    expect(commit).toHaveBeenCalledOnce();
  });

  it('explicit pointer activation after composition still reaches ready commit once', () => {
    const form = formHandlers();
    const commit = vi.spyOn(useAppStore.getState(), 'commitFilletWeld').mockReturnValue(true);
    form.onCompositionStart(); key(form, 'Enter', 229); form.onCompositionEnd();
    form.onPointerDownCapture();
    form.onSubmit({ preventDefault: vi.fn() });
    expect(commit).toHaveBeenCalledOnce();
  });

  it('normal Escape cancels only the draft and leaves document/Undo unchanged', () => {
    const previous = formHandlers(), before = useAppStore.getState();
    if (before.assemblyFilletWeldDraft === null) throw new Error('Fixture draft missing');
    const current = { ...before.assemblyFilletWeldDraft };
    useAppStore.setState({ assemblyFilletWeldDraft: current });
    const commit = vi.spyOn(useAppStore.getState(), 'commitFilletWeld').mockReturnValue(true);
    previous.onSubmit({ preventDefault: vi.fn() });
    key(previous, 'Escape', 27);
    expect(commit).not.toHaveBeenCalled();
    expect(useAppStore.getState().assemblyFilletWeldDraft).toBe(current);
    const event = key(formHandlers(), 'Escape', 27);
    expect(useAppStore.getState().assemblyFilletWeldDraft).toBeNull();
    expect(useAppStore.getState().assembly).toBe(before.assembly);
    expect(useAppStore.getState().assemblyUndoStack).toBe(before.assemblyUndoStack);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it('shows the first pick prompt, the plan summary and both honesty notes without inventing a material', () => {
    const markup = renderToStaticMarkup(<FilletWeldPopover />);
    expect(markup).toContain(t('assembly.filletWeld.pickFirstFace'));
    expect(markup).toContain(t('assembly.filletWeld.contactNote'));
    expect(markup).toContain(t('assembly.filletWeld.strengthNote'));
    expect(markup).toContain('data-testid="fillet-weld-volume"');
    expect(markup).toMatch(/<option value="" selected="">/u);
    expect(markup).not.toContain('data-testid="fillet-weld-remove"');
  });
});

// .tsx には注釈の外へ日本語を書かない(i18n.test.ts)。文言そのものの検査は filletWeldStatus.test.ts(.ts)にある。
describe('FilletWeldPopover oblique joint summary', () => {
  it('shows no angle line for a right-angle plan and the localized interior angle for an oblique plan', () => {
    expect(renderToStaticMarkup(<FilletWeldPopover />)).not.toContain('fillet-weld-angle');
    const preview = useAppStore.getState().assemblyFilletWeldPreview;
    if (preview?.kind !== 'plan' || !preview.result.ok) throw new Error('fixture');
    useAppStore.setState({ assemblyFilletWeldPreview: { kind: 'plan', result: { ok: true, plan: {
      ...preview.result.plan, interiorAngle: { degrees: 60, cos: 0.5, sin: Math.sqrt(3) / 2 } } } } });
    const markup = renderToStaticMarkup(<FilletWeldPopover />);
    expect(markup).toContain('data-testid="fillet-weld-angle"');
    expect(markup).toContain(`${t('assembly.filletWeld.interiorAngle')} 60`);
  });
});

describe('FilletWeldPopover stacking order', () => {
  it('draws the weld window above the later assembly timeline in the same absolute layer (same rule as the bolted joint window)', () => {
    const css = readFileSync(new URL('../shell/appShell.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
    const weld = /\.pcad-popover--fillet-weld\s*(?:,[^{]*)?\{[^}]*z-index:\s*(\d+);/u.exec(css);
    const timeline = /\.pcad-assembly-motion\s*\{[^}]*z-index:\s*(\d+);/u.exec(css);
    expect(timeline?.[1]).toBe('2');
    // 規則が無ければ窓は .pcad-popover の z-index 2 のままで、後に描く時間軸に「溶接する」が隠れる。
    expect(Number(weld?.[1])).toBeGreaterThan(Number(timeline?.[1]));
  });
});

/*
 * 差し替えの案内の窓は溶接の窓と同じ角に重なり、同じ z-index なので、焦点の在る窓だけが上に出る(appShell.css の :focus-within)。
 * 段が替わって押した釦が消えても、次に押す釦へ焦点が戻る事と、利用者が案内の外の生きた物へ移した焦点は奪わない事を、React の commit
 * と同じ順(依存の変わった layout effect だけを、変わった物の片付けを全部流してから流す)で確かめる。DOM は無いので、焦点を受けた物を
 * 積む小さな偽物を使う。
 */
interface GuideButtonProps {
  readonly title: string;
  readonly disabled?: boolean;
  readonly ref?: React.RefObject<unknown>;
  readonly children?: React.ReactNode;
}
interface GuideRootProps {
  readonly ref: React.RefObject<unknown>;
  readonly children: React.ReactNode;
}
interface CommittedEffect {
  readonly dependencies: React.DependencyList | undefined;
  readonly cleanup: ReturnType<React.EffectCallback>;
}
function guideButtons(node: React.ReactNode): React.ReactElement<GuideButtonProps>[] {
  return React.Children.toArray(node).flatMap(child => !isValidElement<GuideButtonProps>(child) ? []
    : child.type === 'button' ? [child] : guideButtons(child.props.children));
}
function dependenciesChanged(before: React.DependencyList | undefined, after: React.DependencyList | undefined): boolean {
  return before === undefined || after === undefined || before.length !== after.length
    || after.some((value, index) => !Object.is(value, before[index]));
}
function weldMeshGuideHarness() {
  // 焦点を受けた物を順に積む(activeElement は最後の 1 つ)。文書から外れた物は、Chrome のように body と同じに読む。keepRemovedFocus の
  // 後は、Firefox のように外れた物のまま読む。使えない釦は焦点を受けない。
  const focused: unknown[] = [];
  let removedStaysActive = false;
  class FocusNode {
    isConnected = true;
    disabled = false;
    title = '';
    focus(): void { if (!this.disabled) focused.push(this); }
  }
  const body = new FocusNode();
  const buttons = new Map<string, FocusNode>();
  let shown: FocusNode[] = [];
  let committed: CommittedEffect[] = [];
  // 窓の中で焦点を置けるのは釦だけなので、焦点の当たる物の最初(FOCUSABLE)は、描いた順で最初の使える釦。
  const panel = {
    contains: (node: unknown): boolean => shown.some(button => button === node),
    querySelector: (): FocusNode | null => shown.find(button => !button.disabled) ?? null,
  };
  vi.stubGlobal('Node', FocusNode);
  vi.stubGlobal('document', { body, get activeElement() {
    const last = focused.at(-1);
    return last instanceof FocusNode && (last.isConnected || removedStaysActive) ? last : body;
  } });
  // 案内を開く前の焦点は溶接の窓の欄(閉じた時の戻り先)。
  const opener = Object.assign(new FocusNode(), { title: 'opener' });
  opener.focus();
  function Probe(): null {
    const tree = WeldMeshReplacementPopover();
    shown = [];
    if (isValidElement<GuideRootProps>(tree)) {
      tree.props.ref.current = panel;
      // 同じ名前の釦は同じ物(React が同じ DOM を使い回す)。描かれなくなった釦は文書から外れる(押した釦が段の切り替えで消える)。
      for (const button of guideButtons(tree.props.children)) {
        const node = buttons.get(button.props.title) ?? Object.assign(new FocusNode(), { title: button.props.title });
        node.disabled = button.props.disabled === true;
        buttons.set(node.title, node);
        shown.push(node);
        if (button.props.ref !== undefined) button.props.ref.current = node;
      }
    }
    for (const node of buttons.values()) node.isConnected = shown.includes(node);
    return null;
  }
  const render = (): void => {
    const layout = vi.mocked(useLayoutEffect).mockClear();
    renderToStaticMarkup(<Probe />);
    const calls = layout.mock.calls;
    const runs = calls.map(([, dependencies], index) => {
      const before = committed[index];
      return before === undefined || dependenciesChanged(before.dependencies, dependencies);
    });
    for (const [index, effect] of committed.entries()) if (runs[index] === true && typeof effect.cleanup === 'function') effect.cleanup();
    committed = calls.map(([create, dependencies], index): CommittedEffect => {
      const before = committed[index];
      return before !== undefined && runs[index] !== true ? before : { dependencies, cleanup: create() };
    });
  };
  return { render, opener, button: (title: string) => buttons.get(title), inside: (node: unknown) => panel.contains(node),
    outside: (title: string) => Object.assign(new FocusNode(), { title }),
    keepRemovedFocus: () => { removedStaysActive = true; } };
}
function meshGuideTarget(): WeldMeshGuide['target'] {
  const state = useAppStore.getState(), draft = state.assemblyFilletWeldDraft;
  if (state.assembly === null || draft === null) throw new Error('fixture');
  return { documentId: state.activeDocumentId, assembly: state.assembly, library: state.assemblyLibrary, draft,
    path: ['component-1'], hostPartRef: 'a', bodyFeatureId: 'mesh-1', partKey: 'a', name: 'component-1', meshOnly: true };
}

describe('Weld mesh replacement guide focus over the open weld window', () => {
  it('moves focus to the next guide button after every phase change and back to the weld window when the guide closes', () => {
    const harness = weldMeshGuideHarness();
    try {
      const target = meshGuideTarget();
      const confirm: WeldMeshGuide = { phase: 'confirm', request: beginDocumentRequest('assembly.weldMeshReplacement'), target,
        nextName: 'exact', assembly: target.assembly, library: target.library, nestedChange: null };
      // 選ぶ → 読む間(押した「選ぶ」が消える) → 差し替えの確かめ → 断られて選び直す → 状態が変わって戻るだけ。
      const steps: readonly (readonly [WeldMeshGuide, string])[] = [
        [{ phase: 'choose', target }, t('assembly.weldMesh.choose')],
        [{ phase: 'opening', target }, t('assembly.weldMesh.back')],
        [confirm, t('assembly.weldMesh.confirm')],
        [{ phase: 'choose', target, issue: 'references' }, t('assembly.weldMesh.choose')],
        [{ phase: 'choose', target, issue: 'stale' }, t('assembly.weldMesh.back')],
      ];
      for (const [guide, next] of steps) {
        useAppStore.setState({ assemblyWeldMeshGuide: guide });
        harness.render();
        expect(document.activeElement).toBe(harness.button(next));
        expect(harness.inside(document.activeElement)).toBe(true);
      }
      useAppStore.setState({ assemblyWeldMeshGuide: null });
      harness.render();
      expect(document.activeElement).toBe(harness.opener);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps focus a user moved outside the guide and focuses the reselect button only from body or a removed element', () => {
    const harness = weldMeshGuideHarness();
    // 再計算が走って終わる(選び直すが使えなくなり、また使えるようになる)。どちらの時も、案内の効果がもう一度流れる。
    const recompute = (): void => {
      useAppStore.setState({ isComputing: true });
      harness.render();
      useAppStore.setState({ isComputing: false });
      harness.render();
    };
    try {
      const target = meshGuideTarget();
      useAppStore.setState({ assemblyWeldMeshGuide: { phase: 'done', target, assembly: target.assembly, library: target.library } });
      harness.render();
      const reselect = harness.button(t('assembly.weldMesh.reselect'));
      expect(reselect?.disabled).toBe(true);
      expect(document.activeElement).toBe(harness.opener);
      // 差し替えた文書の解が出そろうと(weldMeshReturnReady)、選び直すが使えるようになる。焦点は案内の外の生きた欄に在るので、動かさない。
      const source = jointOccurrenceInputsOf(target.assembly, target.library);
      useAppStore.setState({ isComputing: false, assemblyView: { sourceDocument: target.assembly, source,
        resolved: resolveAssembly(target.assembly, { library: target.library, subAssemblies: source.subAssemblies }),
        bodies: new Map(), appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
      harness.render();
      expect(reselect?.disabled).toBe(false);
      expect(document.activeElement).toBe(harness.opener);
      // 欄が文書から外れて焦点が body へ落ちた後は、選び直すへ入れる。
      harness.opener.isConnected = false;
      expect(document.activeElement).toBe(document.body);
      recompute();
      expect(document.activeElement).toBe(reselect);
      expect(harness.inside(reselect)).toBe(true);
      // 外れた物に焦点が残る時(Firefox)も、選び直すへ入れる。
      const field = harness.outside('field');
      field.focus();
      harness.keepRemovedFocus();
      field.isConnected = false;
      expect(document.activeElement).toBe(field);
      recompute();
      expect(document.activeElement).toBe(reselect);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
