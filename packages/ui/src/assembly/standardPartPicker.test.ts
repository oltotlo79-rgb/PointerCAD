import { t } from '../i18n/t.js';
import { describe, expect, it } from 'vitest';
import {
  ALL_STEEL_PRODUCTS, buildStandardPartFromSource, CATALOG_ITEM_REJECTION_CODES, STEEL_MATERIAL_GRADES, STEEL_PRODUCTS,
  STEEL_R2_MATERIAL_GRADES, steelProductOptions, type StandardPartSource,
} from '@pointercad/model';
import { buildStandardPartFromSourceWithReason } from '@pointercad/model/testing/ui-fixtures';
import catalogMessages from '../i18n/ja/catalog.json';
import { failureMessage } from '../i18n/failureMessage.js';

import {
  commitStandardPartChoice, DEFAULT_STANDARD_PART_PICKER, defaultStandardPartChoice,
  findStandardPartChoice, STANDARD_PART_CATEGORIES, standardPartChoices,
  standardPartUsesDimensionSeries, standardPartUsesThreadSeries, steelPartChoices, structuralPartChoices,
  steelPartDimensionGroups, steelPartChoiceAtDimension, steelShapeLabelKey, STEEL_SECTION_ENTRIES, STRUCTURAL_MATERIAL_CHOICES,
} from './standardPartPicker.js';

