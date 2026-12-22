import { CATALOG_EVIDENCE_TITLES } from '../evidenceTitles.js';
import { evaluateExpression } from '@pointercad/expression';

import type { SteelProfilePoint } from '../../standard/steelSectionProfiles.js';
import { isSimplifiedRepresentation, representationOptionSpec } from '../lengthOption.js';
import type { CatalogFamily, CatalogItemRow, CatalogOptionSpec } from '../types.js';
import {
  helicalToothPart, helicalTwist, helixFitsBudget, outlineArea, rackOutline, straightToothPart, tipCylinderPart, wheelOutline,
  type ToothInput,
} from '../profiles/involuteGear.js';

import { BASIC_RACK, MODULE_SYMBOL, NORMAL_MODULE_ROWS } from './gearNormalModule.js';
import { buildRoundedRack, roundedRack, roundedRackArea } from '../profiles/roundedRack.js';

const ROW: CatalogItemRow = {
  key: 'specified', size: '寸法指定', standardLabel: '寸法指定', materialLabel: '鋼', densityMaterialId: 'steel',
  dims: {}, evidence: { title: CATALOG_EVIDENCE_TITLES.userGearDimensions, edition: null, locator: '初期値は入力例', reference: '' },
  verified: false, verification: 'unverified', note: '',
  simplified: ['歯面のインボリュートと円周は点列近似。歯底の工具丸みと軸穴は省略。'],
};

const option = (key: string, kind: CatalogOptionSpec['kind'], defaultValue: string, min?: number, max?: number): CatalogOptionSpec =>
  ({ key, kind, defaultValue, labelKey: 'catalog.mechanical.gear.' + key, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) });

/**
 * 寸法指定の族の欄の初めの値(入力例。ROW の evidence の「初期値は入力例」)。圧力角・歯先のたけ・歯元のたけは、入力例の
 * モジュールに JIS の行と同じ基準ラック(BASIC_RACK)の比を掛けた値で、規格の値としては出さない(部品名は入れた文字のまま)。
 */
const MODULE_EXAMPLE = 2;
const HELIX_ANGLE_EXAMPLE = '15';
/** JIS のはすば歯車の歯幅の初めの値はモジュールのこの倍(歯数 24 の時、どの行もねじれ 0.216 rad で形の上限に収まる)。 */
const HELICAL_WIDTH_PER_MODULE = 10;

const options = [
  option('module', 'lengthExpression', String(MODULE_EXAMPLE), 0.1, 100),
  option('teeth', 'numberExpression', '24', 4, 120),
  option('pressureAngle', 'numberExpression', String(BASIC_RACK.pressureAngle)),
  option('addendum', 'lengthExpression', String(MODULE_EXAMPLE * BASIC_RACK.addendum)),
  option('dedendum', 'lengthExpression', String(MODULE_EXAMPLE * BASIC_RACK.dedendum)),
  option('width', 'lengthExpression', '12', undefined, 2000),
];

function number(values: Readonly<Record<string, string>>, key: string): number {
  const result = evaluateExpression(values[key] ?? '');
  return result.ok ? result.value.value : NaN;
}

function toothInput(values: Readonly<Record<string, string>>, hasPhase: boolean): ToothInput {
  return { module: number(values, 'module'), teeth: number(values, 'teeth'), pressureAngle: number(values, 'pressureAngle'),
    addendum: number(values, 'addendum'), dedendum: number(values, 'dedendum'), width: number(values, 'width'),
    phase: hasPhase ? number(values, 'phase') : 0 };
}

/** 標準モジュールの族は行が 2 つ以上なので、選ぶ窓の寸法の欄を宣言する(P-03。寸法指定の 1 行の族は宣言しない)。 */
const MODULE_FIELDS = [{ key: 'normalModule', labelKey: 'catalog.dimension.gearNormalModule', unit: 'mm', kind: 'exact' }] as const;

const names = { spur: '平歯車', helical: 'はすば歯車', rack: 'ラック' } as const;
type Kind = keyof typeof names;

/**
 * 省いた形(X-15g。「形の表し方」の欄で省略を選んだ時)の断面: 歯車は歯先円(`disc`)、ラックは歯の並びの長さ × 歯先の線から背面までの
 * 長方形(`block`。歯の断面と同じ向きの点の並び)。歯の形が成り立つ時だけ作る(欄の値によらず寸法は同じに確かめる)。
 */
