import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression, expressionValueFromNumber as mm } from '@pointercad/expression';

import { appendSolid, nextSolidId, nextSolidName } from '../../../part/createPartDocument.js';
import { blockBracketVolume, buildBlockBracketPart, type BlockDimensions } from '../profiles/blockBracket.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';
import { withName } from '../../standard/partPrimitives.js';
import { canBuildMechanicalVolume, hasMechanicalClearance } from './specifiedMechanicalGeometry.js';

const row: CatalogItemRow = {
  key: 'specified', size: '寸法指定', standardLabel: '寸法指定', omitDefaultDensity: true,
  dims: {}, evidence: { title: CATALOG_EVIDENCE_TITLES.userDimensions, edition: null, locator: '', reference: '' },
  verification: 'unverified', verified: false, note: '',
  simplified: ['支持ブロック・軸の通し穴・取付穴で表す。割りと固定ねじは省略。'],
};

const options = [
  { key: 'width', kind: 'lengthExpression', labelKey: 'catalog.dimension.width', defaultValue: '' },
  { key: 'depth', kind: 'lengthExpression', labelKey: 'catalog.mechanical.shaftHolder.depth', defaultValue: '' },
  { key: 'height', kind: 'lengthExpression', labelKey: 'catalog.dimension.height', defaultValue: '' },
  { key: 'shaftDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.linearShaft.diameter', defaultValue: '' },
  { key: 'mountDiameter', kind: 'lengthExpression', labelKey: 'catalog.mechanical.shaftHolder.mountDiameter', defaultValue: '' },
  { key: 'mountSpacing', kind: 'lengthExpression', labelKey: 'catalog.mechanical.shaftHolder.mountSpacing', defaultValue: '' },
] as const satisfies readonly CatalogOptionSpec[];

type Options = Readonly<Record<string, string>>;
type Field = (typeof options)[number]['key'];
type Design = { readonly dimensions: BlockDimensions; readonly volume: number; readonly fields: readonly [] }
  | { readonly dimensions: null; readonly volume: null; readonly fields: readonly Field[] };

function positiveLength(values: Options, key: Field): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok && result.value.value > 0 && Number.isFinite(result.value.value) ? result.value.value : NaN;
}

function design(values: Options): Design {
  const lengths = { width: positiveLength(values, 'width'), depth: positiveLength(values, 'depth'), height: positiveLength(values, 'height'),
    shaftDiameter: positiveLength(values, 'shaftDiameter'), mountDiameter: positiveLength(values, 'mountDiameter'),
    mountSpacing: positiveLength(values, 'mountSpacing') };
  const fields = options.filter(({ key }) => !Number.isFinite(lengths[key])).map(({ key }) => key);
  if (fields.length > 0) return { dimensions: null, volume: null, fields };
  const { width, depth, height, shaftDiameter: shaft, mountDiameter: mount, mountSpacing: spacing } = lengths;
  const shaftRadius = shaft / 2, mountRadius = mount / 2, mountOffset = spacing / 2;
  if (!hasMechanicalClearance(Math.min(width, height) / 2 - shaftRadius)
    || !canBuildMechanicalVolume(Math.PI * shaftRadius ** 2 * depth)) {
    return { dimensions: null, volume: null, fields: ['shaftDiameter', 'width', 'depth', 'height'] };
  }
  if (!hasMechanicalClearance(width / 2 - mountOffset - mountRadius)
    || !hasMechanicalClearance(depth / 2 - mountRadius)
    || !canBuildMechanicalVolume(Math.PI * mountRadius ** 2 * height)) {
    return { dimensions: null, volume: null, fields: ['mountSpacing', 'mountDiameter', 'width', 'depth'] };
  }
  // The centers of the orthogonal bores are separated along X by mountOffset.
  if (!hasMechanicalClearance(mountOffset - shaftRadius - mountRadius)) {
    return { dimensions: null, volume: null, fields: ['mountSpacing', 'shaftDiameter', 'mountDiameter'] };
  }
  const dimensions: BlockDimensions = { width, depth, height, holes: [
    { face: 'front', u: width / 2, v: height / 2, diameter: shaft },
    { face: 'bottom', u: width / 2 - spacing / 2, v: depth / 2, diameter: mount },
    { face: 'bottom', u: width / 2 + spacing / 2, v: depth / 2, diameter: mount },
  ] };
  const volume = blockBracketVolume(dimensions);
  return volume !== null && canBuildMechanicalVolume(volume) ? { dimensions, volume, fields: [] }
    : { dimensions: null, volume: null, fields: options.map(({ key }) => key) };
}

function name(_row: CatalogItemRow, values: Options): string {
  return `シャフトホルダー（寸法指定）軸径${values.shaftDiameter?.trim() ?? ''} 幅${values.width?.trim() ?? ''}×奥行${values.depth?.trim() ?? ''}×高さ${values.height?.trim() ?? ''}`;
}

function build(item: CatalogItemRow, values: Options) {
  const { dimensions } = design(values);
  if (dimensions === null) return null;
  const part = buildBlockBracketPart(dimensions);
  const solid = part?.solids.at(-1);
  if (part === null || solid === undefined) return null;
  // Place the part by the center of its mounting face, with the bore parallel to Y.
  const moved = appendSolid(part, {
    id: nextSolidId(part, 'transform'), name: nextSolidName(part, 'transform'), kind: 'transform', suppressed: false,
    targetFeatureId: solid.id, translation: [mm(-dimensions.width / 2), mm(-dimensions.depth / 2), mm(0)],
    rotationAxis: null, rotationAngle: mm(0),
  });
  return withName(moved, name(item, values));
}

export const SHAFT_HOLDER_FAMILY: CatalogFamily = {
  id: 'shaft-holder-specified', group: 'mechanical', kindKey: 'catalog.mechanical.kind.shaftHolder',
  catalogRevision: 'shaft-holder-specified-r1', generatorRevision: 'support-block-1',
  stock: 'count', diagram: null, rows: [row], options,
  invalidOptionFields: (_row, values) => design(values).fields,
  dimensionsFor: (_row, values): Readonly<Record<string, number>> => {
    const { dimensions } = design(values);
    return dimensions === null ? {} : { width: dimensions.width, depth: dimensions.depth, height: dimensions.height };
  },
  build,
  partName: name,
  nominalVolume: (_row, values) => design(values).volume,
};
