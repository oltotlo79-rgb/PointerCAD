import type { SectionStockRow, WeldedSectionProfile } from './types.js';

type ShapeRow = readonly [thickness: number, height: number, width: number, flangeOrLip?: number];
const equalAngles: readonly ShapeRow[] = [[3,20,20],[3,25,25],[3,30,30],[5,30,30],[3,40,40],[5,40,40],
  [4,50,50],[6,50,50],[6,65,65],[8,65,65],[6,75,75],[9,75,75],[12,75,75],[7,90,90],[10,90,90],[13,90,90],
  [7,100,100],[10,100,100],[13,100,100],[8,120,120],[9,130,130],[12,130,130],[15,130,130],[12,150,150],
  [15,150,150],[19,150,150],[15,200,200],[20,200,200],[25,200,200]];
const unequalAngles: readonly ShapeRow[] = [[6,75,50],[9,90,75],[7,100,75],[10,100,75],[7,125,75],[10,125,75],
  [13,125,75],[10,125,90],[13,125,90],[9,150,90],[12,150,90],[9,150,100],[12,150,100],[15,150,100]];
const channels: readonly Required<ShapeRow>[] = [[5,75,40,7],[5,100,50,7.5],[6,125,65,8],[6.5,150,75,10],
  [9,150,75,12.5],[7,180,75,10.5],[7.5,200,80,11],[8,200,90,13.5],[9,250,90,13],[11,250,90,14.5],
  [9,300,90,13],[10,300,90,15.5],[12,300,90,16],[10.5,380,100,16]];
const hBeams: readonly Required<ShapeRow>[] = [[6,100,100,8],[6.5,125,125,9],[7,150,150,10],[7.5,175,175,11],
  [8,200,200,12],[9,250,250,14],[10,300,300,15],[12,350,350,19],[13,400,400,21],[6,148,100,9],[6,194,150,9],
  [7,244,175,11],[8,294,200,12],[9,340,250,14],[10,390,300,16],[11,440,300,18],[11,482,300,15],[11,488,300,18],
  [12,582,300,17],[12,588,300,20],[14,594,302,23],[13,700,300,24],[14,800,300,26],[16,900,300,28],
  [5,100,50,7],[6,125,60,8],[5,150,75,7],[5,175,90,8],[4.5,198,99,7],[5.5,200,100,8],[5,248,124,8],
  [6,250,125,9],[5.5,298,149,8],[6.5,300,150,9],[6,346,174,9],[7,350,175,11],[7,396,199,11],[8,400,200,13],
  [8,446,199,12],[9,450,200,14],[9,496,199,14],[10,500,200,16],[10,596,199,15],[11,600,200,17]];
const sn400Sizes = new Set(['100×100','150×150','200×200','250×250','300×300','194×150','244×175','294×200',
  '200×100','250×125','300×150','350×175','400×200','450×200','500×200']);
const iBeams: readonly Required<ShapeRow>[] = [[5,100,75,8],[5.5,125,75,9.5],[5.5,150,75,9.5],[8.5,150,125,14],
  [6,180,100,10],[7,200,100,10],[9,200,150,16],[7.5,250,125,12.5],[10,250,125,19],[8,300,150,13],[10,300,150,18.5],
  [11.5,300,150,22],[9,350,150,15],[12,350,150,24],[10,400,150,18],[12.5,400,150,25],[11,450,175,20],[13,450,175,26]];

const lipChannels: readonly Required<ShapeRow>[] = [[1.6,60,30,10],[2.3,60,30,10],[1.6,75,45,15],[2.3,75,45,15],
  [1.6,100,50,20],[2.3,100,50,20],[3.2,100,50,20],[2.3,120,60,20],[3.2,120,60,20],[2.3,125,50,20],[3.2,125,50,20],
  [3.2,150,50,20],[3.2,150,65,20],[3.2,150,75,20],[4.5,150,75,25],[3.2,200,75,20]];
const lightChannels: readonly ShapeRow[] = [[1.6,40,20],[2.3,40,20],[3.2,40,40],[1.6,60,30],[2.3,60,30],[2.3,80,40],
  [2.3,100,50],[3.2,100,50],[3.2,120,40],[3.2,150,50],[4.5,150,50],[4.5,150,75],[3.2,200,50],[4,200,50],
  [4.5,200,50],[4.5,200,75],[6,200,75],[4,250,50],[4.5,250,50],[4.5,250,75],[6,250,75],[4,300,50],[4.5,300,50],
  [4.5,350,50],[6,400,75]];

interface SourcedSection {
  readonly page: 'b' | 'c';
  readonly kind: string;
  readonly heading: string;
  readonly prefix: string;
  readonly displayFlange?: boolean;
}