type Envelope = { readonly kind: 'disc'; readonly radius: number } | { readonly kind: 'block'; readonly points: readonly SteelProfilePoint[] };

function rackBlock(input: ToothInput, back: number): Envelope {
  const length = Math.PI * input.module * input.teeth;
  const bottom = -input.dedendum - back;
  return { kind: 'block', points: [[0, bottom], [length, bottom], [length, input.addendum], [0, input.addendum]] };
}

function envelopePart(envelope: Envelope, width: number, name: string) {
  return envelope.kind === 'disc' ? tipCylinderPart(envelope.radius, width, name) : straightToothPart(envelope.points, width, name);
}

function envelopeArea(envelope: Envelope): number {
  return envelope.kind === 'disc' ? Math.PI * envelope.radius ** 2 : outlineArea(envelope.points);
}

function gearInput(kind: Kind, standard: boolean, row: CatalogItemRow, values: Readonly<Record<string, string>>): ToothInput {
  const input = toothInput(values, kind !== 'rack');
  if (!standard) return input;
  const normalModule = row.dims.normalModule;
  const beta = kind === 'helical' ? number(values, 'helixAngle') * Math.PI / 180 : 0;
  const cosine = Math.cos(beta);
  return { ...input, module: normalModule / cosine, pressureAngle: Math.atan(Math.tan(BASIC_RACK.pressureAngle * Math.PI / 180) / cosine) * 180 / Math.PI,
    addendum: row.dims.addendum, dedendum: row.dims.dedendum };
}

