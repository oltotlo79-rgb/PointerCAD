/**
 * 規格部品の「族」の型（設計 案 C。鋼材・アルミフレーム・機械要素を同じ選び方で置くための共通の土台）。
 *
 * **保存されるのは、族の id・行の鍵・族の options の値と、族の 2 つの版の文字列だけ**
 * (`ComponentSource{ kind: 'standardPart', catalog: 'catalogItem', size, options: { family, item, … },
 * catalogRevision, generatorRevision }`)。形・寸法・出どころ・材質は保存せず、開くたびに族の表から組み直す
 * (rules/04「導出できるものは保存しない」)。
 *
 * 既存の 3 系統(従来の JIS の部品・材質別の鋼材・溶接のビード)はこの型を使わず、今までの保存の形と道のままにする。
 * 新しい族は `catalog/families/<族>.ts` に 1 族 1 ファイルで書き、`catalog/registry/<包み>.ts` の一覧へ
 * 必要な時だけ読む入口(`load`)を足す。
 */
import type { PartDocument } from '../../part/types.js';
import type { FrameSectionBounds } from '../frame/frameMembers.js';
import type { FrameSectionSlot } from '../frame/frameSlots.js';
import type { SteelEvidence } from '../standard/steelCatalog.js';

/** 選ぶ画面の分類(鋼材・アルミフレーム・機械要素)。 */
type CatalogGroup = 'steel' | 'aluminumFrame' | 'mechanical' | 'piping';

/** 版の確かさ。鋼材の台帳(`steelStandards.ts`)の確認の程度と同じ考え方。 */
type CatalogVerification = 'draft' | 'final-standard' | 'manufacturer-catalog' | 'unverified';

/** 寸法を添えて描く簡単な線図の種類。製造元の図・画像は使わない。 */
type DimensionDiagramId = 'rectTube' | 'angle' | 'iBeam' | 'channel' | 'lipChannel' | 'pipe'
  | 'pin' | 'nut' | 'bolt' | 'washer' | 'bearing' | 'camFollower' | 'bush' | 'compressionSpring' | 'tSlotFrame' | 'key' | 'sealRing' | 'oRing'
  | 'angleBracket' | 'joinPlate' | 'slotNut' | 'tSlotSeries' | 'flatBar' | 'roundBar' | 'tSlotNutBar' | 'tSlotNut' | 'roundNut' | 'frameCap'
  | 'flatPlate' | 'shapedPlate' | 'angleBracketCatalog' | 'footBase' | 'adjuster' | 'pipeFrame' | 'pipeFrameSlotted' | 'pipeFrameTwin'
  | 'smallFrame' | 'smallFrameCap' | 'bracketStock' | 'pipeFrameCap' | 'pipeFrameFoot' | 'pipeLongPart'
  | 'jointBar' | 'tSlotStud' | 'knurledNut' | 'panelBoardFixed' | 'panelBoardOrder' | 'panelPartBox' | 'panelCoverFrame' | 'connectorBox' | 'capFootBox' | 'caster'
  | 'movableBox' | 'accessoryBox' | 'pipeElbow' | 'pipeTee' | 'pipeSocket' | 'pipeCap' | 'pipePlug' | 'pipeNipple' | 'pipeBushing' | 'pipeFlange' | 'blockBracket'
  | 'sliderBox' | 'capAccessoryBox' | 'footPartBox' | 'slotLongPart'
  | 'doorPartBox'
  | 'drawerPartBox'
  | 'bracketPartBox'
  | 'toothedPulley' | 'gear'
  | 'shaftCollar'
  | 'linearShaft';

/**
 * 族の options の 1 つの鍵の指定。**鍵の名前は保存されるので、版の中で変えない。**
 * `family`・`item` は保存の形が使う鍵なので、族の指定には使えない(登録口が断る)。
 */
