import { withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily, CatalogItemRow } from '../../types.js';
import { sectionCatalogRow } from './stockFamilies.js';
import { KP_REFERENCE, VDP_REFERENCE, QLDP_REFERENCE } from './sourcedDeckProfiles.js';

const deckProfiles = { KP: KP_REFERENCE, VDP: VDP_REFERENCE, QLDP: QLDP_REFERENCE };
const supplierRows = [
  { heading: 'QLDP', finish: 'カラー' }, { heading: 'QLDP', finish: 'メッキ' },
  { heading: 'KP', finish: '黒' }, { heading: 'KP', finish: 'カラー' }, { heading: 'KP', finish: 'メッキ' },
  { heading: 'VDP', finish: 'カラー' }, { heading: 'VDP', finish: 'メッキ' },
] as const;
const deckRows = new Map(supplierRows.map(({ heading, finish }) => {
  const shape = deckProfiles[heading];
  const record = {
    id: `deck-${heading}-${finish}`, heading, page: 'c' as const, locator: `${heading} / ${finish}`,
    callout: `1.2×${shape.workingWidth}×${shape.height}`, finish, grade: null,
    dimensions: { width: shape.outsideWidth, height: shape.height, thickness: 1.2, workingWidth: shape.workingWidth },
  };
  const row = sectionCatalogRow(record, 'referenceDesign', '実断面と一致する場合に参照断面を選びます。');
  return [row.key, { row, shape }] as const;
}));

function referenceShape(row: CatalogItemRow) {
  return deckRows.get(row.key)?.shape;
}

function selectedShape(row: CatalogItemRow, selection: string | undefined) {
  const shape = referenceShape(row);
  return shape === undefined || shape.variant !== selection ? null : shape;
}

const partName: CatalogFamily['partName'] = (row, values) =>
  `${row.size} ${deckRows.get(row.key)?.shape.variant ?? ''} 長さ${lengthText(values)}`;

export const X14_DECK_FAMILY: CatalogFamily = {
  id: 'x14-deck-sections',
  group: 'steel',
  kindKey: 'catalog.x14.deck',
  catalogRevision: 'x14-deck-2026-12-r1',
  generatorRevision: 'x14-deck-profile-1',
  rows: [...deckRows.values()].map(({ row }) => row),
  options: [lengthOptionSpec('1000'), { key: 'profileSelection', kind: 'choice', labelKey: 'catalog.x14.designProfile',
    defaultValue: '', choices: Object.values(deckProfiles).map(profile => profile.variant),
    choicePlaceholderKey: 'catalog.x14.selectReferenceProfile',
    rowChoices: (row) => {
      const shape = referenceShape(row);
      return shape === undefined ? [] : [shape.variant];
    } }],
  stock: 'linear',
  diagram: null,
  partName,
  invalidOptionFields(row, values) {
    if (steelLength(values.length ?? '') === null) return ['length'];
    return selectedShape(row, values.profileSelection) === null ? ['profileSelection'] : [];
  },
  build(row, values) {
    const shape = selectedShape(row, values.profileSelection);
    const length = steelLength(values.length ?? '');
    return shape === null || length === null ? null : withName(buildProfileSection(shape, length), partName(row, values));
  },
  nominalVolume(row, values) {
    const shape = selectedShape(row, values.profileSelection);
    const length = steelLength(values.length ?? '');
    return shape === null || length === null ? null : shape.areaMm2 * length.value;
  },
};
