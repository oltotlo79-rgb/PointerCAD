import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { MESSAGE_KEYS, type MessageKey, t } from './t.js';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const IMPORT_DIAGNOSTICS = [
  ['exchangeError.import.unreadable', 'このファイルを読めませんでした。ファイルが壊れているか、対応していない形式です。'],
  ['exchangeError.import.noShape', 'このファイルには形が入っていません。'],
  ['exchangeError.import.noSolid', 'このファイルにはソリッドが入っていません。面だけの形は読み込めません。'],
  ['exchangeError.import.missingComponent', 'この STEP ファイルのアセンブリ構造を読み取れませんでした。'],
  ['exchangeError.import.assemblyCycle', 'この STEP ファイルのアセンブリ参照が循環しているため、読み込めません。'],
  ['exchangeError.import.noFace', 'この形には面がありません。'],
  ['exchangeError.import.triangleLimit', 'この形は大きすぎて開けません(三角形が {count} 個)。'],
  ['exchangeError.import.archiveTooLarge', 'ファイルが大きすぎるため開けません。'],
] as const satisfies readonly (readonly [MessageKey, string])[];

const EXPORT_DIAGNOSTICS = [
  ['exchangeError.export.missingShape', 'もとになるソリッドが見つかりませんでした。もう一度計算し直してください。'],
  ['exchangeError.export.noTriangle', 'STL に書き出せる面がありません。原点に近い位置へ移動するか、STEP を使ってください。'],
  ['exchangeError.export.workerBroken', 'カーネルが止まりました。値を元に戻してから、もう一度お試しください。'],
  ['exchangeError.export.deadline', '書き出しが{seconds}秒を超えたため中止しました。形を確認してから、もう一度お試しください。'],
  ['exchangeError.export.triangleLimit', '書き出せる三角形は合計 {limit} 枚までです。'],
  ['exchangeError.export.memoryLimit', '書き出しに使える追加メモリは {mib} MiB までです。'],
] as const satisfies readonly (readonly [MessageKey, string])[];

const DXF_DIAGNOSTICS = [
  ['exchangeError.dxf.unsupported', 'この DXF の形式には対応していません。'],
  ['exchangeError.dxf.tooLarge', 'この DXF は大きすぎて開けません。'],
  ['exchangeError.dxf.nonUniformScale', 'ブロックの縦横で倍率が違う配置には対応していません。'],
  ['exchangeError.dxf.tooManyEntities', 'この DXF は図形が多すぎて取り込めません。'],
  ['exchangeError.dxf.blockNesting', 'ブロックの入れ子が深すぎます。'],
  ['exchangeError.dxf.invalidWriteValue', 'DXF に書き出せない値の図形が含まれています。'],
  ['exchangeError.dxf.controlCharacter', 'DXFの文字列に制御文字は使えません。'],
  ['exchangeError.dxf.invalidString', 'DXFの文字列が正しくありません。'],
  ['exchangeError.dxf.invalidPaperOrLayer', '図面の用紙またはレイヤーが正しくありません。'],
  ['exchangeError.dxf.notText', 'このファイルを読めませんでした。ファイルが壊れているか、対応していない形式です。'],
  ['exchangeError.dxf.notPlanar', 'この形は平らではないので DXF に書き出せません。'],
] as const satisfies readonly (readonly [MessageKey, string])[];

const THREE_MF_DIAGNOSTICS = [
  ['exchangeError.threeMf.number', 'ファイルへ書けない数が含まれています。'],
  ['exchangeError.threeMf.positions', '書き出す三角形の頂点の並びが正しくありません。'],
  ['exchangeError.threeMf.indices', '書き出す三角形の添字の並びが正しくありません。'],
  ['exchangeError.threeMf.color', '書き出しの色の値が正しくありません。'],
  ['exchangeError.threeMf.triangleLimit', '3MFの三角形は{limit}万枚までです。'],
  ['exchangeError.threeMf.memoryLimit', '3MF書き出しの追加メモリは{mib}MiBまでです。'],
  ['exchangeError.threeMf.deadline', '3MF書き出しの計算時間は{seconds}秒までです。'],
] as const satisfies readonly (readonly [MessageKey, string])[];


