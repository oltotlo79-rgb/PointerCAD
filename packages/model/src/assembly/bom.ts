/**
 * アセンブリの部品表(FR-611)。
 *
 * 保存文書を書き換えず、置いた部品と解決済みの体積から表示行を作る純関数である。
 * 同じ部品の判定は `partKeyOf` に集め、材質を加えた組を部品表の同一性にする(前の呼びで保存した族の部品は、今の呼びの部品と同じ同一性と名前にする)。
 * 形の作り分けだけの欄(ベルトを掛けた輪・形の表し方)が違う部品は、買う物として同じなので 1 行にする。
 * 規格部品の鍵には寸法表と生成台本の改訂も既に含まれるため、改訂が違う形を
 * 同じ行へ混ぜない。行番号は保存せず、木を最初に歩いた順から毎回導出する。
 */

import {
  findDensityMaterial,
} from '../appearance/densityMaterials.js';
import { massFromVolume } from '../measure/massProperties.js';
import type { MaterialBearingPartDocument } from './massProperties.js';
import { catalogItemFallbackMaterialLabel, catalogItemNominalMass, catalogItemRow, catalogPurchaseSource, catalogSteelStockUse } from './catalog/source.js';
import type { CatalogSteelStockUse } from './catalog/catalogSteelStockUse.js';
import { currentCatalogItemName, currentCatalogItemSource } from './catalog/formerCatalogItems.js';
import { materialOf } from './massProperties.js';
import { partKeyOf, type StandardPartSource } from './resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument, BomSettings } from './types.js';
import { bomStandardDetails } from './bomStandardDetails.js';

/** 部品表の質量計算に必要な、カーネルから得たボディの最小の形。 */
export interface BomBody {
  readonly volume: number;
}

/** 展開可能なサブアセンブリ 1 件。サブアセンブリの再帰解決の結果をそのまま渡せる。 */
export interface BomSubAssemblyData {
  readonly assembly: AssemblyDocument;
  readonly resolved: BomResolvedData;
}

/** 部品表が解決結果から読む欄。描画用の `AssemblyView` より小さく保つ。 */
export interface BomResolvedData {
  readonly partKeys: ReadonlyMap<string, string>;
  readonly bodies: ReadonlyMap<string, readonly BomBody[]>;
  /** 材質を持つ将来版を含む、抱き込んだ部品文書。 */
  readonly documents?: ReadonlyMap<string, MaterialBearingPartDocument>;
  /** `assemblyRef` から中身を引く表。無ければサブアセンブリは 1 行のままにする。 */
  readonly subAssemblies?: ReadonlyMap<string, BomSubAssemblyData>;
}

/** 部品表の表示元になる集計行。 */
export interface BomRow {
  /** 部品・材質・入れ子の名前空間から作る、並べ替えても変わらない識別子。 */
  readonly rowKey: string;
  /** 木で最初に現れた順から導出した表示番号。保存データではない。 */
  readonly number: number;
  readonly name: string;
  readonly configurationName: string | null;
  readonly quantity: number;
  /** 密度表の id。材質は部品表の同一性に含む。 */
  readonly materialId: string;
  /** model では翻訳を持たないため安定した材料名として id を渡す。UI が表示名へ訳す。 */
  readonly materialName: string;
  /**
   * 部品にも部品文書にも材質が無く、族の行が密度の材質を持たずに材質の表示(例「樹脂(LDPE)」)を持つ時だけ、その表示。
   * 部品表の材質の欄は、これが有ればこれを出す(既定の鋼と出さない。統括の決定 2026-11-17 22:5x の (d))。無い行は今までどおり。
   */
  readonly catalogMaterialLabel?: string;
  /** 1 個の質量。形の作り分けだけが違う部品をまとめた行で質量が揃わない時は、合計を個数で割った値。 */
  readonly massEach: number | null;
  readonly massTotal: number | null;
  readonly standardDetails?: NonNullable<ReturnType<typeof bomStandardDetails>>;
  readonly componentIds: readonly string[];
  /** この行を最初に作った出現の階層経路。 */
  readonly occurrencePath: readonly string[];
  /** 同じ行へ集計した全出現の階層経路。 */
  readonly occurrencePaths: readonly (readonly string[])[];
}

