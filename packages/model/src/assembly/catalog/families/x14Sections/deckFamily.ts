import { withName } from '../../../standard/partPrimitives.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily, CatalogItemRow } from '../../types.js';
import { sectionCatalogRow } from './stockFamilies.js';
import { DECK_25X650_REFERENCE, DECK_50X600_REFERENCE, DECK_50X614_REFERENCE } from './sourcedDeckProfiles.js';

/** 山高×働き幅(mm)で引く参照断面。 */
const deckProfiles = { '25x650': DECK_25X650_REFERENCE, '50x614': DECK_50X614_REFERENCE, '50x600': DECK_50X600_REFERENCE };
const supplierRows = [
  { profile: '50x600', finish: 'カラー' }, { profile: '50x600', finish: 'メッキ' },
  { profile: '25x650', finish: '黒' }, { profile: '25x650', finish: 'カラー' }, { profile: '25x650', finish: 'メッキ' },
  { profile: '50x614', finish: 'カラー' }, { profile: '50x614', finish: 'メッキ' },
] as const;
const deckRows = new Map(supplierRows.map(({ profile, finish }) => {
  const shape = deckProfiles[profile];
  const heading = `デッキプレート ${shape.variant}`;
  const record = {
    id: `deck-${profile}-${finish}`, heading, page: 'c' as const, locator: `${heading} / ${finish}`,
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

/** 参照断面(山高・働き幅)は呼びに入っているので、名前には重ねて書かない。 */
const partName: CatalogFamily['partName'] = (row, values) => `${row.size} 長さ${lengthText(values)}`;

export const X14_DECK_FAMILY: CatalogFamily = {
  id: 'x14-deck-sections',
  group: 'steel',
  kindKey: 'catalog.x14.deck',
  catalogRevision: 'x14-deck-2026-12-r1',
  generatorRevision: 'x14-deck-profile-1',
  rows: [...deckRows.values()].map(({ row }) => row),
  options: [lengthOptionSpec('1000'), { key: 'profileSelection', kind: 'choice', labelKey: 'catalog.x14.designProfile',
    defaultValue: '', choices: Object.values(deckProfiles).map(({ variant }) => variant),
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
