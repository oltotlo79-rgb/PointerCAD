import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { expressionValueFromNumber as expression } from '@pointercad/expression';

import { appendSolid, MAX_PATTERN_COUNT, nextSolidId, nextSolidName, replaceSketch } from '../../../part/createPartDocument.js';
import { exceedsMagnitude, magnitudeAtLeast, withinMagnitude } from '../../../numericTolerance.js';
import type { PartDocument, PatternFeature, RuledFeature } from '../../../part/types.js';
import {
  absoluteCoordinate, appendFeature, createPointFeature, DEFAULT_FACE_COLOR, nextFeatureId, nextFeatureName,
} from '../../../sketch/createSketchDocument.js';
import { FREE_WORK_PLANE_ID } from '../../../sketch/planeMath.js';
import type { PointReference, SketchArcFeature, SketchDocument, SketchFaceFeature } from '../../../sketch/types.js';
import { SKETCH_TOLERANCE_MM } from '../../../sketch/vec3.js';
import { activeSketch, appendBoolean, withName } from '../../standard/partPrimitives.js';
import { appendProfileSection, buildProfileSection, type ProfileLoops } from '../../standard/profileExtrusion.js';
import type { SteelProfilePoint } from '../../standard/steelSectionProfiles.js';
import { aluminumSectionProfile } from '../profiles/aluminumSection.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { clippedTreadArea, lensSupport } from './checkerPlateClip.js';
import { STEEL_CHECKER_SHEETS } from './steelCheckerPlateData.js';

interface TreadDimensions {
  readonly radius: number;
  readonly footWidth: number;
  readonly crestWidth: number;
  readonly rise: number;
}

interface TreadGrid extends TreadDimensions {
  readonly angle: number;
  readonly pitchX: number;
  readonly pitchY: number;
  readonly firstX: number;
  readonly firstY: number;
  readonly secondY: number;
}

interface TreadFootprint {
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly xExtent: number;
  readonly yExtent: number;
}

interface CheckerPlate {
  readonly thickness: number;
  readonly grid: TreadGrid;
  readonly batches: readonly TreadBatch[];
}

interface TreadBatch {
  readonly angle: number;
  readonly cut: boolean;
  readonly sites: SteelProfilePoint[];
}

type TreadSite = 'complete' | 'across' | 'along' | 'corner' | 'out' | 'uncertain';

interface TreadLevel {
  readonly center: SteelProfilePoint;
  readonly z: number;
  readonly width: number;
  readonly radius: number;
  readonly angle: number;
}

const maximumTreads = MAX_PATTERN_COUNT ** 2;
// Match the solid Boolean floor used to accept each individual clipped tool.
const minimumBooleanVolumeMm3 = 1e-9;
const rows: readonly CatalogItemRow[] = STEEL_CHECKER_SHEETS.map(([thickness, width, length, plated]) => ({
  key: `checker-plate-${thickness}-${width}-${length}-${plated ? 'plated' : 'uncoated'}`,
  size: `縞板${plated ? '（めっき）' : ''} / ${thickness}×${width}×${length} mm`,
  dims: { thickness, width, length }, standardLabel: '公表寸法・縞の実測', materialLabel: '鋼',
  densityMaterialId: 'steel',
  evidence: { title: CATALOG_EVIDENCE_TITLES.checkerPlate, edition: null, reference: '', locator: '定型縞板寸法表' },
  verified: false, verification: 'unverified', note: '縞は実測値で再現して板の縁で切ります。接するだけの縞や、残る部分が小さすぎる入力は確定できません。',
  steelStock: { section: '縞板', ...(plated ? { finish: 'めっき' } : {}), availability: 'marked', geometry: 'measured' },
}));

function readGrid(text: string): TreadGrid | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value) || value.length !== 10) return null;
    const numbers: readonly unknown[] = value;
    if (!numbers.every((part): part is number => typeof part === 'number' && Number.isFinite(part))) return null;
    const [radius, footWidth, crestWidth, rise, pitchX, pitchY, firstX, firstY, secondY, angleDegrees] = numbers;
    if ([radius, footWidth, crestWidth, rise, pitchX, pitchY].some((n) => n <= SKETCH_TOLERANCE_MM)
      || footWidth >= 2 * radius || crestWidth > footWidth
      || angleDegrees <= 0 || angleDegrees >= 90) return null;
    return { radius, footWidth, crestWidth, rise, pitchX, pitchY, firstX, firstY, secondY, angle: angleDegrees * Math.PI / 180 };
  } catch {
    return null;
  }
}