interface MutableBomRow {
  readonly standardDetails?: NonNullable<ReturnType<typeof bomStandardDetails>>;
  readonly rowKey: string;
  readonly number: number;
  readonly name: string;
  readonly configurationName: string | null;
  readonly materialId: string;
  readonly materialName: string;
  readonly catalogMaterialLabel?: string;
  readonly massEach: number | null;
  /** 形の作り分けだけが違う部品をまとめる行の、部品ごとの質量(形が違うと体積も違う)。ほかの行には無い。 */
  readonly purchaseMasses?: (number | null)[];
  quantity: number;
  readonly componentIds: string[];
  readonly occurrencePath: readonly string[];
  readonly occurrencePaths: (readonly string[])[];
}

/** 既定名 `<部品名>:<n>` の採番だけを落とし、利用者が付けた通常の名前は保つ。 */
export function bomPartName(component: AssemblyComponent): string {
  return component.name.replace(/:\d+$/u, '');
}

/** 行キーに区切り文字を安全に入れる。元の鍵が違えば同じ行キーにはならない。 */
function rowKeyOf(scope: string, partKey: string, materialId: string): string {
  return `bom:${encodeURIComponent(scope)}:${encodeURIComponent(partKey)}:${encodeURIComponent(materialId)}`;
}

/** ボディが得られなかった、または壊れた体積なら null。空の有効な部品は体積 0 とする。 */
function volumeOf(partKey: string, resolved: BomResolvedData): number | null {
  const bodies = resolved.bodies.get(partKey);
  if (bodies === undefined) {
    return null;
  }
  let volume = 0;
  for (const body of bodies) {
    if (!Number.isFinite(body.volume) || body.volume < 0) {
      return null;
    }
    volume += body.volume;
  }
  return Number.isFinite(volume) ? volume : null;
}

function massOf(partKey: string, materialId: string, resolved: BomResolvedData): number | null {
  const material = findDensityMaterial(materialId);
  const volume = volumeOf(partKey, resolved);
  return material === undefined || volume === null
    ? null
    : massFromVolume(volume, material.density);
}

/**
 * 形の体積からでなく族が持つ 1 個の質量(製造元の寸法に合わせたフレームの系列の単位質量 × 長さ)。持たない部品は null
 * (今の体積 × 密度にする)。簡略形状の体積で質量を出すと実物と大きく違う族のため。
 */
function nominalMassOf(component: AssemblyComponent): number | null {
  return component.source.kind === 'standardPart' ? catalogItemNominalMass(component.source) : null;
}

/** Show the catalog steel grade when placement still uses the row's default material. */
function catalogMaterialLabelOf(component: AssemblyComponent, partDocument: MaterialBearingPartDocument | undefined): string | null {
  const { source } = component;
  if (source.kind !== 'standardPart') return null;
  const material = component.materialId ?? partDocument?.materialId;
  const row = catalogItemRow(source);
  if (row?.steelStock !== undefined && (material === undefined || material === row.densityMaterialId)) return row.materialLabel ?? null;
  return material === undefined ? catalogItemFallbackMaterialLabel(source) : null;
}

/**
 * 前の呼び(行の formerSizes)と、前の行の鍵・選択値(`formerCatalogItems.ts`)で保存した族の部品を、今の値に読み替えた保存の形。そうでない部品は null。部品表の同一性と名前だけに使い、
 * 保存の値・形・質量は読み替えない(部品の鍵 `partKeyOf` は梁の解析などが保存するので変えない)。
 */
function currentSizeSource(component: AssemblyComponent): StandardPartSource | null {
  const { source } = component;
  if (source.kind !== 'standardPart' || source.catalog !== 'catalogItem') return null;
  const row = catalogItemRow(source);
  if (row === null) return null;
  const saved = currentCatalogItemSource(source);
  const current = row.size === saved.size ? saved : { ...saved, size: row.size };
  return current === source ? null : current;
}

