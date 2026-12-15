import { buildMeasuredCouplingHub } from '../profiles/buildMeasuredCouplingHub.js';
import type { MeasuredFlangedCoupling, ShaftBore } from '../profiles/measureFlangedCoupling.js';
import { readMeasuredFlangedCoupling } from '../profiles/readMeasuredFlangedCoupling.js';
import { FIXED_FLANGED_COUPLING_ENTRY, FLEXIBLE_FLANGED_COUPLING_ENTRY } from '../registry/measuredCouplingIdentity.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';

type Kind = MeasuredFlangedCoupling['kind'];
type Side = 'first' | 'second';
type Values = Readonly<Record<string, string>>;
type Entry = typeof FIXED_FLANGED_COUPLING_ENTRY | typeof FLEXIBLE_FLANGED_COUPLING_ENTRY;

interface MeasuredRow extends CatalogItemRow {
  readonly side: Side;
}

function measuredRow(side: Side, size: string): MeasuredRow {
  return { key: side, side, size, standardLabel: '寸法指定', dims: {}, omitDefaultDensity: true,
    evidence: { title: '利用者の指定寸法', edition: null, locator: '', reference: '' },
    verification: 'unverified', verified: false, note: '',
    simplified: ['フランジとハブの公称形状。ボルト、ブシュ、端部の角R・面取りは省略。'] };
}

function shaftName(shaft: ShaftBore): string {
  if (shaft.kind === 'unmachined') return '軸穴未加工';
  const finished = `完成軸穴 φ${shaft.diameter}（寸法差 ${shaft.lowerDeviation}〜${shaft.upperDeviation}）`;
  return shaft.keyway === undefined ? finished : `${finished} キー溝 ${shaft.keyway.width}×${shaft.keyway.depth}`;
}

function hubOf(dimensions: MeasuredFlangedCoupling, side: Side) {
  if (dimensions.kind === 'fixed') return side === 'first' ? dimensions.first : dimensions.second;
  return side === 'first' ? dimensions.bolt : dimensions.bush;
}

function partName(row: MeasuredRow, dimensions: MeasuredFlangedCoupling): string {
  const hub = hubOf(dimensions, row.side);
  const { circleDiameter, count } = dimensions.pattern;
  return `${row.size} φ${hub.flangeDiameter}×${hub.overallLength} PCD ${circleDiameter} ${count}穴 ${shaftName(hub.bore)}`;
}

function measuredFamily(entry: Entry, kind: Kind, rows: readonly MeasuredRow[], guideKey: string): CatalogFamily<MeasuredRow> {
  const input = (values: Values) => readMeasuredFlangedCoupling(values.dimensions ?? '', kind);
  return {
    ...entry,
    catalogRevision: 'dimensions-r1',
    generatorRevision: 'flanged-hub-r1',
    options: [{ key: 'dimensions', kind: 'structuredText', labelKey: 'catalog.mechanical.measuredFlangedCoupling.dimensions',
      guideKey, defaultValue: '' }],
    stock: 'count',
    diagram: null,
    rows,
    partName: (row, values) => {
      const measured = input(values);
      return measured === null ? row.size : partName(row, measured.dimensions);
    },
    dimensionsFor: (row, values): Readonly<Record<string, number>> => {
      const measured = input(values);
      if (measured === null) return {};
      const hub = hubOf(measured.dimensions, row.side);
      return { outerDiameter: hub.flangeDiameter, length: hub.overallLength,
        ...(hub.bore.kind === 'finished' ? { boreDiameter: hub.bore.diameter } : {}) };
    },
    build: (row, values) => {
      const measured = input(values);
      return measured === null ? null : buildMeasuredCouplingHub(measured, row.side, partName(row, measured.dimensions));
    },
    nominalVolume: () => null,
  };
}

export const FIXED_FLANGED_COUPLING_MEASURED_FAMILY = measuredFamily(FIXED_FLANGED_COUPLING_ENTRY, 'fixed', [
  measuredRow('first', '固定フランジ継手 ハブ1'), measuredRow('second', '固定フランジ継手 ハブ2'),
], 'catalog.mechanical.measuredFlangedCoupling.fixedGuide');

export const FLEXIBLE_FLANGED_COUPLING_MEASURED_FAMILY = measuredFamily(FLEXIBLE_FLANGED_COUPLING_ENTRY, 'flexible', [
  measuredRow('first', 'たわみフランジ継手 ボルト側ハブ'), measuredRow('second', 'たわみフランジ継手 ブシュ側ハブ'),
], 'catalog.mechanical.measuredFlangedCoupling.flexibleGuide');
