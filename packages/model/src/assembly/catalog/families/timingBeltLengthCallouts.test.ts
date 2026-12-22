import { describe, expect, it } from 'vitest';

import { DRIVE_TIMING_FAMILY, DRIVE_TIMING_PROFILES } from './timingBeltProfiles.js';

describe('Q-04 台形歯形の公開された長さの呼び', () => {
  it.each([
    { key: 'XL', count: 99, teeth: 37, callout: '74XL', length: 187.96, width: '7.9', widthCallout: '031' },
    { key: 'L', count: 34, teeth: 29, callout: '109L', length: 276.23, width: '12.7', widthCallout: '050' },
    { key: 'H', count: 46, teeth: 45, callout: '225H', length: 571.5, width: '25.4', widthCallout: '100' },
  ])('$key: 選ぶ候補と部品表が同じ公称行を指す', ({ key, count, teeth, callout, length, width, widthCallout }) => {
    const profile = DRIVE_TIMING_PROFILES.find(({ row }) => row.key === key);
    if (profile === undefined) throw new Error(`Missing registered profile: ${key}`);
    expect(Object.keys(profile.timingLengthCallouts ?? {})).toHaveLength(count);
    expect(profile.timingLengthCallouts?.[teeth]).toEqual({ callout, pitchLengthMm: length });
    expect(profile.series).toContain(teeth);
    expect(DRIVE_TIMING_FAMILY.mechanicalBomDetails?.(profile.row, { teeth: String(teeth), width })).toEqual({
      kind: 'timingBelt', designation: key, teeth, widthMm: Number(width), lengthCallout: callout,
      pitchLengthMm: length, widthCallout,
    });
  });

  it.each([46, 85])('L形の %i 歯は製造元間で呼びが異なり、どちらの呼びも採らない', (teeth) => {
    const profile = DRIVE_TIMING_PROFILES.find(({ row }) => row.key === 'L');
    if (profile === undefined) throw new Error('Missing registered profile: L');
    expect(profile.timingLengthCallouts?.[teeth]).toBeUndefined();
    expect(profile.series).not.toContain(teeth);
    expect(DRIVE_TIMING_FAMILY.mechanicalBomDetails?.(profile.row, { teeth: String(teeth), width: '12.7' })).toEqual({
      kind: 'timingBelt', designation: 'L', teeth, widthMm: 12.7,
    });
  });
});