export interface CatalogOptionSpec {
  /** 例 `length`。 */
  readonly key: string;
  /** `lengthExpression` は正の長さの式、`numberExpression` は数の式、`choice` は `choices` のどれか。 */
  readonly kind: 'lengthExpression' | 'choice' | 'numberExpression' | 'structuredText';
  /** 画面の欄の名前の i18n の鍵。 */
  readonly labelKey: string;
  /** Optional localized reading guidance for a measured input. */
  readonly guideKey?: string;
  /** `choice` の選択肢(出どころのある物だけ)。 */
  readonly choices?: readonly string[];
  /** 選択行で使える表示候補。保存値の照合は族の invalidOptionFields が行う。 */
  readonly rowChoices?: (row: CatalogItemRow) => readonly string[];
  readonly choiceLabelKeys?: Readonly<Record<string, string>>;
  readonly choicePlaceholderKey?: string;
  /** 式の値の下限・上限(両端を含む。アプリの範囲で、規格や供給の約束ではない)。 */
  readonly min?: number;
  readonly max?: number;
  /** 新しく置く時の既定の値。保存の時は必ず書き出す(`optional` の欄だけは、既定の値の時に書き出さない)。 */
  readonly defaultValue: string;
  /** 行ごとに作れる範囲が違う族(呼びごとに長さの範囲がある止めねじなど)の、その行の既定の値。無い時は `defaultValue`。 */
  readonly rowDefault?: (row: CatalogItemRow) => string;
  /**
   * 後から足した任意の欄(フレームの留め。J-01 包み 5)。保存に無ければ既定の値として読み、既定の値の時は書き出さないので、
   * 欄を使わない部品の保存の形は欄を足す前と同じ(前の版でも開ける)。欄を使った部品は前の版が「保存の欄が合わない」で断る。
   * 選ぶ画面の欄には出さず、置く道(一括配置の留めの角)だけが書く(`shownInPicker` の欄だけは選ぶ画面にも出す)。
   */
  readonly optional?: boolean;
  /**
   * 任意の欄(`optional`)を、選ぶ画面の欄にも出す(形の表し方。`lengthOption.ts` の `representationOptionSpec`)。保存の読み書きは `optional` のまま
   * (保存に無ければ既定の値、既定の値の時は書き出さない)。`optional` でない欄は、この印によらず選ぶ画面に出る。
   */
  readonly shownInPicker?: boolean;
}

/**
 * 選ぶ画面で呼びを寸法で絞る欄 1 つ(P-01)。行の `dims` の `key` の値で絞る。`range` は最小・最大で絞る欄(内径・外径・幅など、
 * 値が細かく続いて並ぶ寸法)、`exact` は表にある値から 1 つを選んで絞る欄(呼び径・ピッチ・断面の太さなど、決まった段の値だけを取る寸法)。
 * 比べは両端を含み、許容差の中を同じとみる(ui の `catalogRowFilter.ts`)。
 */
interface CatalogFilterField {
  /** 行の `dims` の鍵。選ぶ画面に出す行(`listed` が false でない行)は、どれもこの鍵の有限の値を持つ(単体の検査が確かめる)。 */
  readonly key: string;
  /** 画面の欄の名前の i18n の鍵(寸法の表と同じ `catalog.dimension.*`)。 */
  readonly labelKey: string;
  /** 値の単位(今は長さだけ。角度などの欄を足す時に和を足す)。 */
  readonly unit: 'mm';
  readonly kind: 'range' | 'exact';
}

/**
 * 簡略の印の種類の鍵(判定に使う。表示は行の `simplified` の文)。`slotPositionSymmetric`: 溝と穴の横の位置を、資料の図に記入が
 * 無いので幅の中央に対して対称に置いた(フレームの溝への締結は、予告に溝の位置の簡略の知らせを出す)。種類を増やす時はここに足す。
 */
export type CatalogSimplifiedKind = 'slotPositionSymmetric';

/** Published stock and geometry information for the steel catalog group. */
export interface CatalogSteelStock {
  readonly section: string;
  readonly finish?: string;
  readonly availability: 'marked' | 'unconfirmed' | 'specialOrder';
  readonly geometry: 'publishedNominal' | 'referenceDesign' | 'measured';
  readonly stockLengthsMm?: readonly number[];
}

/** 族の 1 行。保存されるのは `key` と `size` だけで、ほかは導出と表示に使う(`size` は今の呼びか `formerSizes` のどれかで読む)。 */
type JisStandardNumber = `JIS ${string} ${number}${string}`;
type CatalogStandardNumber = JisStandardNumber | `ISO ${number}${string}`;

/** 構成する規格を列挙する。追補は対象のJIS番号を1件に特定する。 */
export type CatalogStandardCitation =
  | { readonly numbers: readonly [CatalogStandardNumber, ...CatalogStandardNumber[]]; readonly amendment?: never }
  | { readonly numbers: readonly [JisStandardNumber]; readonly amendment: { readonly sequence: number; readonly year: number } };

