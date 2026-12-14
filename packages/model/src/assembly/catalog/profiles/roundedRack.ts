import type { SteelProfilePoint, SteelProfileSegment } from '../../standard/steelSectionProfiles.js';
import { buildProfileSection } from '../../standard/profileExtrusion.js';
import { withName } from '../../standard/partPrimitives.js';
import { expressionValueFromNumber } from '@pointercad/expression';

export interface RackReferenceInput {
  readonly module: number;
  readonly teeth: number;
  readonly pressureAngle: number;
  readonly addendum: number;
  readonly dedendum: number;
  readonly rootRadius: number;
}

export function roundedRack(input: RackReferenceInput, back: number): readonly SteelProfileSegment[] | null {
  const { module, teeth, pressureAngle, addendum, dedendum, rootRadius } = input;
  if (![module, pressureAngle, addendum, dedendum, rootRadius, back].every(value => Number.isFinite(value) && value > 0)
    || !Number.isInteger(teeth) || teeth < 4 || teeth > 120 || pressureAngle >= 90 || back > 1000) return null;
  const angle = pressureAngle * Math.PI / 180;
  const pitch = Math.PI * module;
  const halfRoot = pitch / 4 + dedendum * Math.tan(angle);
  const halfTip = pitch / 4 - addendum * Math.tan(angle);
  const offset = rootRadius * Math.tan((Math.PI / 2 - angle) / 2);
  const root = -dedendum;
  const length = pitch * teeth;
  if (halfTip <= 0 || halfRoot + offset >= pitch / 2 || root + rootRadius * (1 - Math.sin(angle)) >= addendum) return null;
  const segments: SteelProfileSegment[] = [];
  let last: SteelProfilePoint = [0, root];
  function line(to: SteelProfilePoint) {
    segments.push({ kind: 'line', from: last, to });
    last = to;
  }
  function fillet(x: number, startAngle: number, endAngle: number) {
    const center: SteelProfilePoint = [x, root + rootRadius];
    const point = (angle: number): SteelProfilePoint => [x + rootRadius * Math.cos(angle), center[1] + rootRadius * Math.sin(angle)];
    const from = point(startAngle);
    const to = point(endAngle);
    line(from);
    segments.push({ kind: 'arc', from, to, center, radius: rootRadius, startAngle, endAngle });
    last = to;
  }
  for (let i = 0; i < teeth; i += 1) {
    const center = (i + 0.5) * pitch;
    fillet(center - halfRoot - offset, -Math.PI / 2, -angle);
    line([center - halfTip, addendum]);
    line([center + halfTip, addendum]);
    fillet(center + halfRoot + offset, angle - Math.PI, -Math.PI / 2);
  }
  line([length, root]);
  line([length, root - back]);
  line([0, root - back]);
  line([0, root]);
  return segments.reverse().map((segment): SteelProfileSegment => segment.kind === 'line'
    ? { ...segment, from: segment.to, to: segment.from }
    : { ...segment, from: segment.to, to: segment.from, startAngle: segment.endAngle, endAngle: segment.startAngle });
}

export function roundedRackArea(segments: readonly SteelProfileSegment[]): number {
  return Math.abs(segments.reduce((sum, segment) => {
    const { from: [x1, y1], to: [x2, y2] } = segment;
    if (segment.kind === 'line') return sum + x1 * y2 - y1 * x2;
    const [cx, cy] = segment.center;
    return sum + cx * (y2 - y1) - cy * (x2 - x1) + segment.radius ** 2 * (segment.endAngle - segment.startAngle);
  }, 0)) / 2;
}

export function buildRoundedRack(segments: readonly SteelProfileSegment[], width: number, name: string) {
  return withName(buildProfileSection({ segments, holes: [] }, expressionValueFromNumber(width)), name);
}
