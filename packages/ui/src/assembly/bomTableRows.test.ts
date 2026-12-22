import { describe, expect, it, vi } from 'vitest';

import type { BomRow } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import * as messages from '../i18n/t.js';
import { bomSelectionIds, bomTableRows, formatBomMass } from './bomTableRows.js';

type StandardConfirmation = NonNullable<BomRow['standardDetails']>['confirmation'];

function row(extra: Partial<BomRow> = {}): BomRow {
  return {
    rowKey: 'bom:root:part-a:steel',
    number: 1,
    name: 'ブラケット',
    configurationName: null,
    quantity: 2,
    materialId: 'steel',
    materialName: 'steel',
    massEach: 62.8,
    massTotal: 125.6,
    componentIds: ['component-1', 'component-2'],
    occurrencePath: ['component-1'],
    occurrencePaths: [['component-1'], ['component-2']],
    ...extra,
  };
}

describe('formatBomMass', () => {
  it('gを有効6桁で表示する', () => {
    expect(formatBomMass(62.8)).toBe('62.8 g');
  });

  it('1000 g以上をkgへ切り替える', () => {
    expect(formatBomMass(1000)).toBe('1 kg');
    expect(formatBomMass(1256)).toBe('1.256 kg');
  });

  it('負の大きな値も絶対値1000gを境にkgへ切り替える', () => {
    expect(formatBomMass(-1500)).toBe('-1.5 kg');
  });

  it('有効6桁に丸めたgの値で単位を切り替える', () => {
    expect(formatBomMass(999.9994)).toBe('999.999 g');
    expect(formatBomMass(999.9996)).toBe('1 kg');
    expect(formatBomMass(-999.9996)).toBe('-1 kg');
  });

  it('nullと有限でない値は空欄にする', () => {
    expect(formatBomMass(null)).toBe('');
    expect(formatBomMass(Number.NaN)).toBe('');
  });

  it('負のゼロと許容差以内の端数を0 gと表示する', () => {
    expect(formatBomMass(-0)).toBe('0 g');
    expect(formatBomMass(1e-7)).toBe('0 g');
  });
});

describe('bomSelectionIds', () => {
  it('ルートの全出現を選択IDにする', () => {
    expect(bomSelectionIds(row())).toEqual(['component-1', 'component-2']);
  });

  it('入れ子では画面に存在する最上位インスタンスを重複なく返す', () => {
    expect(bomSelectionIds(row({
      occurrencePaths: [['sub-1', 'part-1'], ['sub-1', 'part-2'], ['sub-2', 'part-1']],
    }))).toEqual(['sub-1', 'sub-2']);
  });
});