describe('standard-part picker choices', () => {
  it('offers every SGP nominal size in black and white conditions with separate saved keys', () => {
    const choices = steelPartChoices('SGP', 'steelPipe');
    expect(choices).toHaveLength(48);
    expect(new Set(choices.map((choice) => choice.key)).size).toBe(48);
    const black = choices.filter((choice) => choice.steelProduct?.condition === 'blackPipe-plainEnds');
    const white = choices.filter((choice) => choice.steelProduct?.condition === 'whitePipe-zincCoated');
    expect(black).toHaveLength(24);
    expect(white).toHaveLength(24);
    expect(black.map((choice) => choice.size).sort()).toEqual(white.map((choice) => choice.size).sort());
    for (const choice of white) {
      const result = commitStandardPartChoice('structuralSection', choice.key, '100');
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('White SGP selection failed');
      expect(result.value.source.options).toMatchObject({ steelProduct: choice.key.slice(6),
        materialGrade: 'SGP', condition: 'whitePipe-zincCoated', length: '100' });
      expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
    }
  });
  it('keeps all eight approved categories in a stable order', () => {
    expect(STANDARD_PART_CATEGORIES).toEqual([
      'hexBolt', 'hexNut', 'plainWasher', 'springWasher', 'socketHeadCapScrew',
      'panHeadScrew', 'deepGrooveBallBearing', 'structuralSection',
    ]);
  });

  it('defaults to an Annex-JA M8 coarse bolt at length 30', () => {
    expect(DEFAULT_STANDARD_PART_PICKER).toMatchObject({
      category: 'hexBolt', lengthSource: '30', dimensionSeries: 'annexJA', threadSeries: 'coarse',
    });
    expect(findStandardPartChoice(
      'hexBolt', DEFAULT_STANDARD_PART_PICKER.choiceKey, 'annexJA',
    )?.size).toBe('M8');
  });

  it.each(STANDARD_PART_CATEGORIES)('%s has nonempty unique choices', (category) => {
    const choices = standardPartChoices(category);
    expect(choices.length).toBeGreaterThan(0);
    expect(new Set(choices.map((choice) => choice.key)).size).toBe(choices.length);
    expect(choices).toContain(defaultStandardPartChoice(category));
  });

  it('filters bolt and nut rows by the selected dimension series', () => {
    expect(standardPartUsesDimensionSeries('hexBolt')).toBe(true);
    expect(standardPartUsesDimensionSeries('hexNut')).toBe(true);
    expect(standardPartChoices('hexBolt', 'annexJA')).toHaveLength(9);
    expect(standardPartChoices('hexBolt', 'main')).toHaveLength(11);
    expect(standardPartChoices('hexNut', 'annexJA')).toHaveLength(6);
    expect(standardPartChoices('hexNut', 'main')).toHaveLength(11);
    expect(standardPartChoices('hexBolt', 'annexJA')
      .every((choice) => choice.dimensionSeries === 'annexJA')).toBe(true);
  });

  it('shows pitch selection only for threaded parts', () => {
    expect(STANDARD_PART_CATEGORIES.filter(standardPartUsesThreadSeries)).toEqual([
      'hexBolt', 'hexNut', 'socketHeadCapScrew', 'panHeadScrew',
    ]);
  });

  it('combines the approved 40 angle, 16 channel, and 7 H-beam rows', () => {
    const choices = standardPartChoices('structuralSection');
    expect(new Set(choices.map((choice) => choice.catalog)))
      .toEqual(new Set(['equalAngle', 'channel', 'hBeam']));
    expect(choices).toHaveLength(109);
    expect(choices.every((choice) => choice.requiresLength)).toBe(true);
  });

  it('offers the five approved JIS B 1111 pan-head screw sizes', () => {
    expect(standardPartChoices('panHeadScrew').map((choice) => choice.size))
      .toEqual(['M3', 'M4', 'M5', 'M6', 'M8']);
  });

  it('excludes the incomplete M18 socket-head row', () => {
    expect(standardPartChoices('socketHeadCapScrew').some((choice) => choice.size === 'M18'))
      .toBe(false);
  });

  it('preserves an unverified source note for display', () => {
    const m8 = standardPartChoices('plainWasher').find((choice) => choice.size === 'M8');
    expect(m8?.verified).toBe(false);
    expect(m8?.note).toContain('\u8981\u78ba\u8a8d');
  });

  it('persists all semantic defaults for Enter placement', () => {
    const result = commitStandardPartChoice(
      DEFAULT_STANDARD_PART_PICKER.category,
      DEFAULT_STANDARD_PART_PICKER.choiceKey,
      DEFAULT_STANDARD_PART_PICKER.lengthSource,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.name).toBe('\u516d\u89d2\u30dc\u30eb\u30c8 M8\u00d730');
      expect(result.value.source).toMatchObject({
        kind: 'standardPart', catalog: 'hexBolt', size: 'M8',
        options: { length: '30', dimensionSeries: 'annexJA', threadSeries: 'coarse' },
      });
      expect(result.value.source.catalogRevision).not.toBe('');
      expect(result.value.source.generatorRevision).not.toBe('');
    }
  });

  it.each(['hexBolt', 'socketHeadCapScrew', 'panHeadScrew'] as const)('%s uses and validates the entered length', (category) => {
    const choice = defaultStandardPartChoice(category);
    expect(choice.requiresLength).toBe(true);
    const result = commitStandardPartChoice(category, choice.key, '2*23');
    if (!result.ok) throw new Error('Expected valid fastener length');
    expect(result.value.source.options.length).toBe('2*23');
    expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
    for (const invalid of ['0', '1/']) {
      expect(commitStandardPartChoice(category, choice.key, invalid)).toEqual({ ok: false, reason: 'invalidLength' });
    }
  });

  it('persists main-standard and fine-thread selections', () => {
    const choice = standardPartChoices('hexBolt', 'main').find((item) => item.size === 'M8');
    expect(choice).toBeDefined();
    const result = commitStandardPartChoice('hexBolt', choice?.key ?? '', '30', 'main', 'fine');
    expect(result.ok && result.value.source.options).toEqual({
      length: '30', dimensionSeries: 'main', threadSeries: 'fine',
    });
  });

  it('stores a structural length expression verbatim and rejects invalid lengths', () => {
    const choice = defaultStandardPartChoice('structuralSection');
    const result = commitStandardPartChoice('structuralSection', choice.key, '500*2');
    expect(result.ok && result.value.source.options).toEqual({ length: '500*2' });
    expect(result.ok && result.value.name).toContain('\u9577\u3055500*2');
    expect(commitStandardPartChoice('structuralSection', choice.key, '1/'))
      .toEqual({ ok: false, reason: 'invalidLength' });
    expect(commitStandardPartChoice('structuralSection', choice.key, '0'))
      .toEqual({ ok: false, reason: 'invalidLength' });
  });

  it('does not accept a key from another category or dimension series', () => {
    const bearing = defaultStandardPartChoice('deepGrooveBallBearing');
    expect(commitStandardPartChoice('hexBolt', bearing.key, '30'))
      .toEqual({ ok: false, reason: 'unknownChoice' });
    const mainBolt = defaultStandardPartChoice('hexBolt', 'main');
    expect(commitStandardPartChoice('hexBolt', mainBolt.key, '30', 'annexJA'))
      .toEqual({ ok: false, reason: 'unknownChoice' });
  });
});