export interface CatalogItemRow {
  /** 検索で照合する規格品の一般呼び。保存される呼びと行の鍵はそのまま使う。 */
  readonly searchCallout?: string;
  /** 版の中で凍結する行の鍵(保存される)。 */
  readonly key: string;
  /** 呼び(保存される)。 */
  readonly size: string;
  /** 例 `JIS B 1354`。 */
  readonly standardLabel: string;
  readonly standardCitation?: CatalogStandardCitation;
  /** Display color applied when placing a catalog finish. */
  readonly placementColor?: string;
  /** 部品表の材質の表示。 */
  readonly materialLabel?: string;
  /**
   * 質量に使う密度の材質 id(`appearance/densityMaterials.ts` の steel・stainless・aluminum ほか)。
   * 密度の表に無い材料(LDPE・導電 PP・PU・NBR・部位ごとに材料の違う物)の行は持たない。持たない行は、質量を行の値(資料の 1 個の値)だけで出し、
   * 置いた部品に材質を付けない(統括の決定 2026-11-17 19:5x の (1))。
   */
  readonly densityMaterialId?: string;
  /** 材質の指定が無い場合に既定の鋼の密度を使わない。 */
  readonly omitDefaultDensity?: true;
  readonly steelStock?: CatalogSteelStock;
  readonly dims: Readonly<Record<string, number>>;
  /** 寸法の出どころ。形は鋼材と同じ(題名・版・URL・頁・SHA-256・取得日)。 */
  readonly evidence: SteelEvidence;
  readonly verification: CatalogVerification;
  /** false の行は画面で「要確認」と知らせる。 */
  readonly verified: boolean;
  /** 未確認または欠測の理由。確認済みなら空文字。 */
  readonly note: string;
  /**
   * 形のうち、資料の寸法で作らず簡略にした所(例「穴の位置」「取付けの脚と穴」)。選ぶ画面の行と切断の一覧に簡略の印として出す。
   * 資料の寸法どおりに作る行・印を持たない今までの族は持たない。
   */
  readonly simplified?: readonly string[];
  /**
   * 簡略の印の種類の鍵(判定だけに使う。印の文 `simplified` と同じ並びで持つ。行の表の道具が、印の文と鍵を対で書く)。
   * 鍵を持たない行・族は持たない(保存しない導出の欄なので、足しても保存の形と catalogRevision は変わらない)。
   */
  readonly simplifiedKinds?: readonly CatalogSimplifiedKind[];
  /**
   * 端のキャップなどの行が合うフレームの行の鍵(同じ資料のフレームの族の行。例: 小さい溝つきフレームの端のキャップ)。
   * 外形だけでは決まらない(外形が同じで溝の違うフレームがある)ので、行の表の道具が資料の記入から書く。持たない行・族は持たない
   * (保存しない導出の欄なので、足しても保存の形と catalogRevision は変わらない)。
   */
  readonly fitsFrameKeys?: readonly string[];
  /**
   * 資料と頁でない値の出どころ(持たない行は資料と頁。`evidence` の題名と頁)。資料に記入が無く、参考にした組立用の道具の画面の値で入れた行だけが
   * 持ち、画面の値の寸法の鍵(`dims` の鍵)を `fields` に並べる(利用者の回答 2026-11-21 16:0x: 印つきで入れる)。
   * 画面に出す文は ui の i18n が持つ。保存しない導出の欄なので、足しても保存の形と catalogRevision は変わらない。
   */
  readonly valueSource?: CatalogValueSource;
  /**
   * false の行は選ぶ窓(検索の行と呼びの欄)に出さない。前に保存したファイルの部品を読むためだけに残す行で、鍵で行を引く所・組む道・部品表は今どおり読む。
   * 持たない行は出す。保存しない導出の欄なので、足しても保存の形と catalogRevision は変わらない。
   */
  readonly listed?: false;
  /** 選ぶ窓に出さない行(`listed: false`)の代わりに出す、同じ族の行の鍵(値も呼びも同じ部品が資料の 2 つの頁に載る時)。 */
  readonly listedAs?: string;
  /**
   * 前の版で使っていた呼び(材料の表示などを直した行だけが持つ)。保存した部品の呼びが今の呼びかこのどれかなら読む(保存の形は書き換えない)。
   * 新しく置く部品は今の呼び。保存しない導出の欄なので、足しても保存の形と catalogRevision は変わらない。
   */
  readonly formerSizes?: readonly string[];
}

/** 資料と頁でない値の出どころ(今は参考にした組立用の道具の画面の値だけ。資料と頁の行は `valueSource` を持たない)。 */
export interface CatalogValueSource {
  readonly kind: 'toolScreen';
  readonly fields: readonly string[];
}