function footprint(grid: TreadGrid): TreadFootprint {
  const halfWidth = grid.footWidth / 2;
  const halfLength = Math.sqrt(halfWidth * (2 * grid.radius - halfWidth));
  const cosine = Math.cos(grid.angle);
  const sine = Math.sin(grid.angle);
  return { halfLength, halfWidth, xExtent: halfLength * cosine + halfWidth * sine,
    yExtent: halfLength * sine + halfWidth * cosine };
}

function separated([dx, dy]: SteelProfilePoint, angle: number, profile: TreadFootprint, opposite: boolean): boolean {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const rotation = opposite ? 2 * angle : 0;
  const relativeCosine = Math.abs(Math.cos(rotation));
  const relativeSine = Math.abs(Math.sin(rotation));
  const along = profile.halfLength * (1 + relativeCosine) + profile.halfWidth * relativeSine;
  const across = profile.halfWidth * (1 + relativeCosine) + profile.halfLength * relativeSine;
  return exceedsMagnitude(dx * cosine + dy * sine, along + SKETCH_TOLERANCE_MM)
    || exceedsMagnitude(-dx * sine + dy * cosine, across + SKETCH_TOLERANCE_MM);
}

function siteRange(phase: number, pitch: number, size: number, extent: number): readonly [number, number] {
  return [Math.ceil((-extent - phase) / pitch), Math.floor((size + extent - phase) / pitch)];
}

function siteKind(center: SteelProfilePoint, size: SteelProfilePoint, grid: TreadGrid, angle: number): TreadSite {
  const [x, y] = center;
  const [width, length] = size;
  const foot = { radius: grid.radius, width: grid.footWidth, angle };
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const xExtent = lensSupport(foot, cosine, sine);
  const yExtent = lensSupport(foot, sine, cosine);
  const tolerance = SKETCH_TOLERANCE_MM;
  const cutX = x - xExtent < tolerance || x + xExtent > width - tolerance;
  const cutY = y - yExtent < tolerance || y + yExtent > length - tolerance;
  if (!cutX && !cutY) return 'complete';
  const box = { minX: -x, maxX: width - x, minY: -y, maxY: length - y };
  const trimmedFoot = clippedTreadArea(box, foot);
  if (trimmedFoot.maximumGapMm < -tolerance) return 'out';
  if (!(trimmedFoot.areaMm2 > trimmedFoot.roundingAllowanceMm2 + tolerance ** 2)) return 'uncertain';
  // Inset the clipping rectangle by the sketch tolerance before checking the common crest core.
  const inset = { minX: box.minX + tolerance, maxX: box.maxX - tolerance,
    minY: box.minY + tolerance, maxY: box.maxY - tolerance };
  // Reducing radius and half-width equally also insets both circular boundaries without moving their centers.
  const crestWidth = grid.crestWidth - 2 * tolerance;
  const crestRadius = grid.radius - tolerance;
  if (crestWidth <= 0 || crestRadius === grid.radius) return 'uncertain';
  const crest = clippedTreadArea(inset, { radius: crestRadius, width: crestWidth, angle });
  const lowerArea = crest.areaMm2 - crest.roundingAllowanceMm2;
  if (!(lowerArea > tolerance ** 2 && lowerArea * grid.rise > minimumBooleanVolumeMm3)) return 'uncertain';
  return cutX && cutY ? 'corner' : cutX ? 'across' : 'along';
}

function clippedGrid(row: CatalogItemRow, grid: TreadGrid, profile: TreadFootprint): CheckerPlate | null {
  const { width = 0, length = 0, thickness = 0 } = row.dims;
  if (width <= 0 || length <= 0 || thickness <= 0 || magnitudeAtLeast(grid.secondY - grid.firstY, grid.pitchY)
    || ![grid.firstX, grid.firstY, grid.secondY].every(n => withinMagnitude(n, Math.max(width, length)))
    || !neighborSitesSeparate(grid, profile)) return null;
  const xRange = siteRange(grid.firstX, grid.pitchX, width, profile.xExtent);
  const firstYRange = siteRange(grid.firstY, grid.pitchY, length, profile.yExtent);
  const secondYRange = siteRange(grid.secondY, grid.pitchY, length, profile.yExtent);
  const across = xRange[1] - xRange[0] + 1;
  const along = Math.max(firstYRange[1] - firstYRange[0] + 1, secondYRange[1] - secondYRange[0] + 1);
  if (!(across >= 1 && along >= 1 && across * along <= maximumTreads)) return null;
  const layout = new Map<string, TreadBatch>();
  for (let ix = xRange[0]; ix <= xRange[1]; ix += 1) {
    const first = ix % 2 === 0;
    const band = first ? grid.firstY : grid.secondY;
    const angle = first ? grid.angle : -grid.angle;
    const [from, to] = first ? firstYRange : secondYRange;
    if (!addBand(layout, { ix, from, to, band, angle }, grid, [width, length])) return null;
  }
  return layout.size > 0 && layout.size <= MAX_PATTERN_COUNT ? { thickness, grid, batches: [...layout.values()] } : null;
}

