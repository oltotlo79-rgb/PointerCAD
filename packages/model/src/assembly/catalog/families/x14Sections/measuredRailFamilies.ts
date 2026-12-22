import { exceedsMagnitude, withinMagnitude } from '../../../../numericTolerance.js';
import { buildProfileSection } from '../../../standard/profileExtrusion.js';
import { withName } from '../../../standard/partPrimitives.js';
import { steelLength } from '../../../standard/steelCatalog.js';
import { lengthOptionSpec, lengthText } from '../../lengthOption.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../../types.js';
import { buildMeasuredJoint, readMeasuredJoint, type JointPublishedDimensions, type MeasuredJoint } from './measuredJoint.js';
import { measuredOutline, measuredWidthAt, readMeasuredJson } from './measuredRailOutline.js';
import { sectionCatalogRow } from './stockFamilies.js';

const MEASURED = '実測した製品';
const RAIL_50N = '50N 公表断面';
const RAIL_50PS = '50PS 公表断面';

const RAIL_VARIANTS = new Map([
  [RAIL_50N, { height: 153, width: 127, headWidth: 65, webThickness: 15, headHeight: 49, webDatum: 76,
    footDatum: 30, area: 6420, radii: [2, 6, 13, 15, 20, 30, 80, 300, 500] }],
  [RAIL_50PS, { height: 144.46, width: 127, headWidth: 67.87, webThickness: 14.29, headHeight: 46.04, webDatum: 63.1,
    footDatum: 27.78, area: 6430, radii: [254] }],
]);

const railRow: CatalogItemRow = sectionCatalogRow({
  id: 'x14-rail-50kg-measured', page: 'b', heading: 'レール', locator: 'rail table / 2 / 6',
  callout: '50KG', grade: null, finish: null, dimensions: {},
}, 'measured', '50 kgという呼びだけでは断面を特定できません。閉じた実測断面を指定します。');

function choice(choices: readonly string[]): CatalogOptionSpec {
  return { key: 'profileSelection', kind: 'choice', defaultValue: '', choices: ['', ...choices],
    labelKey: 'catalog.x14.measuredBasis' };
}

function measuredInput(labelKey: string, guideKey: string): CatalogOptionSpec {
  return { key: 'measurements', kind: 'structuredText', defaultValue: '', labelKey, guideKey };
}

function railSection(values: Readonly<Record<string, string>>) {
  const source = RAIL_VARIANTS.get(values.profileSelection ?? '');
  if (source === undefined && values.profileSelection !== MEASURED) return null;
  const outline = measuredOutline(readMeasuredJson(values.measurements));
  if (outline === null) return null;
  const { minX, minY, maxX, maxY } = outline.bounds;
  if (exceedsMagnitude(minY, 0.01) || exceedsMagnitude(minX + maxX, 0.05)
      || maxX - minX > 300 || maxY > 300) return null;
  if (source !== undefined) {
    const head = measuredWidthAt(outline, source.height - source.headHeight, true);
    const web = measuredWidthAt(outline, source.webDatum);
    if (head === null || web === null || exceedsMagnitude(head - source.headWidth, 0.25)
      || exceedsMagnitude(web - source.webThickness, 0.25) || exceedsMagnitude(maxX - minX - source.width, 0.25)
      || exceedsMagnitude(maxY - minY - source.height, 0.25) || exceedsMagnitude(outline.area - source.area, source.area / 100)
      || !source.radii.every((radius) => outline.segments.some((segment) => segment.kind === 'arc'
        && withinMagnitude(segment.radius - radius, Math.max(0.05, radius / 1000))))) return null;
  }
  return outline;
}

const railName: CatalogFamily['partName'] = (row, values) => `${row.size} ${values.profileSelection} 実測断面・端穴なし 長さ${lengthText(values)}`;

