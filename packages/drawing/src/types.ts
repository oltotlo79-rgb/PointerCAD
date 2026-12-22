import type { TitleBlockFieldDefinition } from './paper/titleBlock.js';
import type { DrawingViewConstruction } from './view/construction.js';
import type { DatumDefinition, GeometricToleranceFrame } from './gdt/types.js';
import type { WeldSymbol } from './welding/types.js';
import type { SubShapeOrigin } from './subShapeOrigin.js';

/** 図面の用紙座標(mm)。左下が原点で、上が +v(FR-701、§0.58)。 */
export type Point2 = readonly [number, number];

/** 図面が参照するモデルの Z-up 座標または方向。 */
export type Vector3 = readonly [number, number, number];

/** 図面の配置条件を直すための、表示言語に依存しない失敗。 */
export type DrawingLayoutFailureText =
  | { readonly key: 'drawing.error.detailOutside' | 'drawing.error.breakIntervalInvalid';
      readonly parameters: Readonly<Record<string, never>> }
  | { readonly key: 'drawing.error.breakIntervalCount'; readonly parameters: { readonly count: string } };

export interface DrawingLayoutFailure {
  readonly ok: false;
  /** 既存の文字列欄。表示側で text の鍵と値を使って訳す。 */
  readonly message: string;
  readonly text: DrawingLayoutFailureText;
}

/** 図面で使える線種(FR-707、FR-730)。 */
export type DrawingLineType = 'solid' | 'dashed' | 'chain' | 'chain2' | 'zigzag';

/** レイヤーの値を部分的に上書きする要素ごとのスタイル(FR-730)。 */
export interface DrawingElementStyle {
  readonly color?: string;
  readonly lineType?: DrawingLineType;
  readonly lineWidth?: number;
}

/** 式を文字列のまま保存するための、model の ExpressionValue と同じ構造(FR-207)。 */
export interface DrawingExpressionValue {
  readonly source: string;
  readonly value: number;
  readonly display: string;
}

/** 図面のパラメータ表の行(FR-207)。drawing を依存の葉に保つため構造をここで定義する。 */
export interface DrawingParameter {
  readonly name: string;
  readonly value: DrawingExpressionValue;
  readonly unit: 'mm' | 'degree' | 'none';
  readonly description: string;
}

/** 部分形状を再計算後に選び直すための保存済み指紋(FR-710)。 */
export type DrawingSubShapeFingerprint =
  | {
      readonly kind: 'face';
      readonly surfaceKind: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other';
      readonly area: number;
      readonly position: Vector3;
      readonly axis: Vector3 | null;
      readonly radius: number | null;
    }
  | {
      readonly kind: 'edge';
      readonly curveKind: 'line' | 'circle' | 'ellipse' | 'other';
      readonly length: number;
      readonly position: Vector3;
      readonly axis: Vector3 | null;
      readonly radius: number | null;
    }
  | { readonly kind: 'vertex'; readonly position: Vector3 };

/** 部品またはアセンブリの部分形状への参照(FR-706、FR-710)。 */
export interface DrawingSubShapeRef {
  readonly bodyFeatureId: string;
  readonly index: number;
  readonly fingerprint: DrawingSubShapeFingerprint;
  readonly origin?: SubShapeOrigin;
  /**
   * 選び直しの印(model の SubShapeRef と同じ)。10 巻を超えるらせんを分けて作る形に直したため、前の版で選んだ名前の無い参照に
   * 開く時に付く(io の drawingHelixSplit.ts)。印の付いた参照は「見つからない」になり、選び直すと消える。
   */
  readonly reselect?: 'helixSplit';
}

/** P10: 抱き込んだ元部品から展開を導出する入力。 */
export interface DrawingSheetFlatReference {
  readonly partId: string;
  readonly sourceFeatureId: string;
  readonly fixedPanelId: string;
  readonly seamConnectionIds: readonly string[];
}

/** 図面 ZIP に抱き込んだ参照元の素性(要件§8、§0.3)。 */
export interface DrawingSource {
  readonly sourceRef: string;
  readonly sourceKind: 'part' | 'assembly';
  /** partだけに指定できる。省略時は従来の折曲げ形状。 */
  readonly flatSheet?: DrawingSheetFlatReference;
  readonly fileName: string;
  readonly path: string;
  readonly contentHash: string;
  readonly importedAt: string;
}

/** 枠を表示するかという利用者の指定。線そのものは開くたびに作る(FR-725)。 */
export interface DrawingFrameSettings {
  readonly visible: boolean;
}

/** 表題欄へ保存する利用者入力。罫線と配置は導出する(FR-701、FR-725)。 */
export interface DrawingTitleBlock {
  readonly title: string;
  readonly drawingNumber: string;
  readonly revision: string;
  readonly author: string;
  readonly date: string;
  readonly material: string;
}

/** 用紙、縮尺、投影法の指定(FR-701、FR-703、FR-723、FR-725)。 */
export type DrawingProjectionMethod = 'first' | 'third';

/** Drawing-only envelope version for first-angle projection and typed machining notes. */
export const DRAWING_FEATURE_SCHEMA = 32;
export const FIRST_ANGLE_DRAWING_SCHEMA = DRAWING_FEATURE_SCHEMA;

