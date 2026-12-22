/**
 * V-04: 部品表の CSV の終わりに「規格番号」と「出どころの確認」の 2 列が出る事。
 * 部品表(BomTable)が書き出しの釦へ渡す行と列のまま、釦の受け口を呼び、保存の口へ渡った CSV の中身を見る。
 * 規格番号の欄は model が保存された寸法行から読んだ規格の番号だけ(空も可)、出どころの欄は確かめの印の一般の呼び方だけである事も見る。
 * Node の検査なので、描いた要素の木から受け口を取る(DrawingLayerPanel.test.tsx の layerPanel と同じ考え)。
 */
import { Children, isValidElement, type ReactNode } from 'react';
import {
  createAssemblyDocument, createCatalogItemSource, createStandardPartSource, DEFAULT_COMPONENT_PLACEMENT,
  PRODUCT_CATALOG_REGISTRY, PRODUCT_DRIVE_CATALOG, resolveAssembly,
  type AssemblyComponent, type ComponentSource,
} from '@pointercad/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { renderCurrentStore } from '../store/testing/renderCurrentStore.testSupport.js';
import { useAppStore } from '../store/useAppStore.js';
import { BomCsvButton } from './BomCsvButton.js';
import { BomTable } from './BomTable.js';

type CsvProps = Parameters<typeof BomCsvButton>[0];
interface ButtonProps { readonly title?: string; readonly onClick?: () => void; readonly children?: ReactNode }

/** 規格の番号の形(JIS・ISO の番号と年。仕様の表し方の付記は持たない)。空の欄も許す。 */
const STANDARD_NUMBER = /^(?:(?:JIS [A-Z] \d+(?:-\d+)*|ISO \d+(?:-\d+)*)(?::\d{4})?)?$/u;

function component(id: string, name: string, source: ComponentSource): AssemblyComponent {
  return { id, name, source, placement: DEFAULT_COMPONENT_PLACEMENT, fixed: false, visible: true, suppressed: false };
}

function csvPropsOf(node: ReactNode): CsvProps[] {
  return Children.toArray(node).flatMap((child) => isValidElement<{ readonly children?: ReactNode }>(child)
    ? [...(child.type === BomCsvButton && isValidElement<CsvProps>(child) ? [child.props] : []), ...csvPropsOf(child.props.children)]
    : []);
}

function buttonsOf(node: ReactNode): ButtonProps[] {
  return Children.toArray(node).flatMap((child) => isValidElement<ButtonProps>(child)
    ? [...(child.type === 'button' ? [child.props] : []), ...buttonsOf(child.props.children)] : []);
}

/** 部品表を今の店で描き、書き出しの釦へ渡った props と、その釦を押す受け口を返す。 */
function bomCsvExport(): { readonly props: CsvProps; readonly click: () => void } {
  const found: CsvProps[] = [];
  const clicks: (() => void)[] = [];
  renderCurrentStore(() => {
    found.push(...csvPropsOf(BomTable()));
    for (const props of found) {
      clicks.push(...buttonsOf(BomCsvButton(props)).flatMap((button) =>
        button.title === t('assembly.bom.csv.exportGuide') && button.onClick !== undefined ? [button.onClick] : []));
    }
    return null;
  });
  expect(found).toHaveLength(1);
  expect(clicks).toHaveLength(1);
  return { props: found[0], click: clicks[0] };
}

beforeEach(resetTestStore);
afterEach(() => { vi.restoreAllMocks(); resetTestStore(); });

