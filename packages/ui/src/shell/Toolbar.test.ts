import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createAssemblyDocument, createDrawingDocument } from '@pointercad/model';
import { attachDrawing } from '../drawing/attachDrawing.js';
import { executeCommand } from '../commands/commandRegistry.js';
import { toolbarCommandId } from '../commands/toolbarCommandCatalog.js';
import { DrawingToolbar } from '../drawing/DrawingToolbar.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toolbar } from './Toolbar.js';
import { t } from '../i18n/t.js';
import { activeDocumentKind } from '../store/documentKind.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { openStandardPartsEntry, standardPartsEntryReadiness } from './menus/standardPartsEntryAction.js';

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('document mode indicator', () => {
  it('names a part accessibly without adding an action or a tab stop', () => {
    const before = useAppStore.getState();
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const html = renderToStaticMarkup(createElement(Toolbar));
    const mode = html.match(/<div class="pcad-toolbar__modes"[^>]*>(.*?)<\/div>/u)?.[0];
    expect(mode).toBeDefined();
    expect(mode).toContain(`aria-label="${t('toolbar.mode.groupLabel')}"`);
    expect(mode).toContain(`aria-label="${t('toolbar.mode.modeling')}"`);
    expect(mode).toContain('role="img"');
    expect(mode).toContain('pcad-toolbar__mode-label');
    expect(mode).not.toMatch(/<button|<a |tabindex|aria-pressed|pcad-tab|role="tab/u);
    expect(useAppStore.getState()).toBe(before);
  });

  // X-05: 組立を開いている時は「アセンブリ／部品」のタブ。選んだ部品が無い間の「部品」は、押せない理由をツールチップに持つ。
  it('shows the assembly and part tabs for an assembly, explains a refused part tab, and changes nothing by rendering', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('Assembly'));
    const before = useAppStore.getState();
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const html = renderToStaticMarkup(createElement(Toolbar));
    const tabs = html.match(/<div class="pcad-toolbar__mode-choices"[^>]*><button.*?<\/div>/u)?.[0];
    expect(html).toContain(`aria-label="${t('toolbar.mode.groupLabel')}"`);
    expect(tabs).toContain(`aria-label="${t('assembly.modeTabs.label')}"`);
    expect(html).not.toMatch(/class="pcad-toolbar__mode" role="img"/u);
    const tab = (mode: 'assembly' | 'part') => tabs?.match(new RegExp(`<button[^>]*data-testid="document-mode-${mode}"[^>]*>`, 'u'))?.[0];
    expect(tabs?.match(/<button /gu)).toHaveLength(2);
    expect(tabs).not.toMatch(/aria-selected|role="tab/u);
    expect(tab('assembly')).toContain('aria-pressed="true"');
    expect(tab('assembly')).toContain(`aria-label="${t('assembly.mode')}"`);
    expect(tab('assembly')).toContain(`title="${t('assembly.modeTabs.assemblyTooltip')}"`);
    expect(tab('part')).toContain('aria-pressed="false"');
    expect(tab('part')).toContain(`aria-label="${t('assembly.modeTabs.part')}"`);
    expect(tab('part')).toContain('aria-disabled="true"');
    expect(tab('part')).toContain(`title="${t('assembly.modeTabs.partTooltip')} ${t('assembly.modeTabs.refusal.noPart')}"`);
    expect(tab('part')).not.toMatch(/ disabled=""|tabindex="-1"/u);
    expect(useAppStore.getState()).toBe(before);
  });
});