interface TreadBand {
  readonly ix: number;
  readonly from: number;
  readonly to: number;
  readonly band: number;
  readonly angle: number;
}

function addBand(layout: Map<string, TreadBatch>, band: TreadBand, grid: TreadGrid, size: SteelProfilePoint): boolean {
  const { ix, from, to, band: phase, angle } = band;
  const x = grid.firstX + ix * grid.pitchX;
  for (let iy = from; iy <= to; iy += 1) {
    const y = phase + iy * grid.pitchY;
    const kind = siteKind([x, y], size, grid, angle);
    if (kind === 'uncertain') return false;
    if (kind !== 'out') {
      const key = batchKey(kind, [ix, iy], angle);
      let target = layout.get(key);
      if (target === undefined) {
        target = { angle, cut: kind !== 'complete', sites: [] };
        layout.set(key, target);
      }
      target.sites.push([x - size[0] / 2, y - size[1] / 2]);
    }
  }
  return true;
}

function batchKey(kind: Exclude<TreadSite, 'out' | 'uncertain'>, [ix, iy]: SteelProfilePoint, angle: number): string {
  if (kind === 'corner') return `corner/${ix}/${iy}`;
  if (kind === 'across') return `row/${ix}`;
  if (kind === 'along') return `column/${angle}/${iy}`;
  return `whole/${angle}`;
}

function neighborSitesSeparate(grid: TreadGrid, profile: TreadFootprint): boolean {
  const xNeighbors = Math.floor(2 * profile.xExtent / grid.pitchX);
  const yNeighbors = Math.floor(2 * profile.yExtent / grid.pitchY) + 1;
  if ((xNeighbors + 1) * (2 * yNeighbors + 1) > maximumTreads) return false;
  for (let ix = 0; ix <= xNeighbors; ix += 1) {
    const opposite = ix % 2 !== 0;
    for (let iy = -yNeighbors; iy <= yNeighbors; iy += 1) {
      if (ix === 0 && iy === 0) continue;
      const dy = iy * grid.pitchY + (opposite ? grid.secondY - grid.firstY : 0);
      const delta: SteelProfilePoint = [ix * grid.pitchX, dy];
      if (withinMagnitude(dy, 2 * profile.yExtent) && !separated(delta, grid.angle, profile, opposite)
        && (!opposite || !separated(delta, -grid.angle, profile, true))) return false;
    }
  }
  return true;
}

function readPlate(row: CatalogItemRow, values: Readonly<Record<string, string>>): CheckerPlate | null {
  const grid = readGrid(values.treads ?? '');
  if (grid === null) return null;
  return clippedGrid(row, grid, footprint(grid));
}

function appendTreadFace(start: SketchDocument, level: TreadLevel) {
  let sketch = start;
  const { center: [x, y], z, width, radius, angle } = level;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const sagitta = width / 2;
  const sweep = Math.acos((radius - sagitta) / radius) * 180 / Math.PI;
  const boundary = [1, -1].map((side) => {
    const offset = side * (radius - sagitta);
    const middle = side === 1 ? -90 : 90;
    const arc: SketchArcFeature = {
      kind: 'arc', id: nextFeatureId(sketch, 'arc'), name: nextFeatureName(sketch, 'arc'),
      planeId: FREE_WORK_PLANE_ID, construction: false, center: absoluteCoordinate(x - sine * offset, y + cosine * offset, z),
      radius: expression(radius), startAngle: expression(middle - sweep), endAngle: expression(middle + sweep),
      freeOrientation: { normal: absoluteCoordinate(0, 0, 1), xAxis: absoluteCoordinate(cosine, sine, 0) },
    };
    sketch = appendFeature(sketch, arc);
    return { featureId: arc.id };
  });
  const face: SketchFaceFeature = {
    kind: 'face', id: nextFeatureId(sketch, 'face'), name: nextFeatureName(sketch, 'face'),
    planeId: FREE_WORK_PLANE_ID, boundary, color: DEFAULT_FACE_COLOR,
  };
  return { sketch: appendFeature(sketch, face), ref: { sketchId: sketch.id, faceFeatureId: face.id } };
}