export const X14_MEASURED_50_RAIL_FAMILY: CatalogFamily = {
  id: 'x14-rail-50-measured', group: 'steel', kindKey: 'catalog.x14.rail50Measured',
  catalogRevision: 'x14-rail-50-measured-1', generatorRevision: 'x14-rail-50-measured-1', stock: 'linear', diagram: null,
  options: [choice([...RAIL_VARIANTS.keys(), MEASURED]), lengthOptionSpec('1000'),
    measuredInput('catalog.x14.measuredSection', 'catalog.x14.measuredSectionGuide')],
  rows: [railRow],
  partName: railName,
  invalidOptionFields(_row, values) {
    if (steelLength(values.length ?? '') === null) return ['length'];
    if (!RAIL_VARIANTS.has(values.profileSelection ?? '') && values.profileSelection !== MEASURED) return ['profileSelection'];
    return railSection(values) === null ? ['measurements'] : [];
  },
  dimensionsFor(_row, values): Readonly<Record<string, number>> {
    const section = railSection(values);
    const length = steelLength(values.length ?? '');
    const source = RAIL_VARIANTS.get(values.profileSelection ?? '');
    const lengthField: Readonly<Record<string, number>> = length === null ? {} : { length: length.value };
    if (source !== undefined) return { ...lengthField, width: source.width, height: source.height,
      headWidth: source.headWidth, webThickness: source.webThickness, headHeight: source.headHeight,
      railWebDatum: source.webDatum, railFootDatum: source.footDatum };
    return section === null ? lengthField : { ...lengthField, width: section.bounds.maxX - section.bounds.minX,
      height: section.bounds.maxY - section.bounds.minY };
  },
  build(row, values) {
    const section = railSection(values);
    const length = steelLength(values.length ?? '');
    return section === null || length === null ? null
      : withName(buildProfileSection({ segments: section.segments, holes: [] }, length), railName(row, values));
  },
  nominalVolume(_row, values) {
    const section = railSection(values);
    const length = steelLength(values.length ?? '');
    return section === null || length === null ? null : section.area * length.value;
  },
};

interface JointReference extends JointPublishedDimensions {
  readonly name: string;
  readonly plateHeight?: number;
}

const references = new Map<string, readonly JointReference[]>([
  ['9・10・12', [
    { name: '平形 9 kg用', length: 380, pitches: [101.6, 104.8, 101.6], slot: [14.3, 18] },
    { name: '平形 12（10）kg用', length: 380, pitches: [101.6, 104.8, 101.6], slot: [14.3, 18] },
  ]],
  ['15', [
    { name: '平形 15 kg用', length: 410, pitches: [101.6, 104.8, 101.6], slot: [17.5, 23.8] },
    { name: 'L形 15 kg用', length: 410, pitches: [102, 105, 102], plateHeight: 61, boltShankDiameter: 15.875, boltLengths: [60] },
  ]],
  ['22', [
    { name: '平形 22 kg用', length: 500, pitches: [127, 130, 127], slot: [22, 29] },
    { name: 'L形 22 kg用', length: 508, pitches: [127, 130, 127], plateHeight: 71, boltShankDiameter: 19.05, boltLengths: [90] },
  ]],
  ['30', [
    { name: '平形 30 kg用', length: 510, pitches: [127, 127, 127], slot: [22, 29] },
    { name: 'L形 30 kg用', length: 560, pitches: [127, 127, 127], plateHeight: 82, boltShankDiameter: 19.05, boltLengths: [105] },
  ]],
  ['37', [
    { name: 'L形 37 kg用', length: 560, pitches: [127, 127, 127], plateHeight: 90, boltShankDiameter: 19.05, boltLengths: [105, 115] },
  ]],
]);

const allJointDesigns = [...references.values()].flat().map((reference) => reference.name);
const jointRows = new Map([...references.entries()].map(([kg, designs], ordinal) => {
  const row = sectionCatalogRow({ id: `x14-rail-joint-${ordinal + 1}`, page: 'b', heading: 'レール継目板セット',
    locator: `joint table / ${ordinal + 1} / 2`, callout: `${kg}KG用`, grade: null, finish: null,
    dimensions: {},
  }, 'measured', '参考品または実物の左右輪郭・座面・穴と締結寸法を指定します。');
  return [row.key, { row: { ...row,
    note: '販売行から左右の断面や座面寸法は確定しません。選んだ参考品または実物の寸法を入力してください。',
    simplified: ['ねじ山、面取り、座金、頭の丸みは省略。左右の板の輪郭、長円穴、座面と締結寸法を入力値で作成。'],
  }, designs }] as const;
}));

function jointDesignsFor(row: CatalogItemRow): readonly JointReference[] {
  return jointRows.get(row.key)?.designs ?? [];
}

function near(actual: number, expected: number): boolean {
  return withinMagnitude(actual - expected, 0.05);
}