describe('large steel choice grouping', () => {
  it('uses two stages only above 100 candidates and groups the entire SS400 grid by numeric thickness', () => {
    const choices = steelPartChoices('SS400', 'flatBar');
    const keys = choices.map((choice) => choice.key);
    expect(choices).toHaveLength(132);
    expect(steelPartDimensionGroups(choices.slice(0, 100))).toBeNull();
    expect(steelPartDimensionGroups(choices.slice(0, 101))).not.toBeNull();
    const grouped = steelPartDimensionGroups(choices);
    expect(grouped?.dimension).toBe('thickness');
    expect(grouped?.groups.map((group) => group.value)).toEqual([4.5, 6, 9, 12, 16, 19, 22, 25, 28, 32, 36]);
    expect(grouped?.groups.every((group) => group.choices.length === 12)).toBe(true);
    expect(grouped?.groups.flatMap((group) => group.choices.map((choice) => choice.key)).sort()).toEqual([...keys].sort());
    expect(choices.map((choice) => choice.key)).toEqual(keys);
    expect(steelPartDimensionGroups(steelPartChoices('SS400', 'roundBar'))).toBeNull();
    expect(steelPartDimensionGroups(structuralPartChoices('unspecified'))).toBeNull();
    expect(steelPartDimensionGroups(structuralPartChoices('SS400'))).toBeNull();
  });

  it('retains width and manufacturing condition while changing thickness and rejects unknown dimensions', () => {
    const choices = steelPartChoices('SS400', 'flatBar');
    expect(steelPartChoiceAtDimension(choices, 'steel:SS400:flatBar:FB 50×6', '28')?.key)
      .toBe('steel:SS400:flatBar:FB 50×28');
    for (const value of ['7', '', 'NaN', 'Infinity', '6.0']) {
      expect(steelPartChoiceAtDimension(choices, choices[0].key, value)).toBeUndefined();
    }
    const carbon = steelPartChoices('S45C', 'flatBar');
    expect(steelPartChoiceAtDimension(carbon, 'steel:S45C:flatBar:FB 50×6', '9')?.key)
      .toBe('steel:S45C:flatBar:FB 50×9');
    expect(steelPartChoiceAtDimension(carbon, 'steel:S45C:flatBar:FB 50×6:hotRolled', '9')?.key)
      .toBe('steel:S45C:flatBar:FB 50×9:hotRolled');
  });

  it('commits every grouped SS400 choice with the same six strings as direct selection', () => {
    const choices = steelPartChoices('SS400', 'flatBar');
    const grouped = steelPartDimensionGroups(choices);
    if (grouped === null) throw new Error('Missing large-choice grouping');
    for (const group of grouped.groups) for (const choice of group.choices) {
      const result = commitStandardPartChoice('structuralSection', choice.key, '500*2');
      expect(result).toEqual(commitStandardPartChoice('structuralSection',
        findStandardPartChoice('structuralSection', choice.key)?.key ?? '', '500*2'));
      if (!result.ok || choice.steelProduct === undefined) throw new Error('Grouped choice did not commit');
      expect(result.value.source.options).toEqual({ ...steelProductOptions(choice.steelProduct), length: '500*2' });
      expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
    }
  });
});

describe('material-first steel picker', () => {
  it('offers only compatible shapes and preserves a material-aware choice through the existing commit signature', () => {
    expect(steelPartChoices('S45C', 'hBeam')).toEqual([]);
    expect(steelPartChoices('SS400', 'steelPipe')).toEqual([]);
    for (const row of STEEL_PRODUCTS) {
      const choice = steelPartChoices(row.materialGrade, row.catalog).find((item) => item.key === `steel:${row.key}`);
      expect(choice?.key).toBe(`steel:${row.key}`);
      const result = commitStandardPartChoice('structuralSection', choice?.key ?? '', '500*2');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.source.options).toEqual({ ...steelProductOptions(row), length: '500*2' });
        expect(result.value.name).toContain(row.materialGrade);
        expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
      }
    }
  });
  it('rejects invalid length bounds and category/forged material keys', () => {
    const choice = steelPartChoices('SGP', 'steelPipe')[0];
    for (const length of ['0', '-1', '0.5', '12001', '1/', '1e999']) {
      expect(commitStandardPartChoice('structuralSection', choice.key, length))
        .toEqual({ ok: false, reason: 'invalidLength' });
    }
    for (const length of ['1', '12000']) {
      expect(commitStandardPartChoice('structuralSection', choice.key, length).ok).toBe(true);
    }
    expect(commitStandardPartChoice('hexBolt', choice.key, '100'))
      .toEqual({ ok: false, reason: 'unknownChoice' });
    expect(commitStandardPartChoice('structuralSection', choice.key.replace('SGP:', 'SS400:'), '100'))
      .toEqual({ ok: false, reason: 'unknownChoice' });
  });
});

