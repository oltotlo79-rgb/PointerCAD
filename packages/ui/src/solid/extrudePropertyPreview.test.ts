import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expressionValueFromNumber } from '@pointercad/expression';
import { createEmptyPartDocument, type ExtrudeFeature, type PartDocument } from '@pointercad/model';
import { t } from '../i18n/t.js';
import { createNumericInput } from '../sketch/numericInput.js';
import { extrudePreviewBlock, extrudePreviewRefusalMessage, extrudePreviewRow } from './extrudePropertyPreview.js';

type ExtrudePreviewRoute = Parameters<typeof extrudePreviewRefusalMessage>[1];

const EXTRUDE: ExtrudeFeature = {
  id: 'extrude-1', name: '押し出し1', suppressed: false, kind: 'extrude',
  profile: { sketchId: 'sketch-1', faceFeatureId: 'face-1' },
  distance: expressionValueFromNumber(10), reversed: false, symmetric: false,
  end: { kind: 'twoDistances', oppositeDistance: expressionValueFromNumber(3) },
};
const base: PartDocument = { ...createEmptyPartDocument(), solids: [EXTRUDE] };
const candidate: PartDocument = { ...base, solids: [{ ...EXTRUDE, distance: expressionValueFromNumber(12) }] };
const idle = { document: base, partStager: null, numericInput: null };
const REASONS = ['stale', 'missing', 'inputOpen', 'unavailable'] as const;

/** 文の中の「…」で囲んだ釦の名前を全部取る。 */
const buttonNames = (text: string | null): string[] => Array.from((text ?? '').matchAll(/「([^」]+)」/gu), (match) => match[1] ?? '');

/** 製品のファイルの中の extrudePreviewRefusalMessage の呼び出しが渡す道(道の引数の文字列)を、書いた順に取る。 */
const routesIn = (file: string): string[] => Array.from(
  readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/extrudePreviewRefusalMessage\([^;]*?,\s*'(\w+)'(?:,\s*[\w.]+)?\)/gu),
  (match) => match[1] ?? '');

describe('プロパティの押し出しのプレビューを始めない理由', () => {
  it('値が変わらない時は失敗にしない(文を出さない)', () => {
    expect(extrudePreviewBlock(idle, 'extrude-1', base, base)).toBe('unchanged');
    for (const route of ['mathWindow', 'panel'] as const) {
      expect(extrudePreviewRefusalMessage('unchanged', route)).toBeNull();
      expect(extrudePreviewRefusalMessage('staged', route)).toBeNull();
    }
  });

  it('理由ごとに符号が分かれ、道ごとに違う文が出る', () => {
    const stale = extrudePreviewBlock({ ...idle, document: createEmptyPartDocument() }, 'extrude-1', base, candidate);
    const missing = extrudePreviewBlock(idle, 'extrude-9', base, candidate);
    const inputOpen = extrudePreviewBlock({ ...idle, numericInput: createNumericInput('extrude', 'extrudeDistance') },
      'extrude-1', base, candidate);
    const unavailable = extrudePreviewBlock(idle, 'extrude-1', base, candidate);
    expect([stale, missing, inputOpen, unavailable]).toEqual(REASONS);
    const messages = (route: ExtrudePreviewRoute) => REASONS.map((start) => extrudePreviewRefusalMessage(start, route));
    expect(messages('mathWindow')).toEqual([
      t('solidError.extrudeStaleMathWindow'),
      t('solidError.extrudePreviewMissing'),
      t('solidError.extrudePreviewInputOpen'),
      t('solidError.extrudeUnavailableMathWindow'),
    ]);
    expect(messages('panel')).toEqual([
      t('solidError.extrudeStalePanel'),
      t('solidError.extrudePreviewMissing'),
      t('solidError.extrudePreviewInputOpen'),
      t('solidError.extrudeUnavailablePanel'),
    ]);
    expect(new Set(messages('mathWindow')).size).toBe(4);
    expect(new Set(messages('panel')).size).toBe(4);
  });

  it('数式の窓の文が名指す釦は「この式を使う」だけ、プロパティの欄の文は釦を名指さない', () => {
    for (const start of REASONS) {
      for (const name of buttonNames(extrudePreviewRefusalMessage(start, 'mathWindow'))) expect(name, start).toBe(t('math.apply'));
      expect(buttonNames(extrudePreviewRefusalMessage(start, 'panel')), start).toEqual([]);
    }
    expect(buttonNames(extrudePreviewRefusalMessage('stale', 'mathWindow'))).toEqual([t('math.apply')]);
    expect(buttonNames(extrudePreviewRefusalMessage('unavailable', 'mathWindow'))).toEqual([t('math.apply')]);
  });

  it('3 つの道は、その場の文を選ぶ(数式の窓・プロパティの欄のつまみ・プロパティの欄の値)', () => {
    expect(routesIn('../math/PropertyMathField.tsx')).toEqual(['mathWindow']);
    expect(routesIn('../shell/PropertyPanel.tsx')).toEqual(['panel', 'panel']);
  });
});

describe('プロパティの予告の行(文と「決定」)', () => {
  // 段階計算の状態の全部(status 3 つ × 確定を頼んだか)。
  const STATES = [
    { status: 'pending', confirmRequested: false }, { status: 'pending', confirmRequested: true },
    { status: 'ready', confirmRequested: false }, { status: 'ready', confirmRequested: true },
    { status: 'failed', confirmRequested: false }, { status: 'failed', confirmRequested: true },
  ] as const;

  it('どの状態でも、文が名指す釦は同じ行の「決定」だけで、その状態で押せる', () => {
    for (const state of STATES) {
      const row = extrudePreviewRow(state);
      const label = `${state.status}/${String(state.confirmRequested)}`;
      const names = buttonNames(t(row.messageKey));
      for (const name of names) expect(name, label).toBe(t('numericInput.commit'));
      if (names.length > 0) expect(row.commitEnabled, label).toBe(true);
    }
  });

  it('「決定」が押せるのは、計算が済んで確定を頼んでいない時だけ。押せない間の文は値を変え直すか待つよう言う', () => {
    expect(STATES.map((state) => extrudePreviewRow(state).commitEnabled)).toEqual([false, false, true, false, false, false]);
    expect(STATES.map((state) => extrudePreviewRow(state).messageKey)).toEqual([
      'numericInput.extrudePreviewComputing', 'numericInput.extrudePreviewConfirming',
      'numericInput.extrudePreviewReady', 'numericInput.extrudePreviewConfirming',
      'solidError.extrudePreviewFailed', 'solidError.extrudePreviewFailed',
    ]);
  });
});