describe('規格品の入口(X-01・X-02)', () => {
  const id = toolbarCommandId('catalog', 'standardParts');
  const entries = (html: string) => html.match(/<button[^>]*>[^<]*<\/button>/gu)?.filter(button => button.includes(`data-command-id="${id}"`)) ?? [];
  const deps = { captureThumbnail: () => null, confirmDiscard: () => Promise.resolve(true) };

  it.each(['part', 'assembly'] as const)('%s のモードで文字の釦を 1 つ、モードの札の外に、説明つきで出す', kind => {
    if (kind === 'assembly') useAppStore.getState().openAssembly(createAssemblyDocument('Assembly'));
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const before = useAppStore.getState(), html = renderToStaticMarkup(createElement(Toolbar));
    const found = entries(html);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(`>${t('toolbar.catalog.standardParts')}</button>`);
    expect(found[0]?.match(/title="([^"]*)"/u)?.[1]).toContain(t('toolbar.catalog.standardPartsTooltip'));
    expect(found[0]).not.toMatch(/aria-disabled|disabled=""|tabindex="-1"/u);
    expect(html.match(/<div class="pcad-toolbar__modes"[^>]*>(.*?)<\/div>/u)?.[0]).not.toContain(id);
    expect(useAppStore.getState()).toBe(before);
  });

  it('組立のモードで押すと、その場で規格品の窓を開く(文書は変えない)', () => {
    useAppStore.getState().openAssembly(createAssemblyDocument('Assembly'));
    const before = useAppStore.getState().assembly;
    expect(executeCommand(id)).toMatchObject({ status: 'executed' });
    expect(useAppStore.getState().standardPartPickerOpen).toBe(true);
    expect(useAppStore.getState().assembly).toBe(before);
  });

  it('部品のモードでは新しいアセンブリを作ってから窓を開き、未保存の部品の確かめで取り消すと部品のまま何も開かない', async () => {
    expect(await openStandardPartsEntry(deps)).toBe(true);
    expect(activeDocumentKind(useAppStore.getState())).toBe('assembly');
    expect(useAppStore.getState().assembly?.components).toEqual([]);
    expect(useAppStore.getState().standardPartPickerOpen).toBe(true);
    resetTestStore();
    const part = useAppStore.getState().document;
    useAppStore.getState().applyDocument({ ...part, name: '未保存の部品' });
    expect(await openStandardPartsEntry({ ...deps, confirmDiscard: () => Promise.resolve(false) })).toBe(false);
    expect(useAppStore.getState().assembly).toBeNull();
    expect(useAppStore.getState().document.name).toBe('未保存の部品');
    expect(useAppStore.getState().standardPartPickerOpen).toBe(false);
  });

  it('組立の中の部品を編集している間は、編集を閉じずに理由つきで断る', () => {
    const state = useAppStore.getState();
    const editing = { ...state, partEdit: {} as NonNullable<typeof state.partEdit> };
    expect(standardPartsEntryReadiness(editing)).toEqual({ ready: false, reasonKey: 'command.unavailable.partEditCatalog' });
    expect(standardPartsEntryReadiness(state)).toEqual({ ready: true, reasonKey: null });
  });
});

describe('名前付き保存点の到達口', () => {
  it('部品と組立の基本ボタンを増やさずファイル一覧へ移す', () => {
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const part = renderToStaticMarkup(createElement(Toolbar));
    expect(part).not.toContain(`aria-label="${t('toolbar.history.savePoints')}"`);
    expect(part).toContain(`aria-label="${t('toolbar.fileMenu.groupLabel')}"`);
    expect(part).toContain('aria-haspopup="true"');
    expect(useAppStore.getState().utilityPanel).toBeNull();
    expect(part.split(`aria-label="${t('toolbar.history.groupLabel')}"`)).toHaveLength(2);
    useAppStore.getState().openAssembly(createAssemblyDocument('Assembly'));
    const assembly = renderToStaticMarkup(createElement(Toolbar));
    expect(assembly).not.toContain(`aria-label="${t('toolbar.history.savePoints')}"`);
    expect(assembly).toContain(`aria-label="${t('toolbar.fileMenu.groupLabel')}"`);
  });
});

