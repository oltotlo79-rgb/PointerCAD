import {
  addComponent, createAssemblyDocument, createComponentFor, EMPTY_PART_LIBRARY, resolveAssembly, type AssemblyDocument,
} from '@pointercad/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { t } from '../i18n/t.js';
import type { AssemblyView } from '../store/assemblySlice.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { ComponentRotationForm } from './ComponentRotationForm.js';
import { componentRotationRequest, componentRotationTarget, openComponentRotation } from './componentRotationOpen.js';

/*
 * R-04: 置いた後の回しの欄(部品の節の「部品を回す」)を、3D の右クリックの輪とキーの命令から開く頼み。部品 2 つ(形は無い)の
 * 組立で、開ける部品の見分け・頼みの出し方・頼みを受けた欄の描き方を確かめる(効果は動かない静的な描画なので、頼みは消えない)。
 */
function twoParts(): AssemblyDocument {
  const empty = createAssemblyDocument('組立');
  const one = addComponent(empty, createComponentFor(empty, { kind: 'part', partRef: 'a' }, { partName: 'A' }));
  return addComponent(one, createComponentFor(one, { kind: 'part', partRef: 'b' }, { partName: 'B' }));
}

/** 組立を開き、選択と、文書どおりに解いた表示(形は無い。withView が偽なら表示なし)を入れる。 */
function openWith(document: AssemblyDocument, selection: readonly string[], withView = true): AssemblyView {
  useAppStore.getState().openAssembly(document, EMPTY_PART_LIBRARY);
  const view: AssemblyView = { sourceDocument: document, resolved: resolveAssembly(document), bodies: new Map(),
    appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() };
  useAppStore.setState({ selection, assemblyView: withView ? view : null });
  return view;
}

beforeEach(resetTestStore);

describe('回す欄を開ける部品と、開く頼み(R-04)', () => {
  it('組立で部品を 1 つ選び表示がある時だけ、その id を返し、その部品を指す頼みを出す', () => {
    const document = twoParts();
    const [first, second] = document.components.map(item => item.id);
    if (first === undefined || second === undefined) throw new Error('two components are expected');
    openWith(document, [second]);
    expect(componentRotationTarget(useAppStore.getState())).toBe(second);
    expect(openComponentRotation()).toBe(true);
    const request = useAppStore.getState().focusRequest;
    expect(request?.target).toEqual({ kind: 'componentRotation', componentId: second });
    expect(componentRotationRequest(request, second)).toEqual({ serial: request?.serial, mine: true });
    expect(componentRotationRequest(request, first)).toEqual({ serial: request?.serial, mine: false });
  });

  it('部品の画面・選択が無い・2 つ・部品でない id・表示が無い時は null で、頼みを出さない', () => {
    expect(componentRotationTarget(useAppStore.getState())).toBeNull();
    expect(openComponentRotation()).toBe(false);
    const document = twoParts();
    const ids = document.components.map(item => item.id);
    const cases: readonly { readonly selection: readonly string[]; readonly withView: boolean }[] = [
      { selection: [], withView: true }, { selection: ids, withView: true },
      { selection: ['mate-1'], withView: true }, { selection: ids.slice(0, 1), withView: false },
    ];
    for (const { selection, withView } of cases) {
      resetTestStore();
      openWith(document, selection, withView);
      expect(componentRotationTarget(useAppStore.getState())).toBeNull();
      expect(openComponentRotation()).toBe(false);
      expect(useAppStore.getState().focusRequest).toBeNull();
    }
    expect(componentRotationRequest(null, ids[0] ?? '')).toBeNull();
    useAppStore.getState().requestFocus({ kind: 'commandLine' });
    expect(componentRotationRequest(useAppStore.getState().focusRequest, ids[0] ?? '')).toBeNull();
  });
});

describe('部品を回す欄の畳んだ見出し(R-04)', () => {
  it('頼みがこの部品を指す時は開いた状態で欄と予告を描き、頼みが無い・ほかの部品を指す時は欄を作らない', () => {
    const document = twoParts();
    const [first, second] = document.components;
    if (first === undefined || second === undefined) throw new Error('two components are expected');
    const view = openWith(document, [second.id]);
    const markup = (): string => renderCurrentStore(() => <ComponentRotationForm document={document} view={view} component={second} />);
    const closed = markup();
    expect(closed).toContain(`>${t('propertyPanel.assemblyRotate.title')}</summary>`);
    expect(closed).not.toContain('<form');
    expect(closed).not.toContain('open=""');
    useAppStore.getState().requestFocus({ kind: 'componentRotation', componentId: second.id });
    const opened = markup();
    expect(opened).toContain('<details class="pcad-coupling-group" open="">');
    expect(opened).toContain(`<form class="pcad-coupling-form" aria-label="${t('propertyPanel.assemblyRotate.title')}">`);
    // 形の無い部品なので、初めの欄(Z 軸・部品の中心・90°)の予告は、中心を測れない理由(componentRotation.ts の noCenter)。
    expect(opened).toContain(`<p role="status">${t('propertyPanel.assemblyRotate.issue.noCenter')}</p>`);
    useAppStore.getState().requestFocus({ kind: 'componentRotation', componentId: first.id });
    expect(markup()).not.toContain('<form');
  });
});
