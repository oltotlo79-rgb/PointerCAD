import { CATALOG_FAMILY_ID } from '@pointercad/model';
import type { CatalogRegistry } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import { familyKindKey, type FamilyPickerCategory } from './catalogFamilyChoices.js';

const MECHANICAL_GROUPS = [
  ['catalog.familyGroup.bearings', [CATALOG_FAMILY_ID.camFollowerStudMetric, CATALOG_FAMILY_ID.wrappedBush, CATALOG_FAMILY_ID.rollerFollowerYokeMetric,
    CATALOG_FAMILY_ID.sinteredBushStraight,
    CATALOG_FAMILY_ID.sinteredBushFlanged,
    CATALOG_FAMILY_ID.linearBushClosedMetric,
    CATALOG_FAMILY_ID.linearBushOpenMetric,
    CATALOG_FAMILY_ID.cylindricalThrustRollerBearing,
    CATALOG_FAMILY_ID.sphericalThrustRollerBearing,
    CATALOG_FAMILY_ID.selfAligningRollerTaperedBore,
    CATALOG_FAMILY_ID.selfAligningBallTaperedBore,
    CATALOG_FAMILY_ID.singleRowTaperedRollerBearing,
    CATALOG_FAMILY_ID.selfAligningBallCylindrical,
    CATALOG_FAMILY_ID.selfAligningRollerCylindrical,
    CATALOG_FAMILY_ID.thinOpenDeepGrooveBearing, CATALOG_FAMILY_ID.angularContactBallBearing, CATALOG_FAMILY_ID.thrustBallBearingFlatSeat, CATALOG_FAMILY_ID.cylindricalRollerBearingNu,
    CATALOG_FAMILY_ID.cylindricalRollerBearingNj, CATALOG_FAMILY_ID.cylindricalRollerBearingNup, CATALOG_FAMILY_ID.cylindricalRollerBearingN,
    CATALOG_FAMILY_ID.cylindricalRollerBearingNf, CATALOG_FAMILY_ID.needleRollerBearingRna]],
  ['catalog.familyGroup.screws', [CATALOG_FAMILY_ID.crossRecessedPanHeadScrew, CATALOG_FAMILY_ID.crossRecessedCountersunkScrew,
    CATALOG_FAMILY_ID.socketHeadCapScrew, CATALOG_FAMILY_ID.countersunkSocketScrew, CATALOG_FAMILY_ID.hexBoltMain, CATALOG_FAMILY_ID.buttonHeadSocketScrew,
    CATALOG_FAMILY_ID.crossRecessedCheeseHeadScrew, CATALOG_FAMILY_ID.setScrewCupPoint, CATALOG_FAMILY_ID.setScrewFlatPoint, CATALOG_FAMILY_ID.setScrewDogPoint, CATALOG_FAMILY_ID.setScrewConePoint]],
  ['catalog.familyGroup.nuts', [CATALOG_FAMILY_ID.hexNutStyle1Extended, CATALOG_FAMILY_ID.hexNutStyle2, CATALOG_FAMILY_ID.hexNutThin, CATALOG_FAMILY_ID.flangeNut,
    CATALOG_FAMILY_ID.squareNut]],
  ['catalog.familyGroup.washers', [CATALOG_FAMILY_ID.plainWasherNormal, CATALOG_FAMILY_ID.plainWasherSmall, CATALOG_FAMILY_ID.plainWasherLarge, CATALOG_FAMILY_ID.springWasherNumber2, CATALOG_FAMILY_ID.springWasherNumber3]],
  ['catalog.familyGroup.pins', [CATALOG_FAMILY_ID.parallelPin, CATALOG_FAMILY_ID.taperPin, CATALOG_FAMILY_ID.splitPin]],
  ['catalog.familyGroup.rivets', [CATALOG_FAMILY_ID.coldCountersunkRivet90, CATALOG_FAMILY_ID.coldCountersunkRivet75]],
  ['catalog.familyGroup.keys', [CATALOG_FAMILY_ID.parallelKeySquare,
    CATALOG_FAMILY_ID.woodruffKeyRoundBottom, CATALOG_FAMILY_ID.woodruffKeyFlatBottom, CATALOG_FAMILY_ID.headlessTaperKey]],
  ['catalog.familyGroup.retainingRings', [CATALOG_FAMILY_ID.eRing, CATALOG_FAMILY_ID.cRingShaft, CATALOG_FAMILY_ID.cRingBore,
    CATALOG_FAMILY_ID.retainingGrooveShaft]],
  ['catalog.familyGroup.springs', [CATALOG_FAMILY_ID.compressionSpring, CATALOG_FAMILY_ID.discSpring,
    CATALOG_FAMILY_ID.openExtensionSpringMeasured, CATALOG_FAMILY_ID.torsionSpringArmsMeasured]],
  ['catalog.familyGroup.seals', [CATALOG_FAMILY_ID.oilSealSpecified, CATALOG_FAMILY_ID.oRingP, CATALOG_FAMILY_ID.oRingG]],
  ['catalog.familyGroup.transmission', [CATALOG_FAMILY_ID.timingPulleyTrapezoidal, CATALOG_FAMILY_ID.timingPulleyJisH, CATALOG_FAMILY_ID.classicalVPulley, CATALOG_FAMILY_ID.measuredRibbedPulley, CATALOG_FAMILY_ID.measuredSprocket,
    CATALOG_FAMILY_ID.spurGearSpecified,
    CATALOG_FAMILY_ID.helicalGearSpecified, CATALOG_FAMILY_ID.rackGearSpecified, CATALOG_FAMILY_ID.spurGearJisNormal, CATALOG_FAMILY_ID.helicalGearJisNormal, CATALOG_FAMILY_ID.rackGearJisNormal,
    CATALOG_FAMILY_ID.shaftCollarSpecified, CATALOG_FAMILY_ID.linearShaftSpecified, CATALOG_FAMILY_ID.keywaySteppedShaft, CATALOG_FAMILY_ID.shaftHolderSpecified, CATALOG_FAMILY_ID.ballScrewSpecified,
    CATALOG_FAMILY_ID.fixedFlangedCouplingMeasured, CATALOG_FAMILY_ID.flexibleFlangedCouplingMeasured]],
] as const satisfies readonly (readonly [MessageKey, readonly string[]])[];

const mechanicalGroupById = new Map<string, MessageKey>(
  MECHANICAL_GROUPS.flatMap(([key, ids]): [string, MessageKey][] => ids.map((id): [string, MessageKey] => [id, key])),
);

type CatalogEntries = CatalogRegistry['entries'];
type CatalogEntry = CatalogEntries[number];

function familyOption(entry: CatalogEntry): React.JSX.Element {
  return <option key={entry.id} value={entry.id}>{t(familyKindKey(entry.kindKey))}</option>;
}

/** Group the mechanical types without adding a third selection step or opening any family data. */
export function catalogFamilyOptions(group: FamilyPickerCategory, entries: CatalogEntries): React.JSX.Element[] {
  if (group !== 'mechanical') return entries.map(familyOption);
  const grouped = MECHANICAL_GROUPS.flatMap(([key]) => {
    const options = entries.filter(({ id }) => mechanicalGroupById.get(id) === key);
    return options.length === 0 ? [] : [<optgroup key={key} label={t(key)}>{options.map(familyOption)}</optgroup>];
  });
  // Keep newly registered types reachable before their category has been assigned.
  return [...grouped, ...entries.filter(({ id }) => !mechanicalGroupById.has(id)).map(familyOption)];
}