describe('図面の道具列の名前付き保存点', () => {
  it('図面も基本ボタンを増やさずファイル一覧へ移す', () => {
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    useAppStore.getState().openDrawing(createDrawingDocument('図面', { sourceRef: 'src-1', sourceKind: 'part', fileName: 'a.pcad',
      path: 'a.pcad', contentHash: 'x', importedAt: '2026-01-01T00:00:00.000Z' }));
    const html = renderToStaticMarkup(createElement(DrawingToolbar));
    expect(html).not.toContain(`aria-label="${t('toolbar.history.savePoints')}"`);
    expect(html).toContain(`aria-label="${t('toolbar.fileMenu.groupLabel')}"`);
    expect(useAppStore.getState().utilityPanel).toBeNull();
  });
});

describe('図面のnative拒否とキーボード用可視理由', () => {
  const open = (sourceKind: 'part' | 'assembly' = 'part') => {
    useAppStore.getState().openDrawing(createDrawingDocument('図面', { sourceRef: 'src-1', sourceKind,
      fileName: 'source.pcad', path: 'source.pcad', contentHash: 'x', importedAt: '2026-01-01T00:00:00.000Z' }));
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
  };
  const render = () => renderToStaticMarkup(createElement(DrawingToolbar));
  const command = (html: string, id: string) => html.match(/<button[^>]*>/gu)?.find(button => button.includes(`data-command-id="${id}"`));
  // 効かないボタンは焦点の入る aria-disabled で、理由をボタンの title に持つ(UI の点検の指摘 10。R20 の理由はキーボードでも読める)。
  const explains = (button: string | undefined, text: string) => {
    expect(button).toContain('aria-disabled="true"'); expect(button).not.toContain('disabled=""');
    expect(button).not.toMatch(/tabindex="-1"|aria-hidden/u); expect(button?.match(/title="([^"]*)"/u)?.[1]).toContain(text);
  };
  const available = (button: string | undefined) => { expect(button).not.toContain('aria-disabled'); expect(button).not.toContain('disabled=""'); };
  const noStandingNotes = (html: string) => { expect(html).not.toContain('role="note"'); expect(html).not.toMatch(/<aside\b/u); };
  it('履歴なしを可視説明に結び、実undo/redo拒否で文書を変えない', () => {
    open(); const before = useAppStore.getState().drawing; const html = render();
    noStandingNotes(html);
    for (const [id, key] of [['history.undo', 'toolbar.history.undoUnavailable'], ['history.redo', 'toolbar.history.redoUnavailable']] as const) {
      explains(command(html, id), t(key)); expect(executeCommand(id)).toMatchObject({ status: 'disabled' });
      expect(useAppStore.getState().drawing).toBe(before);
    }
  });
  it('公開apply/undoに応じて履歴説明だけが切り替わる', () => {
    open(); const drawing = useAppStore.getState().drawing; if (drawing === null) throw new Error('No drawing');
    useAppStore.getState().applyDrawing({ ...drawing, name: '変更' });
    available(command(render(), 'history.undo'));
    explains(command(render(), 'history.redo'), t('toolbar.history.redoUnavailable'));
    useAppStore.getState().undoDrawing();
    explains(command(render(), 'history.undo'), t('toolbar.history.undoUnavailable'));
    available(command(render(), 'history.redo'));
  });
  it.each(['part', 'assembly'] as const)('BOMは%s sourceの実ready/refusalに対応する', sourceKind => {
    open(sourceKind); const before = useAppStore.getState().drawing; const html = render();
    const button = command(html, toolbarCommandId('drawing', 'bom'));
    if (sourceKind === 'part') {
      explains(button, t('drawing.toolbar.assemblyOnly')); noStandingNotes(html);
      expect(executeCommand(toolbarCommandId('drawing', 'bom'))).toMatchObject({ status: 'executed' });
      expect(useAppStore.getState().drawingEditor).toBeNull();
      expect(useAppStore.getState().drawingMessage).toBe(t('drawing.toolbar.assemblyOnly'));
    } else { available(button); noStandingNotes(html); }
    expect(useAppStore.getState().drawing).toBe(before);
  });
  it('実attachDrawingの計算中はtablesとprintを拒否し、同じ可視理由へ結ぶ', () => {
    open(); useAppStore.getState().setUtilityPanelOpen('drawingPrint', true);
    // Existing public observer makes drawingBusy synchronously; no store/history injection.
    const bridge: Parameters<typeof attachDrawing>[0] = {
      releasePart: () => Promise.resolve(), recomputeSolids: () => Promise.resolve({ bodies: [], failures: [], cacheHits: 0, cancelled: false }),
      checkShapeAvailability: (partId, keys) => Promise.resolve({ partId, missingKeys: [...keys] }),
      hiddenLineViews: () => Promise.resolve({ views: [], failures: [], cancelled: false }),
      sectionViews: request => Promise.resolve({ viewId: request.view.id, visible: [], hidden: [], cuttingCurves: [], failures: [], cancelled: false, sectionStatus: 'cut' }),
      tessellateSketchFaces: () => Promise.resolve({ mesh: { faces: [] }, failures: [] }),
      offsetSketchCurves: () => Promise.resolve({ results: [], failures: [] }), projectSketchCurves: () => Promise.resolve({ results: [], failures: [] }),
      sectionSketchCurves: () => Promise.resolve({ results: [], failures: [] }),
      measure: () => Promise.resolve({ kind: 'failed', message: 'unused' }), exportShapes: () => Promise.resolve({ kind: 'failed', message: 'unused' }),
      importShape: () => Promise.resolve({ kind: 'failed', message: 'unused' }), inspectPrintability: () => Promise.resolve({ kind: 'failed', message: 'unused' }), dispose: () => undefined,
    };
    const detach = attachDrawing(bridge);
    try {
      expect(useAppStore.getState().drawingBusy).toBe(true); const before = useAppStore.getState().drawing; const html = render();
      noStandingNotes(html); expect(html).toContain(`<p role="status">${t('drawing.status.computing')}</p>`);
      for (const id of ['table', 'bom', 'print'] as const) {
        expect(executeCommand(toolbarCommandId('drawing', id))).toMatchObject({ status: 'disabled' });
        expect(useAppStore.getState().drawing).toBe(before);
      }
      explains(command(html, toolbarCommandId('drawing', 'table')), t('drawing.status.computing'));
      const print = html.match(/<button[^>]*>[^<]*<\/button>/gu)?.find(button => button.includes('>' + t('drawing.print.title') + '</button>'));
      explains(print, t('drawing.status.computing'));
    } finally { detach(); }
  });
});

