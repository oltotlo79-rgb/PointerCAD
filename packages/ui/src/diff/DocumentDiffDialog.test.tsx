/** 比べの窓の結果の欄。読む時に外した参照の数の 1 行が、比べるたびに今の返事のとおりに替わる事を、本物の釦の処理と描き直しで見る。 */
import { isValidElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DocumentDefinitionComparison } from '@pointercad/model';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as ImportedReactTypes from 'react';

import { t } from '../i18n/t.js';
import { runDefinitionDiff } from './definitionDiffClient.js';
import { DocumentDiffDialog, type DocumentDiffInitial } from './DocumentDiffDialog.js';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ImportedReactTypes>();
  return { ...actual, useState: vi.fn(actual.useState) };
});
vi.mock('./definitionDiffClient.js', () => ({ runDefinitionDiff: vi.fn() }));
// 部品どうしの時だけ出る 3D の比べは、ここでは描かない。
vi.mock('./MaterialDiffPanel.js', () => ({ MaterialDiffPanel: () => null }));

interface ProbeProps {
  readonly children?: React.ReactNode;
  readonly title?: string;
  readonly role?: string;
  readonly disabled?: boolean;
  readonly 'aria-label'?: string;
  readonly onClick?: () => void;
}
type Elements = readonly React.ReactElement<ProbeProps>[];

const RESULT: DocumentDefinitionComparison = { relationship: 'versions', changes: [], unchanged: 3, geometryCompared: false };
const file = (name: string) => ({ fileName: `${name}.pcada`, documentName: name, bytes: Uint8Array.of(1), documentKind: 'assembly' as const });
const INITIAL: DocumentDiffInitial = { before: file('前'), after: file('後'), relationship: 'versions' };
const UNCOMPARED = 'つながらなくなっていたアセンブリの中の参照(変更前 1 件・変更後 0 件)は、読む時に外したので比べていません。この一覧には出ません。';

const values: unknown[] = [];
let slot = 0;

/** 覚えた状態で窓を 1 回描き、出た要素を並べる。 */
function render(): Elements {
  const found: React.ReactElement<ProbeProps>[] = [];
  const walk = (node: React.ReactNode): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isValidElement<ProbeProps>(node)) return;
    found.push(node);
    walk(node.props.children);
  };
  function Probe(): null {
    walk(DocumentDiffDialog({ onClose: () => undefined, initial: INITIAL }));
    return null;
  }
  slot = 0;
  renderToStaticMarkup(<Probe />);
  return found;
}

function compareButton(elements: Elements): ProbeProps {
  const button = elements.find(({ type, props }) => type === 'button' && props.title === t('documentDiff.compare'));
  if (button === undefined) throw new Error('compare');
  return button.props;
}

/** 「変更を比較する」を押し、終わった後の描き直しを返す。 */
async function compareAgain(elements: Elements): Promise<Elements> {
  compareButton(elements).onClick?.();
  expect(compareButton(render()).disabled).toBe(true);
  return vi.waitFor(() => {
    const next = render();
    expect(compareButton(next).disabled).toBe(false);
    return next;
  });
}

const hasResults = (elements: Elements): boolean => elements.some(({ props }) => props['aria-label'] === t('documentDiff.results'));
const uncomparedRows = (elements: Elements): Elements => elements.filter(({ type, props }) => type === 'p' && props.children === UNCOMPARED);

beforeEach(async () => {
  const actual = await vi.importActual<typeof ImportedReactTypes>('react');
  values.length = 0;
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, React.Dispatch<React.SetStateAction<unknown>>] => {
    const index = slot;
    slot += 1;
    const [own] = actual.useState(initial);
    if (index >= values.length) values[index] = own;
    return [values[index], (next) => { values[index] = next; }];
  });
});
afterEach(async () => {
  const actual = await vi.importActual<typeof ImportedReactTypes>('react');
  vi.mocked(useState).mockImplementation(actual.useState);
  vi.mocked(runDefinitionDiff).mockReset();
});

it('外した参照の数が付いた返事では結果の欄に 1 行出し、数の無い返事で比べ直すとその 1 行が消える', async () => {
  vi.mocked(runDefinitionDiff)
    .mockResolvedValueOnce({ ok: true, reply: { kind: 'compared', result: RESULT, uncomparedLinks: { before: 1, after: 0 } } })
    .mockResolvedValueOnce({ ok: true, reply: { kind: 'compared', result: RESULT } });
  const opened = render();
  expect(hasResults(opened)).toBe(false);

  const first = await compareAgain(opened);
  expect(hasResults(first)).toBe(true);
  expect(uncomparedRows(first).map(({ props }) => props.role)).toEqual(['status']);

  const second = await compareAgain(first);
  expect(runDefinitionDiff).toHaveBeenCalledTimes(2);
  expect(hasResults(second)).toBe(true);
  expect(uncomparedRows(second)).toEqual([]);
});
