import { withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily } from '../../types.js';
import { sourcedRolledSection } from './sourcedRolledSections.js';
import { sectionCatalogRow } from './stockFamilies.js';

const alternatives = ['JIS G 3192 t₂=16.5 mm (r₁=18, r₂=9)', 'JIS G 3192 t₂=20 mm (r₁=24, r₂=12)'] as const;
const profileSizes = ['[ 380×100×13×16.5', '[ 380×100×13×20'] as const;
const supplier = sectionCatalogRow({
  id: 'channel-SS400-13×380×100-黒', page: 'b', heading: 'U　SS400', callout: '13×380×100',
  grade: 'SS400', finish: '黒', locator: 'U SS400 / 13×380×100 / 黒',
  dimensions: { width: 100, height: 380, webThickness: 13 },
}, 'referenceDesign', 'フランジ厚の実寸を確かめて参照断面を選択します。');

function selected(values: Readonly<Record<string, string>>) {
  const variant = alternatives.findIndex((choice) => choice === values.profileSelection);
  const length = steelLength(values.length ?? '');
  if (variant === -1 || length === null) return null;
  const section = sourcedRolledSection('channel', profileSizes[variant]);
  return section === null ? null : { section, length };
}

const partName: CatalogFamily['partName'] = (row, values) => `${row.size} ${values.profileSelection ?? ''} 長さ${lengthText(values)}`;

export const X14_CHANNEL_DESIGN_FAMILY: CatalogFamily = {
  id: 'x14-channel-designs', group: 'steel', kindKey: 'catalog.x14.channelDesigns', catalogRevision: 'x14-channel-2026-12-r1',
  generatorRevision: 'x14-channel-design-1', stock: 'linear', diagram: null, partName,
  rows: [supplier],
  options: [lengthOptionSpec('1000'), { key: 'profileSelection', kind: 'choice', labelKey: 'catalog.x14.designProfile',
    defaultValue: '', choices: ['', ...alternatives] }],
  invalidOptionFields(_row, values) {
    if (steelLength(values.length ?? '') === null) return ['length'];
    return selected(values) === null ? ['profileSelection'] : [];
  },
  build(row, values) {
    const geometry = selected(values);
    return geometry === null ? null : withName(buildProfileSection(geometry.section, geometry.length), partName(row, values));
  },
  nominalVolume(_row, values) {
    const geometry = selected(values);
    return geometry === null ? null : geometry.section.areaMm2 * geometry.length.value;
  },
};
