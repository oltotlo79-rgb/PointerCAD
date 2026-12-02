import React, { Children, isValidElement, useState, type JSX, type ReactElement, type ReactNode } from 'react';
import { createDrawingDocument } from '@pointercad/model';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { DrawingLayerPanel } from './DrawingLayerPanel.js';

vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual, useState: vi.fn(actual.useState) };
});

interface ActionProps {
  readonly children?: ReactNode;
  readonly title?: string;
  readonly onClick?: () => void;
}

type FormProps = Readonly<Record<string, unknown>>;
type LayerForm = (props: FormProps) => JSX.Element;

function actionsOf(node: ReactNode): readonly ActionProps[] {
  return Children.toArray(node).flatMap(child => isValidElement<ActionProps>(child)
    ? [...(child.type === 'button' ? [child.props] : []), ...actionsOf(child.props.children)] : []);
}

function layerPanel() {
  const actions: ActionProps[] = [];
  const markup = renderCurrentStore(() => {
    const panel = DrawingLayerPanel({});
    if (!isValidElement<{ readonly children?: ReactNode }>(panel)) throw new Error('レイヤー設定なし');
    // Observe the actual form's callbacks while React renders against the real store.
    const form = Children.toArray(panel.props.children).find((child): child is ReactElement<FormProps, LayerForm> =>
      isValidElement<FormProps>(child) && typeof child.type === 'function');
    if (form === undefined) throw new Error('レイヤーフォームなし');
    const rendered = form.type(form.props);
    actions.push(...actionsOf(rendered));
    return <>{rendered}</>;
  });
  return { markup, click: (title: string) => {
    const action = actions.find(item => item.title === title)?.onClick;
    if (action === undefined) throw new Error(title);
    action();
  } };
}

beforeEach(resetTestStore);
afterEach(async () => {
  const actual = await vi.importActual<typeof React>('react');
  vi.mocked(useState).mockImplementation(actual.useState);
  resetTestStore();
});

it('レイヤー名と削除される件数を示し、取消では変えず確定は1回のUndoで戻す', async () => {
  const actual = await vi.importActual<typeof React>('react');
  let confirming: unknown = null;
  vi.mocked(useState).mockImplementation((initial?: unknown) => {
    const real = actual.useState(initial);
    return initial === null ? [confirming, value => { confirming = value; }] : real;
  });
  const base = createDrawingDocument('図面', { sourceRef: 'source', sourceKind: 'part', fileName: 'part.pcad',
    path: '', contentHash: '', importedAt: '' });
  const notes = ['layer-1', 'layer-1', 'layer-2'].map((layerId, index) => ({
    id: `note-${index}`, kind: 'note' as const, text: `注記${index}`, position: [20, 20] as const, height: 3.5, layerId,
  }));
  const layerName = '$$ {count} 検査';
  const layers = base.layers.map(layer => layer.id === 'layer-1' ? { ...layer, name: layerName } : layer);
  const drawing = { ...base, layers, annotations: notes };
  useAppStore.getState().openDrawing(drawing);
  useAppStore.getState().selectDrawingIds(['layer-1']);
  const before = useAppStore.getState();
  const notice = `「${layerName}」と、その中の図・寸法・注記・表など2件を削除します。`;
  const initial = layerPanel();
  expect(initial.markup).not.toContain(notice);
  initial.click(t('drawing.layer.delete'));
  const proposed = layerPanel();
  expect(proposed.markup).toContain(notice);
  proposed.click(t('drawing.controlHint.cancelLayerDelete'));
  expect(layerPanel().markup).not.toContain(notice);
  expect(useAppStore.getState().drawing).toBe(before.drawing);
  expect(useAppStore.getState().drawingUndoStack).toBe(before.drawingUndoStack);
  expect(useAppStore.getState().savedDrawing).toBe(before.savedDrawing);
  layerPanel().click(t('drawing.layer.delete'));
  layerPanel().click(t('drawing.controlHint.confirmLayerDelete'));
  expect(useAppStore.getState().drawing?.annotations.map(note => note.id)).toEqual(['note-2']);
  expect(useAppStore.getState().drawing?.layers.some(layer => layer.id === 'layer-1')).toBe(false);
  useAppStore.getState().undoDrawing();
  expect(useAppStore.getState().drawing).toBe(before.drawing);
});
