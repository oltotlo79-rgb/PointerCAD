import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent } from '../../assemblyEdit.js';
import { bomStandardDetails } from '../../bomStandardDetails.js';
import { createAssemblyDocument } from '../../createAssemblyDocument.js';
import { planDriveCommand, type DriveCommandRequest } from '../../drive/applyDrive.js';
import { PRODUCT_DRIVE_CATALOG } from '../../drive/driveCatalog.js';
import { rigidPlacementOf } from '../../fastening/frames.js';
import type { AssemblyComponent, Placement } from '../../types.js';
import { PRODUCT_CATALOG_REGISTRY } from '../registry.js';
import { createCatalogItemSource } from '../source.js';
import { DRIVE_CURVED_TIMING_FAMILY, DRIVE_CURVED_TIMING_PROFILES } from './curvedTimingBeltProfiles.js';

// JIS B 1857-1:2015
const FIRST_ADDED_LENGTHS = [
  { profile: 'H5M', teeth: 45, pitchLengthMm: 225 },
  { profile: 'H5M', teeth: 60, pitchLengthMm: 300 },
  { profile: 'H5M', teeth: 75, pitchLengthMm: 375 },
  { profile: 'H5M', teeth: 93, pitchLengthMm: 465 },
] as const;
const SECOND_ADDED_LENGTHS = [
  { profile: 'H5M', teeth: 36, pitchLengthMm: 180 },
  { profile: 'H8M', teeth: 133, pitchLengthMm: 1064 },
  { profile: 'H8M', teeth: 145, pitchLengthMm: 1160 },
  { profile: 'H8M', teeth: 153, pitchLengthMm: 1224 },
] as const;
const ORACLE = [
  { key: 'H3M', pitch: 3, height: 2.4, tooth: 1.17, root: 0.31, offset: 0.381, widths: [6, 10, 15],
    lengths: [120, 156, 336, 477, 648, 672, 1500] },
  { key: 'H5M', pitch: 5, height: 3.8, tooth: 2.06, root: 0.41, offset: 0.572, widths: [9, 15, 25],
    lengths: [295, 350, 400, 410, 420, 450, 475, 500, 520, 600, 670, 740, 770, 800, 920, 950, 965, 1050, 1270,
      1420, 1690, 1800, 2000] },
  { key: 'H8M', pitch: 8, height: 6, tooth: 3.38, root: 0.76, offset: 0.686, widths: [20, 30, 50, 85],
    lengths: [424, 480, 560, 600, 640, 680, 720, 760, 800, 840, 856, 880, 896, 920, 960, 1000, 1040, 1056, 1080,
      1120, 1152, 1200, 1248, 1264, 1280, 1304, 1320, 1360, 1392, 1400, 1424, 1440, 1480, 1520, 1600, 1680, 1760,
      1800, 1904, 1936, 2000, 2104, 2160, 2240, 2272, 2400, 2504, 2600, 2800, 3048, 3200, 3280, 3600] },
] as const;

