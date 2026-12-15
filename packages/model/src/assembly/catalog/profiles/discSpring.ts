import { withinMagnitude } from '../../../numericTolerance.js';
import type { PartDocument } from '../../../part/types.js';
import { buildSteppedShaftSection, exactSectionCoordinate } from './steppedShaft.js';

export interface DiscSpringDimensions {
  readonly innerDiameter: number;
  readonly outerDiameter: number;
  readonly thickness: number;
  readonly freeHeight: number;
  readonly effectiveHeight: number;
}

type ProfilePoint = readonly [radius: number, height: number];

/** The simple section has square ends and a constant thickness normal to its slant. */
function freeHeightAt(angle: number, width: number, thickness: number): number {
  return (width - thickness * Math.sin(angle)) * Math.tan(angle) + thickness * Math.cos(angle);
}

function exactSectionAngle(width: number, thickness: number, freeHeight: number): number | null {
  // F'(angle) cos²(angle) = w - t(3 sin(angle) - 2 sin³(angle)); the maximum coefficient is √2.
  if (width <= Math.SQRT2 * thickness || freeHeight <= thickness) return null;
  let low = 0;
  let high = Math.atan2(freeHeight, width - thickness);
  for (let step = 0; step < 57; step += 1) {
    const probe = (high + low) / 2;
    if (freeHeightAt(probe, width, thickness) < freeHeight) low = probe;
    else high = probe;
  }
  return (high + low) / 2;
}

function matchesSection(run: number, rise: number, radialWall: number, axialWall: number,
  dimensions: DiscSpringDimensions): boolean {
  if (run <= 0 || rise <= 0 || radialWall <= 0 || axialWall <= 0) return false;
  const hypotenuse = Math.hypot(run, rise);
  const normalThickness = (radialWall * rise + axialWall * run) / hypotenuse;
  const tipOffset = (radialWall * run - axialWall * rise) / hypotenuse;
  const tolerance = 32 * Number.EPSILON * Math.max(dimensions.outerDiameter, dimensions.freeHeight);
  return Number.isFinite(normalThickness) && Number.isFinite(tipOffset) && Number.isFinite(tolerance)
    && withinMagnitude(normalThickness - dimensions.thickness, tolerance) && withinMagnitude(tipOffset, tolerance);
}

/** Nominal free section. Published effective height is retained separately as a catalog value. */
export function discSpringSection(dimensions: DiscSpringDimensions): readonly ProfilePoint[] | null {
  const { innerDiameter, outerDiameter, thickness, freeHeight, effectiveHeight } = dimensions;
  if (![innerDiameter, outerDiameter, thickness, freeHeight, effectiveHeight].every(value => Number.isFinite(value) && value > 0)
    || outerDiameter <= innerDiameter || effectiveHeight >= freeHeight) return null;
  const inner = innerDiameter / 2, outer = outerDiameter / 2;
  if (inner <= 0 || inner >= outer) return null;
  const angle = exactSectionAngle(outer - inner, thickness, freeHeight);
  if (angle === null) return null;
  const radialWall = thickness * Math.sin(angle), axialWall = thickness * Math.cos(angle);
  const outerLower = outer - radialWall, innerUpper = inner + radialWall;
  const rise = freeHeight - axialWall;
  if (innerUpper <= inner || outerLower >= outer
    || !matchesSection(outerLower - inner, rise, outer - outerLower, axialWall, dimensions)
    || !matchesSection(outer - innerUpper, freeHeight - axialWall, innerUpper - inner, freeHeight - rise, dimensions)) return null;
  return [[inner, rise], [outerLower, 0], [outer, axialWall], [innerUpper, freeHeight]];
}

export function buildDiscSpringPart(dimensions: DiscSpringDimensions, name: string): PartDocument | null {
  const section = discSpringSection(dimensions);
  return section === null ? null : buildSteppedShaftSection(section, name, exactSectionCoordinate);
}
