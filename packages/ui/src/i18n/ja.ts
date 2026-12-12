/**
 * 画面に出す日本語の文言(NFR-MA-5)。
 *
 * **表は機能ごとの JSON に分けてある**。1 本の大きな表を複数の担当で
 * 取り合うと、末尾へ足すだけの追記どうしでも衝突するため。**鍵も文言も分ける前から
 * 1 つも変えていない。** 足すときはこのファイルではなく、その機能の JSON へ書く。
 *
 * 分けた JSON のあいだで鍵が重なると、後から重ねたほうが黙って勝ってしまう。
 * それを落とすのが `jaMessages.test.ts` の「鍵が重なっていない」1 件。
 */
import numericInput from './ja/numericInput.json';
import propertyPanel from './ja/propertyPanel.json';
import toolbar from './ja/toolbar.json';
import statusBar from './ja/statusBar.json';
import sketch from './ja/sketch.json';
import solid from './ja/solid.json';
import file from './ja/file.json';
import view from './ja/view.json';
import parameters from './ja/parameters.json';
import assembly from './ja/assembly.json';
import manualOrthogonalJoint from './ja/manualOrthogonalJoint.json';
import assemblyRefusal from './ja/assemblyRefusal.json';
import assemblyStability from './ja/assemblyStability.json';
import steelBend from './ja/steelBend.json';
import catalog from './ja/catalog.json';
import drawing from './ja/drawing.json';
import drawingDiagnostics from './ja/drawingDiagnostics.json';
import mathScalar from './ja/mathScalar.json';
import functionPlotDiagnostics from './ja/functionPlotDiagnostics.json';
import help from './ja/help.json';
import sheetMetal from './ja/sheetMetal.json';
import strength from './ja/strength.json';
import beam from './ja/beam.json';
import analysisReport from './ja/analysisReport.json';
import plasticBar from './ja/plasticBar.json';
import fatigue from './ja/fatigue.json';
import fatigueStrain from './ja/fatigueStrain.json';
import fatigueLocalCycle from './ja/fatigueLocalCycle.json';
import solidAnalysis from './ja/solidAnalysis.json';
import solidPlastic from './ja/solidPlastic.json';
import solidFinite from './ja/solidFinite.json';
import shellAnalysis from './ja/shellAnalysis.json';
import script from './ja/script.json';
import math from './ja/math.json';
import mathGeometry from './ja/mathGeometry.json';
import mathPaletteBasic from './ja/mathPaletteBasic.json';
import mathPaletteCalculus from './ja/mathPaletteCalculus.json';
import mathPaletteSetsLogic from './ja/mathPaletteSetsLogic.json';
import commands from './ja/commands.json';

/** 機能ごとの表を 1 つに合わせたもの。鍵の型(`MessageKey`)はここから導く。 */
export const ja = {
  ...steelBend,
  // その場入力(道具ごとの段・欄・つまみ・選択肢)
  ...numericInput,
  // プロパティ区画
  ...propertyPanel,
  // ツールバー
  ...toolbar,
  // ステータスバーとコマンドライン
  ...statusBar,
  // スケッチ(拘束・編集の断り・原点)
  ...sketch,
  // ソリッドと外観(作る・加工の断り・材質)
  ...solid,
  // ファイルと入出力(保存・ひな形・書き出し・下絵・点検)
  ...file,
  // 表示とツリー(ビューキューブ・断面・測る・つまみ・設定)
  ...view,
  // パラメータ(FR-207)
  ...parameters,
  /*
   * アセンブリ。**鍵の先頭語は `assembly` と `assemblyError` の 2 つだけ**にしてある
   * (`solid` の `solidError`・`file` の `exchangeError` と同じ付け方)。組む・合わせる・
   * ジョイント・干渉・分解・部品表の道具名と、断りの文言がここに入る。
   */
  ...assembly,
  ...manualOrthogonalJoint,
  // 組立の中で断る理由(部品を直す・入れ子の締結・ドラッグ。W-01)。鍵の先頭語は `assembly`。
  ...assemblyRefusal,
  // 組立の外形・重心・転倒の角度(部品表の後の節。N-30)
  ...assemblyStability,
  // 規格部品の族(鋼材・アルミフレーム・機械要素の共通の選び方と、族の部品の断り)。鍵の先頭語は `catalog`。
  ...catalog,
  // 図面。道具・木・プロパティと、利用者へ返す断りの正本。
  ...drawing,
  ...drawingDiagnostics,
  ...help,
  ...sheetMetal,
  ...strength,
  ...beam,
  // 解析の報告書(梁と立体で共通の見出し・釦・断り)
  ...analysisReport,
  ...plasticBar,
  ...fatigue,
  ...fatigueStrain,
  ...fatigueLocalCycle,
  ...solidAnalysis,
  ...solidPlastic,
  ...solidFinite,
  ...shellAnalysis,
  ...script,
  ...math,
  ...mathScalar,
  ...functionPlotDiagnostics,
  ...mathGeometry,
  ...mathPaletteBasic,
  ...mathPaletteCalculus,
  ...mathPaletteSetsLogic,
  // 共通command登録。ショートカット一覧もこの名前を参照する。
  ...commands,
};

/** 分けた表そのもの(重なりの検査が読む)。並びは `ja` を合わせる順と同じ。 */
export const JA_PARTS: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  ['math', math],
  ['mathScalar', mathScalar],
  ['functionPlotDiagnostics', functionPlotDiagnostics],
  ['mathGeometry', mathGeometry],
  ['mathPaletteBasic', mathPaletteBasic],
  ['mathPaletteCalculus', mathPaletteCalculus],
  ['mathPaletteSetsLogic', mathPaletteSetsLogic],
  ['script', script],
  ['numericInput', numericInput],
  ['propertyPanel', propertyPanel],
  ['toolbar', toolbar],
  ['statusBar', statusBar],
  ['sketch', sketch],
  ['solid', solid],
  ['file', file],
  ['view', view],
  ['parameters', parameters],
  ['assembly', assembly],
  ['manualOrthogonalJoint', manualOrthogonalJoint],
  ['assemblyRefusal', assemblyRefusal],
  ['assemblyStability', assemblyStability],
  ['steelBend', steelBend],
  ['catalog', catalog],
  ['drawing', drawing],
  ['drawingDiagnostics', drawingDiagnostics],
  ['help', help],
  ['sheetMetal', sheetMetal],
  ['strength', strength],
  ['beam', beam],
  ['analysisReport', analysisReport],
  ['plasticBar', plasticBar],
  ['fatigue', fatigue],
  ['fatigueStrain', fatigueStrain],
  ['fatigueLocalCycle', fatigueLocalCycle],
  ['solidAnalysis', solidAnalysis],
  ['solidPlastic', solidPlastic],
  ['solidFinite', solidFinite],
  ['shellAnalysis', shellAnalysis],
  ['commands', commands],
];