interface BatchShape {
  readonly plate: CheckerPlate;
  readonly batch: TreadBatch;
  readonly rectangle: ProfileLoops;
}

function appendBatch(document: PartDocument, body: string, sites: readonly SteelProfilePoint[], shape: BatchShape) {
  let sketch = activeSketch(document);
  const center = sites[0];
  if (center === undefined) return { document, body };
  const references = sites.length === 1 ? [] : sites.map(([x, y], index) => {
    const point = createPointFeature(sketch, absoluteCoordinate(x, y, 0));
    sketch = appendFeature(sketch, point);
    const reference: PointReference = { kind: 'point', pointId: point.id };
    return { slotId: `slot-${index + 1}`, reference };
  });
  const { plate: { thickness, grid: { radius, footWidth, crestWidth, rise } }, batch: { angle, cut }, rectangle } = shape;
  const bottom = appendTreadFace(sketch, { center, z: thickness, width: footWidth, radius, angle });
  const top = appendTreadFace(bottom.sketch, { center, z: thickness + rise, width: crestWidth, radius, angle });
  const tool: RuledFeature = {
    id: nextSolidId(document, 'ruled'), name: nextSolidName(document, 'ruled'), suppressed: false, kind: 'ruled',
    first: { kind: 'sketchFace', ref: bottom.ref }, second: { kind: 'sketchFace', ref: top.ref },
    twist: expression(0), sphereSegments: 24,
  };
  const drawn = appendSolid(replaceSketch(document, top.sketch), tool);
  const prepared = cut ? clipTread(drawn, tool.id, rectangle, thickness + rise) : { document: drawn, body: tool.id };
  const seed = appendBoolean(prepared.document, 'union', body, prepared.body);
  if (sites.length === 1) return { document: seed.document, body: seed.feature.id };
  const repeat: PatternFeature = {
    id: nextSolidId(seed.document, 'pointPattern'), name: nextSolidName(seed.document, 'pointPattern'),
    suppressed: false, kind: 'pattern', sourceFeatureId: seed.feature.id,
    placement: { kind: 'points', nextSlotSerial: references.length + 1, points: references },
  };
  return { document: appendSolid(seed.document, repeat), body: repeat.id };
}

function clipTread(document: PartDocument, body: string, rectangle: ProfileLoops, height: number) {
  const cutter = appendProfileSection(document, rectangle, expression(height));
  const clipped = appendBoolean(cutter.document, 'intersect', body, cutter.feature.id);
  return { document: clipped.document, body: clipped.feature.id };
}

function buildPlate(row: CatalogItemRow, plate: CheckerPlate): PartDocument | null {
  const { width = 0, length = 0 } = row.dims;
  const rectangle = aluminumSectionProfile({ kind: 'flatBar', thickness: width, height: length });
  if (rectangle === null) return null;
  const base = buildProfileSection({ segments: rectangle.segments, holes: [] }, expression(plate.thickness));
  let next = { document: base, body: base.solids[0].id };
  for (const batch of plate.batches) {
    const { sites } = batch;
    // Pattern tools are creation features. The clipped individual Boolean must be checked before its own union.
    const batchSize = batch.cut ? 1 : MAX_PATTERN_COUNT;
    for (let from = 0; from < sites.length; from += batchSize) {
      next = appendBatch(next.document, next.body, sites.slice(from, from + batchSize), { plate, batch, rectangle });
    }
  }
  return withName(next.document, row.size);
}

export const STEEL_CHECKER_PLATE_FAMILY: CatalogFamily = {
  id: 'steel-checker-plate-measured', kindKey: 'catalog.steel.checkerPlate', group: 'steel',
  catalogRevision: 'steel-checker-sheet-stock-1', generatorRevision: 'steel-checker-measured-1',
  rows, stock: 'count', diagram: 'flatPlate',
  options: [{ key: 'treads', kind: 'structuredText', labelKey: 'catalog.steel.checkerTreads',
    defaultValue: '', guideKey: 'catalog.steel.checkerTreadGuide' }],
  partName: row => row.size,
  invalidOptionFields: (row, values) => readPlate(row, values) === null ? ['treads'] : [],
  build(row, values) {
    const plate = readPlate(row, values);
    return plate === null ? null : buildPlate(row, plate);
  },
  nominalVolume: () => null,
};