describe('explicit unassigned legacy selection', () => {
  it('keeps every old row selectable and commits the prior versions without an inferred grade', () => {
    const old = standardPartChoices('structuralSection');
    expect(structuralPartChoices('unspecified')).toEqual(old);
    expect(old).toHaveLength(109);
    for (const choice of old) {
      const result = commitStandardPartChoice('structuralSection', choice.key, '0.5');
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('Legacy selection refused');
      expect(result.value.source).toMatchObject({ catalog: choice.catalog, size: choice.size,
        catalogRevision: 'jis-2026-09-08-r1', generatorRevision: '1', options: { length: '0.5' } });
      expect(result.value.source.options).toEqual({ length: '0.5' });
      expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
    }
  });
  it('keeps the known-grade path restricted to confirmed rows', () => {
    // r2（2026-11-14）の SS400 の不等辺山形鋼 13 行・I 形鋼 20 行と、2026-11-15 の CT 形鋼 53 行を含む。
    expect(structuralPartChoices('SS400')).toHaveLength(339);
    expect(structuralPartChoices('S45C')).toHaveLength(158);
    expect(structuralPartChoices('SGP')).toHaveLength(48);
    expect(structuralPartChoices('S45C', 'hBeam')).toEqual([]);
    expect(structuralPartChoices('SS400', 'steelPipe')).toEqual([]);
    expect(structuralPartChoices('SGP').every((choice) => choice.steelProduct?.materialGrade === 'SGP')).toBe(true);
  });
});