/**
 * 日本語(ひらがな・カタカナ・漢字・全角記号)と判定するコードポイント範囲。
 * ESLint の no-irregular-whitespace が全角スペース(U+3000)などの
 * 空白類文字リテラルを検査対象にするため、正規表現の文字クラスではなく
 * 数値のコードポイント範囲として持つ。
 */
const JAPANESE_CODE_POINT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x3000, 0x303f], // 区切り記号・句読点
  [0x3040, 0x309f], // ひらがな
  [0x30a0, 0x30ff], // カタカナ
  [0x4e00, 0x9fff], // 漢字
  [0xff00, 0xffef], // 全角英数・記号
];

function containsJapanese(text: string): boolean {
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) {
      continue;
    }
    if (JAPANESE_CODE_POINT_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end)) {
      return true;
    }
  }
  return false;
}

function listFiles(directory: string, extension: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...listFiles(fullPath, extension));
    } else if (entry.name.endsWith(extension)) {
      found.push(fullPath);
    }
  }
  return found;
}

/** 注釈は日本語で書いてよいので、判定の前に取り除く。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 検査の独立した期待文字列は翻訳対象ではない。製品の .tsx だけを点検する。 */
function hasHardcodedComponentJapanese(file: string, source: string): boolean {
  return !file.endsWith('.test.tsx') && containsJapanese(stripComments(source));
}

function igesDiagnosticReads(file: string): string[] {
  const path = join(sourceRoot, 'file', file);
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const keys: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) && node.text.startsWith('exchangeError.iges')) {
      const parent = node.parent;
      const returned = ts.isReturnStatement(parent) && parent.expression === node;
      const translated = ts.isCallExpression(parent) && parent.arguments[0] === node
        && ['t', 'deps.messageOf'].includes(parent.expression.getText(source));
      if (returned || translated) keys.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return keys;
}

