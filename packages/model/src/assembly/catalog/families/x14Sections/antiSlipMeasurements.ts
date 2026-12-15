import { SKETCH_TOLERANCE_MM } from '../../../../sketch/vec3.js';
import type { SteelProfilePoint } from '../../../standard/steelSectionProfiles.js';
import { measuredNumber, readMeasuredJson } from './measuredRailOutline.js';

type Sample = readonly [radius: number, lower: number, upper: number];
export interface AntiSlipPlateSize {
  readonly width: number;
  readonly length: number;
  readonly thickness: number;
}

export interface AntiSlipGeometry {
  readonly centers: readonly SteelProfilePoint[];
  readonly addition: readonly SteelProfilePoint[];
  readonly removal: readonly SteelProfilePoint[];
  readonly volumeMm3: number;
}

function valuesOf(value: unknown, count: number): value is readonly number[] {
  return Array.isArray(value) && value.length === count && value.every(measuredNumber);
}

function measuredSection(raw: unknown, thickness: number): readonly Sample[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 48 || !raw.every((entry) => valuesOf(entry, 3))) return null;
  const section = raw as unknown as readonly Sample[];
  const [, outsideLower, outsideUpper] = section[section.length - 1];
  if (outsideLower !== 0 || outsideUpper !== thickness) return null;
  if (!section.some(([, , height]) => height > thickness + SKETCH_TOLERANCE_MM)) return null;
  if (section.some(([radius, lower, upper], index) => radius <= SKETCH_TOLERANCE_MM || lower < 0
    || upper < thickness || upper - lower <= SKETCH_TOLERANCE_MM
    || (index > 0 && radius - section[index - 1][0] <= SKETCH_TOLERANCE_MM))) return null;
  return section;
}

// A fully expanded [x,y] needs at least six JSON characters including its separator.
const MAX_EXPLICIT_POSITIONS = Math.floor(12000 / 6);

function measuredCenters(raw: unknown, size: AntiSlipPlateSize, outside: number): readonly SteelProfilePoint[] | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { centers, rows } = raw as Record<string, unknown>;
  const result: SteelProfilePoint[] = [];
  if (Array.isArray(centers) && rows === undefined) {
    const entries: readonly unknown[] = centers;
    if (entries.length > MAX_EXPLICIT_POSITIONS) return null;
    for (const entry of entries) {
      if (!valuesOf(entry, 2)) return null;
      result.push([entry[0], entry[1]]);
    }
  } else if (Array.isArray(rows) && centers === undefined) {
    const entries: readonly unknown[] = rows;
    for (const row of entries) {
      if (!valuesOf(row, 4)) return null;
      const [x, start, pitch, count] = row;
      if (!Number.isSafeInteger(count) || count < 1 || pitch < 0 || result.length + count > MAX_EXPLICIT_POSITIONS
        || (count > 1 && pitch <= 2 * outside) || start + (count - 1) * pitch >= size.length - outside) return null;
      for (let index = 0; index < count; index++) result.push([x, start + index * pitch]);
    }
  } else {
    return null;
  }
  return result.length > 0 && disjointCenters(result, size, outside) ? result : null;
}

function disjointCenters(centers: readonly SteelProfilePoint[], size: AntiSlipPlateSize, radius: number): boolean {
  const minimum = 2 * radius + SKETCH_TOLERANCE_MM;
  const bins = new Map<string, SteelProfilePoint[]>();
  for (const center of centers) {
    const [x, y] = center;
    if (x - radius <= SKETCH_TOLERANCE_MM || size.width - x - radius <= SKETCH_TOLERANCE_MM
      || y - radius <= SKETCH_TOLERANCE_MM || size.length - y - radius <= SKETCH_TOLERANCE_MM) return false;
    const horizontal = Math.floor(x / minimum), vertical = Math.floor(y / minimum);
    for (let dh = -1; dh <= 1; dh++) {
      for (let dv = -1; dv <= 1; dv++) {
        const previous = bins.get(`${horizontal + dh},${vertical + dv}`) ?? [];
        if (previous.some(([px, py]) => Math.hypot(px - x, py - y) <= minimum)) return false;
      }
    }
    const key = `${horizontal},${vertical}`;
    const bin = bins.get(key) ?? [];
    bin.push(center);
    bins.set(key, bin);
  }
  return true;
}

function sectionVolume(section: readonly Sample[]): number {
  let volume = 0;
  for (let index = 1; index < section.length; index++) {
    const [r0, lower0, upper0] = section[index - 1];
    const [r1, lower1, upper1] = section[index];
    const h0 = upper0 - lower0, h1 = upper1 - lower1;
    volume += (r1 - r0) * ((2 * r0 + r1) * h0 + (r0 + 2 * r1) * h1);
  }
  return Math.PI / 3 * volume;
}

export function antiSlipGeometry(input: string | undefined, size: AntiSlipPlateSize): AntiSlipGeometry | null {
  const data = readMeasuredJson(input);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const section = measuredSection(record.section, size.thickness);
  if (section === null) return null;
  const opening = section[0][0], outside = section[section.length - 1][0];
  const centers = measuredCenters(record, size, outside);
  if (centers === null) return null;
  const descending = [...section].reverse();
  // Boolean tool extensions are outside the physical stock.
  const toolTop = Math.max(...section.map(([, , top]) => top)) + 1;
  const addition: readonly SteelProfilePoint[] = [[opening, 0], [outside, 0], ...descending.map(
    ([r, , z]): SteelProfilePoint => [r, z])];
  const removal: readonly SteelProfilePoint[] = [[0, -1], [outside, -1], ...descending.map(
    ([r, z]): SteelProfilePoint => [r, z]), [opening, toolTop], [0, toolTop]];
  const replaced = Math.PI * outside ** 2 * size.thickness;
  const volumeMm3 = size.width * size.length * size.thickness + centers.length * (sectionVolume(section) - replaced);
  return Number.isFinite(volumeMm3) && volumeMm3 > 0 ? { centers, addition, removal, volumeMm3 } : null;
}
