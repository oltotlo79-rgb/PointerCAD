import { evaluateExpression, expressionValueFromNumber as expression } from '@pointercad/expression';

import { appendSolid, MAX_PATTERN_COUNT, nextSolidId, nextSolidName, replaceSketch } from '../../../../part/createPartDocument.js';
import type { PartDocument, PatternFeature, RevolveFeature } from '../../../../part/types.js';
import { absoluteCoordinate, appendFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName } from '../../../../sketch/createSketchDocument.js';
import { FREE_WORK_PLANE_ID } from '../../../../sketch/planeMath.js';
import type { SketchFaceFeature, SketchLineFeature } from '../../../../sketch/types.js';
import { activeSketch, appendBoolean, withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import type { SteelProfilePoint, SteelProfileSegment } from '../../../standard/steelSectionProfiles.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily, CatalogItemRow } from '../../types.js';
import { STEEL_STOCK_CATALOG_REVISION, stockCatalogRow } from './barAndPipeFamily.js';
import { REBARS } from './barAndPipeRows.js';

interface RibGeometry {
  readonly core: number;
  readonly pitch: number;
  readonly rise: number;
  readonly halfWidth: number;
  readonly sideAngle: number;
  readonly sideRise: number;
}

function positive(input: string | undefined): number {
  const result = evaluateExpression(input ?? '');
  return result.ok && Number.isFinite(result.value.value) && result.value.value > 0 ? result.value.value : NaN;
}

function dimensions(row: CatalogItemRow, values: Readonly<Record<string, string>>): RibGeometry | null {
  const core = positive(values.coreDiameter) / 2;
  const pitch = positive(values.ribPitch);
  const rise = positive(values.ribRise);
  const halfWidth = positive(values.ribWidth) / 2;
  const sideGap = positive(values.ribGap);
  const sideRise = positive(values.sideRibRise);
  const sideAngle = sideGap / (2 * core);
  if (![core, pitch, rise, halfWidth, sideAngle, sideRise, (core + sideRise) ** 2].every(Number.isFinite)
      || core <= rise / 4
      || pitch > row.dims.pitchMax || rise < row.dims.riseMin || rise > row.dims.riseMax
      || 2 * sideGap > row.dims.gapMax || sideAngle <= 0 || sideAngle >= Math.PI / 2 || halfWidth < rise || 2 * halfWidth >= pitch) return null;
  return { core, pitch, rise, halfWidth, sideAngle, sideRise };
}

function circularArc(center: SteelProfilePoint, radius: number, startAngle: number, endAngle: number): SteelProfileSegment {
  const point = (angle: number): SteelProfilePoint => [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  return { kind: 'arc', center, radius, startAngle, endAngle, from: point(startAngle), to: point(endAngle) };
}

function coreOutline({ core, sideAngle, sideRise }: RibGeometry): readonly SteelProfileSegment[] {
  const tip = core + sideRise;
  const atSide = core * Math.sin(sideAngle);
  const sagitta = tip - core * Math.cos(sideAngle);
  const radius = (atSide ** 2 + sagitta ** 2) / (2 * sagitta);
  const center = tip - radius;
  const sideSweep = 2 * Math.atan2(sagitta, atSide);
  return [circularArc([center, 0], radius, -sideSweep, sideSweep),
    circularArc([0, 0], core, sideAngle, Math.PI - sideAngle),
    circularArc([-center, 0], radius, Math.PI - sideSweep, Math.PI + sideSweep),
    circularArc([0, 0], core, Math.PI + sideAngle, 2 * Math.PI - sideAngle)];
}

const AXIS = { kind: 'world', axis: 'z' } as const;

function oneLug(document: PartDocument, geometry: RibGeometry, at: number, angle: number, low: number, high: number) {
  const { core, rise, halfWidth, sideAngle } = geometry;
  const radius = (halfWidth ** 2 + rise ** 2) / (2 * rise);
  const meridian: SteelProfilePoint[] = [[core - rise / 4, at + low]];
  // A nominal arc crest from measured width and rise, represented here by sixteen in-plane chords.
  for (let sample = 0; sample <= 16; sample++) {
    const along = low + (high - low) * sample / 16;
    const outer = core + rise - radius + Math.sqrt(Math.max(0, radius ** 2 - along ** 2));
    meridian.push([outer, at + along]);
  }
  meridian.push([core - rise / 4, at + high]);
  let sketch = activeSketch(document);
  const boundary = meridian.map(([r, z], index) => {
    const [nextR, nextZ] = meridian[(index + 1) % meridian.length];
    const line: SketchLineFeature = {
      kind: 'line', id: nextFeatureId(sketch, 'line'), name: nextFeatureName(sketch, 'line'), planeId: FREE_WORK_PLANE_ID,
      construction: false, from: absoluteCoordinate(r * Math.cos(angle), r * Math.sin(angle), z),
      to: absoluteCoordinate(nextR * Math.cos(angle), nextR * Math.sin(angle), nextZ),
    };
    sketch = appendFeature(sketch, line);
    return { featureId: line.id };
  });
  const face: SketchFaceFeature = {
    kind: 'face', id: nextFeatureId(sketch, 'face'), name: nextFeatureName(sketch, 'face'), planeId: FREE_WORK_PLANE_ID,
    boundary, color: DEFAULT_FACE_COLOR,
  };
  sketch = appendFeature(sketch, face);
  const feature: RevolveFeature = {
    kind: 'revolve', id: nextSolidId(document, 'revolve'), name: nextSolidName(document, 'revolve'), suppressed: false,
    profile: { sketchId: sketch.id, faceFeatureId: face.id }, axis: AXIS,
    angle: expression(180 - 2 * sideAngle * 180 / Math.PI), reversed: false,
  };
  return { document: appendSolid(replaceSketch(document, sketch), feature), feature };
}

interface LugPlacement {
  readonly at: number;
  readonly angle: number;
  readonly low: number;
  readonly high: number;
  readonly count: number;
}

function lugBatch(document: PartDocument, target: string, geometry: RibGeometry, placement: LugPlacement) {
  const { at, angle, low, high, count } = placement;
  const tool = oneLug(document, geometry, at, angle, low, high);
  const united = appendBoolean(tool.document, 'union', target, tool.feature.id);
  if (count === 1) return united;
  const feature: PatternFeature = {
    kind: 'pattern', id: nextSolidId(united.document, 'linearPattern'), name: nextSolidName(united.document, 'linearPattern'),
    suppressed: false, sourceFeatureId: united.feature.id,
    placement: { kind: 'linear', direction: AXIS, spacing: expression(geometry.pitch), count: expression(count), symmetric: false },
  };
  return { document: appendSolid(united.document, feature), feature };
}

function build(row: CatalogItemRow, values: Readonly<Record<string, string>>): PartDocument | null {
  const length = steelLength(values.length ?? '');
  const geometry = dimensions(row, values);
  if (length === null || geometry === null) return null;
  const { sideAngle, pitch, halfWidth } = geometry;
  let document = buildProfileSection({ holes: [], segments: coreOutline(geometry) }, length);
  let target = document.solids[0].id;
  // Place the first full transverse lug at half a pitch. A cut through the last lug retains its actual section.
  for (const angle of [sideAngle, Math.PI + sideAngle]) {
    const full = Math.max(0, Math.floor((length.value - halfWidth - pitch / 2) / pitch) + 1);
    for (let index = 0; index < full; index += MAX_PATTERN_COUNT) {
      const result = lugBatch(document, target, geometry, { at: pitch * (index + 0.5), angle,
        low: -halfWidth, high: halfWidth, count: Math.min(MAX_PATTERN_COUNT, full - index) });
      document = result.document;
      target = result.feature.id;
    }
    const last = pitch * (full + 0.5);
    if (length.value > last - halfWidth) {
      const result = lugBatch(document, target, geometry, { at: last, angle, low: -halfWidth, high: length.value - last, count: 1 });
      document = result.document;
      target = result.feature.id;
    }
  }
  return withName(document, partName(row, values));
}

const partName: CatalogFamily['partName'] = (row, values) => `${row.size} / ${row.materialLabel ?? ''} / 長さ ${lengthText(values)} mm`;

export const REBAR_STOCK_FAMILY: CatalogFamily = {
  id: 'steel-stock-rebars', group: 'steel', kindKey: 'catalog.steelStock.rebar', catalogRevision: STEEL_STOCK_CATALOG_REVISION,
  generatorRevision: 'steel-stock-rebar-1', stock: 'linear',
  rows: REBARS.map((row) => ({ ...stockCatalogRow(row, 'measured'), simplified: ['節の円弧を短い線分で描画'] })),
  diagram: 'roundBar', partName, build,
  filterFields: [{ key: 'nominalDiameter', labelKey: 'catalog.dimension.nominalDiameter', kind: 'range', unit: 'mm' }],
  options: [lengthOptionSpec(''),
    { key: 'coreDiameter', kind: 'lengthExpression', labelKey: 'catalog.steelStock.rebarCore', defaultValue: '' },
    { key: 'ribPitch', kind: 'lengthExpression', labelKey: 'catalog.steelStock.rebarPitch', defaultValue: '' },
    { key: 'ribRise', kind: 'lengthExpression', labelKey: 'catalog.steelStock.rebarRise', defaultValue: '' },
    { key: 'ribWidth', kind: 'lengthExpression', labelKey: 'catalog.steelStock.rebarWidth', defaultValue: '' },
    { key: 'ribGap', kind: 'lengthExpression', labelKey: 'catalog.steelStock.rebarGap', defaultValue: '' },
    { key: 'sideRibRise', kind: 'lengthExpression', labelKey: 'catalog.steelStock.rebarSideRise', defaultValue: '' },
  ],
  invalidOptionFields(row, values) {
    if (steelLength(values.length ?? '') === null) return ['length'];
    return dimensions(row, values) === null ? ['coreDiameter', 'ribPitch', 'ribRise', 'ribWidth', 'ribGap', 'sideRibRise'] : [];
  },
  nominalVolume(row, values) {
    const length = steelLength(values.length ?? '');
    return length === null || dimensions(row, values) === null ? null : row.dims.nominalArea * length.value;
  },
};