describe('S45C treatment-free picker contract', () => {
  it.each([
    ['roundBar', 'φ25', 'JIS G 4051', 'hotRound'],
    ['flatBar', 'FB 50×6', 'JIS G 3194', 'hotFlat'],
  ] as const)('%s selects hot and bright products of the same size by distinct keys',
    (catalog, size, productStandard, evidence) => {
      const brightKey = `steel:S45C:${catalog}:${size}`;
      const hotKey = `${brightKey}:hotRolled`;
      const choices = steelPartChoices('S45C', catalog).filter((choice) => choice.size === size);
      expect(choices.map((choice) => choice.key)).toEqual([brightKey, hotKey]);
      const result = commitStandardPartChoice('structuralSection', hotKey, '500*2');
      if (!result.ok) throw new Error('Hot S45C choice was refused');
      expect(result.value.source.options).toEqual({
        steelProduct: `S45C:${catalog}:${size}:hotRolled`, materialGrade: 'S45C',
        materialStandard: 'JIS G 4051', productStandard, condition: 'hotRolled-heatTreatmentUnspecified', evidence,
        length: '500*2',
      });
      expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
      const bright = commitStandardPartChoice('structuralSection', brightKey, '500*2');
      expect(bright.ok && bright.value.source.options.condition).toBe('brightBar-heatTreatmentUnspecified');
      expect(bright.ok && bright.value.source.options.steelProduct).toBe(`S45C:${catalog}:${size}`);
    });

  it('preserves each original S45C choice without inferring a treatment or strength preset', () => {
    const originals = [
      ['roundBar', 'φ20', 'brightRound'], ['roundBar', 'φ25', 'brightRound'],
      ['roundBar', 'φ30', 'brightRound'], ['flatBar', 'FB 50×6', 'brightFlat'],
      ['flatBar', 'FB 50×9', 'brightFlat'], ['flatBar', 'FB 50×12', 'brightFlat'],
    ] as const;
    for (const [catalog, size, evidence] of originals) {
      const key = `steel:S45C:${catalog}:${size}`;
      const choice = findStandardPartChoice('structuralSection', key);
      expect(choice?.steelProduct?.condition).toBe('brightBar-heatTreatmentUnspecified');
      const committed = commitStandardPartChoice('structuralSection', key, '100');
      if (!committed.ok) throw new Error(`S45C choice was refused: ${key}`);
      expect(committed.value.source.options).toEqual({
        steelProduct: `S45C:${catalog}:${size}`, materialGrade: 'S45C', materialStandard: 'JIS G 4051',
        productStandard: 'JIS G 3123', condition: 'brightBar-heatTreatmentUnspecified', evidence, length: '100',
      });
      expect(buildStandardPartFromSource(committed.value.source)).not.toBeNull();
      for (const suffix of ['N', 'A', 'QT', 'normalized', 'annealed', 'quenched-tempered']) {
        expect(commitStandardPartChoice('structuralSection', `${key}-${suffix}`, '100'))
          .toEqual({ ok: false, reason: 'unknownChoice' });
      }
    }
  });

  it('keeps excluded S45C shapes unselectable and rejects forged keys before placement', () => {
    for (const [catalog, size] of [
      ['steelPipe', '15A'], ['equalAngle', 'L 40×40×5'], ['channel', '[ 75×40×5×7'],
      ['hBeam', 'H 150×150×7×10'],
    ] as const) {
      expect(steelPartChoices('S45C', catalog)).toEqual([]);
      expect(commitStandardPartChoice('structuralSection', `steel:S45C:${catalog}:${size}`, '100'))
        .toEqual({ ok: false, reason: 'unknownChoice' });
    }
    expect(commitStandardPartChoice('structuralSection', 'steel:S45C:iBeam:I 100×75×5×8', '100'))
      .toEqual({ ok: false, reason: 'unknownChoice' });
  });

  it('provides separate localized explanations for scope, agreement products and strength references', () => {
    expect(t('assembly.steel.s45c.pipeOutsideScope')).toContain('JIS G 4051');
    expect(t('assembly.steel.s45c.pipeOutsideScope')).toContain('箇条1');
    expect(t('assembly.steel.s45c.sectionNotStandardized')).toContain('JIS G 4051');
    expect(t('assembly.steel.s45c.sectionNotStandardized')).toContain('7.5');
    expect(t('assembly.steel.s45c.sectionNotStandardized')).toContain('協定品');
    expect(t('assembly.steel.s45c.treatmentUnspecified')).toContain('JIS G 4051 5 c)');
    expect(t('assembly.steel.s45c.strengthSeparate')).toContain('別に選び');
    expect(t('assembly.steel.s45c.strengthSeparate')).toContain('自動設定されません');
  });
});

describe('K0 族の部品の土台(新しい規格の行はまだ無い)', () => {
  it('どの分類・系列・材質の選択肢も族の部品(catalogItem)を出さず、置いた出どころも従来の値のまま', () => {
    const catalogs = new Set<string>();
    for (const category of STANDARD_PART_CATEGORIES) {
      for (const series of ['annexJA', 'main'] as const) {
        for (const choice of standardPartChoices(category, series)) {
          catalogs.add(choice.catalog);
          const result = commitStandardPartChoice(category, choice.key, '100', series);
          if (!result.ok) throw new Error(`Existing choice failed: ${choice.key}`);
          catalogs.add(result.value.source.catalog);
        }
      }
    }
    for (const grade of [...STEEL_MATERIAL_GRADES, ...STEEL_R2_MATERIAL_GRADES]) {
      for (const choice of steelPartChoices(grade)) catalogs.add(choice.catalog);
    }
    expect(catalogs.has('catalogItem')).toBe(false);
    // r2（2026-11-14）の角形鋼管・不等辺山形鋼・I 形鋼は鋼材の行で、族の部品ではない。
    // r2 に 2026-11-15 に足した軽量形鋼 6 つ・CT 形鋼も鋼材の行。
    expect([...catalogs].sort()).toEqual(['channel', 'ctSection', 'deepGrooveBallBearing', 'equalAngle', 'flatBar',
      'hBeam', 'hatSection', 'hexBolt', 'hexNut', 'iBeam', 'lightAngle', 'lightChannel', 'lightZ', 'lipChannel', 'lipZ',
      'panHeadScrew', 'plainWasher', 'rectTube', 'roundBar', 'socketHeadCapScrew', 'springWasher', 'steelPipe',
      'unequalAngle']);
  });

  it('族の部品の断りの文は catalog.json に理由ごとに 1 つあり、利用者の言葉で、製品の道の理由の鍵と値から作れる', () => {
    const messages: Record<string, unknown> = catalogMessages;
    expect(Object.keys(messages).filter((key) => key.startsWith('catalog.rejection.')).sort())
      .toEqual(CATALOG_ITEM_REJECTION_CODES.map((code) => `catalog.rejection.${code}`).sort());
    // model の catalogItem.test.ts から移した照らし(文は ui が持つ。D4): 空でなく、保存の形の識別子を含まない。
    const identifiers = /catalogItem|family|item|length|finish|extra|size|test-pin|test-parallel-pin/u;
    for (const code of CATALOG_ITEM_REJECTION_CODES) {
      const message = failureMessage({ key: `catalog.rejection.${code}`,
        parameters: code === 'saved-fields-mismatch' ? { count: '2' } : {} });
      expect(message.trim().length, code).toBeGreaterThan(0);
      expect(message, code).not.toMatch(identifiers);
      expect(message, code).not.toMatch(/[{][^}]+[}]/u);
    }
    expect(failureMessage({ key: 'catalog.rejection.saved-fields-mismatch', parameters: { count: '2' } }))
      .toBe(t('catalog.rejection.saved-fields-mismatch').split('{count}').join('2'));
    const unknownFamily: StandardPartSource = { kind: 'standardPart', catalog: 'catalogItem', size: '2',
      options: { family: 'future-family', item: 'future-family:d2', length: '12' },
      catalogRevision: 'future-r1', generatorRevision: 'future-1' };
    const rejection = buildStandardPartFromSourceWithReason(unknownFamily).rejection;
    expect(rejection?.text).toEqual({ key: 'catalog.rejection.unknown-family', parameters: {} });
    if (rejection === null) throw new Error('Expected a typed rejection');
    expect(failureMessage(rejection.text)).toBe(t('catalog.rejection.unknown-family'));
  });
});