describe('UI 文字列リソース(NFR-MA-5)', () => {
  it('キーが 1 件以上あり、すべて空でない文字列を返す', () => {
    expect(MESSAGE_KEYS.length).toBeGreaterThan(0);
    for (const key of MESSAGE_KEYS) {
      expect(t(key).length, key).toBeGreaterThan(0);
    }
  });

  it('区画の見出しとステータスバーの案内が定義されている(FR-905)', () => {
    expect(t('featureTree.title')).toBe('モデルブラウザ');
    expect(t('propertyPanel.title')).toBe('プロパティ');
    expect(t('statusBar.unit')).toBe('単位: mm');
  });

  it('ビューキューブの 6 面の表記が揃っている(FR-103)', () => {
    expect([
      t('viewCube.front'),
      t('viewCube.back'),
      t('viewCube.right'),
      t('viewCube.left'),
      t('viewCube.top'),
      t('viewCube.bottom'),
    ]).toEqual(['前', '後', '右', '左', '上', '下']);
  });

  it('表示の単位の札が mm / inch の 2 つそろっている(FR-811、P6 タスク3)', () => {
    // mm 側は P5 までの固定の札とまったく同じ文字にしてある(見た目を変えない)。
    expect(t('statusBar.unitMillimeter')).toBe('単位: mm');
    expect(t('statusBar.unitInch')).toBe('単位: inch');
    expect(t('statusBar.unitHint').length).toBeGreaterThan(0);
  });

  it('入出力は既存の5つの断り・警告と、IGES固有の3つの断りを表示する', () => {
    // ExportNoticeKey and IGES keep their own messages. Typed failures complete the namespace.
    const expected = [
      ['exchangeError.nothingToExport', '書き出せるソリッドがありません。'],
      ['exchangeError.shellNotSupported', '閉じていない面を含む形は STL・3MF に書き出せません。'],
      ['exchangeError.igesUnavailable', 'この環境では IGES の読み書きに対応していません。'],
      ['exchangeError.igesUnit', 'ミリメートルまたはインチで書かれた IGES ファイルを選んでください。'],
      ['exchangeError.igesMeshNotSupported', '読み込んだ三角形の形は IGES に書き出せません。STL・3MF・OBJ・glTF なら書き出せます。'],
      ['exchangeError.meshNotSupported', '読み込んだ三角形の形は STEP に書き出せません。STL・3MF・OBJ・glTF なら書き出せます。'],
      ['exchangeError.colorNotSupported', 'この環境では色を書き出せません。形だけを書き出します。'],
      ['exchangeError.qualityIgnored', 'この形式では品質の指定は効きません。'],
    ] as const satisfies readonly (readonly [MessageKey, string])[];
    const keys = MESSAGE_KEYS.filter((key) => key.startsWith('exchangeError.'));
    const legacyKeys = expected.map(([key]) => key);
    const diagnostics = [...IMPORT_DIAGNOSTICS, ...EXPORT_DIAGNOSTICS, ...DXF_DIAGNOSTICS, ...THREE_MF_DIAGNOSTICS];
    expect(keys.filter(key => legacyKeys.some(legacy => legacy === key))).toEqual(legacyKeys);
    expect([...keys].sort()).toEqual([...legacyKeys, ...diagnostics.map(([key]) => key)].sort());
    for (const [key, message] of [...expected, ...diagnostics]) {
      expect(t(key), key).toBe(message);
    }
  });

  it('IGES固有の3つの鍵をパネルとファイルの4箇所で使う', () => {
    expect(igesDiagnosticReads('ExchangePanel.tsx')).toEqual(['exchangeError.igesUnavailable']);
    expect(igesDiagnosticReads('exchangeFile.ts')).toEqual([
      'exchangeError.igesMeshNotSupported', 'exchangeError.igesUnit', 'exchangeError.igesUnavailable',
    ]);
  });

  it('ファイルの種別の説明が 8 種そろっている(P6 タスク4・5)', () => {
    // `.pcad` だけは P2 からある `file.typeDescription` をそのまま使う(鍵を増やさない)。
    const descriptions = [
      t('file.typeDescription'),
      t('file.type.template'),
      t('file.type.step'),
      t('file.type.stl'),
      t('file.type.obj'),
      t('file.type.gltf'),
      t('file.type.threeMf'),
      t('file.type.dxf'),
    ];
    expect(descriptions.length).toBe(8);
    expect(new Set(descriptions).size).toBe(8);
  });

  it('アセンブリの断りの文言が 21 件そろっている(P7 §2.12、NFR-MA-5)', () => {
    /*
     * 計画書 P7 §2.12 の表(21 行)を**1 字も変えずに**写したもの。順番も表のとおり。
     *
     * 表が数を含む 3 件だけは `{min}` / `{max}` / `{value}` / `{total}` / `{count}` の
     * 差し込みにしてある(数は場面ごとに変わるため)。**差し込んだ結果が表の文と
     * 1 字も違わない**ことをここで固定するので、表と食い違えば落ちる
     * (差し込みの書き方は `sketch/constraintActions.ts` と同じ `replace`)。
     */
    const table: readonly (readonly [MessageKey, string])[] = [
      ['assemblyError.sameComponent', '同じ部品には合致を付けられません。'],
      [
        'assemblyError.curvedFace',
        'この面は合致に使えません。平らな面か円筒の面を選んでください。',
      ],
      ['assemblyError.noAxis', 'この形からは軸が決まりません。'],
      [
        'assemblyError.nearParallelAngle',
        'この角度では合致を付けられません。『平行』を使ってください。',
      ],
      [
        'assemblyError.negativeDistance',
        '距離は 0 以上にしてください。向きは『裏返す』で変えられます。',
      ],
      ['assemblyError.conflictingMates', 'この合致は同時には成り立ちません。'],
      ['assemblyError.redundantMates', '同じ条件が重なっています。'],
      ['assemblyError.fixedComponentDrag', 'この部品は固定されています。固定を外すと動かせます。'],
      [
        'assemblyError.tooManyComponents',
        '組める部品が多すぎます(上限 100 個)。組を入れ子にして分けてください。',
      ],
      [
        'assemblyError.noFixedComponent',
        '動かない部品がありません。1 つを固定すると位置が決まります。',
      ],
      ['assemblyError.jointRangeEnd', '可動範囲の端です({min}〜{max})。'],
      ['assemblyError.jointOutOfRange', '可動範囲の外です({min}〜{max}、いま {value})。'],
      ['assemblyError.selfContained', 'このアセンブリは自分自身を含んでいます。'],
      ['assemblyError.tooDeep', '組の入れ子が深すぎます(8 段まで)。'],
      [
        'assemblyError.partFileMissing',
        '元のファイルが見つかりません。取り込んだ形で開いています。',
      ],
      ['assemblyError.partFileUpdated', '部品が更新されています。取り込み直しますか。'],
      [
        'assemblyError.replaceUnmatchedMates',
        '合致 {total} 本のうち {count} 本が選び直せませんでした。そのまま差し替えますか。',
      ],
      ['assemblyError.interferenceFailed', 'この組の食い込みを測れませんでした。'],
      ['assemblyError.unknownStandardSize', 'この呼び寸法は用意されていません。'],
      ['assemblyError.noComponentsToCheck', '調べる部品がありません。'],
      ['assemblyError.editPartInAssembly', '部品の形はその部品を開いて直してください。'],
    ];
    expect(table.length).toBe(21);
    for (const [key, text] of table) {
      expect(t(key), key).toBe(text);
    }
    // 数を差し込むと、表に載っている例の文とちょうど同じになる。
    expect(
      t('assemblyError.jointRangeEnd').replace('{min}', '30°').replace('{max}', '120°'),
    ).toBe('可動範囲の端です(30°〜120°)。');
    expect(
      t('assemblyError.jointOutOfRange')
        .replace('{min}', '30°')
        .replace('{max}', '120°')
        .replace('{value}', '145°'),
    ).toBe('可動範囲の外です(30°〜120°、いま 145°)。');
    expect(
      t('assemblyError.replaceUnmatchedMates').replace('{total}', 'N').replace('{count}', 'M'),
    ).toBe('合致 N 本のうち M 本が選び直せませんでした。そのまま差し替えますか。');
    // 表の 21 件のほかに ui が持つのは、部品として開けなかったときの言い換え 1 件だけ
    // (io の「この形式の種類(assembly)にはまだ対応していません」は P7 では正しくない)。
    const keys = MESSAGE_KEYS.filter((key) => key.startsWith('assemblyError.'));
    expect(keys.length).toBe(22);
    expect(t('assemblyError.isAssemblyFile')).toBe('このファイルはアセンブリです。');
  });

  it('P7の合致・ジョイント・規格部品・部品表の見出しがすべてそろっている', () => {
    const mateKeys: readonly MessageKey[] = [
      'assembly.tool.mateCoincident', 'assembly.tool.mateConcentric',
      'assembly.tool.mateDistance', 'assembly.tool.mateAngle',
      'assembly.tool.mateParallel', 'assembly.tool.mateTangent',
    ];
    const jointKeys: readonly MessageKey[] = [
      'assembly.tool.jointRevolute', 'assembly.tool.jointSlider',
      'assembly.tool.jointCylindrical', 'assembly.tool.jointBall',
    ];
    const standardPartKeys: readonly MessageKey[] = [
      'assembly.standardPart.hexBolt', 'assembly.standardPart.hexNut',
      'assembly.standardPart.plainWasher', 'assembly.standardPart.springWasher',
      'assembly.standardPart.socketHeadCapScrew', 'assembly.standardPart.panHeadScrew',
      'assembly.standardPart.deepGrooveBallBearing', 'assembly.standardPart.structuralSection',
    ];
    const bomColumnKeys: readonly MessageKey[] = [
      'assembly.bom.column.number', 'assembly.bom.column.name',
      'assembly.bom.column.quantity', 'assembly.bom.column.material',
      'assembly.bom.column.mass',
    ];
    expect(mateKeys).toHaveLength(6);
    expect(jointKeys).toHaveLength(4);
    expect(standardPartKeys).toHaveLength(8);
    expect(bomColumnKeys).toHaveLength(5);
    for (const key of [...mateKeys, ...jointKeys, ...standardPartKeys, ...bomColumnKeys]) {
      expect(t(key).length, key).toBeGreaterThan(0);
    }
  });

  it('コンポーネント(.tsx)へ日本語を直書きしていない', () => {
    const offenders: string[] = [];
    for (const file of listFiles(sourceRoot, '.tsx')) {
      if (hasHardcodedComponentJapanese(file, readFileSync(file, 'utf8'))) {
        offenders.push(file);
      }
    }
    expect(offenders, 'ja.json へ移してください').toEqual([]);
  });

  it.each([
    ['MaterialPanel.tsx', 'const label = "規格の原案";', true],
    ['MaterialPanel.tsx', 'const value = <span>参考値</span>;', true],
    ['MaterialPanel.tsx', '// 表示は翻訳を参照\nconst label = t("material.label");', false],
    ['MaterialPanel.test.tsx', 'expect(label).toBe("規格の原案");', false],
    ['MaterialPanel.test.tsx', 'input.onChange({ value: "１６" });', false],
  ])('製品と試験の翻訳対象を分ける: %s / %s', (file, source, expected) => {
    expect(hasHardcodedComponentJapanese(file, source)).toBe(expected);
  });
});