function referenceMatches(joint: MeasuredJoint, reference: JointReference): boolean {
  const holes = joint.holes;
  const slot = reference.slot;
  const height = reference.plateHeight;
  return near(joint.length, reference.length)
    && near(holes[0][0], joint.length - holes[3][0])
    && holes.every((hole) => near(hole[1], holes[0][1]))
    && reference.pitches.every((pitch, index) => near(holes[index + 1][0] - holes[index][0], pitch))
    && (height === undefined || [joint.left, joint.right].every((plate) => near(plate.bounds.maxY - plate.bounds.minY, height)))
    && (slot === undefined || holes.every((hole) => near(hole[2], slot[0]) && near(hole[3], slot[1])))
    && (reference.boltShankDiameter === undefined || near(joint.bolt[2], reference.boltShankDiameter))
    && (reference.boltLengths === undefined
      || (joint.head === 'round' && reference.boltLengths.some((length) => near(joint.bolt[3], length))));
}

function jointFromValues(row: CatalogItemRow, values: Readonly<Record<string, string>>): MeasuredJoint | null {
  const reference = jointDesignsFor(row).find((design) => design.name === values.profileSelection);
  const joint = readMeasuredJoint(values.measurements, reference);
  if (joint === null || (values.profileSelection !== MEASURED
    && (reference === undefined || !referenceMatches(joint, reference)))) return null;
  return joint;
}

const jointName: CatalogFamily['partName'] = (row, values) => `${row.size} ${values.profileSelection} 継目板2枚・締結4本`;

export const X14_MEASURED_JOINT_FAMILY: CatalogFamily = {
  id: 'x14-rail-joints-measured', group: 'steel', kindKey: 'catalog.x14.jointsMeasured',
  catalogRevision: 'x14-rail-joints-measured-1', generatorRevision: 'x14-rail-joints-measured-1',
  options: [
    { ...choice([...allJointDesigns, MEASURED]),
      rowChoices: (row) => ['', ...jointDesignsFor(row).map(({ name }) => name), MEASURED] },
    measuredInput('catalog.x14.measuredJoint', 'catalog.x14.measuredJointGuide'),
  ],
  stock: 'count', diagram: null,
  rows: [...jointRows.values()].map(({ row }) => row),
  partName: jointName,
  invalidOptionFields(row, values) {
    const selected = values.profileSelection;
    if (selected !== MEASURED && !jointDesignsFor(row).some(({ name }) => name === selected)) return ['profileSelection'];
    return jointFromValues(row, values) === null ? ['measurements'] : [];
  },
  dimensionsFor(row, values): Readonly<Record<string, number>> {
    const joint = jointFromValues(row, values);
    if (joint === null) {
      const reference = jointDesignsFor(row).find((design) => design.name === values.profileSelection);
      if (reference === undefined) return {};
      return { length: reference.length, measuredJointPitch1: reference.pitches[0],
        measuredJointPitch2: reference.pitches[1], measuredJointPitch3: reference.pitches[2],
        ...(reference.plateHeight === undefined ? {} : { height: reference.plateHeight }),
        ...(reference.slot === undefined ? {} : { jointSlotShort: reference.slot[0], jointSlotLong: reference.slot[1] }),
        ...(reference.boltShankDiameter === undefined ? {} : { diameter: reference.boltShankDiameter }),
        ...(reference.boltLengths?.length !== 1 ? {} : { measuredBoltLength: reference.boltLengths[0] }) };
    }
    return {
      length: joint.length, width: joint.right.bounds.maxX - joint.left.bounds.minX,
      height: Math.max(joint.left.bounds.maxY, joint.right.bounds.maxY) - Math.min(joint.left.bounds.minY, joint.right.bounds.minY),
      measuredJointPitch1: joint.holes[1][0] - joint.holes[0][0],
      measuredJointPitch2: joint.holes[2][0] - joint.holes[1][0],
      measuredJointPitch3: joint.holes[3][0] - joint.holes[2][0],
      diameter: joint.bolt[2], measuredBoltLength: joint.bolt[3],
    };
  },
  build(row, values) {
    const joint = jointFromValues(row, values);
    return joint === null ? null : withName(buildMeasuredJoint(joint), jointName(row, values));
  },
  // The resolved solid (paired stock minus holes plus the measured fasteners) provides the volume.
  nominalVolume: () => null,
};
