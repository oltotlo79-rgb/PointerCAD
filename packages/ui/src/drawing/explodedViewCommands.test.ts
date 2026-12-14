/**
 * S-04 の完了条件（docs/次の版の作業一覧.md の S-04 の行）の「分解のステップを選んで図を置ける」を、図を置く操作で見る
 * （viewCommands.ts の sourceExplodedSteps と commitDrawingView）。組立の図面では分解の段だけを選べ、選んだ段を持つ図を
 * 1 回の取り消しの単位で置き、図面は新しい版を名乗る。段を渡さない編集では段を保ち、空を選ぶと外れて元の版に戻る。
 * 分解でない段・組立に無い段・部品の図面の段は断る。期待は、入れた組立の段と、図面の元の版・版の定数から決まる。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { expressionValueFromNumber } from '@pointercad/expression';
import { createAssemblyDocument, createDrawingDocument, DRAWING_FEATURE_SCHEMA, type AssemblyDocument,
  type DrawingSource } from '@pointercad/model';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { commitDrawingView, sourceExplodedSteps } from './viewCommands.js';

beforeEach(resetTestStore);

function setup(sourceKind: DrawingSource['sourceKind'] = 'assembly') {
  const assembly: AssemblyDocument = { ...createAssemblyDocument('組立'), presentation: [
    { id: 'step-1', name: '分解1', start: 0, end: 0.5, body: { kind: 'explode', componentIds: ['component-1'],
      direction: { kind: 'world', axis: 'x' }, distance: expressionValueFromNumber(30) } },
    { id: 'step-2', name: '駆動1', start: 0.5, end: 1, body: { kind: 'joint', jointId: 'joint-1',
      from: expressionValueFromNumber(0), to: expressionValueFromNumber(90) } },
  ] };
  const source: DrawingSource = { sourceRef: 'source-1', sourceKind, fileName: sourceKind === 'assembly' ? 'unit.pcada' : 'part.pcad',
    path: '', contentHash: '', importedAt: '' };
  const document = createDrawingDocument('組立図', source);
  const sourceDocument = sourceKind === 'assembly' ? assembly : useAppStore.getState().document;
  useAppStore.getState().openDrawing(document, { sources: { sources: [{ metadata: source, document: sourceDocument }] } });
  return document;
}

const draft = (explodedStepId?: string) => ({ cameraId: 'namedView-front', name: '分解図', position: [100, 150] as const,
  scale: null, showHidden: false, showCenterLines: true, explodedStepId });

function placedViewId(): string {
  const id = useAppStore.getState().drawing?.views[0].id;
  if (id === undefined) throw new Error('図が置かれていません');
  return id;
}

describe('S-04 分解のステップを選んで図を置く', () => {
  it('組立の図面で選べるのは分解の段だけ（関節を動かす段は出さない）', () => {
    setup();
    expect(sourceExplodedSteps().map((step) => step.id)).toEqual(['step-1']);
  });

  it('部品の図面には選べる分解の段が無い', () => {
    setup('part');
    expect(sourceExplodedSteps()).toEqual([]);
  });

  it('分解の段を選んで図を置くと、その段を持つ図を 1 回の取り消しの単位で置き、図面は新しい版を名乗る', () => {
    const document = setup();
    expect(document.schemaVersion).not.toBe(DRAWING_FEATURE_SCHEMA);
    expect(commitDrawingView(draft('step-1'))).toBe(true);
    const placed = useAppStore.getState().drawing;
    expect(placed?.views).toMatchObject([{ name: '分解図', explodedStepId: 'step-1' }]);
    expect(placed?.schemaVersion).toBe(DRAWING_FEATURE_SCHEMA);
    expect(placed?.priorDrawingSchemaVersion).toBe(document.schemaVersion);
    useAppStore.getState().undoDrawing();
    expect(useAppStore.getState().drawing).toBe(document);
  });

  it('置いた図の段は、段を渡さない編集では保ち、空を選ぶと外れて図面は元の版へ戻る', () => {
    const document = setup();
    commitDrawingView(draft('step-1'));
    const id = placedViewId();
    expect(commitDrawingView({ ...draft(), position: [120, 140] }, id)).toBe(true);
    expect(useAppStore.getState().drawing?.views[0]).toMatchObject({ position: [120, 140], explodedStepId: 'step-1' });
    expect(commitDrawingView(draft(''), id)).toBe(true);
    const cleared = useAppStore.getState().drawing;
    expect(cleared?.views[0].explodedStepId).toBeUndefined();
    expect(cleared?.schemaVersion).toBe(document.schemaVersion);
    expect(cleared?.priorDrawingSchemaVersion).toBeUndefined();
  });

  it.each([
    ['step-2', 'assembly', '関節を動かす段'],
    ['step-9', 'assembly', '組立に無い段'],
    ['step-1', 'part', '部品の図面'],
  ] as const)('%s（%s の図面・%s）を選ぶと断り、図面と取り消しの履歴を変えずに理由を出す', (...[stepId, sourceKind, reason]) => {
    const document = setup(sourceKind);
    expect(commitDrawingView(draft(stepId)), reason).toBe(false);
    expect(useAppStore.getState().drawing).toBe(document);
    expect(useAppStore.getState().canUndo).toBe(false);
    expect(useAppStore.getState().drawingMessage).toBe(t('drawing.view.explosion.missing'));
  });
});
