import { evaluateExpression } from '@pointercad/expression';

import { SKETCH_TOLERANCE_MM } from '../../../../sketch/vec3.js';
import { withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import { measuredParallelChannelProfile } from './sectionGeometry.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily } from '../../types.js';
import { sectionCatalogRow } from './stockFamilies.js';

const WIDTH = 50;
const HEIGHT = 100;
const WEB = 4.9;
const FLANGE = 5;
const row = sectionCatalogRow({ id: 'x14-parallel-channel-ss400-4.9x100x50', page: 'b', heading: '等厚U　SS400',
  locator: 'HTML table 1, row 1, cell 2', callout: '4.9×100×50', grade: 'SS400', finish: null,
  dimensions: { width: WIDTH, height: HEIGHT, webThickness: WEB, flangeThickness: FLANGE } }, 'measured', '内隅と端部の実測半径を指定します。');

function dimension(input: string | undefined): number {
  const result = evaluateExpression(input ?? '');
  return result.ok && Number.isFinite(result.value.value) && result.value.value > 0 ? result.value.value : NaN;
}

function geometry(values: Readonly<Record<string, string>>) {
  const inside = dimension(values.rootRadius);
  const tip = dimension(values.tipRadius);
  const length = steelLength(values.length ?? '');
  if (length === null || !Number.isFinite(inside) || !Number.isFinite(tip)
      || tip > FLANGE || 2 * inside >= HEIGHT - 2 * FLANGE || inside + tip >= WIDTH - WEB) return null;
  const profile = measuredParallelChannelProfile(HEIGHT, WIDTH, WEB, FLANGE, inside, tip);
  if (profile.segments.some(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1]) <= SKETCH_TOLERANCE_MM)) return null;
  return { profile, length };
}

const partName: CatalogFamily['partName'] = (row, values) => `${row.size} 長さ${lengthText(values)}`;
export const X14_PARALLEL_CHANNEL_FAMILY: CatalogFamily = {
  id: 'x14-parallel-channel', group: 'steel', kindKey: 'catalog.x14.parallelChannel', catalogRevision: 'x14-parallel-2026-12-r1',
  generatorRevision: 'x14-parallel-measured-1', stock: 'linear', diagram: null, partName,
  rows: [row],
  options: [lengthOptionSpec('1000'),
    { key: 'rootRadius', kind: 'lengthExpression', labelKey: 'catalog.x14.parallelRoot', defaultValue: '' },
    { key: 'tipRadius', kind: 'lengthExpression', labelKey: 'catalog.x14.parallelTip', defaultValue: '' },
  ],
  invalidOptionFields(_row, values) {
    if (steelLength(values.length ?? '') === null) return ['length'];
    return geometry(values) === null ? ['rootRadius', 'tipRadius'] : [];
  },
  build(row, values) {
    const measured = geometry(values);
    return measured === null ? null : withName(buildProfileSection(measured.profile, measured.length), partName(row, values));
  },
  nominalVolume(_row, values) {
    const measured = geometry(values);
    return measured === null ? null : measured.profile.areaMm2 * measured.length.value;
  },
};