describe('direct analysis menu', () => {
  it.each(['part', 'assembly'] as const)('shows exactly one named entry in %s without opening a calculation', kind => {
    if (kind === 'assembly') useAppStore.getState().openAssembly(createAssemblyDocument('Assembly'));
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const before = useAppStore.getState(), html = renderToStaticMarkup(createElement(Toolbar));
    expect(html.split(`aria-label="${t('toolbar.analysis.groupLabel')}"`)).toHaveLength(2);
    expect(html).toContain(`title="${t('toolbar.analysis.tooltip')}"`);
    expect(html).toContain(`aria-label="${t('toolbar.look.groupLabel')}"`);
    expect(useAppStore.getState()).toBe(before);
    expect(before.strengthSession).toBeNull();
  });

  it('does not add an analysis entry to the drawing toolbar', () => {
    useAppStore.getState().openDrawing(createDrawingDocument('Drawing', {
      sourceRef: 'part', sourceKind: 'part', fileName: 'part.pcad', path: '', contentHash: '', importedAt: '',
    }));
    vi.spyOn(React, 'useSyncExternalStore').mockImplementation((_subscribe, getSnapshot) => getSnapshot());
    const html = renderToStaticMarkup(createElement(DrawingToolbar));
    expect(html).not.toContain(`aria-label="${t('toolbar.analysis.groupLabel')}"`);
  });
});