describe('部品表の CSV の規格番号と出どころの確認の列(V-04)', () => {
  // 製品の表に在る歯付きベルトの呼びの全部。長さの呼びとピッチ周長は、台形歯形は timingBeltLengthCallouts.ts の行、
  // 円弧歯形（H3M・H5M・H8M）は 歯数 × ピッチ（3・5・8 mm）。
  const BELTS = [
    { key: 'XL', pulleyTeeth: '20', teeth: '100', width: '7.9', text: '歯付きベルト 200XL（ピッチ周長 508 mm・100 歯・呼び幅 031・幅 7.9 mm）' },
    { key: 'L', pulleyTeeth: '20', teeth: '98', width: '12.7', text: '歯付きベルト 367L（ピッチ周長 933.45 mm・98 歯・呼び幅 050・幅 12.7 mm）' },
    { key: 'H', pulleyTeeth: '20', teeth: '90', width: '25.4', text: '歯付きベルト 450H（ピッチ周長 1143 mm・90 歯・呼び幅 100・幅 25.4 mm）' },
    { key: 'H3M', pulleyTeeth: '14', teeth: '40', width: '6', text: '歯付きベルト 120 H3M 6（ピッチ周長 120 mm・40 歯・設計幅 6 mm）' },
    { key: 'H5M', pulleyTeeth: '14', teeth: '60', width: '9', text: '歯付きベルト 300 H5M 9（ピッチ周長 300 mm・60 歯・設計幅 9 mm）' },
    { key: 'H8M', pulleyTeeth: '22', teeth: '60', width: '20', text: '歯付きベルト 480 H8M 20（ピッチ周長 480 mm・60 歯・設計幅 20 mm）' },
  ];

  it('文を確かめる歯付きベルトの呼びは、製品の表に在る歯付きベルトの呼びの全部', () => {
    expect(PRODUCT_DRIVE_CATALOG.profiles.filter(({ kind }) => kind === 'timingBelt').map(({ row }) => row.key))
      .toEqual(BELTS.map(({ key }) => key));
  });

  it.each(BELTS)('歯付きベルト $key の規格番号と、名前と分けて得た呼び・歯数・幅を既存の列に書く', async ({ key, pulleyTeeth, teeth, width, text }) => {
    const profile = PRODUCT_DRIVE_CATALOG.profiles.find(({ row }) => row.key === key);
    if (profile === undefined) throw new Error(`${key} が登録されていません`);
    await PRODUCT_CATALOG_REGISTRY.ensure([profile.family.id]);
    const source = createCatalogItemSource(profile.family, profile.row,
      { pulleyTeeth0: pulleyTeeth, pulleyTeeth1: pulleyTeeth, teeth, width });
    const document = { ...createAssemblyDocument('組立'), components: [component('belt', '交換用ベルト', source)] };
    const save = vi.fn<(name: string, kind: string, bytes: Uint8Array) => Promise<boolean>>(() => Promise.resolve(true));
    useAppStore.setState({ assembly: document, fileGateway: { ...useAppStore.getState().fileGateway, saveFileAs: save },
      assemblyView: { sourceDocument: document, resolved: resolveAssembly(document), bodies: new Map(),
        appearances: new Map(), diagnosis: null, mateTargetErrors: new Map() } });
    const { props, click } = bomCsvExport();
    expect(props.rows[0]?.cells.name).toBe(`交換用ベルト / ${text}`);
    click();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const [header, exported] = new TextDecoder().decode(save.mock.calls[0][2]).split('\r\n').map((line) => line.split(','));
    expect(header).toHaveLength(props.columns.length + 2);
    expect(exported[1]).toBe(props.rows[0]?.cells.name);
    expect(exported.slice(-2)).toEqual([profile.row.standardLabel,
      t('assembly.bom.source.standard') + ' / ' + t('assembly.drive.referenceWidthCombination')]);
  });
  it('見出しの終わりに2列が出て、行ごとに保存された寸法行の規格番号と確かめの印を書き、規格でない部品は空にする', async () => {
    const save = vi.fn<(name: string, kind: string, bytes: Uint8Array) => Promise<boolean>>(() => Promise.resolve(true));
    const document = { ...createAssemblyDocument('組立'), components: [
      component('bolt', 'ボルト', createStandardPartSource('hexBolt', 'M8', { dimensionSeries: 'main' })),
      component('bearing', '軸受', createStandardPartSource('deepGrooveBallBearing', '6203')),
      component('second', '第二選択', createStandardPartSource('hexBolt', 'M14', { dimensionSeries: 'main' })),
      component('plain', 'ブラケット', { kind: 'part', partRef: 'part-a' }),
    ] };
    useAppStore.setState({ assembly: document, fileGateway: { ...useAppStore.getState().fileGateway, saveFileAs: save } });

    const { props, click } = bomCsvExport();
    expect(props.columns).toEqual(['number', 'name', 'quantity', 'material', 'mass']);
    click();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const [name, kind, bytes] = save.mock.calls[0];
    expect([name, kind]).toEqual(['assembly-bom.csv', 'csv']);

    const lines = new TextDecoder().decode(bytes).split('\r\n');
    expect(lines.at(-1)).toBe('');
    const [header, ...rows] = lines.slice(0, -1).map((line) => line.split(','));
    expect(header).toHaveLength(props.columns.length + 2);
    expect(header.slice(-2)).toEqual([t('assembly.bom.column.standardNumber'), t('assembly.bom.column.sourceCheck')]);
    expect(rows.map((cells) => cells.length)).toEqual([header.length, header.length, header.length, header.length]);
    expect(rows.map((cells) => [cells[0], ...cells.slice(-2)])).toEqual([
      ['1', 'JIS B 1180:2014', t('assembly.bom.source.table')],
      ['2', 'JIS B 1521:2012', t('assembly.bom.source.manufacturer')],
      ['3', 'JIS B 1180:2014', t('assembly.bom.source.unverified')],
      ['4', '', ''],
    ]);
  });

  it('規格番号の欄は規格の番号の形だけで、出どころの欄は確かめの印の6つの文のどれかか空だけ(名前や URL を持たない)', async () => {
    const save = vi.fn<(name: string, kind: string, bytes: Uint8Array) => Promise<boolean>>(() => Promise.resolve(true));
    const bolt = createStandardPartSource('hexBolt', 'M8', { dimensionSeries: 'main' });
    const document = { ...createAssemblyDocument('組立'), components: [
      component('bolt', 'ボルト', bolt),
      component('bearing', '軸受', createStandardPartSource('deepGrooveBallBearing', '6203')),
      component('bad', '古い行', { ...bolt, catalogRevision: 'unknown' }),
    ] };
    useAppStore.setState({ assembly: document, fileGateway: { ...useAppStore.getState().fileGateway, saveFileAs: save } });

    bomCsvExport().click();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const rows = new TextDecoder().decode(save.mock.calls[0][2]).split('\r\n').slice(1, -1).map((line) => line.split(','));
    const labels = ['assembly.bom.source.table', 'assembly.bom.source.standard', 'assembly.bom.source.manufacturer',
      'assembly.bom.source.draft', 'assembly.bom.source.tool', 'assembly.bom.source.unverified'] as const;
    const allowed = new Set(['', ...labels.map((key) => t(key))]);
    expect(allowed.size).toBe(labels.length + 1);
    expect(rows).toHaveLength(3);
    for (const cells of rows) {
      expect(cells.at(-2)).toMatch(STANDARD_NUMBER);
      expect(allowed.has(cells.at(-1) ?? '')).toBe(true);
      expect(cells.slice(-2).join(',')).not.toMatch(/[a-z][a-z0-9+.-]*:\/\//iu);
    }
    expect(rows.map((cells) => cells.slice(-2))).toEqual([
      ['JIS B 1180:2014', t('assembly.bom.source.table')],
      ['JIS B 1521:2012', t('assembly.bom.source.manufacturer')],
      ['', t('assembly.bom.source.unverified')],
    ]);
  });
});