describe('P-17 円弧歯形ベルトの公称寸法と長さの系列', () => {
  it('登録した片面歯形、基準幅と公称ピッチ周長がそれぞれの読みの順と一致する', () => {
    expect(DRIVE_CURVED_TIMING_FAMILY.rows.map(({ key }) => key)).toEqual(ORACLE.map(({ key }) => key));
    const supplemental = [...FIRST_ADDED_LENGTHS, ...SECOND_ADDED_LENGTHS];
    const expected = ORACLE.map((row) => ({
      ...row,
      lengths: [...row.lengths, ...supplemental.filter(({ profile }) => profile === row.key)
        .map(({ pitchLengthMm }) => pitchLengthMm)].sort((a, b) => a - b),
    }));
    for (const { profile, teeth, pitchLengthMm } of supplemental) {
      const registered = DRIVE_CURVED_TIMING_PROFILES.find(({ row }) => row.key === profile);
      expect(registered?.series).toContain(teeth);
      expect(registered?.timingLengthCallouts?.[teeth]).toEqual({ callout: String(pitchLengthMm) + ' ' + profile, pitchLengthMm });
    }
    expect(DRIVE_CURVED_TIMING_PROFILES.map(({ row, widths, series }) => ({
      key: row.key, pitch: row.dims.pitch, height: Number(((row.dims.backOffset ?? 0)
        + (row.dims.toothHeight ?? 0) + (row.dims.landOffset ?? 0)).toFixed(2)),
      tooth: row.dims.toothHeight, root: row.dims.toothRootRadius, offset: row.dims.landOffset,
      widths: widths?.map(({ width }) => width), lengths: series?.map((teeth) => teeth * (row.dims.pitch ?? 0)),
    }))).toEqual(expected);
    expect(DRIVE_CURVED_TIMING_PROFILES.map(({ timingLengthCallouts }) =>
      Object.values(timingLengthCallouts ?? {}))).toEqual(expected.map(({ key, lengths }) =>
      lengths.map((pitchLengthMm) => ({ callout: String(pitchLengthMm) + ' ' + key, pitchLengthMm }))));
    expect(DRIVE_CURVED_TIMING_FAMILY.rows.map(({ evidence }) => evidence.locator)).toEqual(['', '', '']);
  });

  it('実登録のH3Mの輪からのみ掛けられ、出典のある長さを保存と部品表で復元できる', async () => {
    const beltFamilyId = 'drive-timing-belt-jis-h';
    const pulleyFamilyId = 'timing-pulley-jis-h';
    await PRODUCT_CATALOG_REGISTRY.ensure([beltFamilyId, pulleyFamilyId]);
    const pulley = PRODUCT_CATALOG_REGISTRY.loaded(pulleyFamilyId);
    const pulleyRow = pulley?.rows.find(({ key }) => key === 'H3M-14');
    if (pulley === undefined || pulleyRow === undefined) throw new Error('Expected the registered H3M pulley.');
    const source = createCatalogItemSource(pulley, pulleyRow, { bore: '4', faceWidth: '12' });
    const makeWheel = (id: string, x: number): AssemblyComponent => {
      const placement: Placement = {
        position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)],
        rotation: [0, 0, 0, 1],
      };
      return { id, name: id, source, placement, fixed: false, visible: true, suppressed: false };
    };
    const first = makeWheel('first', 0);
    const second = makeWheel('second', 39);
    const document = addComponent(addComponent(createAssemblyDocument('組立'), first), second);
    const placements = new Map(document.components.map(({ id, placement }) => [id, rigidPlacementOf(placement)]));
    const request: DriveCommandRequest = {
      kind: 'timingBelt', members: [{ componentId: first.id }, { componentId: second.id }],
      profileKey: 'H3M', widthKey: '6', selection: 40,
    };
    const result = planDriveCommand(document, placements, PRODUCT_DRIVE_CATALOG, request);
    if (!result.ok || result.document === null) throw new Error('Expected a placed belt for the agreed nominal length.');
    const belt = result.document.components.find(({ id }) => result.componentIds.includes(id));
    if (belt?.source.kind !== 'standardPart') throw new Error('Expected a saved catalog component.');
    expect(belt.source.options.family).toBe(beltFamilyId);
    expect(bomStandardDetails(belt.source)).toMatchObject({
      number: 'JIS B 1857-1:2015',
      mechanical: { kind: 'timingBelt', designation: '120 H3M 6', teeth: 40, widthMm: 6, pitchLengthMm: 120 },
    });
    expect(planDriveCommand(document, placements, PRODUCT_DRIVE_CATALOG, { ...request, selection: 36 }))
      .toMatchObject({ ok: false, failure: { code: 'timingBeltLengthNotListed' } });
    expect(planDriveCommand(document, placements, PRODUCT_DRIVE_CATALOG, {
      ...request, members: [{ componentId: first.id, size: { type: 'toothedPulley', toothCount: 14, pitch: 3 } }, request.members[1]],
    })).toMatchObject({ ok: false, failure: { code: 'timingWheelProfileMismatch' } });
  });
});