describe('材質別の鋼材の表 r2（角形鋼管・一般構造用炭素鋼鋼管・不等辺山形鋼・I 形鋼）の選択肢', () => {
  const r2 = ALL_STEEL_PRODUCTS.filter((row) => row.catalogRevision !== undefined);

  it('STKR400 は角形鋼管 112 行、STK400 は鋼管 128 行で、鋼種の選択肢に r1 の鋼種の後から加わる', () => {
    expect(STRUCTURAL_MATERIAL_CHOICES).toEqual(['SS400', 'S45C', 'SGP', 'STKR400', 'STK400', 'SSC400', 'SUS304TP',
      'unspecified']);
    expect(structuralPartChoices('STKR400')).toHaveLength(112);
    expect(structuralPartChoices('STKR400', 'rectTube')).toHaveLength(112);
    expect(structuralPartChoices('STK400')).toHaveLength(128);
    expect(structuralPartChoices('SS400', 'unequalAngle')).toHaveLength(13);
    expect(structuralPartChoices('SS400', 'iBeam')).toHaveLength(20);
    expect(structuralPartChoices('STKR400', 'steelPipe')).toEqual([]);
    expect(r2).toHaveLength(607);
  });

  it('607 行の全てが r2 の版の出どころと「鋼種 呼び 長さ」の名前で置け、組める', () => {
    for (const row of r2) {
      const result = commitStandardPartChoice('structuralSection', `steel:${row.key}`, '2500');
      if (!result.ok) throw new Error(`r2 choice failed: ${row.key}`);
      expect(result.value.name).toBe(`${row.materialGrade} ${row.size} 長さ2500`);
      expect(result.value.source).toEqual({ kind: 'standardPart', catalog: row.catalog, size: row.size,
        options: { ...steelProductOptions(row), length: '2500' },
        catalogRevision: 'jp-steel-2026-11-14-r2', generatorRevision: '3-steel-profile-1' });
      expect(buildStandardPartFromSource(result.value.source)).not.toBeNull();
    }
  });

  it('断面の名前は CAD の一般の用語と JIS の呼び方で、鋼管は鋼種で配管用と一般構造用を分ける', () => {
    expect(t(steelShapeLabelKey('rectTube', 'STKR400'))).toBe('角形鋼管');
    expect(t(steelShapeLabelKey('steelPipe', 'STK400'))).toBe('一般構造用炭素鋼鋼管');
    expect(steelShapeLabelKey('steelPipe', 'SGP')).toBe('assembly.steel.steelPipe');
    expect(steelShapeLabelKey('steelPipe')).toBe('assembly.steel.steelPipe');
    expect(t(steelShapeLabelKey('unequalAngle', 'SS400'))).toBe('不等辺山形鋼（L）');
    expect(t(steelShapeLabelKey('iBeam', 'SS400'))).toBe('I形鋼');
    expect(steelShapeLabelKey('hBeam', 'SS400')).toBe('assembly.steel.hBeam');
  });

  it('窓の断面の欄(X-01)は断面が先で、鋼管は配管用(ガス管)・一般構造用・ステンレスの行に分けて鋼種を 1 つに決め、鋼種と断面の組を落とさない', () => {
    const values = STEEL_SECTION_ENTRIES.map((entry) => entry.value);
    expect(new Set(values).size).toBe(values.length);
    expect(values[0]).toBe('flatBar');
    expect(STEEL_SECTION_ENTRIES.filter((entry) => entry.catalog === 'steelPipe')
      .map((entry) => [entry.value, t(entry.labelKey), entry.grades])).toEqual([
      ['steelPipe:SGP', '配管用炭素鋼鋼管（ガス管）', ['SGP']],
      ['steelPipe:STK400', '一般構造用炭素鋼鋼管', ['STK400']],
      ['steelPipe:SUS304TP', '配管用ステンレス鋼鋼管', ['SUS304TP']],
    ]);
    expect(STEEL_SECTION_ENTRIES.find((entry) => entry.value === 'flatBar')?.grades).toEqual(['SS400', 'S45C']);
    const pairs = [...STEEL_MATERIAL_GRADES, ...STEEL_R2_MATERIAL_GRADES].flatMap((grade) => [...new Set(structuralPartChoices(grade)
      .map((choice) => `${grade}:${choice.steelProduct?.catalog ?? ''}`))]);
    const listed = STEEL_SECTION_ENTRIES.flatMap((entry) => entry.grades.map((grade) => `${grade}:${entry.catalog}`));
    expect(listed).toHaveLength(pairs.length);
    expect(new Set(listed)).toEqual(new Set(pairs));
  });
});

