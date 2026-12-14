import { describe, expect, it } from 'vitest';
import { measureDriveTransmission, type DriveTransmissionInput } from './driveTransmission.js';
import type { DriveKind, DriveWheel, DriveWheelSize } from './driveTypes.js';
import { planDrive } from './planDrive.js';

const settings: DriveTransmissionInput = {
  driver: 0, shaft: 0, driverRpm: 600, powerKw: Math.PI, slackTensionN: 200, tightSpan: 0,
};

function measured(kind: DriveKind, first: DriveWheelSize, second: DriveWheelSize, input = settings) {
  const wheels: readonly [DriveWheel, DriveWheel] = [
    { center: [0, 0, 0], axis: [0, 0, 1], size: first },
    { center: [0, 250, 0], axis: [0, 0, 1], size: second },
  ];
  const planned = planDrive({ kind, wheels, crossed: false });
  if (!planned.ok) throw new Error(planned.failure.code);
  return measureDriveTransmission(planned.plan, wheels, input);
}

describe('記録した伝動の速度と荷重', () => {
  it('基準径100 mmのベルトが600 rpmで動く場合の有効張力と両軸にかかる力', () => {
    const disc: DriveWheelSize = { type: 'referenceDiameter', diameter: 100 };
    const driving = measured('vBelt', disc, disc);
    const driven = measured('vBelt', disc, disc, { ...settings, shaft: 1 });
    expect(driving?.ratio).toBe(1);
    expect(driving?.speedMps).toBeCloseTo(Math.PI, 10);
    expect(driving?.effectiveTensionN).toBeCloseTo(1000, 8);
    expect(driving?.force?.[0]).toBeCloseTo(0, 8);
    expect(driving?.force?.[1]).toBeCloseTo(1400, 8);
    expect(driven?.force?.[1]).toBeCloseTo(-1400, 8);
    expect(driving?.spans[0]?.contact[0]).toBeCloseTo(50, 8);
    expect(driving?.spans[1]?.contact[0]).toBeCloseTo(-50, 8);
    expect(driving?.spans[0]?.otherContact[1]).toBeCloseTo(250, 8);
    expect(driven?.spans[0]?.contact).toEqual(driving?.spans[0]?.otherContact);
    expect(driven?.spans[0]?.otherContact).toEqual(driving?.spans[0]?.contact);
    expect(measured('vBelt', disc, disc, { ...settings, slackTensionN: null })?.force).toBeNull();
    expect(measured('vBelt', disc, disc, { ...settings, tightSpan: null })?.force).toBeNull();

    const larger: DriveWheelSize = { type: 'referenceDiameter', diameter: 200 };
    const firstSpan = measured('vBelt', disc, larger);
    const secondSpan = measured('vBelt', disc, larger, { ...settings, tightSpan: 1 });
    const otherShaft = measured('vBelt', disc, larger, { ...settings, shaft: 1 });
    expect(firstSpan?.ratio).toBe(0.5);
    expect(firstSpan?.spans[0]?.contact[0]).toBeCloseTo(48.9897948557, 8);
    expect(firstSpan?.spans[0]?.contact[1]).toBeCloseTo(-10, 8);
    expect(firstSpan?.spans[0]?.otherContact[1]).toBeCloseTo(230, 8);
    expect(firstSpan?.force?.[0]).toBeCloseTo(200, 8);
    expect(firstSpan?.force?.[1]).toBeCloseTo(1371.71425596, 8);
    expect(secondSpan?.force?.[0]).toBeCloseTo(-200, 8);
    expect(secondSpan?.force?.[1]).toBeCloseTo(1371.71425596, 8);
    expect(otherShaft?.force?.[0]).toBeCloseTo(-200, 8);
    expect(otherShaft?.force?.[1]).toBeCloseTo(-1371.71425596, 8);
  });

  it('チェーンの平均速度は歯数とピッチで求め、ベルトの軸荷重へ転用しない', () => {
    const first: DriveWheelSize = { type: 'sprocket', toothCount: 12, pitch: 12.7 };
    const second: DriveWheelSize = { type: 'sprocket', toothCount: 24, pitch: 12.7 };
    const chain = measured('rollerChain', first, second);
    expect(chain?.ratio).toBe(0.5);
    expect(chain?.drivenRpm).toBe(300);
    expect(chain?.speedMps).toBeCloseTo(1.524, 10);
    expect(chain?.effectiveTensionN).toBeNull();
    expect(chain?.force).toBeNull();
  });
});