function sourcedSection(source: SourcedSection, dimensions: ShapeRow, grade: string, finish: string | null): SectionStockRow {
  const { page, kind, heading, prefix, displayFlange = false } = source;
  const [thickness, height, width, flange] = dimensions;
  const isLip = kind === 'lipChannel';
  const modeled = isLip ? [height, width, flange, thickness]
    : kind === 'lightChannel' ? [height, width, width, Number.isInteger(thickness) ? thickness.toFixed(1) : thickness]
      : [height, width, thickness, flange];
  const size = `${prefix} ${modeled.filter((n) => n !== undefined).join('×')}`;
  const callout = (displayFlange ? [thickness, flange, height, width] : [thickness, height, width, isLip ? flange : undefined])
    .filter((n) => n !== undefined).join('×');
  return { id: `${kind}-${grade}-${callout}${finish === null ? '' : `-${finish}`}`, page, heading, callout, grade, finish,
    locator: `${heading} / ${callout} / ${grade}${finish === null ? '' : ` / ${finish}`}`,
    dimensions: { thickness, height, width, ...(flange === undefined ? {} : { [isLip ? 'lip' : 'flangeThickness']: flange }) },
    steelProfile: { catalog: kind, size } };
}

const black = '黒';
const color = 'カラー';
const zinc = 'メッキ';
export const ROLLED_SECTION_ROWS: readonly SectionStockRow[] = [
  ...equalAngles.flatMap((dims, index) => (index >= 2 && index <= 10 && index !== 3 && index !== 9 ? [black, color, zinc]
    : index === 1 ? [black, color] : [black]).map((finish) => sourcedSection(
      { page: 'b', kind: 'equalAngle', heading: 'L　SS400', prefix: 'L' }, dims, 'SS400', finish))),
  ...unequalAngles.map((dims) => sourcedSection(
      { page: 'b', kind: 'unequalAngle', heading: '不等辺L　SS400', prefix: 'L' }, dims, 'SS400', null)),
  ...channels.flatMap((dims, index) => (index < 4 ? [black, color, zinc] : [black])
    .map((finish) => sourcedSection(
      { page: 'b', kind: 'channel', heading: 'U　SS400', prefix: '[' }, dims, 'SS400', finish))),
  ...hBeams.flatMap((dims) => (sn400Sizes.has(`${dims[1]}×${dims[2]}`) ? ['SS400', 'SN400B'] : ['SS400'])
    .map((grade) => sourcedSection(
      { page: 'b', kind: 'hBeam', heading: 'H', prefix: 'H', displayFlange: true }, dims, grade, null))),
  ...iBeams.map((dims) => sourcedSection(
      { page: 'b', kind: 'iBeam', heading: 'Ｉ SS400', prefix: 'I' }, dims, 'SS400', null)),
];

const weldedLightSections = [
  [3.2, 4.5, 150, 75, 11.26, 1, 2], [3.2, 6, 200, 100, 18.02, 1, 4],
  [3.2, 4.5, 150, 100, 13.51, 2, 2], [4.5, 6, 250, 125, 25.71, 2, 4],
  [3.2, 4.5, 200, 100, 15.11, 3, 2], [3.2, 4.5, 300, 150, 22.81, 3, 4],
] as const;

function weldedLightProfile(width: number, height: number, web: number, flange: number): WeldedSectionProfile {
  const side = width / 2, middle = web / 2;
  return { kind: 'extruded', points: [[-side, 0], [side, 0], [side, flange], [middle, flange],
    [middle, height - flange], [side, height - flange], [side, height], [-side, height],
    [-side, height - flange], [-middle, height - flange], [-middle, flange], [-side, flange]] };
}

export const LIGHT_SECTION_ROWS: readonly SectionStockRow[] = [
  ...weldedLightSections.map(([web, flange, height, width, area, row, column]): SectionStockRow => {
    const nominal = 2 * width * flange + (height - 2 * flange) * web;
    if (Math.round(nominal) !== Math.round(area * 100)) throw new Error('SWH400 nominal area differs from source table');
    return {
      id: `swh400-${web}x${flange}x${height}x${width}`, page: 'c', heading: '軽量H　SWH400',
      locator: `htmlTable 1/row ${row}/col ${column}`, grade: 'SWH400', finish: null,
      callout: [web, flange, height, width].join('×'),
      dimensions: { width, height, webThickness: web, flangeThickness: flange },
      geometryEvidence: 'nominalWelded', profile: weldedLightProfile(width, height, web, flange),
    };
  }),
  ...lipChannels.flatMap((dims, index) => (index < 7 ? index === 5 || index === 6 ? [black, color, 'グレー', zinc] : [black, color, zinc]
    : index === 14 ? [black] : [black, color]).map((finish) => sourcedSection(
      { page: 'c', kind: 'lipChannel', heading: 'C　SSC400', prefix: 'C' }, dims, 'SSC400', finish))),
  ...lightChannels.map((dims) => sourcedSection(
      { page: 'c', kind: 'lightChannel', heading: '軽溝　SSC400', prefix: '[' }, dims, 'SSC400', null)),
];