describe('r2 に 2026-11-15 に足した軽量形鋼・CT 形鋼・SUS304TP の鋼管の選択肢', () => {
  it('SSC400 は軽量形鋼 6 つの 91 行、SS400 の CT 形鋼は 53 行、SUS304TP は鋼管 190 行', () => {
    expect(structuralPartChoices('SSC400')).toHaveLength(91);
    expect(structuralPartChoices('SSC400', 'lipChannel')).toHaveLength(37);
    expect(structuralPartChoices('SSC400', 'lightChannel')).toHaveLength(31);
    expect(structuralPartChoices('SS400', 'ctSection')).toHaveLength(53);
    expect(structuralPartChoices('SUS304TP')).toHaveLength(190);
    expect(structuralPartChoices('SUS304TP', 'steelPipe').slice(0, 2).map((choice) => choice.size))
      .toEqual(['6A×Sch5S', '6A×Sch10S']);
    expect(structuralPartChoices('SSC400', 'steelPipe')).toEqual([]);
    expect(structuralPartChoices('SUS304TP', 'lipChannel')).toEqual([]);
  });

  it('断面の名前は JIS G 3350 表1 の名称・JIS G 3192 の CT 形鋼で、SUS304TP の鋼管は配管用ステンレス鋼鋼管', () => {
    expect(t(steelShapeLabelKey('lightChannel', 'SSC400'))).toBe('軽溝形鋼');
    expect(t(steelShapeLabelKey('lightZ', 'SSC400'))).toBe('軽Z形鋼');
    expect(t(steelShapeLabelKey('lightAngle', 'SSC400'))).toBe('軽山形鋼');
    expect(t(steelShapeLabelKey('lipChannel', 'SSC400'))).toBe('リップ溝形鋼');
    expect(t(steelShapeLabelKey('lipZ', 'SSC400'))).toBe('リップZ形鋼');
    expect(t(steelShapeLabelKey('hatSection', 'SSC400'))).toBe('ハット形鋼');
    expect(t(steelShapeLabelKey('ctSection', 'SS400'))).toBe('CT形鋼');
    expect(t(steelShapeLabelKey('steelPipe', 'SUS304TP'))).toBe('配管用ステンレス鋼鋼管');
  });
});