function gearFamily(kind: Kind, standard = false): CatalogFamily {
  const name = names[kind];
  const inputOptions = standard ? options.filter(spec => !['module', 'pressureAngle', 'addendum', 'dedendum'].includes(spec.key)) : options;
  const sizedOptions = standard && kind === 'helical' ? inputOptions.map((spec): CatalogOptionSpec => spec.key !== 'width' ? spec
    : { ...spec, rowDefault: (row) => String(HELICAL_WIDTH_PER_MODULE * row.dims.normalModule) }) : inputOptions;
  const kindOptions = kind === 'rack' ? [...sizedOptions, option('back', 'lengthExpression', '6', undefined, 1000)]
    : kind === 'helical' ? [...sizedOptions, option('phase', 'numberExpression', '0'), option('helixAngle', 'numberExpression', HELIX_ANGLE_EXAMPLE)]
      : [...sizedOptions, option('phase', 'numberExpression', '0')];
  // 形の表し方の欄は最後(欄が無い時は実際の形。X-15g)。
  const familyOptions = [...kindOptions, representationOptionSpec('catalog.mechanical.gear.representationGuide')];
  const partName: CatalogFamily['partName'] = (row, values) => {
    // 数は入れた文字のまま出す(lengthOption.ts の lengthText と同じ形。丸めていない計算の値を名前に入れない)。
    // JIS の行のはすば歯車は歯直角のモジュール(行の呼び)と規格の圧力角で呼び、軸直角の値(gearInput)は形の計算の中だけで使う。
    // 寸法指定のはすば歯車は、入れたモジュールと圧力角が軸直角の断面(wheelOutline)の値なので、そう断る。
    const source = (key: string): string => (values[key] ?? '').trim();
    const plane = kind === 'helical' ? (standard ? '歯直角' : '軸直角') : '';
    const size = standard ? ' JIS ' + plane + row.size : ' 寸法指定 ' + plane + MODULE_SYMBOL + source('module');
    const angle = standard ? String(BASIC_RACK.pressureAngle) : source('pressureAngle');
    const helix = kind === 'helical' ? ' ねじれ角' + source('helixAngle') + '°' : '';
    return name + size + ' 歯数' + source('teeth') + ' ' + plane + '圧力角' + angle + '° 歯幅' + source('width') + helix;
  };
  function shape(row: CatalogItemRow, values: Readonly<Record<string, string>>) {
    const input = gearInput(kind, standard, row, values);
    if (standard && kind === 'rack') {
      const rounded = roundedRack({ ...input, rootRadius: row.dims.normalModule * BASIC_RACK.rootRadius }, number(values, 'back'));
      return rounded === null || !Number.isFinite(input.width) || input.width <= 0 || input.width > 2000
        ? null : { kind: 'roundedRack' as const, rounded, width: input.width, envelope: rackBlock(input, number(values, 'back')) };
    }
    if (kind === 'rack') {
      const outline = rackOutline(input, number(values, 'back'));
      return outline === null ? null
        : { kind: 'polygon' as const, outline, width: input.width, twist: null, envelope: rackBlock(input, number(values, 'back')) };
    }
    const wheel = wheelOutline(input);
    if (wheel === null) return null;
    const twist = kind === 'helical' ? helicalTwist(input, wheel.pitch, number(values, 'helixAngle')) : null;
    if (kind === 'helical' && (twist === null || !helixFitsBudget(wheel.points.length, twist))) return null;
    const envelope: Envelope = { kind: 'disc', radius: wheel.tip };
    return { kind: 'polygon' as const, outline: wheel.points, width: input.width, twist, envelope };
  }
  return {
    id: kind + (standard ? '-gear-jis-normal' : '-gear-specified'), group: 'mechanical',
    kindKey: 'catalog.mechanical.kind.gear.' + kind + (standard ? 'Jis' : ''),
    catalogRevision: standard ? 'jis-b1701-2012-2017-r1' : 'gear-specified-2026-12-r1', generatorRevision: 'involute-1',
    rows: standard ? NORMAL_MODULE_ROWS.map(row => kind === 'rack' ? row : { ...row, simplified: ROW.simplified })
      : kind === 'rack' ? [{ ...ROW, simplified: [] }] : [ROW], options: familyOptions, stock: 'count', diagram: 'gear', partName,
    ...(standard ? { filterFields: MODULE_FIELDS, mechanicalBomDetails(row: CatalogItemRow, values: Readonly<Record<string, string>>) {
      // 部品表は行と欄の値だけで足りる。歯の輪郭は計算しない。
      const teeth = number(values, 'teeth');
      const widthMm = number(values, 'width');
      const helixAngle = kind === 'helical' ? number(values, 'helixAngle') : null;
      if (!Number.isSafeInteger(teeth) || teeth <= 0 || !Number.isFinite(widthMm) || widthMm <= 0
        || (helixAngle !== null && !Number.isFinite(helixAngle))) return null;
      return { kind: 'catalogGear' as const, form: kind, designation: row.size, teeth, widthMm,
        pressureAngle: BASIC_RACK.pressureAngle, helixAngle };
    } } : {}),
    ...(kind === 'spur' ? { spurMeshDimensions(row: CatalogItemRow, values: Readonly<Record<string, string>>) {
      const input = gearInput(kind, standard, row, values);
      return wheelOutline(input) === null ? null : input;
    } } : {}),
    build(row, values) {
      const geometry = shape(row, values);
      if (geometry === null) return null;
      const label = partName(row, values);
      if (isSimplifiedRepresentation(values)) return envelopePart(geometry.envelope, geometry.width, label);
      if (geometry.kind === 'roundedRack') return buildRoundedRack(geometry.rounded, geometry.width, label);
      return geometry.twist === null ? straightToothPart(geometry.outline, geometry.width, label)
        : helicalToothPart(geometry.outline, geometry.twist, geometry.width, label);
    },
    nominalVolume(row, values) {
      const geometry = shape(row, values);
      if (geometry === null) return null;
      const area = isSimplifiedRepresentation(values) ? envelopeArea(geometry.envelope)
        : geometry.kind === 'roundedRack' ? roundedRackArea(geometry.rounded) : outlineArea(geometry.outline);
      return area * geometry.width;
    },
  };
}

export const SPUR_GEAR_FAMILY = gearFamily('spur');
export const HELICAL_GEAR_FAMILY = gearFamily('helical');
export const RACK_GEAR_FAMILY = gearFamily('rack');

export const SPUR_JIS_GEAR_FAMILY = gearFamily('spur', true);
export const HELICAL_JIS_GEAR_FAMILY = gearFamily('helical', true);
export const RACK_JIS_GEAR_FAMILY = gearFamily('rack', true);
