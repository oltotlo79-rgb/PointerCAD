import { buildStandardPart, standardPartNominalVolume } from '../../standard/buildStandardPart.js';
import { DEEP_GROOVE_BALL_BEARING_EVIDENCE } from '../../standard/bearings.js';
import { LEGACY_DEEP_GROOVE_ENTRY, LEGACY_DEEP_GROOVE_PICKER_ROWS } from '../registry/p09.js';
import type { CatalogFamily } from '../types.js';

export const LEGACY_DEEP_GROOVE_FAMILY: CatalogFamily = {
  id: LEGACY_DEEP_GROOVE_ENTRY.id,
  group: LEGACY_DEEP_GROOVE_ENTRY.group,
  kindKey: LEGACY_DEEP_GROOVE_ENTRY.kindKey,
  catalogRevision: 'deep-groove-bearing-60-62-63-r1',
  generatorRevision: 'legacy-deep-groove-bearing-r1',
  options: [],
  stock: 'count',
  diagram: 'bearing',
  rows: LEGACY_DEEP_GROOVE_PICKER_ROWS.map((row) => ({
    key: row.key,
    size: row.size,
    standardLabel: 'JIS B 1521:2012',
    evidence: DEEP_GROOVE_BALL_BEARING_EVIDENCE,
    dims: {
      boreDiameter: row.boreDiameter,
      outsideDiameter: row.outsideDiameter,
      width: row.width,
      minimumChamfer: row.minimumChamfer,
    },
    verification: 'manufacturer-catalog',
    verified: row.verified,
    note: row.note,
    // The standard-part picker owns display, search, accessories and the existing saved ID.
    listed: false,
  })),
  build: (row) => buildStandardPart('deepGrooveBallBearing', row.size),
  nominalVolume: (row) => standardPartNominalVolume('deepGrooveBallBearing', row.size),
  partName: (row) => `深溝玉軸受 ${row.size}`,
};
