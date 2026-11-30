import type { FailureText } from '../failureText.js';

// Compatibility text for direct callers and clones of the previous public results.
const LEGACY_JAPANESE = {
  'drawing.gdt.issue.unexpectedSize': "面や線の指示にはサイズ寸法を関連付けません。",
  'drawing.gdt.issue.sizeRequired': "同じ軸の直径寸法、または同じ二面の幅寸法を作成して関連付けてください。",
  'drawing.gdt.issue.unresolvedBasic': "参照する理論的に正確な寸法の対象が未解決です。寸法の対象を修復してください。",
  'drawing.gdt.issue.angleBasicRequired': "傾斜度には、姿勢を定義する理論的に正確な角度寸法を記入して参照してください。",
  'drawing.gdt.issue.placement': "文字高を1〜100mmとし、用紙上の位置とレイヤーを指定してください。",
  'drawing.gdt.issue.uniqueLabel': "データム名は重複しない英大文字1文字で指定してください。",
  'drawing.gdt.issue.datumTarget': "基準にする平面・直線・軸・中心平面が見つかりません。対象を選び直してください。",
  'drawing.gdt.issue.frameTarget': "公差の対象が見つかりません。面・線・軸を選び直してください。",
  'drawing.gdt.issue.segmentCount': "公差枠は1〜8段で指定してください。",
  'drawing.gdt.issue.chooseCharacteristic': "幾何公差の種類を選んでください。",
  'drawing.gdt.issue.featureCharacteristic': "この公差の種類は選んだ形体に指定できません。",
  'drawing.gdt.issue.zone': "選んだ形体と公差の種類に合う公差域を指定してください。",
  'drawing.gdt.issue.materialFeature': "最大実体公差は適用できる軸または中心平面に指定してください。",
  'drawing.gdt.issue.commonCount': "共通データムには2つの基準を指定してください。",
  'drawing.gdt.issue.duplicateDatum': "同じデータムを同一段で重複して指定できません。",
  'drawing.gdt.issue.unresolvedDatum': "参照するデータムが未解決です。基準を選び直してください。",
  'drawing.gdt.issue.targetAsDatum': "公差対象そのものを基準に指定できません。",
  'drawing.gdt.issue.materialDatum': "データムの最大実体指定にはサイズ形体を選んでください。",
  'drawing.gdt.issue.commonGeometry': "共通データムには、公称形状で同じ軸または同じ平面となる2つの基準を指定してください。",
  'drawing.gdt.issue.axisRequired': "この公差には基準となる軸が必要です。",
  'drawing.gdt.issue.invalidBasic': "参照する理論的に正確な寸法が見つからないか、寸法公差と併用されています。",
  'drawing.gdt.issue.angleUnit': "幾何公差の値に角度のパラメータは使えません。長さを指定してください。",
  'drawing.gdt.issue.positiveValue': "公差は正の長さで指定してください。最大実体公差を指定した場合は0も使えます。",
  'drawing.gdt.issue.datumForbidden': "この形状公差にはデータムを指定しません。",
  'drawing.gdt.issue.datumRequired': "必要な基準を、第1〜第3データムの順に指定してください。",
  'drawing.weld.issue.target': "溶接する面または継手の線が見つかりません。対象を選び直してください。",
  'drawing.weld.issue.placement': "紙上位置、文字高1〜100mm、レイヤーと尾の文章を確認してください。",
  'drawing.weld.issue.sideCount': "矢の側と反対側は各1組、側に関係しない指定は1組で記入してください。",
  'drawing.weld.issue.allAround': "全周記号は閉じた継手を連続して溶接する指定に使います。部分長さや断続・スポットとは併用しません。",
  'drawing.weld.issue.changed': "編集対象が変わりました。溶接記号を選び直してください。",
  'drawing.weld.issue.centerKind': "基線の中央への指定は、側に関係しないスポットまたはシーム溶接に使います。",
  'drawing.weld.issue.size': "すみ肉は脚長またはのど厚、スポットは直径、シームは幅を正の長さで指定してください。開先溶接の部分溶込みは溶接深さを指定します。",
  'drawing.weld.issue.length': "溶接長は正の長さで指定してください。スポットには長さを指定しません。",
  'drawing.weld.issue.pitchDistance': "中心間隔は正の長さで、断続する溶接の長さより大きくしてください。",
  'drawing.weld.issue.count': "溶接の個数は単位のない1〜10000の整数で指定してください。",
  'drawing.weld.issue.intermittent': "断続溶接は個数と中心間隔を組にし、スポット以外は溶接長も指定してください。",
  'drawing.weld.issue.rootGap': "ルート間隔は開先溶接に0以上の長さで指定してください。",
  'drawing.weld.issue.grooveDepth': "開先深さは開先溶接に正の長さで指定してください。",
  'drawing.weld.issue.grooveAngle': "開先角度はI形以外の開先溶接に0度より大きく180度より小さい角度で指定してください。",
  'drawing.weld.issue.contourRequired': "仕上げ方法とともに、平ら・凸形・凹形の表面形状を指定してください。",
  'drawing.weld.issue.contactFinish': "部材の接触面に行う抵抗溶接には、表面の仕上げ記号を併用しません。",
  'drawing.gdt.issue.datumChanged': "編集対象が変わりました。データムを選び直してください。",
  'drawing.gdt.issue.datumUnavailable': "データムを解決できません。",
  'drawing.gdt.issue.frameChanged': "編集対象が変わりました。公差枠を選び直してください。",
  'drawing.gdt.issue.frameUnavailable': "公差枠を解決できません。",
  'drawing.gdt.issue.copyLocation': "複製先の位置を有限の長さで指定してください。",
  'drawing.gdt.issue.labelsUsed': "データム名A〜Zをすべて使用しています。不要なデータムを整理してください。",
};

export type DrawingManufacturingIssueKey = keyof typeof LEGACY_JAPANESE;

interface ManufacturingIssueLocation {
  readonly segmentIndex?: number;
  readonly sideIndex?: number;
}

interface ManufacturingIssue<Code extends string> extends ManufacturingIssueLocation {
  readonly code: Code;
  readonly message: string;
  readonly diagnostic?: FailureText;
}

export function manufacturingIssue<Code extends string>(code: Code, key: DrawingManufacturingIssueKey,
  location?: ManufacturingIssueLocation): ManufacturingIssue<Code> {
  const issue: ManufacturingIssue<Code> = { code, message: LEGACY_JAPANESE[key], ...location };
  // Older callers compare, spread, and serialize this result. The current UI reads the key in process.
  const diagnostic: FailureText = { key, parameters: {} };
  Object.defineProperty(issue, 'diagnostic', { value: diagnostic });
  return issue;
}