export interface DrawingSheet {
  readonly paperSizeId: string;
  readonly orientation: 'landscape' | 'portrait';
  readonly scale: number;
  /** 用紙の縮尺の原式。省略時は従来の数値指定。 */
  readonly scaleExpression?: string;
  readonly projectionMethod: DrawingProjectionMethod;
  readonly frame: DrawingFrameSettings;
  readonly titleBlock: DrawingTitleBlock;
  readonly generalTolerance?: string;
  /** 表題欄の項目・並び・固定文字(FR-725)。省略時は既定の項目。 */
  readonly titleBlockFields?: readonly (TitleBlockFieldDefinition & { readonly widthExpression?: string })[];
  /** 新規注記と表題欄の文字高さ(mm)。既存の個別指定はそのまま使う。 */
  readonly textHeight?: number;
  /** 紙面のmmで評価した文字高さの原式。 */
  readonly textHeightExpression?: string;
  /** 縮尺の候補。値自体はscaleに持つ。 */
  readonly scaleOptions?: readonly number[];
  /** scaleOptionsと同じ順・個数の原式。 */
  readonly scaleOptionExpressions?: readonly string[];
}

/** P8 で扱う投影図の種類(FR-702、FR-704、FR-713〜715)。 */
export type DrawingViewKind =
  | 'front'
  | 'top'
  | 'right'
  | 'left'
  | 'rear'
  | 'bottom'
  | 'isometric'
  | 'section'
  | 'detail'
  | 'auxiliary'
  | 'partial'
  | 'broken';

/** 用紙上の投影図。投影線は保存せず、この指定から作り直す(FR-702)。 */
export interface DrawingView {
  readonly id: string;
  readonly name: string;
  readonly kind: DrawingViewKind;
  readonly position: Point2;
  /** null は図面全体の縮尺を継ぐ(FR-704)。 */
  readonly scale: number | null;
  readonly direction: Vector3;
  readonly xDir: Vector3;
  readonly showHidden: boolean;
  readonly showCenterLines: boolean;
  /** 元形状の安定ID。中心線を消した操作を再投影・保存後も保持する(FR-708)。 */
  readonly hiddenCenterMarkIds?: readonly string[];
  readonly construction?: DrawingViewConstruction;
  /** Stable assembly presentation step, sampled at its end. */
  readonly explodedStepId?: string;
  readonly section?: {
    readonly cuttingLineId: string;
    readonly direction: 'forward' | 'backward';
    readonly label: string;
  };
  readonly detail?: { readonly center: Point2; readonly radius: number; readonly scale: number };
  readonly breakOut?: { readonly boundary: readonly Point2[]; readonly depth: number };
  readonly layerId: string;
  readonly style?: DrawingElementStyle | null;
}

/** 注記と引出線注記(FR-711、FR-721、FR-723)。 */
export interface Annotation {
  readonly id: string;
  readonly kind: 'note' | 'leaderNote' | 'surfaceFinish' | 'generalTolerance';
  readonly text: string;
  readonly position: Point2;
  readonly leader?: readonly Point2[];
  readonly leaderEnd?: 'arrow' | 'dot';
  readonly target?: DrawingSubShapeRef;
  /** 新しい注記は図・元文書・部品まで含む参照を保持する。targetは旧保存形との互換用。 */
  readonly sourceTarget?: DimensionTarget;
  readonly surfaceFinish?: {
    readonly process: 'basic' | 'removal' | 'noRemoval';
    readonly parameter: 'Ra' | 'Rz';
    readonly value: DrawingExpressionValue;
  };
  /** ねじ等の表示文字は元部品から作る。注記へ複製して保存しない。 */
  readonly machiningFeatureId?: string;
  /** Explicitly distinguishes a new source-verified machining note from an older leader. */
  readonly machiningNoteKind?: 'chamfer' | 'hole';
  readonly height: number;
  readonly layerId: string;
  readonly style?: DrawingElementStyle | null;
}

/** 部品表・穴表・改訂欄・係数の表の保存形(FR-728、FR-729、J-05c)。係数の表の行は保存せず、表示の時に元の部品の係数から作る。 */
export interface DrawingTable {
  readonly id: string;
  readonly kind: 'bom' | 'hole' | 'revision' | 'parameter';
  readonly position: Point2;
  readonly columns: readonly string[];
  readonly rows?: readonly (readonly string[])[];
  readonly options: Readonly<Record<string, string | number | boolean>>;
  readonly layerId: string;
  readonly style?: DrawingElementStyle | null;
}

/** 組図の部品番号と引出線(FR-726、FR-728)。 */
export interface Balloon {
  readonly sourceTarget?: DimensionTarget;
  readonly targetKind?: 'face' | 'edge';
  readonly id: string;
  readonly itemNumber: number;
  readonly componentIds: readonly string[];
  readonly position: Point2;
  readonly leader: readonly Point2[];
  readonly layerId: string;
  readonly style?: DrawingElementStyle | null;
}

/** 図面要素が継ぐ表示・印刷スタイル(FR-730)。 */
export interface DrawingLayer {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly printable: boolean;
  readonly color: string;
  readonly lineType: DrawingLineType;
  readonly lineWidth: number;
}

import type { Dimension, DimensionTarget } from './dimension/types.js';

/** `.pcadd` の document.json に保存する図面文書。id を除く内容の欄は11個(§2.3)。 */
export interface DrawingDocument {
  readonly id: string;
  readonly name: string;
  readonly schemaVersion: number;
  /** The document's previous version, kept only while the new drawing features are used. */
  readonly priorDrawingSchemaVersion?: number;
  readonly source: DrawingSource;
  readonly sheet: DrawingSheet;
  readonly views: readonly DrawingView[];
  readonly dimensions: readonly Dimension[];
  readonly annotations: readonly Annotation[];
  readonly tables: readonly DrawingTable[];
  readonly balloons: readonly Balloon[];
  readonly datums: readonly DatumDefinition[];
  readonly gdtFrames: readonly GeometricToleranceFrame[];
  readonly weldSymbols: readonly WeldSymbol[];
  readonly layers: readonly DrawingLayer[];
  readonly parameters: readonly DrawingParameter[];
}
