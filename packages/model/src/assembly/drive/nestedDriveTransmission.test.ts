/** 部分組立の中の輪に掛けたベルトの伝動の値(組立の版 36)。歯数の同じ輪 2 つに、中心距離 203.2 に合う 100 歯のベルトを掛ける。 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import type { AssemblyComponent, AssemblyDocument, ComponentSource } from '../types.js';
import { PRODUCT_DRIVE_CATALOG } from './driveCatalog.js';
import type { DriveRecord, DriveRecordMember } from './driveRecord.js';
import { driveTransmission } from './driveTransmission.js';

const PART: ComponentSource = { kind: 'part', partRef: 'part-1' };
function component(id: string, source: ComponentSource, x: number): AssemblyComponent {
  return { id, name: id, source, fixed: false, visible: true, suppressed: false,
    placement: { position: [expressionValueFromNumber(x), expressionValueFromNumber(0), expressionValueFromNumber(0)], rotation: [0, 0, 0, 1] } };
}
const DOCUMENT: AssemblyDocument = { ...createAssemblyDocument('組立'),
  components: [component('a', PART, 0), component('unit', { kind: 'subAssembly', assemblyRef: 'unit' }, 200)] };
const ASSEMBLIES = new Map([['unit', { ...createAssemblyDocument('組'), components: [component('leaf', PART, 3.2)] }]]);

function wheel(componentId: string, path?: DriveRecordMember['path']): DriveRecordMember {
  return { componentId, ...(path === undefined ? {} : { path }), axis: { kind: 'origin', componentId, element: 'z' },
    size: { type: 'toothedPulley', toothCount: 20, pitch: 5.08 } };
}

describe('部分組立の中の輪に掛けたベルトの伝動', () => {
  it('部分組立の文書を渡すと、中の輪の位置で値を出す', () => {
    const profile = PRODUCT_DRIVE_CATALOG.profiles.find(({ row }) => row.key === 'XL');
    const width = profile?.widths?.[0]?.key;
    if (width === undefined) throw new Error('幅の呼びが必要');
    const record: DriveRecord = { id: 'drive-1', kind: 'timingBelt', designation: { profile: 'XL', width }, selection: 100,
      componentIds: ['belt'], members: [wheel('a'), wheel('unit', ['leaf'])] };
    const placements = new Map(DOCUMENT.components.map((item) => [item.id, rigidPlacementOf(item.placement)] as const));
    const input = { driver: 0, driverRpm: 600, shaft: 0, powerKw: null, slackTensionN: null, tightSpan: null } as const;
    const result = driveTransmission(DOCUMENT, placements, record, input, ASSEMBLIES);
    // 1 回転で 20 歯 × 5.08 mm 進み、毎秒 10 回転。
    expect(result?.speedMps).toBeCloseTo(1.016, 9);
    expect(result?.drivenRpm).toBeCloseTo(600, 9);
    expect(result?.spans.every((span) => span !== null)).toBe(true);
    expect(driveTransmission(DOCUMENT, placements, record, input)).toBeNull();
  });
});