/**
 * 製品のコードからも説明書(`{{ui:鍵}}`)からも引かれていない文言の鍵(未使用として確認した時点の残り)。
 * **ここへ足さない。** 新しく使われなくなった鍵は表から消す。ここにある鍵を使い始めたか消したら、
 * この一覧からも消す(一覧は減るだけ)。見た目に出ない文言は、翻訳や点検の手間だけを増やし、
 * 説明書の照合で「画面に無い文言」として紛れる(未使用の `exchange.dwgType` の点検)。
 */
const KNOWN_UNUSED_MESSAGE_KEYS: readonly string[] = [
  'commandLine.error.toolNotHere',
  'constraintList.countLabel',
  'constraintList.empty',
  'controlGuide.mathGeometry.tool',
  'exchange.import',
  'functionPoint.unsupported',
  'machiningError.notPlanarFace',
  'mathGeometry.hint',
  'mathGeometry.palette.pending',
  'propertyPanel.coilDiameter',
  'propertyPanel.coordinate.origin',
  'propertyPanel.count',
  'propertyPanel.cutPlane',
  'propertyPanel.diameter',
  'propertyPanel.embossRaised',
  'propertyPanel.patternPlacement',
  'propertyPanel.planeAngle',
  'propertyPanel.planeAzimuth',
  'propertyPanel.planeOffset',
  'propertyPanel.planeTilt',
  'propertyPanel.primitiveCenterCoordinate',
  'propertyPanel.radius',
  'propertyPanel.scaleFactor',
  'propertyPanel.sectionPoints',
  'propertyPanel.shellOutward',
  'propertyPanel.spacing',
  'propertyPanel.springLength',
  'propertyPanel.springPitch',
  'propertyPanel.springTurns',
  'propertyPanel.sweepFrenet',
  'propertyPanel.taperOutward',
  'propertyPanel.threadLength',
  'propertyPanel.transformTranslation',
  'propertyPanel.wireDiameter',
  'settings.lengthUnit',
  'settings.lengthUnitInch',
  'settings.lengthUnitMillimeter',
  'springError.tooManyTurns',
  'statusBar.unit',
];