describe('bomTableRows', () => {
  it('設定した名前を保ち、訳文を差し替えても伝動部品の規格番号と呼び・歯数・幅を表に出す', () => {
    const generatedName = '歯付きベルト XL 歯数100 幅7.9';
    const standardDetails = { number: 'JIS B 1856:2018 / ISO 5296:2012', confirmation: 'final-standard',
      mechanical: { kind: 'timingBelt', designation: 'XL', teeth: 100, widthMm: 7.9, generatedName } } as const;
    expect(bomTableRows([row({ name: generatedName, standardDetails })], [])[0]?.cells.name).toBe(generatedName);
    const normal = messages.t;
    const translated = vi.spyOn(messages, 't').mockImplementation((key) => key === 'assembly.bom.drive.timingBelt'
      ? '{designation} timing belt, {teeth} teeth, {width} mm' : normal(key));
    try {
      const [result] = bomTableRows([row({ name: '交換用ベルト', standardDetails })], []);
      expect(result.cells.name).toBe('交換用ベルト / XL timing belt, 100 teeth, 7.9 mm');
      expect(result.standardCells).toEqual([standardDetails.number, normal('assembly.bom.source.standard')]);
    } finally {
      translated.mockRestore();
    }
  });
  it('既登録歯車とこう配キーの部品名を変えても、名称欄と規格番号欄の情報を保つ', () => {
    const [gear, key] = bomTableRows([
      row({ name: '予備歯車', standardDetails: { number: 'JIS B 1701-1 / JIS B 1701-2', confirmation: 'unverified',
        mechanical: { kind: 'catalogGear', form: 'spur', designation: 'm2 (I)', teeth: 24, widthMm: 12,
          pressureAngle: 20, helixAngle: null, generatedName: '平歯車 JIS m2 (I) 歯数24 圧力角20° 歯幅12' } } }),
      row({ name: '予備キー', standardDetails: { number: 'JIS B 1301:1996／追補1:2009', confirmation: 'final-standard',
        mechanical: { kind: 'catalogTaperKey', designation: '2×2', lengthMm: 6, generatedName: 'こう配キー 頭なし 2×2×6' } } }),
    ], []);
    expect(gear.cells.name).toBe('予備歯車 / 平歯車 JIS m2 (I) 歯数24 圧力角20° 歯幅12');
    expect(gear.standardCells).toEqual(['JIS B 1701-1 / JIS B 1701-2', t('assembly.bom.source.unverified')]);
    expect(key.cells.name).toBe('予備キー / こう配キー 頭なし 2×2×6');
    expect(key.standardCells).toEqual(['JIS B 1301:1996／追補1:2009', t('assembly.bom.source.standard')]);
  });

  it('modelの安定したrowKeyを表のkeyに使う', () => {
    expect(bomTableRows([row()], [])[0]?.key).toBe('bom:root:part-a:steel');
  });

  it('番号・名前・数量・材質・合計質量を各セルへ変換する', () => {
    expect(bomTableRows([row()], [])[0]?.cells).toEqual({
      number: '1', name: 'ブラケット', quantity: '2', material: 'steel', mass: '125.6 g', configuration: '',
    });
  });

  it('質量セルの説明に丸める前のgの値を渡す', () => {
    const tableRow = bomTableRows([row({ massTotal: 999.9996 })], [])[0];
    expect(tableRow?.cells.mass).toBe('1 kg');
    expect(tableRow?.massTitle).toBe('999.9996 g');
  });

  it('現在の構成名を構成列へ表示する', () => {
    expect(bomTableRows([row({ configurationName: '小' })], [])[0]?.cells.configuration).toBe('小');
  });

  it('材料の表示名をUIの翻訳関数から受け取る', () => {
    const tableRow = bomTableRows([row()], [], (id) => id === 'steel' ? t('material.steel') : id)[0];
    expect(tableRow?.cells.material).toBe('鋼');
  });

  it('族の行の材質の表示を持つ行(材質の無い部品で、行が密度の材質を持たない)は、その表示を材質へ出し、持たない行は翻訳関数のまま', () => {
    const label = (id: string): string => (id === 'steel' ? '鋼' : id);
    const [catalog, plain] = bomTableRows([row({ catalogMaterialLabel: '樹脂(LDPE)' }), row({ rowKey: 'bom:root:part-b:steel' })], [], label);
    expect([catalog?.cells.material, plain?.cells.material]).toEqual(['樹脂(LDPE)', '鋼']);
  });

  it('質量nullを文字列nullやNaNにせず空欄にする', () => {
    const tableRow = bomTableRows([row({ massEach: null, massTotal: null })], [])[0];
    expect(tableRow?.cells.mass).toBe('');
    expect(tableRow?.massTitle).toBeUndefined();
  });

  it('対応部品のどれかが選択中なら行を選択状態にする', () => {
    expect(bomTableRows([row()], ['component-2'])[0]?.active).toBe(true);
    expect(bomTableRows([row()], ['component-9'])[0]?.active).toBe(false);
  });

  it('規格の行は規格番号と確かめの印の文を2つの欄に持ち、規格でない行は持たない(V-04)', () => {
    // 確かめの印の6通りそれぞれが、自分の文の鍵へ写る事(鍵の取り違えを止める。印が増えたら型で止まる)。
    const labels = {
      table: 'assembly.bom.source.table',
      'final-standard': 'assembly.bom.source.standard',
      'manufacturer-catalog': 'assembly.bom.source.manufacturer',
      draft: 'assembly.bom.source.draft',
      'tool-screen': 'assembly.bom.source.tool',
      unverified: 'assembly.bom.source.unverified',
    } as const satisfies Record<StandardConfirmation, MessageKey>;
    const kinds: readonly StandardConfirmation[] = ['table', 'final-standard', 'manufacturer-catalog', 'draft', 'tool-screen', 'unverified'];
    expect(kinds).toHaveLength(Object.keys(labels).length);
    const rows = kinds.map((confirmation, index) => row({
      rowKey: `bom:root:standard-${String(index)}:steel`, standardDetails: { number: 'JIS B 1180:2014', confirmation },
    }));
    expect(bomTableRows(rows, []).map((tableRow) => tableRow.standardCells))
      .toEqual(kinds.map((kind) => ['JIS B 1180:2014', t(labels[kind])]));
    expect(bomTableRows([row({ standardDetails: { number: '', confirmation: 'unverified' } })], [])[0]?.standardCells)
      .toEqual(['', t('assembly.bom.source.unverified')]);
    expect(bomTableRows([row()], [])[0]?.standardCells).toBeUndefined();
  });

  it('入力行と選択を変更せず同じ結果を返す', () => {
    const source = [row()];
    const selection = ['component-1'];
    expect(bomTableRows(source, selection)).toEqual(bomTableRows(source, selection));
    expect(source[0]?.componentIds).toEqual(['component-1', 'component-2']);
    expect(selection).toEqual(['component-1']);
  });
});