/** 部品表の行の名前。前の呼びで保存した族の部品は、名前の頭の前の呼びを今の呼びに読み替える(利用者が付けた名前は保つ)。 */
function bomRowName(component: AssemblyComponent, current: StandardPartSource | null): string {
  const { source } = component;
  if (current === null || source.kind !== 'standardPart') return bomPartName(component);
  const name = currentCatalogItemName(bomPartName(component), source);
  const saved = currentCatalogItemSource(source).size;
  return name.startsWith(saved) ? current.size + name.slice(saved.length) : name;
}

function compareNullableNumber(left: number | null, right: number | null): number {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  return left - right;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareRows(left: BomRow, right: BomRow, settings: BomSettings): number {
  let compared = 0;
  switch (settings.sortBy) {
    case 'number': compared = left.number - right.number; break;
    case 'name': compared = compareText(left.name, right.name); break;
    case 'quantity': compared = left.quantity - right.quantity; break;
    case 'mass': compared = compareNullableNumber(left.massTotal, right.massTotal); break;
  }
  return compared === 0 ? left.number - right.number : compared;
}

/** 族の行を読む既定材質だけを、この部品表を作る間に同じ保存形で共有する。 */
function bomMaterialId(component: AssemblyComponent, document: MaterialBearingPartDocument | undefined,
  defaults: Map<string, string>): string {
  const { source } = component;
  if (source.kind !== 'standardPart' || source.catalog !== 'catalogItem'
    || document?.materialId !== undefined || component.materialId !== undefined) return materialOf(component, document);
  const key = partKeyOf(source);
  const saved = defaults.get(key);
  if (saved !== undefined) return saved;
  const material = materialOf(component, document);
  defaults.set(key, material);
  return material;
}

/** 族の鋼材の使い方(行の確かめ)を、この部品表を作る間に同じ保存の形(部品の鍵)で共有する。部品ごとに登録口を引き直さない。 */
function bomSteelStock(source: StandardPartSource, steelStocks: Map<string, CatalogSteelStockUse | null>): CatalogSteelStockUse | null {
  const key = partKeyOf(source);
  const saved = steelStocks.get(key);
  if (saved !== undefined) return saved;
  const steelStock = catalogSteelStockUse(source);
  steelStocks.set(key, steelStock);
  return steelStock;
}

/** 買う物としての部品の鍵を、この部品表を作る間に部品の鍵ごとに 1 回だけ作る。形の作り分けだけの欄を持たない部品は null。 */
function bomPurchaseKey(source: StandardPartSource, partKey: string, purchaseKeys: Map<string, string | null>): string | null {
  const saved = purchaseKeys.get(partKey);
  if (saved !== undefined) return saved;
  const purchase = catalogPurchaseSource(source);
  const key = purchase === null ? null : partKeyOf(purchase);
  purchaseKeys.set(partKey, key);
  return key;
}

/** 集計した行の質量。まとめた部品の質量が揃わない時は、合計を実の和、1 個をその平均にする(1 つでも出せなければ null)。 */
function finishRow({ purchaseMasses, ...row }: MutableBomRow): BomRow {
  if (purchaseMasses === undefined || purchaseMasses.every((mass) => mass === row.massEach)) {
    return { ...row, massTotal: row.massEach === null ? null : row.massEach * row.quantity };
  }
  const known = purchaseMasses.filter((mass) => mass !== null);
  if (known.length < purchaseMasses.length) return { ...row, massEach: null, massTotal: null };
  const massTotal = known.reduce((sum, mass) => sum + mass, 0);
  return { ...row, massEach: massTotal / row.quantity, massTotal };
}

/**
 * 部品を同一性ごとに集計する。非表示は組み立ての一部なので数え、抑制は数えない。
 * サブアセンブリを展開するときも、循環・深さ超過・未解決なら親を 1 行として残す。
 */
export function buildBom(
  assembly: AssemblyDocument,
  resolved: BomResolvedData,
  settings: BomSettings = assembly.bom,
): readonly BomRow[] {
  const grouped = new Map<string, MutableBomRow>();
  const defaultCatalogMaterials = new Map<string, string>();
  // 前の呼びの読み替えと族の鋼材の使い方(どちらも行の確かめ)は、この呼び出しの中で部品の鍵ごとに 1 回だけ(部品表の窓は選択のたびに作り直すため)。
  const currentSizes = new Map<string, StandardPartSource | null>();
  const steelStocks = new Map<string, CatalogSteelStockUse | null>();
  const purchaseKeys = new Map<string, string | null>();
  let nextNumber = 1;

  const add = (
    component: AssemblyComponent,
    currentResolved: BomResolvedData,
    scope: string,
    path: readonly string[],
  ): void => {
    const partKey = currentResolved.partKeys.get(component.id) ?? partKeyOf(component.source);
    const partDocument = currentResolved.documents?.get(partKey);
    const materialId = bomMaterialId(component, partDocument, defaultCatalogMaterials);
    const configurationName = partDocument?.configurations.find((configuration) => configuration.id === partDocument.activeConfigurationId)?.name ?? null;
    const current = currentSizes.get(partKey) ?? (currentSizes.has(partKey) ? null : currentSizeSource(component));
    currentSizes.set(partKey, current);
    const source = component.source;
    const steelStock = source.kind === 'standardPart' ? bomSteelStock(source, steelStocks) : null;
    const purchaseKey = source.kind === 'standardPart' ? bomPurchaseKey(current ?? source, partKey, purchaseKeys) : null;
    const identityKey = steelStock?.pieceKey ?? purchaseKey ?? (current === null ? partKey : partKeyOf(current));
    const identity = `${scope}\u0000${identityKey}\u0000${materialId}`;
    const found = grouped.get(identity);
    if (found !== undefined) {
      found.quantity += 1;
      found.componentIds.push(component.id);
      found.occurrencePaths.push(path);
      found.purchaseMasses?.push(nominalMassOf(component) ?? massOf(partKey, materialId, currentResolved));
      return;
    }
    const massEach = nominalMassOf(component) ?? massOf(partKey, materialId, currentResolved);
    const catalogLabel = catalogMaterialLabelOf(component, partDocument);
    const standardDetails = source.kind === 'standardPart' ? bomStandardDetails(source, steelStock) : undefined;
    grouped.set(identity, {
      rowKey: rowKeyOf(scope, identityKey, materialId),
      number: nextNumber,
      name: bomRowName(component, current),
      configurationName,
      quantity: 1,
      materialId,
      materialName: materialId,
      ...(catalogLabel === null ? {} : { catalogMaterialLabel: catalogLabel }),
      ...(standardDetails === undefined ? {} : { standardDetails }),
      massEach,
      ...(purchaseKey === null ? {} : { purchaseMasses: [massEach] }),
      componentIds: [component.id],
      occurrencePath: path,
      occurrencePaths: [path],
    });
    nextNumber += 1;
  };

  const visit = (
    current: AssemblyDocument,
    currentResolved: BomResolvedData,
    scope: string,
    parentPath: readonly string[],
    ancestors: ReadonlySet<string>,
  ): void => {
    for (const component of current.components) {
      if (component.suppressed) continue;
      const path = [...parentPath, component.id];
      if (settings.expandSubAssemblies && component.source.kind === 'subAssembly') {
        const reference = component.source.assemblyRef;
        const nested = currentResolved.subAssemblies?.get(reference);
        if (nested !== undefined && !ancestors.has(reference) && ancestors.size < 8) {
          visit(
            nested.assembly,
            nested.resolved,
            `${scope}/${reference}`,
            path,
            new Set([...ancestors, reference]),
          );
          continue;
        }
      }
      add(component, currentResolved, scope, path);
    }
  };

  visit(assembly, resolved, 'root', [], new Set());
  const rows = [...grouped.values()].map(finishRow);
  return rows.sort((left, right) => compareRows(left, right, settings));
}