/** 文言の鍵を引いている製品のコード(検査・検査用の補助を除く)の本文と、説明書の `{{ui:鍵}}` を集める。 */
function usedMessageKeys(): { readonly literals: ReadonlySet<string>; readonly prefixes: readonly string[] } {
  const repositoryRoot = resolve(sourceRoot, '../../..');
  const sources: string[] = [];
  for (const group of ['packages', 'apps']) {
    for (const entry of readdirSync(join(repositoryRoot, group), { withFileTypes: true })) {
      const source = join(repositoryRoot, group, entry.name, 'src');
      if (!entry.isDirectory() || !existsSync(source)) continue;
      for (const extension of ['.ts', '.tsx', '.mts']) {
        for (const file of listFiles(source, extension)) {
          if (/\.test\.[cm]?tsx?$/u.test(file) || /[\\/]testing[\\/]/u.test(file)) continue;
          sources.push(readFileSync(file, 'utf8'));
        }
      }
    }
  }
  const code = sources.join('\n');
  const manual = listFiles(join(repositoryRoot, 'packages/help-content/docs/ja'), '.md')
    .map((file) => readFileSync(file, 'utf8')).join('\n');
  const literals = new Set<string>([
    ...Array.from(code.matchAll(/['"`]([A-Za-z][\w.-]*)['"`]/gu), (match) => match[1]),
    ...Array.from(manual.matchAll(/\{\{ui:([^{}]+)\}\}/gu), (match) => match[1]),
  ]);
  // `math.palette.${id}.label` や 'drawing.error.' + kind のように組み立てる鍵は、決まった頭の部分で見る。
  const prefixes = [
    ...Array.from(code.matchAll(/`([A-Za-z][\w.-]*)\$\{/gu), (match) => match[1]),
    ...Array.from(code.matchAll(/['"]([A-Za-z][\w.-]*)['"]\s*\+/gu), (match) => match[1]),
  ];
  return { literals, prefixes };
}

/**
 * モデルブラウザの「⋮」一覧(部品・アセンブリの木)の項目の、名前と説明(title)の抜けを探す。
 * 説明を「押せないときだけ」付ける書き方(`title={cond ? undefined : …}`)も抜けとして数える。
 */
function menuItemsWithoutDescription(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems: string[] = [];
  const visit = (node: ts.Node): void => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (opening !== null) {
      const attributes = opening.attributes.properties.filter(ts.isJsxAttribute);
      const attribute = (name: string) => attributes.find((item) => item.name.getText(source) === name);
      if (attribute('role')?.initializer?.getText(source) === '"menuitem"') {
        const line = source.getLineAndCharacterOfPosition(opening.getStart(source)).line + 1;
        const title = attribute('title')?.initializer;
        const titleText = title === undefined ? '' : title.getText(source);
        if (titleText === '' || titleText === '""' || /\b(undefined|null)\b/u.test(titleText)) problems.push(`${line}: title`);
        const named = attribute('aria-label') !== undefined
          || (ts.isJsxElement(node) && node.children.some((child) => !ts.isJsxText(child) || child.getText(source).trim() !== ''));
        if (!named) problems.push(`${line}: name`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}

describe('モデルブラウザの「⋮」一覧の項目は名前と説明を持つ(FR-904)', () => {
  it.each(['shell/FeatureTree.tsx', 'shell/AssemblyTree.tsx', 'shell/PropertyPanel.tsx'])('%s', (file) => {
    const path = join(sourceRoot, file);
    expect(menuItemsWithoutDescription(path, readFileSync(path, 'utf8'))).toEqual([]);
  });
  it('説明の無い項目と、押せないときだけ説明を付ける書き方を抜けとして見つける(検査そのものの確認)', () => {
    const probe = [
      'const a = <button role="menuitem" title={blocked ? undefined : t(key)}>{t(label)}</button>;',
      'const b = <button role="menuitem">{t(label)}</button>;',
      'const c = <button role="menuitem" title={t(hint)} />;',
      'const d = <button role="menuitem" title={t(hint)}>{t(label)}</button>;',
    ].join('\n');
    expect(menuItemsWithoutDescription('probe.tsx', probe)).toEqual(['1: title', '2: title', '3: name']);
  });
});

describe('使われていない文言の鍵を残さない', () => {
  it('どの鍵も製品のコードか説明書から引かれている(見つけた時点の残りは一覧のとおりで、増やさない)', () => {
    const { literals, prefixes } = usedMessageKeys();
    const unused = MESSAGE_KEYS.filter((key) => !literals.has(key) && !prefixes.some((prefix) => key.startsWith(prefix)));
    expect([...unused].sort(), '使われていない鍵を足したか、一覧の鍵を使い始めた・消した。表と一覧をそろえる').toEqual(
      [...KNOWN_UNUSED_MESSAGE_KEYS].sort());
    expect(MESSAGE_KEYS).not.toContain('exchange.dwgType');
  });
});
