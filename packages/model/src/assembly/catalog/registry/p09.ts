import { ALL_DEEP_GROOVE_BALL_BEARINGS } from '../../standard/bearings.js';
import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { CATALOG_FAMILY_ID } from '../familyIds.js';
import type { CatalogFamilyEntry } from '../types.js';

export const LEGACY_DEEP_GROOVE_PICKER_ROWS = ALL_DEEP_GROOVE_BALL_BEARINGS;

/** P-09 深溝玉軸受の従来の入口。窓には出さず、命令からだけ使う。族の本体はこの id・分類・種類の鍵を読む。 */
export const LEGACY_DEEP_GROOVE_ENTRY =
  { id: 'deep-groove-bearing-60-62-63', group: 'mechanical', kindKey: 'assembly.standardPart.deepGrooveBallBearing',
    commandOnly: true, axisMount: 'radial-ring',
    load: async () => (await import('../families/legacyDeepGrooveBearing.js')).LEGACY_DEEP_GROOVE_FAMILY } satisfies CatalogFamilyEntry;

/** 登録口が並べる P-09 の包み(包みの一覧の名前は包みの番号)。 */
export const THIN_OPEN_DEEP_GROOVE_ENTRY =
  { id: CATALOG_FAMILY_ID.thinOpenDeepGrooveBearing, group: 'mechanical', axisMount: 'radial-ring', kindKey: 'catalog.mechanical.kind.thinOpenDeepGrooveBearing',
    load: async () => (await import('../families/thinOpenDeepGrooveBearing.js')).THIN_OPEN_DEEP_GROOVE_FAMILY } satisfies CatalogFamilyEntry;

const SELF_ALIGNING_BALL_CYLINDRICAL_ENTRY =
  { id: CATALOG_FAMILY_ID.selfAligningBallCylindrical, group: 'mechanical', axisMount: 'radial-ring', kindKey: 'catalog.mechanical.kind.selfAligningBallCylindrical',
    load: async () => (await import('../families/cylindricalSelfAligningBearings.js')).SELF_ALIGNING_BALL_CYLINDRICAL } satisfies CatalogFamilyEntry;

const SELF_ALIGNING_ROLLER_CYLINDRICAL_ENTRY =
  { id: CATALOG_FAMILY_ID.selfAligningRollerCylindrical, group: 'mechanical', axisMount: 'radial-ring', kindKey: 'catalog.mechanical.kind.selfAligningRollerCylindrical',
    load: async () => (await import('../families/cylindricalSelfAligningBearings.js')).SELF_ALIGNING_ROLLER_CYLINDRICAL } satisfies CatalogFamilyEntry;

const STRAIGHT_SINTERED_BUSH_ENTRY =
  { id: CATALOG_FAMILY_ID.sinteredBushStraight, group: 'mechanical', axisMount: 'sintered-sleeve', kindKey: 'catalog.mechanical.kind.sinteredBushStraight',
    load: async () => (await import('../families/metricBushingEnvelopes.js')).STRAIGHT_SINTERED_BUSH } satisfies CatalogFamilyEntry;

const FLANGED_SINTERED_BUSH_ENTRY =
  { id: CATALOG_FAMILY_ID.sinteredBushFlanged, group: 'mechanical', axisMount: 'flanged-housing', kindKey: 'catalog.mechanical.kind.sinteredBushFlanged',
    load: async () => (await import('../families/sinteredFlangedBushing.js')).SINTERED_FLANGED_BUSHING } satisfies CatalogFamilyEntry;

const CLOSED_METRIC_LINEAR_BUSH_ENTRY =
  { id: CATALOG_FAMILY_ID.linearBushClosedMetric, group: 'mechanical', axisMount: 'shaft-sleeve', kindKey: 'catalog.mechanical.kind.linearBushClosedMetric',
    load: async () => (await import('../families/metricBushingEnvelopes.js')).CLOSED_METRIC_LINEAR_BUSH } satisfies CatalogFamilyEntry;

const OPEN_METRIC_LINEAR_BUSH_ENTRY =
  { id: CATALOG_FAMILY_ID.linearBushOpenMetric, group: 'mechanical', axisMount: 'not-applicable', kindKey: 'catalog.mechanical.kind.linearBushOpenMetric',
    load: async () => (await import('../families/openMetricLinearBush.js')).OPEN_METRIC_LINEAR_BUSH } satisfies CatalogFamilyEntry;

