import { expect, it } from 'vitest';

import { BALL_SCREW_FAMILY } from './ballScrew.js';
import { SHAFT_HOLDER_FAMILY } from './shaftHolder.js';

const specifiedFamilies = [
  ['ball-screw-specified', BALL_SCREW_FAMILY, ['shaftDiameter', 'shaftLength', 'lead', 'grooveDepth', 'endMargin',
    'nutDiameter', 'nutBore', 'nutLength', 'nutStart']],
  ['shaft-holder-specified', SHAFT_HOLDER_FAMILY, ['width', 'depth', 'height', 'shaftDiameter', 'mountDiameter',
    'mountSpacing']],
] as const;

it.each(specifiedFamilies)('%s は寸法指定の1行だけを持ち、入力欄に初期値を補わない', (id, family, fields) => {
  expect(family.id).toBe(id);
  expect(family.stock).toBe('count');
  expect(family.rows).toHaveLength(1);
  const [row] = family.rows;
  if (row === undefined) throw new Error('specified row is missing');
  expect(row.key).toBe('specified');
  expect(row.size).toBe('寸法指定');
  expect(row.standardLabel).toBe('寸法指定');
  expect(row.dims).toEqual({});
  expect(row.evidence).toEqual({ title: '利用者が指定した寸法', edition: null, locator: '', reference: '' });
  expect(row.verification).toBe('unverified');
  expect(row.verified).toBe(false);
  expect(row.materialLabel).toBeUndefined();
  expect(row.densityMaterialId).toBeUndefined();
  expect(row.omitDefaultDensity).toBe(true);
  expect(family.options.map(({ key }) => key)).toEqual(fields);
  expect(family.options.every(({ kind, defaultValue }) => kind === 'lengthExpression' && defaultValue === '')).toBe(true);
});