/**
 * 族 1 つ。`build`・`nominalVolume`・`partName` に渡す `values` は、族の options の指定の鍵だけを持つ
 * (保存の形の `family`・`item` は含まない)。値は登録口が範囲と形を確かめた後のものである。
 */
export interface CatalogSpurMeshDimensions {
  readonly module: number;
  readonly teeth: number;
  readonly pressureAngle: number;
  readonly width: number;
  readonly phase: number;
  readonly addendum: number;
  readonly dedendum: number;
}

interface DriveBomDetailsBase { readonly designation: string }

export type DriveBomDetails = DriveBomDetailsBase & (
  | { readonly kind: 'timingBelt'; readonly teeth: number; readonly widthMm: number; readonly pitchLengthMm?: number;
      readonly lengthCallout?: string; readonly widthCallout?: string }
  | { readonly kind: 'vBelt'; readonly lengthMm: number }
  | { readonly kind: 'vRibbedBelt'; readonly lengthMm: number; readonly ribs: number }
  | { readonly kind: 'rollerChain'; readonly link: 'inner' | 'outer'; readonly links: number }
);

export type MechanicalBomDetails = DriveBomDetails | (
  | { readonly kind: 'catalogGear'; readonly form: 'spur' | 'rack' | 'helical'; readonly designation: string;
      readonly teeth: number; readonly widthMm: number; readonly pressureAngle: number; readonly helixAngle: number | null }
  | { readonly kind: 'catalogTimingPulley'; readonly form: 'trapezoidal' | 'curved'; readonly designation: string;
      readonly faceWidthMm: number; readonly boreMm: number }
  | { readonly kind: 'catalogVPulley'; readonly designation: string; readonly datumDiameterMm: number; readonly boreMm: number }
  | { readonly kind: 'catalogTaperKey'; readonly designation: string; readonly lengthMm: number }
  | { readonly kind: 'catalogWoodruffKey'; readonly designation: string; readonly form: 'round' | 'flat' }
  | { readonly kind: 'catalogCountersunkRivet'; readonly designation: string; readonly lengthMm: number;
      readonly headDiameterMm: number; readonly includedAngle: 75 | 90 }
  | { readonly kind: 'catalogSquareNut'; readonly designation: string; readonly acrossFlatsMm: number;
      readonly heightMm: number; readonly pitchMm: number }
);

/** 1 本のベルトを掛ける輪(部品の座標。軸は +Z)。`lineOffset` は、`diameter` の線からベルトの長さを数える線まで半径へ足す長さ。 */
interface CatalogBeltSheave {
  /** 溝の種類の呼び(同じ呼びのベルトだけを掛けられる)。 */
  readonly section: string;
  readonly diameter: number;
  readonly lineOffset?: number;
  /** 掛ける溝の中央の面の Z。 */
  readonly grooveCenterZ: number;
}