const CYLINDRICAL_THRUST_ROLLER_BEARING_ENTRY =
  { id: CATALOG_FAMILY_ID.cylindricalThrustRollerBearing, group: 'mechanical', axisMount: 'axial-bearing', kindKey: 'catalog.mechanical.kind.cylindricalThrustRollerBearing',
    load: async () => (await import('../families/cylindricalThrustRollerBearing.js')).CYLINDRICAL_THRUST_ROLLER_BEARING } satisfies CatalogFamilyEntry;

const SELF_ALIGNING_BALL_TAPERED_BORE_ENTRY =
  { id: CATALOG_FAMILY_ID.selfAligningBallTaperedBore, group: 'mechanical', axisMount: 'taper-bore', kindKey: 'catalog.mechanical.kind.selfAligningBallTaperedBore',
    load: async () => (await import('../families/taperedSelfAligningBallBearing.js')).SELF_ALIGNING_BALL_TAPERED_BORE } satisfies CatalogFamilyEntry;

const SELF_ALIGNING_ROLLER_TAPERED_BORE_IDENTITY = {
  id: CATALOG_FAMILY_ID.selfAligningRollerTaperedBore,
  kindKey: 'catalog.mechanical.kind.selfAligningRollerTaperedBore',
  title: CATALOG_EVIDENCE_TITLES.selfAligningRollerTaperedBore,
};

const SELF_ALIGNING_ROLLER_TAPERED_BORE_ENTRY = {
  id: SELF_ALIGNING_ROLLER_TAPERED_BORE_IDENTITY.id,
  group: 'mechanical',
  kindKey: SELF_ALIGNING_ROLLER_TAPERED_BORE_IDENTITY.kindKey,
  axisMount: 'taper-bore',
  load: async () => (await import('../families/taperedSelfAligningRollerBearing.js'))
    .createTaperedSelfAligningRollerBearing(SELF_ALIGNING_ROLLER_TAPERED_BORE_IDENTITY),
} satisfies CatalogFamilyEntry;

const SINGLE_ROW_TAPERED_ROLLER_BEARING_ENTRY = {
  id: CATALOG_FAMILY_ID.singleRowTaperedRollerBearing,
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.singleRowTaperedRollerBearing',
  axisMount: 'not-applicable',
  load: async () => (await import('../families/singleRowTaperedRollerBearing.js')).SINGLE_ROW_TAPERED_ROLLER_BEARING,
} satisfies CatalogFamilyEntry;

const SPHERICAL_THRUST_ROLLER_BEARING_ENTRY = {
  id: CATALOG_FAMILY_ID.sphericalThrustRollerBearing,
  group: 'mechanical',
  kindKey: 'catalog.mechanical.kind.sphericalThrustRollerBearing',
  axisMount: 'axial-bearing',
  load: async () => (await import('../families/sphericalThrustRollerBearing.js')).SPHERICAL_THRUST_ROLLER_BEARING,
} satisfies CatalogFamilyEntry;

export const P09_CATALOG_FAMILIES: readonly CatalogFamilyEntry[] = [
  SPHERICAL_THRUST_ROLLER_BEARING_ENTRY,
  SINGLE_ROW_TAPERED_ROLLER_BEARING_ENTRY,
  SELF_ALIGNING_ROLLER_TAPERED_BORE_ENTRY,
  SELF_ALIGNING_BALL_TAPERED_BORE_ENTRY,
  STRAIGHT_SINTERED_BUSH_ENTRY,
  FLANGED_SINTERED_BUSH_ENTRY,
  CLOSED_METRIC_LINEAR_BUSH_ENTRY,
  OPEN_METRIC_LINEAR_BUSH_ENTRY,
  CYLINDRICAL_THRUST_ROLLER_BEARING_ENTRY,
  LEGACY_DEEP_GROOVE_ENTRY, THIN_OPEN_DEEP_GROOVE_ENTRY,
  SELF_ALIGNING_BALL_CYLINDRICAL_ENTRY, SELF_ALIGNING_ROLLER_CYLINDRICAL_ENTRY,
];
