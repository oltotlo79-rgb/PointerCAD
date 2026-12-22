import type { DriveProfile } from '../../drive/driveCatalog.js';
import { createDriveChainLinkFamily } from '../../drive/driveFamilies.js';
import { publicCatalogEvidence } from '../catalogStandardCitation.js';
import type { CatalogFamily, CatalogItemRow } from '../types.js';
import { ROLLER_CHAIN_VALUES } from './rollerChainRows.js';

const STANDARD = 'JIS B 1801:2020';
/** 掛ける窓が呼びの下に出す。規格に名目の寸法が無く、どの限度で描くかを知らせる。 */
const LIMIT_NOTE = '規格の限度の寸法で描きます。ローラ・ピンの径、プレートの高さ、ピンの長さは最大値、内リンクの内幅とブシュの穴は最小値、プレートの厚さは参考値です。';
const SIMPLIFIED = ['規格の最大値・最小値で描いた寸法', 'プレートのくびれ', 'ローラとブシュの境', '継手リンク'] as const;

const rows: readonly CatalogItemRow[] = ROLLER_CHAIN_VALUES.map(([designation, pitch, rollerDiameter, innerWidth, pinDiameter,
  bushingBore, innerPlateHeight, outerPlateHeight, pinLength, plateThickness]) => ({
  key: designation, size: designation, standardLabel: STANDARD,
  dims: { pitch, rollerDiameter, innerWidth, pinDiameter, bushingBore, innerPlateHeight, outerPlateHeight, pinLength,
    innerPlateThickness: plateThickness, outerPlateThickness: plateThickness },
  evidence: publicCatalogEvidence({ standardLabel: STANDARD }),
  verification: 'final-standard', verified: true, note: LIMIT_NOTE, simplified: SIMPLIFIED, omitDefaultDensity: true,
}));

/** ローラチェーンのコマ(内リンク・外リンク)の族。掛ける命令だけが作る(行は選ぶ窓に出さない)。 */
export const DRIVE_ROLLER_CHAIN_FAMILY: CatalogFamily = createDriveChainLinkFamily({
  id: 'drive-roller-chain-jis-b1801', kindKey: 'catalog.mechanical.kind.driveRollerChain',
  catalogRevision: 'roller-chain-jis-b1801-2020-1', generatorRevision: 'drive-chain-link-1', diagram: null,
}, rows);

export const DRIVE_ROLLER_CHAIN_PROFILES: readonly DriveProfile[] = rows.map((row) => ({
  kind: 'rollerChain', family: DRIVE_ROLLER_CHAIN_FAMILY, row,
}));