export interface CatalogFamily<Row extends CatalogItemRow = CatalogItemRow> {
  spurMeshDimensions?(row: Row, values: Readonly<Record<string, string>>): CatalogSpurMeshDimensions | null;
  /** 例 `jis-b-1354-parallel-pin`(保存される)。 */
  readonly id: string;
  readonly group: CatalogGroup;
  /** 画面の「種類」の i18n の鍵。 */
  readonly kindKey: string;
  /** 表の版(保存される)。表を直す時は版を増やし、古い版の行を残す。 */
  readonly catalogRevision: string;
  /** 形の台本の版(保存される)。 */
  readonly generatorRevision: string;
  readonly options: readonly CatalogOptionSpec[];
  /** `linear` は長さを持ち切断の一覧に出す物、`count` は個数で数える物。 */
  readonly stock: 'linear' | 'count';
  readonly diagram: DimensionDiagramId | null;
  readonly rows: readonly Row[];
  /**
   * 選ぶ画面で呼びを寸法で絞る欄(宣言の順に、呼びの欄の前に出す。P-01)。持たない族は寸法の欄を出さない。
   * 保存しない導出の欄なので、足しても保存の形と catalogRevision は変わらない。
   */
  readonly filterFields?: readonly CatalogFilterField[];
  /** Validated dimensions derived from the picked design and its entered measurements. */
  dimensionsFor?(row: Row, values: Readonly<Record<string, string>>): Readonly<Record<string, number>>;
  /** 実際に使う断面の根拠。行の既定分類を参照する既存の保存識別とは独立。 */
  stockGeometryFor?(row: Row, values: Readonly<Record<string, string>>): CatalogSteelStock['geometry'];
  /** 角の実測値で形を作る時だけ、行の但し書きから参考の角の文を除いた文。ほかの時は undefined(行の `note` のまま)。 */
  measuredCornerNote?(row: Row, values: Readonly<Record<string, string>>): string | undefined;
  /** 溝に 1 本のベルトを掛けられる族だけが持つ。欄の値で形が作れない時は null。 */
  beltSheave?(row: Row, values: Readonly<Record<string, string>>): CatalogBeltSheave | null;
  /** Same fixed bore, envelope and axial length as the family builder. */
  shaftMountDimensions?(row: Row): { readonly innerDiameter: number; readonly outerDiameter: number; readonly length: number };
  /** A configured row may claim its standard only after its family validates these details. */
  readonly standardRequiresMechanicalBomDetails?: true;
  /** The saved parameters used to make this part, with the catalogue designation. */
  mechanicalBomDetails?(row: Row, values: Readonly<Record<string, string>>): MechanicalBomDetails | null;
  /** 形の作り分けだけに使い、買う物としては同じ欄の鍵(ベルトを掛けた輪・形の表し方)。部品表はこの欄の違いで行を分けない。 */
  readonly shapeOnlyOptions?: readonly string[];
  /** Option keys in a combination that cannot form the catalog part. */
  invalidOptionFields?(row: Row, values: Readonly<Record<string, string>>): readonly string[];
  build(row: Row, values: Readonly<Record<string, string>>): PartDocument | null;
  nominalVolume(row: Row, values: Readonly<Record<string, string>>): number | null;
  partName(row: Row, values: Readonly<Record<string, string>>): string;
  /**
   * 1 個の質量(g)を形の体積から計算せずに持つ族だけが持つ(製造元の寸法に合わせたフレームの系列は、単位質量 × 長さ)。
   * 部品表・切断の一覧の質量はこれを先に使い、無い族は体積 × 行の材質の密度。形を簡略にした族の質量を実物に近づけるため。
   */
  nominalMassG?(row: Row, values: Readonly<Record<string, string>>): number | null;
  /**
   * 長さを持つ族の断面の外形(部品の XY 面、mm)。線に沿って並べる時に外形の中心を線に乗せる(J-01)。
   * 欄の値で形が作れない時は null。持たない族は線に沿って並べられない。
   */
  sectionBounds?(row: Row, values: Readonly<Record<string, string>>): FrameSectionBounds | null;
  /**
   * 溝つきのフレームの族の断面の溝(部品の XY 面、J-02 P6a)。フレームの締結で溝の中心線を出す。位置は行の欄だけから出す。
   * 欄の値で形が作れない時は null。持たない族は溝の締結の相手にならない。
   */
  sectionSlots?(row: Row, values: Readonly<Record<string, string>>): readonly FrameSectionSlot[] | null;
}

/**
 * 登録口の 1 行。**族の表は必要な時だけ読む**(選ぶ画面を開いた時、文書に族の部品が見つかった時)ので、
 * ここには表を持たず、読む入口 `load` だけを置く(起動の時の読み込みを増やさない)。
 */
type CatalogAxisMount =
  | 'radial-ring' | 'wrapped-ring' | 'sintered-sleeve' | 'shaft-sleeve'
  | 'flanged-housing' | 'taper-bore' | 'axial-bearing' | 'not-applicable';

export interface CatalogFamilyEntry {
  readonly id: string;
  readonly group: CatalogGroup;
  readonly kindKey: string;
  /**
   * 選ぶ画面の指定の欄の説明の 1 行の i18n の鍵と、呼びの一覧の行の文字の形(説明を族ごとに持つ族だけ)。
   * `specified` は寸法を指定して作る族(行の文字は「寸法を指定して作る」)、`simplified` は資料の寸法に合わせて形を簡略にした族
   * (簡略の印を持つ行は、呼びに印を添える)。族を足す時は、この行だけを書けばよい(ui に族ごとの表を持たない)。
   */
  readonly hint?: { readonly key: string; readonly rowLabel: 'specified' | 'simplified' | 'default' };
  /** A current native proof of the catalog spring or the declared number of final solids. */
  readonly requiresSolidPlacement?: true | number;
  /** Bearings and bushes explicitly declare which shaft or housing placement they support. */
  readonly axisMount?: CatalogAxisMount;
  /** Created by assembly commands and resolved by saved ID. */
  readonly commandOnly?: true;
  readonly load: () => Promise<CatalogFamily>;
}
