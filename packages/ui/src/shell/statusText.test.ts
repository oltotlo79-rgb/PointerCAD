/**
 * ステータスバーの 1 文の組み立て(計画書 docs/plans/P2-ソリッド基礎.md タスク25 手順5)。
 *
 * 帯は 1 本しかないので、同時に言いたいことがあるときに**どれを選ぶか**が要。
 * ここでは優先順位・進み具合の文と割合・失敗のまとめ方・案内の選び方を検査する。
 * 描画の配線は `StatusBar.test.ts`、実画面の操作は E2E で検査する。
 */

import { plainText } from '@pointercad/model';
import { addComponent, createAssemblyDocument, createComponentFor, diagnoseMates, resolveAssembly, solveMates,
  type AssemblyDocument, type Mate, type MateResidualTargetPair, type SolveMatesOptions,
  type PartProgress, type PartRecomputeError, type SketchError, type BoltedJointPlan, type BoltedJointRejectionCode,
  type BoltedJointSetPlan, type FasteningExtensionCode, type MateTarget } from '@pointercad/model';
import {
  BOLTED_JOINT_PICK_GUIDE_KEYS, createBoltedJointDraft, type AssemblyBoltedJointDraft, type BoltedJointDraftIssue,
} from '../assembly/boltedJointDraft.js';
import type { AssemblyMateDraft } from '../assembly/mateCommands.js';
import { mateDiagnosisText } from '../assembly/mateTargetMessage.js';
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { MESSAGE_KEYS, t, type MessageKey } from '../i18n/t.js';
import {
  NUMERIC_INPUT_STEPS,
  STEP_TITLE_KEYS,
  type NumericInputStep,
  type NumericInputToolId,
} from '../sketch/numericInput.js';
import {
  ASSEMBLY_TOOL_GUIDE_KEYS,
  ASSEMBLY_TOOL_GUIDE_IDS,
  assemblyToolGuide,
  commandLineFailureText,
  assemblyMateStatus,
  boltedJointStatus,
  countSelectedBodies,
  countSelectedSubShapes,
  describeStatus,
  guideKeyFor,
  machiningGuideText,
  NUMERIC_STEP_GUIDE_KEYS,
  numericStepGuideText,
  progressText,
  progressView,
  PROGRESS_DELAY_MS,
  rollbackText,
  springGuideText,
  statusBarSlotStyle,
  summarizeFailures,
  trackGuideText,
} from './statusText.js';

type StatusInput = Parameters<typeof describeStatus>[0];

describe('合致の状態文', () => {
  const diagnose = (kind: Mate['kind'], value: number, options: SolveMatesOptions = {}, fixed = false, duplicate = false) => {
    let document: AssemblyDocument = createAssemblyDocument('診断');
    for (let index = 0; index < 2; index += 1) document = addComponent(document, createComponentFor(document, { kind: 'part', partRef: 'p' }));
    const mate: Mate = { id: 'm', name: 'm', kind, a: { kind: 'origin', componentId: 'component-1', element: 'origin' },
      b: { kind: 'origin', componentId: 'component-2', element: 'origin' }, flipped: false, suppressed: false, value: expressionValueFromNumber(value) };
    document = { ...document, mates: duplicate ? [mate, { ...mate, id: 'copy' }] : [mate],
      components: document.components.map((component) => fixed ? { ...component, fixed: true } : component) };
    const pair: MateResidualTargetPair = { a: { point: [0, 0, 0], direction: kind === 'angle' ? [1, 0, 0] : null, radius: null, kind: kind === 'angle' ? 'plane' : 'point' },
      b: { point: [0, 0, 0], direction: kind === 'angle' ? [1, 0, 0] : null, radius: null, kind: kind === 'angle' ? 'plane' : 'point' } };
    return diagnoseMates(document, solveMates(document, new Map(document.mates.map((m) => [m.id, pair])), resolveAssembly(document).placements, options));
  };

  it('実solverの零微分停止は理由と未解決を残し、DOF 0を完全固定と誤表示しない', () => {
    const diagnosis = diagnose('angle', 90);
    expect(diagnosis.converged).toBe(false);
    const status = assemblyMateStatus(null, diagnosis, new Map());
    expect(status?.failed).toBe(true);
    expect(status?.text).toContain('計算が進まなく');
    expect(status?.text).not.toContain(t('assembly.mate.fullyConstrained'));
    const incomplete = diagnose('angle', 180, {}, true);
    expect(incomplete.remainingDegreesOfFreedom).toBe(0);
    expect(incomplete.complete).toBe(false);
    expect(assemblyMateStatus(null, incomplete, new Map())?.text).not.toContain(t('assembly.mate.fullyConstrained'));
  });

  it.each([{ maxIterations: 0 }, { maxTimeMs: 0, now: () => 0 }, { maxComponentVariables: 0 }])(
    '計算上限%jは実診断の警告を消さない', (options) => {
      const diagnosis = diagnose('distance', 10, options);
      const status = assemblyMateStatus(null, diagnosis, new Map());
      expect(status?.failed).toBe(true);
      for (const warning of diagnosis.messages.filter((message) => message.severity !== 'info')) expect(status?.text).toContain(mateDiagnosisText(warning));
      expect(status?.text).not.toContain(t('assembly.mate.fullyConstrained'));
    });

  it('収束した重複のinfoは残自由度とともに表示する', () => {
    const diagnosis = diagnose('coincident', 0, {}, false, true);
    expect(diagnosis.redundantMateIds).not.toHaveLength(0);
    const status = assemblyMateStatus(null, diagnosis, new Map());
    expect(status?.failed).toBe(false);
    expect(status?.text).toContain('同じ条件が重なっています');
  });
  const draft = (count: number): AssemblyMateDraft => ({
    documentId: 'doc', kind: 'coincident', targets: ([
      { kind: 'origin', componentId: 'a', element: 'origin' },
      { kind: 'origin', componentId: 'b', element: 'origin' },
    ] as const).slice(0, count), targetKinds: (['point', 'point'] as const).slice(0, count), source: '',
    flipped: false, editingMateId: null, minSource: '', maxSource: '',
  });

  it.each([[0, 'assembly.mate.pickFirst'], [1, 'assembly.mate.pickSecond'], [2, 'assembly.mate.ready']] as const)(
    '対象%d個の次操作を示す', (count, key) => {
      expect(assemblyMateStatus(draft(count), null, new Map())?.text).toBe(t(key));
    },
  );

  it('選び直せない対象の実理由を失敗として示す', () => {
    expect(assemblyMateStatus(null, null, new Map([['mate-1', ['対象がありません。']]])))
      .toEqual({ text: '対象がありません。', failed: true });
  });

  it('合致なしの完全な診断は決定済みとして示す', () => {
    const assembly = createAssemblyDocument('空');
    const diagnosis = diagnoseMates(assembly, solveMates(assembly, new Map(), new Map()));
    expect(assemblyMateStatus(null, diagnosis, new Map())).toEqual({ text: t('assembly.mate.fullyConstrained'), failed: false });
  });

  it('2つ目の対象を選ぶ案内は操作を具体的に示す', () => {
    expect(assemblyMateStatus(draft(1), null, new Map())?.text)
      .toBe('合致させる 2 つ目の面を選んでください。');
  });

  it('残る自由度3を「あと3か所」と表示する', () => {
    const base = diagnose('coincident', 0);
    const diagnosis = {
      ...base,
      converged: true,
      complete: true,
      remainingDegreesOfFreedom: 3,
      messages: [],
    };
    expect(assemblyMateStatus(null, diagnosis, new Map())?.text)
      .toBe('あと 3 か所決まっていません。');
  });
});

/** 何も起きていない状態。各検査は要る欄だけを上書きする。 */
function quiet(): StatusInput {
  return {
    fileMessage: null,
    faceErrorKey: null,
    solidErrorKey: null,
    errorMessage: null,
    partErrors: [],
    sketchErrors: [],
    cancelled: false,
    progress: null,
    isComputing: false,
    // 既定は「もう読み込み終えた」。初回だけの文言(⑨)は個別の検査で false にする。
    kernelLoaded: true,
    snapKind: null,
    activeTool: 'select',
    selectedBodyCount: 0,
    // §0.a-0.6(タスク28)。既定は「立体を選ぶ」状態で、部分形状は数えない。
    selectedSubShapeCount: 0,
    selectionKind: 'body',
    // §0.a-0.29(仕上げ (d))。既定はばねの始点が未選択、ポップアップも開いていない。
    springOriginSelected: false,
    springStep: null,
  };
}

function progressAt(index: number, total: number, label = '押し出し1'): PartProgress {
  return { featureId: 'extrude-1', index, total, label };
}

function partError(message: string): PartRecomputeError {
  return { featureId: 'extrude-1', code: 'kernelFailed', text: plainText(message) };
}

function sketchError(message: string): SketchError {
  return { featureId: 'face-1', code: 'kernelFailed', text: plainText(message) };
}

describe('計算中も道具の案内を残す(FR-905)', () => {
  it.each(['projectedCurve', 'planeSection', 'point', 'line', 'arc'] as const)(
    '%s の案内と計算中の印を並べる', (activeTool) => {
      const line = describeStatus({ ...quiet(), activeTool, isComputing: true });
      expect(line.kind).toBe('guide');
      expect(line.text).toBe(t(guideKeyFor(activeTool, 0)));
      expect(line.activity).toEqual({
        text: t('statusBar.activityComputing'), detail: t('statusBar.loading'),
      });
      expect(line.progress).toBeNull();
    },
  );

  it('初回の計算部の準備中も投影の案内を残す', () => {
    const line = describeStatus({
      ...quiet(), activeTool: 'projectedCurve', isComputing: true, kernelLoaded: false,
    });
    expect(line.text).toBe(t('statusBar.guide.projectedCurve'));
    expect(line.activity).toEqual({
      text: t('statusBar.activityPreparing'), detail: t('statusBar.loadingKernel'),
    });
  });

  it.each([false, true])('道具なしの計算中は従来の文だけを出す(準備完了=%s)', (kernelLoaded) => {
    const line = describeStatus({ ...quiet(), isComputing: true, kernelLoaded });
    expect(line.kind).toBe('computing');
    expect(line.text).toBe(t(kernelLoaded ? 'statusBar.loading' : 'statusBar.loadingKernel'));
    expect(line.activity).toBeNull();
  });

  it('計算していないときは道具の案内だけを出す', () => {
    const line = describeStatus({ ...quiet(), activeTool: 'projectedCurve' });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('statusBar.guide.projectedCurve'));
    expect(line.activity).toBeNull();
  });

  it('進み具合が届いても案内と3Dの一言を残し、進捗の数も渡す', () => {
    const line = describeStatus({
      ...quiet(), activeTool: 'point', workPlaneId: 'free',
      isComputing: true, progress: progressAt(2, 12),
    });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('statusBar.guide.point'));
    expect(line.hint).toBe(t('statusBar.guide.freeSketch'));
    expect(line.progress).toEqual({ done: 3, total: 12, ratio: 0.25 });
    expect(line.activity).toEqual({ text: '計算中 3/12', detail: progressText(progressAt(2, 12)) });
  });

  it('計算中も選択に応じた加工の段階を案内する', () => {
    const line = describeStatus({
      ...quiet(), activeTool: 'spring', springOriginSelected: true,
      springStep: 'springLength', isComputing: true,
    });
    expect(line.text).toBe(t('statusBar.guide.springLengthReady'));
    expect(line.activity).not.toBeNull();
  });

  it('計算中の拘束の対象選択も案内する', () => {
    const line = describeStatus({
      ...quiet(), constraintPickMessage: '直角: 線を 2 本選んでください。', isComputing: true,
    });
    expect(line.text).toBe('直角: 線を 2 本選んでください。');
    expect(line.activity).not.toBeNull();
  });

  it.each([false, true])('拘束の決まり具合は選択中の道具を隠さない(計算中=%s)', (isComputing) => {
    const line = describeStatus({
      ...quiet(), activeTool: 'projectedCurve', constraintSummaryText: 'すべて決まりました。', isComputing,
    });
    expect(line.text).toBe(t('statusBar.guide.projectedCurve'));
  });

  it('組立の操作案内も計算中に消さない', () => {
    const line = describeStatus({
      ...quiet(), assemblyOperationStatus: assemblyToolGuide('placePart'), isComputing: true,
    });
    expect(line.text).toBe(assemblyToolGuide('placePart'));
    expect(line.activity).not.toBeNull();
  });

  it('合致の対象選択と操作後の診断を区別する', () => {
    const input = {
      ...quiet(), assemblyMateStatus: { text: t('assembly.mate.pickSecond'), failed: false }, isComputing: true,
    };
    expect(describeStatus({ ...input, assemblyMateActive: true }).text).toBe(t('assembly.mate.pickSecond'));
    expect(describeStatus(input).text).toBe(t('statusBar.loading'));
  });

  it('失敗理由と中止の知らせの優先順位は維持する', () => {
    const input = { ...quiet(), activeTool: 'projectedCurve' as const, isComputing: true };
    const failure = describeStatus({ ...input, errorMessage: '計算できません。' });
    expect(failure.kind).toBe('failure');
    expect(failure.text).toBe(`${t('statusBar.error')} 計算できません。`);
    expect(failure.activity).toBeNull();
    const cancelled = describeStatus({ ...input, cancelled: true });
    expect(cancelled.kind).toBe('cancelled');
    expect(cancelled.text).toBe(t('statusBar.cancelled'));
    expect(cancelled.activity).toBeNull();
  });
});

describe('アセンブリ道具の次の一手(P7タスク47)', () => {
  it.each(ASSEMBLY_TOOL_GUIDE_IDS)('%sに空でない案内がある', (id) => {
    expect(assemblyToolGuide(id)).not.toBe('');
    expect(assemblyToolGuide(id)).not.toBe(ASSEMBLY_TOOL_GUIDE_KEYS[id]);
    if (id === 'circularFilletWeld') {
      expect(assemblyToolGuide(id)).toBe('接合する板の平らな面を選んでください。');
    }
  });

  it('調べる前は干渉件数を表示しない', () => {
    expect(describeStatus({ ...quiet(), assemblyInterferenceCount: null }).text)
      .toBe(t('statusBar.ready'));
  });

  it.each([
    [0, '干渉している組は 0 件です。'],
    [3, '干渉している組は 3 件です。'],
  ])('調べた後は干渉件数%dを表示する', (count, expected) => {
    const line = describeStatus({ ...quiet(), assemblyInterferenceCount: count });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(expected);
  });

  it('進行中の操作案内は以前の干渉結果より先に出す', () => {
    const line = describeStatus({
      ...quiet(),
      assemblyOperationStatus: t('assembly.status.interferenceRunning'),
      assemblyInterferenceCount: 2,
    });
    expect(line.text).toBe(t('assembly.status.interferenceRunning'));
  });

  it('操作案内より失敗理由を先に出す', () => {
    const line = describeStatus({
      ...quiet(),
      assemblyOperationStatus: assemblyToolGuide('explode'),
      errorMessage: '分解できません。',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toContain('分解できません。');
  });
});

describe('帯に出す 1 文の優先順位(FR-905)', () => {
  it('何も起きていなければ道具の案内を出す(FR-905、NFR-UX-7)', () => {
    const line = describeStatus(quiet());
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('statusBar.ready'));
    expect(line.text).toContain('中ボタンのドラッグで回転');
    expect(line.text).toContain('右ドラッグで平行移動');
    expect(line.text).toContain('ホイールで拡大・縮小');
    expect(line.text).toContain('右クリックで道具の一覧を開きます');
    expect(line.progress).toBeNull();
  });

  it('ファイル操作の失敗が最優先で、頭の言葉は添えない(タスク23 の申し送り)', () => {
    const line = describeStatus({
      ...quiet(),
      fileMessage: { key: 'file.openFailed', failed: true },
      faceErrorKey: 'solidError.noFace',
      solidErrorKey: 'solidError.noBody',
      errorMessage: '計算できません',
      partErrors: [partError('立体を作れませんでした')],
      cancelled: true,
      progress: progressAt(0, 3),
      isComputing: true,
      snapKind: 'endpoint',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(t('file.openFailed'));
  });

  it('面の断りはファイル以外のすべてに優先する(NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      faceErrorKey: 'solidError.noFace',
      solidErrorKey: 'solidError.noBody',
      errorMessage: '計算できません',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.faceError')} ${t('solidError.noFace')}`);
  });

  it('立体の断りは計算の失敗に優先する(NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      solidErrorKey: 'solidError.needTwoBodies',
      partErrors: [partError('立体を作れませんでした')],
    });
    expect(line.text).toBe(`${t('statusBar.solidError')} ${t('solidError.needTwoBodies')}`);
  });

  it('図形の断りは計算の失敗に優先し、立体の断りには譲る(P4 タスク12、NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      shapeErrorMessage: 'スプラインには点が 2 個以上必要です。',
      partErrors: [partError('図形を作れませんでした')],
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.shapeError')} スプラインには点が 2 個以上必要です。`);

    const withSolid = describeStatus({
      ...quiet(),
      solidErrorKey: 'solidError.noBody',
      shapeErrorMessage: 'スプラインには点が 2 個以上必要です。',
    });
    expect(withSolid.text).toBe(`${t('statusBar.solidError')} ${t('solidError.noBody')}`);
  });

  it('図形の断りを渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus(quiet()).kind).toBe('guide');
  });

  it('計算の失敗は中止の知らせにも進み具合にも優先する(FR-504)', () => {
    const line = describeStatus({
      ...quiet(),
      partErrors: [partError('回しても厚みが出ませんでした')],
      cancelled: true,
      progress: progressAt(1, 4),
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.error')} 回しても厚みが出ませんでした`);
  });

  it('中止の知らせは進み具合と保存の知らせに優先する(NFR-PF-4)', () => {
    const line = describeStatus({
      ...quiet(),
      cancelled: true,
      progress: progressAt(1, 4),
      fileMessage: { key: 'file.saved', failed: false },
    });
    expect(line.kind).toBe('cancelled');
    expect(line.text).toBe(t('statusBar.cancelled'));
    // 中止は失敗ではないので、赤い帯にする印(failure)は立てない。
    expect(line.progress).toBeNull();
  });

  it('進み具合は保存の知らせと計算中の札に優先する(NFR-PF-4)', () => {
    const line = describeStatus({
      ...quiet(),
      progress: progressAt(2, 12),
      fileMessage: { key: 'file.saved', failed: false },
      isComputing: true,
    });
    expect(line.kind).toBe('progress');
    expect(line.progress).toEqual({ done: 3, total: 12, ratio: 0.25 });
    // 中止は段と段の間でしか効かないので、その旨を添える(§2.6 の限界)。
    expect(line.hint).toBe(t('statusBar.progressHint'));
  });

  it('保存の知らせは計算中の札と案内に優先する(FR-806)', () => {
    const line = describeStatus({
      ...quiet(),
      fileMessage: { key: 'file.saved', failed: false },
      isComputing: true,
      snapKind: 'endpoint',
    });
    expect(line.kind).toBe('saved');
    expect(line.text).toBe(t('file.saved'));
  });

  it('進み具合がまだ来ていない計算中は「形を計算しています…」を出す', () => {
    const line = describeStatus({ ...quiet(), isComputing: true, snapKind: 'grid' });
    expect(line.kind).toBe('computing');
    expect(line.text).toBe(t('statusBar.loading'));
  });

  it('幾何カーネルを未読み込みの計算中は「形の計算部を読み込んでいます…」を出す(§0.a-0.23 ⑨)', () => {
    const line = describeStatus({ ...quiet(), isComputing: true, kernelLoaded: false });
    expect(line.kind).toBe('computing');
    expect(line.text).toBe(t('statusBar.loadingKernel'));
  });

  it('幾何カーネルを読み込み終えていれば、2 回目以降の計算中は従来の文言に戻る', () => {
    const line = describeStatus({ ...quiet(), isComputing: true, kernelLoaded: true });
    expect(line.text).toBe(t('statusBar.loading'));
  });

  it('吸着の案内は道具の案内に優先する(FR-107)', () => {
    const division = describeStatus({ ...quiet(), snapKind: 'midpoint', snapDivision: '1/3' });
    expect(division.kind).toBe('snap');
    expect(division.text).toContain('1/3 分割点');
    const line = describeStatus({ ...quiet(), snapKind: 'midpoint' });
    expect(line.kind).toBe('snap');
    expect(line.text).toBe(t('statusBar.snap.midpoint'));
  });

  it('向きの吸着は点の吸着より詳しい一言を出す(FR-110、NFR-UX-7)', () => {
    const line = describeStatus({
      ...quiet(),
      // 案内線が出ているときは印の種別も向きの種別になる。
      snapKind: 'polar',
      track: [{ kind: 'polar', angleDegrees: 15, sourceName: null }],
    });
    expect(line.kind).toBe('snap');
    expect(line.text).toContain('15° に合わせています');
    // 種別だけの後退の文言(statusBar.snap.polar)は使われない。
    expect(line.text).not.toBe(t('statusBar.snap.polar'));
  });

  it('案内線の材料が無ければ、種別だけの一言へ後退する(FR-110)', () => {
    const line = describeStatus({ ...quiet(), snapKind: 'extension', track: null });
    expect(line.text).toBe(t('statusBar.snap.extension'));
  });

  it('待ち時間の前(progress が null)なら進み具合を出さない(NFR-PF-4)', () => {
    // 待ち時間の判定は StatusBar.tsx が行い、出さないあいだは null を渡す約束。
    const line = describeStatus({ ...quiet(), progress: null, isComputing: true });
    expect(line.kind).toBe('computing');
    expect(PROGRESS_DELAY_MS).toBe(300);
  });
});

describe('向きの吸着の案内(FR-110、NFR-UX-7)', () => {
  it('極は角度を差し込む(「15° に合わせています」)', () => {
    const text = trackGuideText([{ kind: 'polar', angleDegrees: 15, sourceName: null }]);
    expect(text).toBe(`15° に合わせています${t('statusBar.track.suffix')}`);
  });

  it('刻みを変えれば角度も変わる(90° の直交)', () => {
    const text = trackGuideText([{ kind: 'polar', angleDegrees: 90, sourceName: null }]);
    expect(text).toContain('90° に合わせています');
  });

  it('延長線・垂線・平行線はもとの要素の名前を差し込む', () => {
    expect(trackGuideText([{ kind: 'extension', angleDegrees: null, sourceName: '線分1' }]))
      .toContain('線分1 の延長線');
    expect(trackGuideText([{ kind: 'perpendicular', angleDegrees: null, sourceName: '線分1' }]))
      .toContain('線分1 に垂直');
    expect(trackGuideText([{ kind: 'parallel', angleDegrees: null, sourceName: '線分2' }]))
      .toContain('線分2 に平行');
  });

  it('名前を引けないときも文が崩れない(「線 の延長線」)', () => {
    const text = trackGuideText([{ kind: 'extension', angleDegrees: null, sourceName: null }]);
    expect(text).toContain(`${t('statusBar.track.unnamedSource')} の延長線`);
  });

  it('案内線が 2 本(交点)のときは両方を並べる(§2.4)', () => {
    const text = trackGuideText([
      { kind: 'polar', angleDegrees: 0, sourceName: null },
      { kind: 'extension', angleDegrees: null, sourceName: '線分1' },
    ]);
    expect(text).toContain('0° に合わせています');
    expect(text).toContain('線分1 の延長線');
    expect(text).toContain(t('statusBar.track.separator'));
  });

  it('合っている向きが無ければ null(点の吸着・道具の案内へ後退する)', () => {
    expect(trackGuideText([])).toBeNull();
  });
});

describe('計算の進み具合の文(NFR-PF-4)', () => {
  it('「押し出し1 を計算しています(3/12)」の形にする', () => {
    expect(progressText(progressAt(2, 12))).toBe('押し出し1 を計算しています(3/12)');
  });

  it('段の名前をそのまま差し込む', () => {
    expect(progressText(progressAt(0, 1, '回転2'))).toBe('回転2 を計算しています(1/1)');
  });

  it('index は 0 から、画面には 1 から数えて出す', () => {
    expect(progressView(progressAt(0, 4))).toEqual({ done: 1, total: 4, ratio: 0.25 });
    expect(progressView(progressAt(3, 4))).toEqual({ done: 4, total: 4, ratio: 1 });
  });

  it('総数を超えた値が来ても帯がはみ出さない', () => {
    expect(progressView(progressAt(9, 4)).ratio).toBe(1);
    expect(progressView(progressAt(9, 4)).done).toBe(4);
  });

  it('総数が 0 なら割合は 0(0 で割らない)', () => {
    expect(progressView(progressAt(0, 0)).ratio).toBe(0);
  });
});

describe('失敗のまとめ(FR-504)', () => {
  it('失敗が無ければ null', () => {
    expect(summarizeFailures([], [])).toBeNull();
  });

  it('1 件なら件数を出さず、理由だけを出す', () => {
    expect(summarizeFailures([partError('縫えませんでした')], [])).toBe(
      `${t('statusBar.error')} 縫えませんでした`,
    );
  });

  it('2 件以上は件数と先頭の理由をまとめて出す', () => {
    const text = summarizeFailures(
      [partError('縫えませんでした'), partError('回しても厚みが出ませんでした')],
      [],
    );
    expect(text).toBe('計算に失敗しました(2 件): 縫えませんでした');
  });

  it('スケッチの失敗も同じ帯にまとめる(P1 の出し方を引き継ぐ)', () => {
    expect(summarizeFailures([], [sketchError('面を作れませんでした: 閉じていません')])).toBe(
      `${t('statusBar.error')} 面を作れませんでした: 閉じていません`,
    );
  });

  it('部品の失敗にスケッチの失敗が含まれているので二重に数えない', () => {
    // applyRecompute は partErrors へ両方を入れ、sketchErrors はその写し(FR-504)。
    const shared = sketchError('面を作れませんでした: 閉じていません');
    const text = summarizeFailures([shared], [shared]);
    expect(text).toBe(`${t('statusBar.error')} 面を作れませんでした: 閉じていません`);
  });
});

describe('立体が選ばれているときの案内(FR-404、statusBar.guide.boolean)', () => {
  it('選択のうち画面にある立体だけを数える', () => {
    expect(countSelectedBodies(['face-1', 'extrude-1', 'extrude-2'], ['extrude-1', 'extrude-2'])).toBe(
      2,
    );
    expect(countSelectedBodies(['face-1'], ['extrude-1'])).toBe(0);
    // 消費済み(liveBodyIds に無い)立体は数えない。
    expect(countSelectedBodies(['extrude-1'], [])).toBe(0);
  });

  it('立体を 1 つ選んだら「組み合わせる立体を選んでください」', () => {
    expect(guideKeyFor('select', 1)).toBe('statusBar.guide.boolean');
  });

  it('ちょうど 2 つ選べたら和・差・積が押せると伝える', () => {
    expect(guideKeyFor('select', 2)).toBe('statusBar.guide.booleanReady');
  });

  it('3 つ以上は 2 つに絞ってもらう案内へ戻す(§0.a-0.6 のちょうど 2 つ)', () => {
    expect(guideKeyFor('select', 3)).toBe('statusBar.guide.boolean');
  });

  it('立体を選んでいなければこれまでの案内のまま', () => {
    expect(guideKeyFor('select', 0)).toBe('statusBar.ready');
  });

  it('立体の道具を選んでいるときは道具の案内が優先する', () => {
    expect(guideKeyFor('extrude', 1)).toBe('statusBar.guide.extrude');
    expect(guideKeyFor('line', 2)).toBe('statusBar.guide.line');
  });

  it('案内の選び方は describeStatus からも効く', () => {
    const line = describeStatus({ ...quiet(), selectedBodyCount: 1 });
    expect(line.text).toBe(t('statusBar.guide.boolean'));
  });
});

describe('選択の種類の札と加工の案内(§0.a-0.6、タスク28)', () => {
  it('部分形状の種類ごとに数える(面2・辺3の選択)', () => {
    const selection = [
      'extrude-1#face:0',
      'extrude-1#face:1',
      'extrude-1#edge:0',
      'extrude-1#edge:1',
      'extrude-1#edge:2',
    ];
    expect(countSelectedSubShapes(selection, 'edge')).toBe(3);
    expect(countSelectedSubShapes(selection, 'face')).toBe(2);
    expect(countSelectedSubShapes(selection, 'vertex')).toBe(0);
    // 部分形状でない id(立体そのもの、スケッチの点列の1点)は数えない。
    expect(countSelectedSubShapes(['extrude-1', 'point-1#3'], 'face')).toBe(0);
  });

  it('6 つの加工の道具はそれぞれの基本案内を返す(guideKeyFor)', () => {
    expect(guideKeyFor('hole', 0)).toBe('statusBar.guide.hole');
    expect(guideKeyFor('threadHole', 0)).toBe('statusBar.guide.threadHole');
    expect(guideKeyFor('fillet', 0)).toBe('statusBar.guide.fillet');
    expect(guideKeyFor('chamfer', 0)).toBe('statusBar.guide.chamfer');
    expect(guideKeyFor('linearPattern', 0)).toBe('statusBar.guide.linearPattern');
    expect(guideKeyFor('circularPattern', 0)).toBe('statusBar.guide.circularPattern');
  });

  it(
    'ばねの基本案内は「始点にする点を選んでください」(§0.a-0.29、計画書タスク29b)。' +
      '選択が「立体」の道具(selectionKindForTool は body)なので、machiningGuideText は' +
      '進んだ案内を出さず基本案内のまま(タスク18・24 で GUIDE_KEYS.spring は割り当て済み)',
    () => {
      expect(guideKeyFor('spring', 0)).toBe('statusBar.guide.spring');
      expect(t('statusBar.guide.spring')).toBe('ばねの始点にする点を選んでください。');
      expect(machiningGuideText('spring', 0)).toBeNull();
      expect(machiningGuideText('spring', 0, 1)).toBeNull();
    },
  );

  it('springGuideText: 始点が未選択なら null(基本案内へ後退、§0.a-0.29)', () => {
    expect(springGuideText(false, null)).toBeNull();
  });

  it('springGuideText: 始点を選んだら「コイル径と線径を入れて Enter」(その場入力の1段目)', () => {
    expect(springGuideText(true, null)).toBe(t('statusBar.guide.springShapeReady'));
    // ポップアップが springShape の段で実際に開いていても同じ文言(§2.11)。
    expect(springGuideText(true, 'springShape')).toBe(t('statusBar.guide.springShapeReady'));
    expect(t('statusBar.guide.springShapeReady')).toBe('コイル径と線径を入れて Enter を押してください。');
  });

  it('springGuideText: 1段目を確定して springLength の段に進んだら「ピッチと巻数(または全長)を」', () => {
    expect(springGuideText(true, 'springLength')).toBe(t('statusBar.guide.springLengthReady'));
    expect(t('statusBar.guide.springLengthReady')).toBe(
      'ピッチと巻数(または全長)を入れて Enter を押してください。',
    );
  });

  it('machiningGuideText はばねの4引数目・5引数目を渡すと段階的な案内を返す(§0.a-0.6、仕上げ (d))', () => {
    // ①始点が未選択(第4引数省略時の既定 false と同じ)。
    expect(machiningGuideText('spring', 0, 0, false, null)).toBeNull();
    // ②始点を選んだ(ポップアップが開く前でも「コイル径と線径」を促す)。
    expect(machiningGuideText('spring', 0, 0, true, null)).toBe(t('statusBar.guide.springShapeReady'));
    expect(machiningGuideText('spring', 0, 0, true, 'springShape')).toBe(
      t('statusBar.guide.springShapeReady'),
    );
    // ③1段目を確定して2段目(springLength)に進んだ。
    expect(machiningGuideText('spring', 0, 0, true, 'springLength')).toBe(
      t('statusBar.guide.springLengthReady'),
    );
  });

  it('describeStatus はばねの段階的な案内を4段とも正しく出す(§0.a-0.6、仕上げ (d))', () => {
    // ①始点にする点が選ばれていない。
    const noOrigin = describeStatus({ ...quiet(), activeTool: 'spring' });
    expect(noOrigin.text).toBe(t('statusBar.guide.spring'));
    // ②点を選んだ(その場入力の1段目、ポップアップの開閉によらず同じ文言)。
    const shapeStep = describeStatus({
      ...quiet(),
      activeTool: 'spring',
      springOriginSelected: true,
      springStep: 'springShape',
    });
    expect(shapeStep.text).toBe(t('statusBar.guide.springShapeReady'));
    // ③1段目を確定し、2段目(ピッチ・巻数)に進んだ。
    const lengthStep = describeStatus({
      ...quiet(),
      activeTool: 'spring',
      springOriginSelected: true,
      springStep: 'springLength',
    });
    expect(lengthStep.text).toBe(t('statusBar.guide.springLengthReady'));
    // ④確定後、道具が選択へ戻る(AppShell.tsx が setActiveTool('select') する)と、
    // ばねの案内は出ず通常の案内に戻る。
    const afterCommit = describeStatus({ ...quiet(), activeTool: 'select' });
    expect(afterCommit.text).toBe(t('statusBar.ready'));
  });

  it('線分は始点の窓では始点、終点の窓へ進むと終点の案内に替わる(FR-905)', () => {
    const start = describeStatus({ ...quiet(), activeTool: 'line', numericInputStep: 'lineStart' });
    expect(start.text).toBe(t('statusBar.guide.line'));
    expect(start.text).toContain('始点');
    const end = describeStatus({ ...quiet(), activeTool: 'line', numericInputStep: 'lineEnd' });
    expect(end.text).toBe(t('statusBar.guide.lineEnd'));
    expect(end.text).toContain('終点');
    expect(end.text).not.toBe(start.text);
    // 窓が閉じたら(段が無い)道具の基本案内へ戻る。
    expect(describeStatus({ ...quiet(), activeTool: 'line', numericInputStep: null }).text)
      .toBe(t('statusBar.guide.line'));
    // 終点の窓でも、点に吸い付いているあいだは吸着の知らせを先に出す(今までどおり)。
    expect(describeStatus({ ...quiet(), activeTool: 'line', numericInputStep: 'lineEnd', snapKind: 'endpoint' }).text)
      .toBe(t('statusBar.snap.endpoint'));
  });

  it('外ねじは面を選ぶまで面の案内、「外ねじの大きさ」の窓が開いたら窓での入力の案内(FR-905、FR-423)', () => {
    const pickFace = describeStatus({ ...quiet(), activeTool: 'threadShaft', selectionKind: 'face' });
    expect(pickFace.text).toBe(t('statusBar.guide.threadShaft'));
    const sized = describeStatus({
      ...quiet(),
      activeTool: 'threadShaft',
      selectionKind: 'face',
      selectedSubShapeCount: 1,
      numericInputStep: 'threadShaftSize',
    });
    expect(sized.text).toBe(t('statusBar.guide.threadShaftSize'));
    expect(sized.text).not.toBe(pickFace.text);
    expect(sized.kind).toBe('guide');
  });

  it('段の案内の表は案内の文が実在し、表に無い段は null(基本案内へ後退する)', () => {
    for (const [step, key] of Object.entries(NUMERIC_STEP_GUIDE_KEYS)) {
      expect(MESSAGE_KEYS, step).toContain(key);
    }
    expect(numericStepGuideText('lineStart')).toBeNull();
    expect(numericStepGuideText(null)).toBeNull();
    expect(numericStepGuideText(undefined)).toBeNull();
    expect(numericStepGuideText('lineEnd')).toBe(t('statusBar.guide.lineEnd'));
  });

  /*
    全ての段の案内を 1 段ずつ固定する(FR-905)。`Record<NumericInputStep, …>` なので、段を足すと
    ここへ書き足すまで型の検査が通らない(足し忘れて基本案内のまま残る段を作らない)。
    - 文言キー: その段だけの案内。
    - 'window': 選び終えてから窓が開く道具の段。窓の見出しを差し込んだ「窓で決めて Enter」。
    - 'base': 基本案内(または加工の選択の進み具合の案内)がそのまま当たる段。
  */
  const STEP_GUIDES: Readonly<Record<NumericInputStep, MessageKey | 'window' | 'base'>> = {
    point: 'base',
    lineStart: 'base',
    lineEnd: 'statusBar.guide.lineEnd',
    arcCenter: 'base',
    arcShape: 'statusBar.guide.arcShape',
    pointArrayBase: 'base',
    pointArrayShape: 'statusBar.guide.pointArrayShape',
    pointArrayGridColumns: 'statusBar.guide.pointArrayGridColumns',
    circleCenter: 'base',
    circleRadius: 'statusBar.guide.circleRadius',
    twoPointArcStart: 'base',
    twoPointArcEnd: 'statusBar.guide.twoPointArcEnd',
    twoPointArcRadius: 'statusBar.guide.twoPointArcRadius',
    threePointArcStart: 'base',
    threePointArcEnd: 'statusBar.guide.threePointArcEnd',
    threePointArcVia: 'statusBar.guide.threePointArcVia',
    rectangleCorner1: 'base',
    rectangleCorner2: 'statusBar.guide.rectangleCorner2',
    polygonCenter: 'base',
    polygonShape: 'statusBar.guide.polygonShape',
    slotCenter1: 'base',
    slotCenter2: 'statusBar.guide.slotCenter2',
    slotShape: 'statusBar.guide.slotShape',
    ellipseCenter: 'base',
    ellipseShape: 'statusBar.guide.ellipseShape',
    ellipseAngles: 'statusBar.guide.ellipseAngles',
    ellipseArcAngles: 'statusBar.guide.ellipseArcAngles',
    splinePoint: 'base',
    splineShape: 'statusBar.guide.splineShape',
    extrudeDistance: 'window',
    revolveAngle: 'window',
    sewTolerance: 'window',
    holeSize: 'window',
    threadSize: 'window',
    filletRadius: 'window',
    chamferSize: 'window',
    // 直線/円形パターン・ばねは選択の進み具合で文を替える(`machiningGuideText`)。
    linearPattern: 'base',
    circularPattern: 'base',
    curvePattern: 'base',
    springShape: 'base',
    springLength: 'base',
    // 基本形状・球面上の点は、窓が開いている間も基本案内(中心の選び方・直接入れられること)が当たる。
    sphereSize: 'base',
    boxSize: 'base',
    cylinderSize: 'base',
    coneSize: 'base',
    torusSize: 'base',
    sphereGridPoint: 'base',
    ruledTwist: 'window',
    loftTwist: 'window',
    draftAngle: 'window',
    faceOffsetDistance: 'statusBar.guide.faceOffsetDistance',
    holeTranslateVector: 'statusBar.guide.holeTranslate',
    faceRotateAngle: 'statusBar.guide.faceRotate',
    mirrorPlane: 'window',
    transformTranslation: 'statusBar.guide.transformTranslation',
    transformRotation: 'statusBar.guide.transformRotation',
    scaleAmount: 'window',
    sweepOptions: 'window',
    ribThickness: 'window',
    embossHeight: 'window',
    threadShaftSize: 'statusBar.guide.threadShaftSize',
    pointPattern: 'window',
    surfaceShape: 'window',
    shellThickness: 'window',
    thickenAmount: 'window',
    offsetBodyDistance: 'window',
    blendWeights: 'window',
    cutPlane: 'window',
    // 基準の道具の 1 段目は、基本案内が 1 段目そのものを言う。
    referencePlanePoint1: 'base',
    referencePlanePoint2: 'statusBar.guide.referencePlanePoint2',
    referencePlanePoint3: 'statusBar.guide.referencePlanePoint3',
    referencePlaneBasePoint: 'base',
    referencePlaneThrough: 'statusBar.guide.referencePlaneThrough',
    referencePlaneOffset: 'base',
    referencePlaneTilt: 'base',
    referenceAxisKind: 'base',
    referenceAxisStart: 'statusBar.guide.referenceAxisStart',
    referenceAxisEnd: 'statusBar.guide.referenceAxisEnd',
    referencePointKind: 'base',
    referencePointAt: 'statusBar.guide.referencePointAt',
    referenceCsOrigin: 'base',
    referenceCsAxes: 'statusBar.guide.referenceCsAxes',
    offsetDistance: 'window',
    mirrorBasis: 'window',
    copyDelta: 'window',
    linearArrayDirection: 'window',
    linearArrayCount: 'statusBar.guide.linearArrayCount',
    circularArrayCenter: 'window',
    circularArrayShape: 'statusBar.guide.circularArrayShape',
    // 線の角の丸め・面取りは、基本案内が半径・距離を入れて Enter まで言う。
    sketchFilletRadius: 'base',
    sketchChamferSize: 'base',
  };

  it('全ての段で、段ごとの案内が決まっている(FR-905)', () => {
    expect(Object.keys(STEP_GUIDES).sort()).toEqual([...NUMERIC_INPUT_STEPS].sort());
    for (const step of NUMERIC_INPUT_STEPS) {
      const expected = STEP_GUIDES[step];
      const text = numericStepGuideText(step);
      if (expected === 'base') {
        expect(text, step).toBeNull();
      } else if (expected === 'window') {
        expect(text, step).toBe(`入力欄「${t(STEP_TITLE_KEYS[step])}」で値を決めて、Enter を押してください(Tab で次の欄、Esc で取消)。`);
      } else {
        expect(MESSAGE_KEYS, step).toContain(expected);
        expect(text, step).toBe(t(expected));
      }
    }
  });

  it('作図の道具は段が進むごとに案内が替わる(矩形・円弧・長穴・2点/3点の円弧・円・楕円・多角形・スプライン)', () => {
    const flows: readonly (readonly [NumericInputToolId, readonly NumericInputStep[]])[] = [
      ['rectangle', ['rectangleCorner1', 'rectangleCorner2']],
      ['arc', ['arcCenter', 'arcShape']],
      ['slot', ['slotCenter1', 'slotCenter2', 'slotShape']],
      ['twoPointArc', ['twoPointArcStart', 'twoPointArcEnd', 'twoPointArcRadius']],
      ['threePointArc', ['threePointArcStart', 'threePointArcEnd', 'threePointArcVia']],
      ['circle', ['circleCenter', 'circleRadius']],
      ['ellipse', ['ellipseCenter', 'ellipseShape', 'ellipseAngles', 'ellipseArcAngles']],
      ['polygon', ['polygonCenter', 'polygonShape']],
      ['spline', ['splinePoint', 'splineShape']],
      ['pointArray', ['pointArrayBase', 'pointArrayShape', 'pointArrayGridColumns']],
      ['line', ['lineStart', 'lineEnd']],
    ];
    for (const [tool, steps] of flows) {
      const texts = steps.map((step) => describeStatus({ ...quiet(), activeTool: tool, numericInputStep: step }).text);
      // 1 段目は道具の基本案内、それより後は段ごとに違う文。
      expect(texts[0], tool).toBe(t(guideKeyFor(tool, 0)));
      expect(new Set(texts).size, tool).toBe(steps.length);
    }
  });

  it('選び終えて窓が開いた後は、選択の案内でなく窓で決める案内を出す(押し出し・穴・オフセット)', () => {
    expect(describeStatus({ ...quiet(), activeTool: 'extrude', selectionKind: 'face', numericInputStep: 'extrudeDistance' }).text)
      .toBe('入力欄「押し出す」で値を決めて、Enter を押してください(Tab で次の欄、Esc で取消)。');
    // 穴の窓が開いた後は「中心にする点を選んでください」(選択の進み具合)を残さない。
    expect(describeStatus({ ...quiet(), activeTool: 'hole', selectionKind: 'face', selectedSubShapeCount: 1, numericInputStep: 'holeSize' }).text)
      .toBe('入力欄「穴をあける」で値を決めて、Enter を押してください(Tab で次の欄、Esc で取消)。');
    // 窓が開く前は今までどおり選択の進み具合。
    expect(describeStatus({ ...quiet(), activeTool: 'hole', selectionKind: 'face', selectedSubShapeCount: 1 }).text)
      .toBe(t('statusBar.guide.centerPoint'));
    expect(describeStatus({ ...quiet(), activeTool: 'offset', numericInputStep: 'offsetDistance' }).text)
      .toBe('入力欄「オフセットの距離」で値を決めて、Enter を押してください(Tab で次の欄、Esc で取消)。');
    // ばね・直線パターンは選択の進み具合の案内のまま(表に載せない)。
    expect(describeStatus({ ...quiet(), activeTool: 'spring', springOriginSelected: true, springStep: 'springLength', numericInputStep: 'springLength' }).text)
      .toBe(t('statusBar.guide.springLengthReady'));
    expect(describeStatus({ ...quiet(), activeTool: 'linearPattern', selectedBodyCount: 1, numericInputStep: 'linearPattern' }).text)
      .toBe(t('statusBar.guide.linearPatternReady'));
  });

  it('穴・ねじ穴は面を選ぶまでは基本案内、面を選んだら「中心にする点を選んでください」', () => {
    expect(machiningGuideText('hole', 0)).toBeNull();
    expect(machiningGuideText('hole', 1)).toBe(t('statusBar.guide.centerPoint'));
    expect(machiningGuideText('threadHole', 1)).toBe(t('statusBar.guide.centerPoint'));
  });

  it('R/C 面取りは辺を選ぶたびに選んだ本数を伝える', () => {
    expect(machiningGuideText('fillet', 0)).toBeNull();
    expect(machiningGuideText('fillet', 4)).toBe('辺を 4 本選んでいます。');
    expect(machiningGuideText('chamfer', 1)).toBe('辺を 1 本選んでいます。');
  });

  it('「選択」は選択の数で案内を変えない(ブーリアンの案内は guideKeyFor が担う)', () => {
    expect(machiningGuideText('select', 3)).toBeNull();
  });

  it('パターンは部分形状の数(第2引数)では案内を変えない。並べる立体の数(第3引数)だけを見る', () => {
    expect(machiningGuideText('linearPattern', 3)).toBeNull();
    expect(machiningGuideText('linearPattern', 3, 0)).toBeNull();
    expect(machiningGuideText('circularPattern', 3, 0)).toBeNull();
  });

  it('直線/円形パターンは並べる穴・ねじ穴(立体)を選んだら、向き・軸と個数などを促す(タスク29、§0.a-0.21)', () => {
    expect(machiningGuideText('linearPattern', 0, 1)).toBe(t('statusBar.guide.linearPatternReady'));
    expect(machiningGuideText('circularPattern', 0, 1)).toBe(t('statusBar.guide.circularPatternReady'));
    expect(t('statusBar.guide.linearPatternReady')).toBe('向きと間隔、個数を入れて決定してください。');
    expect(t('statusBar.guide.circularPatternReady')).toBe('軸と角度、個数を入れて決定してください。');
  });

  it('describeStatus は選んでいる面の数に応じて案内を進める', () => {
    const noFace = describeStatus({
      ...quiet(),
      activeTool: 'hole',
      selectionKind: 'face',
      selectedSubShapeCount: 0,
    });
    expect(noFace.text).toBe(t('statusBar.guide.hole'));
    const withFace = describeStatus({
      ...quiet(),
      activeTool: 'hole',
      selectionKind: 'face',
      selectedSubShapeCount: 1,
    });
    expect(withFace.text).toBe(t('statusBar.guide.centerPoint'));
  });

  it('describeStatus は並べる穴・ねじ穴(立体)を選んでいるかに応じてパターンの案内を進める(タスク29)', () => {
    const noSource = describeStatus({ ...quiet(), activeTool: 'linearPattern', selectedBodyCount: 0 });
    expect(noSource.text).toBe(t('statusBar.guide.linearPattern'));
    const withSource = describeStatus({ ...quiet(), activeTool: 'linearPattern', selectedBodyCount: 1 });
    expect(withSource.text).toBe(t('statusBar.guide.linearPatternReady'));
    const circularWithSource = describeStatus({
      ...quiet(),
      activeTool: 'circularPattern',
      selectedBodyCount: 1,
    });
    expect(circularWithSource.text).toBe(t('statusBar.guide.circularPatternReady'));
  });

  it('describeStatus(selectionKind を渡す) は札の文言が種類に応じて変わる', () => {
    const vertex = describeStatus({ ...quiet(), selectionKind: 'vertex' });
    const edge = describeStatus({ ...quiet(), selectionKind: 'edge' });
    const face = describeStatus({ ...quiet(), selectionKind: 'face' });
    const body = describeStatus({ ...quiet(), selectionKind: 'body' });
    expect(vertex.selectionKindLabel).toBe(`${t('selection.kindLabel')} ${t('selection.kind.vertex')}`);
    expect(edge.selectionKindLabel).toBe(`${t('selection.kindLabel')} ${t('selection.kind.edge')}`);
    expect(face.selectionKindLabel).toBe(`${t('selection.kindLabel')} ${t('selection.kind.face')}`);
    expect(body.selectionKindLabel).toBe(`${t('selection.kindLabel')} ${t('selection.kind.body')}`);
    // 4 種とも文言が異なる(札が種類に応じて変わることの確認)。
    expect(new Set([vertex, edge, face, body].map((line) => line.selectionKindLabel)).size).toBe(4);
  });

  it('失敗があれば、案内より札より失敗が勝つ(優先順位は変わらない)', () => {
    const line = describeStatus({
      ...quiet(),
      activeTool: 'fillet',
      selectionKind: 'edge',
      selectedSubShapeCount: 2,
      errorMessage: '丸められませんでした',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.error')} 丸められませんでした`);
    // 失敗のときも札(selectionKindLabel)は出ている(状況の1文とは独立)。
    expect(line.selectionKindLabel).toBe(`${t('selection.kindLabel')} ${t('selection.kind.edge')}`);
  });
});

describe('3D スケッチの案内(FR-330、NFR-UX-7、タスク14)', () => {
  it('3D スケッチで点をかいているときは、頂点を押せることを添える', () => {
    const line = describeStatus({ ...quiet(), activeTool: 'point', workPlaneId: 'free' });
    expect(line.kind).toBe('guide');
    expect(line.hint).toBe(t('statusBar.guide.freeSketch'));
  });

  it('作図面があるときは添えない(3D スケッチだけの入り口のため)', () => {
    expect(describeStatus({ ...quiet(), activeTool: 'point', workPlaneId: 'xy' }).hint).toBeNull();
    // 作図面の id を渡さない既存の呼び出しでも変わらない。
    expect(describeStatus({ ...quiet(), activeTool: 'point' }).hint).toBeNull();
  });

  it('3D スケッチでも、頂点を押せない道具(面)には添えない', () => {
    expect(describeStatus({ ...quiet(), activeTool: 'face', workPlaneId: 'free' }).hint).toBeNull();
  });
});

describe('角の丸め・面取りの案内と、面の境界の知らせ(FR-323、タスク23)', () => {
  it('道具を選ぶと「角にマウスを乗せてクリック」の案内が出る(NFR-UX-7)', () => {
    for (const tool of ['sketchFillet', 'sketchChamfer'] as const) {
      expect(guideKeyFor(tool, 0), tool).toBe(`statusBar.guide.${tool}`);
      const line = describeStatus({ ...quiet(), activeTool: tool });
      expect(line.kind, tool).toBe('guide');
      expect(line.text.length, tool).toBeGreaterThan(0);
    }
  });

  it('面の境界の知らせは赤くしない(断りではないので failure にしない)', () => {
    const line = describeStatus({ ...quiet(), editNoticeKey: 'corner.notice.faceBoundary' });
    expect(line.kind).toBe('saved');
    expect(line.text).toBe(t('corner.notice.faceBoundary'));
  });

  it('断り(整形系・立体・面)のほうが知らせより優先する(NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      editErrorKey: 'corner.error.tooLarge',
      editNoticeKey: 'corner.notice.faceBoundary',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.editError')} ${t('corner.error.tooLarge')}`);
  });

  it('知らせを渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus(quiet()).kind).toBe('guide');
  });
});

describe('コマンドラインの断り(FR-208、P4b タスク18)', () => {
  it('打った 1 行への断りは、頭に「コマンド:」を付けて帯へ出す', () => {
    const line = describeStatus({
      ...quiet(),
      commandLineFailure: { message: t('commandLine.error.noSuchTool'), suggestions: [] },
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('commandLine.error')} ${t('commandLine.error.noSuchTool')}`);
  });

  it('もしかしての候補があれば添える(FR-204 と同じ流儀)', () => {
    expect(
      commandLineFailureText({ message: t('commandLine.error.noSuchTool'), suggestions: ['l', 'c'] }),
    ).toBe(
      `${t('commandLine.error.noSuchTool')} ${t('commandLine.errorSuggestions')} l${t('statusBar.track.separator')}c`,
    );
  });

  it('候補が無ければ理由だけを出す', () => {
    expect(commandLineFailureText({ message: '値が足りません', suggestions: [] })).toBe(
      '値が足りません',
    );
  });

  it('面・立体・図形の断りのほうがコマンドラインの断りより優先する(NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      faceErrorKey: 'solidError.noFace',
      commandLineFailure: { message: 'そのような道具はありません', suggestions: [] },
    });
    expect(line.text).toBe(`${t('statusBar.faceError')} ${t('solidError.noFace')}`);
  });

  it('コマンドラインの断りは計算の失敗・吸着の案内より優先する(いま押した Enter への返事)', () => {
    const line = describeStatus({
      ...quiet(),
      commandLineFailure: { message: 'そのような道具はありません', suggestions: [] },
      errorMessage: '計算できません',
      snapKind: 'endpoint',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toContain('そのような道具はありません');
  });

  it('コマンドラインの断りを渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus({ ...quiet(), commandLineFailure: null }).kind).toBe('guide');
  });
});

describe('タイムラインのつまみの札(FR-507、NFR-UX-7。P4b タスク19)', () => {
  it('途中まで戻しているあいだは、状況の 1 文と独立に札を出す', () => {
    const line = describeStatus({ ...quiet(), rollback: { position: 3, total: 5 } });
    expect(line.rollbackLabel).toBe('途中まで戻しています(3 件目 / 5 件)');
    // 1 文のほうは今までどおり道具の案内のまま(札に押しのけられない)。
    expect(line.kind).toBe('guide');
  });

  it('失敗が出ているときも札は消えない(戻したままだと形が欠けて見えるため)', () => {
    const line = describeStatus({
      ...quiet(),
      rollback: { position: 1, total: 3 },
      errorMessage: '計算できません',
    });
    expect(line.kind).toBe('failure');
    expect(line.rollbackLabel).toBe('途中まで戻しています(1 件目 / 3 件)');
  });

  it('末尾にいるとき・欄を渡さない呼び出しでは札を出さない', () => {
    expect(describeStatus({ ...quiet(), rollback: null }).rollbackLabel).toBeNull();
    expect(describeStatus(quiet()).rollbackLabel).toBeNull();
  });

  it('rollbackText は末尾(null / 段が無い)なら null を返す', () => {
    expect(rollbackText(null)).toBeNull();
    expect(rollbackText(undefined)).toBeNull();
    expect(rollbackText({ position: 2, total: 4 })).toBe('途中まで戻しています(2 件目 / 4 件)');
  });

  /*
   * タスク19 は「戻したまま作ったら末尾へ戻して知らせる」(`timeline.returnedToEnd`)
   * だったが、タスク20 で**つまみの位置へ差し込む**ようになったので、知らせも
   * 「差し込みました」(`timeline.inserted`)へ替わった。知らせの扱い(断りではないので
   * 赤くしない・失敗のほうが先に出る)は変えていない。
   */
  it('つまみのところへ差し込んだ知らせは、断りではないので赤くしない', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.inserted' });
    expect(line.kind).toBe('saved');
    expect(line.text).toBe(t('timeline.inserted'));
  });

  it('差し込んだ知らせより、計算の失敗のほうが先に出る(FR-504)', () => {
    const line = describeStatus({
      ...quiet(),
      timelineNoticeKey: 'timeline.inserted',
      errorMessage: '計算できません',
    });
    expect(line.kind).toBe('failure');
  });

  it('順序の入れ替えの断りは赤い 1 文になり、理由をそのまま出す(FR-507、FR-504)', () => {
    const line = describeStatus({
      ...quiet(),
      timelineRefusalMessage: 'R面取り1は穴1を使っているので、穴1より後ろでなければなりません。',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(
      '順序を入れ替えられませんでした: R面取り1は穴1を使っているので、穴1より後ろでなければなりません。',
    );
  });

  it('順序の入れ替えの断りより、押した Enter への返事(図形の断り)のほうが先に出る', () => {
    const line = describeStatus({
      ...quiet(),
      shapeErrorMessage: '半径が小さすぎます',
      timelineRefusalMessage: '動かすものが履歴の中にありません。',
    });
    expect(line.text).toBe('図形を作れませんでした: 半径が小さすぎます');
  });
});

describe('拘束の帯(FR-313、P4b タスク13)', () => {
  it('拘束の断りは計算の失敗に優先し、頭に「拘束を付けられませんでした:」が付く', () => {
    const line = describeStatus({
      ...quiet(),
      constraintErrorMessage: '線を 2 本選んでください。',
      partErrors: [partError('立体を作れませんでした')],
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.constraintError')} 線を 2 本選んでください。`);
  });

  it('拘束の断りは面・立体の断りには譲る(いま押したボタンへの返事の順)', () => {
    const line = describeStatus({
      ...quiet(),
      solidErrorKey: 'solidError.noBody',
      constraintErrorMessage: '線を 2 本選んでください。',
    });
    expect(line.text).toBe(`${t('statusBar.solidError')} ${t('solidError.noBody')}`);
  });

  it('道具を選んでいるあいだは「次に何を押せばよいか」を道具の案内より先に出す', () => {
    const line = describeStatus({
      ...quiet(),
      constraintPickMessage: '直角: 線を 2 本選んでください。',
      constraintSummaryText: 'あと 4 か所決まっていません。',
    });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe('直角: 線を 2 本選んでください。');
  });

  it('道具を選んでいなければ、決まり具合を道具の案内の代わりに出す(FR-313)', () => {
    const line = describeStatus({ ...quiet(), constraintSummaryText: 'あと 4 か所決まっていません。' });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe('あと 4 か所決まっていません。');
  });

  it('決まり具合より、吸着している先の案内が先(いま起きていることを出す)', () => {
    const line = describeStatus({
      ...quiet(),
      snapKind: 'endpoint',
      constraintSummaryText: 'すべて決まりました。',
    });
    expect(line.kind).toBe('snap');
  });

  it('拘束の欄を渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus(quiet()).text).toBe(t('statusBar.ready'));
  });
});

describe('引っぱりの帯(FR-313、P4b タスク14)', () => {
  it('引っぱれない理由は「引っぱれません:」の頭で赤く出す(NFR-UX-5)', () => {
    const line = describeStatus({ ...quiet(), dragRefusalKey: 'drag.error.expression' });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.dragError')} ${t('drag.error.expression')}`);
  });

  it('引っぱれない理由は、拘束の決まり具合より先に出る(いま押した点への返事)', () => {
    const line = describeStatus({
      ...quiet(),
      dragRefusalKey: 'drag.error.fixed',
      constraintSummaryText: 'あと 4 か所決まっていません。',
    });
    expect(line.text).toBe(`${t('statusBar.dragError')} ${t('drag.error.fixed')}`);
  });

  it('引っぱっている最中は「離すと決まります」を出す(NFR-UX-7)', () => {
    const line = describeStatus({ ...quiet(), dragging: true });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('statusBar.guide.dragging'));
  });

  it('引っぱっている最中の案内は、拘束の決まり具合より先に出る', () => {
    const line = describeStatus({
      ...quiet(),
      dragging: true,
      constraintSummaryText: 'すべて決まりました。',
    });
    expect(line.text).toBe(t('statusBar.guide.dragging'));
  });

  it('引っぱりの欄を渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus({ ...quiet(), dragging: false }).text).toBe(t('statusBar.ready'));
  });
});


describe('合致を保つ部品ドラッグの帯(P7 タスク18)', () => {
  it.each([
    ['dragging', 'guide', 'assembly.drag.dragging'],
    ['limited', 'guide', 'assembly.drag.limited'],
    ['complete', 'saved', 'assembly.drag.complete'],
    ['cancelled', 'cancelled', 'assembly.drag.cancelled'],
    ['fixed', 'failure', 'assemblyError.fixedComponentDrag'],
    ['waiting', 'failure', 'assembly.drag.waiting'],
    ['operation', 'failure', 'assembly.drag.operation'],
    ['selectionKind', 'failure', 'assembly.drag.selectionKind'],
    ['tool', 'failure', 'assembly.drag.tool'],
    ['unavailable', 'failure', 'assembly.drag.unavailable'],
    ['failed', 'failure', 'assembly.drag.failed'],
    ['interrupted', 'failure', 'assembly.drag.interrupted'],
  ] as const)('%s の結果を1文で知らせる', (notice, kind, key) => {
    const line = describeStatus({ ...quiet(), assemblyDragNotice: notice });
    expect(line.kind).toBe(kind);
    expect(line.text).toBe(t(key));
  });

  it('始められない理由(計算の途中・途中の操作・選ぶ種類・道具・動かせない・固定)ごとに違う文を出す(W-01・R-12)', () => {
    const texts = (['waiting', 'operation', 'selectionKind', 'tool', 'unavailable', 'fixed'] as const)
      .map((notice) => describeStatus({ ...quiet(), assemblyDragNotice: notice }).text);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('ドラッグ失敗は合致の診断より先に出す', () => {
    const line = describeStatus({
      ...quiet(),
      assemblyDragNotice: 'failed',
      assemblyMateStatus: { failed: true, text: '合致の診断' },
    });
    expect(line.text).toBe(t('assembly.drag.failed'));
  });

  it('制限位置は失敗扱いにせず、合致の診断より先に出す', () => {
    const line = describeStatus({
      ...quiet(),
      assemblyDragNotice: 'limited',
      assemblyMateStatus: { failed: true, text: '矛盾した合致' },
    });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('assembly.drag.limited'));
  });

  it('知らせが無い既存状態は従来どおり準備完了を出す', () => {
    expect(describeStatus({ ...quiet(), assemblyDragNotice: null }).text).toBe(t('statusBar.ready'));
  });

  it('操作していない理由の取り消しは保存の文に隠さず、利用者の取り消しは今までどおり保存の文の下にする(A-26)', () => {
    const saved = { key: 'file.saved', failed: false } as const;
    const interrupted = describeStatus({ ...quiet(), fileMessage: saved, assemblyDragNotice: 'interrupted' });
    expect(interrupted.kind).toBe('failure');
    expect(interrupted.text).toBe(t('assembly.drag.interrupted'));
    expect([...t('assembly.drag.interrupted')].length).toBeLessThanOrEqual(150);
    expect(describeStatus({ ...quiet(), fileMessage: saved, assemblyDragNotice: 'cancelled' }).text).toBe(t('file.saved'));
  });

  it('準備の途中で捨てた 3D の押下は、計算の途中の断りと別の 1 文で、ほかに出す物が無い時だけ知らせる', () => {
    const line = describeStatus({ ...quiet(), assemblyDragNotice: 'notReady' });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(t('assembly.drag.notReady'));
    expect(line.text).not.toBe(t('assembly.drag.waiting'));
    expect([...t('assembly.drag.notReady')].length).toBeLessThanOrEqual(150);
    const saved = { key: 'file.saved', failed: false } as const;
    expect(describeStatus({ ...quiet(), fileMessage: saved, assemblyDragNotice: 'notReady' }).text).toBe(t('file.saved'));
    expect(describeStatus({ ...quiet(), isComputing: true, assemblyDragNotice: 'notReady' }).text).toBe(t('statusBar.loading'));
    expect(describeStatus({ ...quiet(), assemblyMateStatus: { failed: true, text: '合致の診断' }, assemblyDragNotice: 'notReady' }).text)
      .toBe('合致の診断');
  });
});

function boltedFace(componentId: string, index: number): MateTarget {
  return { kind: 'subShape', componentId, ref: { bodyFeatureId: 'body-1', index,
    fingerprint: { kind: 'face', surfaceKind: 'plane', area: 1, position: [0, 0, 0], axis: [0, 0, 1], radius: null } } };
}

function boltedDraft(count: number): AssemblyBoltedJointDraft {
  const picks = [boltedFace('component-1', 1), boltedFace('component-1', 2), boltedFace('component-2', 1),
    boltedFace('component-2', 2)].slice(0, count);
  return { ...createBoltedJointDraft('doc'), picks };
}

const READY_PLAN: BoltedJointPlan = {
  configuration: 'throughBoltWithNut', headSideComponentId: 'component-1', farSideComponentId: 'component-2',
  nominal: 'M8', pitch: 1.25, threadSeries: 'coarse', gripLength: 22, boltLength: 30,
  engagedLength: null, penetration: null, protrusion: 1.5, lengthBasis: 'perDiameterEvidence', lengthVerified: true,
  missingFacts: [], sourceIdentities: {},
  alignment: { movedComponentIds: [], delta: { position: [0, 0, 0], rotation: [0, 0, 0, 1] }, placementFingerprints: {} },
  operations: [],
};

/** 状態の分岐の照合のため、型から全ての断る理由・下書きの誤りを列挙する(足し忘れは型で落ちる)。 */
const REJECTION_CODES = Object.keys({
  componentMissing: true, componentSuppressed: true, componentNotPlaceable: true, sameComponent: true,
  staleSource: true, missingSourceRevision: true, invalidPlacement: true, invalidWorldFrame: true,
  holeFeatureMissing: true, holeFaceMissing: true, holeFaceMismatch: true, matingFaceMissing: true,
  holeNotOnMatingFace: true, threadEntryUnknown: true, alignmentBlocked: true, unsupportedHole: true,
  invalidDimension: true, invalidAxis: true, axisNotNormalized: true, faceAxisMismatch: true,
  axesNotOpposed: true, axesNotCoaxial: true, facesNotInContact: true, facesOverlap: true,
  bothHolesThreaded: true, unknownThread: true, pitchNotInCatalog: true, nominalMismatch: true, pitchMismatch: true,
  boltSizeUnspecified: true, boltRowMissing: true, nutRowMissing: true, washerRowMissing: true,
  insufficientClearance: true, holeLargerThanBearing: true, washerDoesNotFit: true,
  washerOnTappedSide: true, engagementRequired: true, engagementExceedsThread: true,
  blindClearanceRequired: true, blindBottoming: true, protrusionRequired: true,
  lengthAvailabilityMissing: true, noStandardLengthFits: true,
  existingConstraintConflict: true, existingConstraintUnresolved: true,
} satisfies Record<BoltedJointRejectionCode, true>) as BoltedJointRejectionCode[];
/** 穴の入口(ざぐり・皿もみ)と、まとめて締結する組の数の断り(J-02。足し忘れは型で落ちる)。 */
const EXTENSION_CODES = Object.keys({
  counterboreTooSmall: true, countersinkMismatch: true, entryOnFarSide: true, holeCountMismatch: true, holePairMissing: true,
} satisfies Record<FasteningExtensionCode, true>) as FasteningExtensionCode[];
/** 自動の対応付けの断り(holePairMissing)の detail ごとの案内(side・reason)。 */
const PAIR_GUIDES: readonly (readonly [Readonly<Record<string, string | number>>, MessageKey])[] = [
  [{ side: 'first', index: 1 }, 'assembly.boltedJoint.reason.holePairMissing'],
  [{ side: 'first', index: 1, reason: 'ambiguous' }, 'assembly.boltedJoint.detail.holePairAmbiguous'],
  [{ side: 'first', index: 1, reason: 'shared' }, 'assembly.boltedJoint.detail.holePairShared'],
  [{ side: 'second', index: 1 }, 'assembly.boltedJoint.detail.holePairUnused'],
];
/** 同じ code でも選び直し方が違うため、detail の reason で案内を分ける断り(model の detail の文字のとおり)。 */
const DETAIL_GUIDES: readonly (readonly [BoltedJointRejectionCode, string, MessageKey])[] = [
  ['unsupportedHole', 'blindPlainHole', 'assembly.boltedJoint.unsupported.blindPlainHole'],
  ['unsupportedHole', 'entryAwareCommandRequired', 'assembly.boltedJoint.unsupported.entryAwareCommandRequired'],
  ['unsupportedHole', 'unrecordableHoleGroup', 'assembly.boltedJoint.unsupported.unrecordableHoleGroup'],
  ['unsupportedHole', 'duplicateHole', 'assembly.boltedJoint.unsupported.duplicateHole'],
  ['unsupportedHole', 'mixedComponents', 'assembly.boltedJoint.unsupported.mixedComponents'],
  ['boltSizeUnspecified', 'counterboreRequiresExplicitNominal', 'assembly.boltedJoint.detail.counterboreRequiresExplicitNominal'],
  ['washerDoesNotFit', 'countersunkHeadWasher', 'assembly.boltedJoint.detail.countersunkHeadWasher'],
  ['threadEntryUnknown', 'entryPlaneMissing', 'assembly.boltedJoint.detail.entryPlaneMissing'],
  ['holeFaceMismatch', 'entryDepthMismatch', 'assembly.boltedJoint.detail.entryDepthMismatch'],
];
const DRAFT_ISSUES = Object.keys({
  needPicks: true, notFace: true, holeFeatureUnknown: true, value: true, stale: true,
  jointRecordMissing: true, jointPartsChanged: true, jointPartsConstrained: true, jointGeometryChanged: true,
} satisfies Record<BoltedJointDraftIssue['kind'], true>) as BoltedJointDraftIssue['kind'][];

describe('ボルト締結の打ちかけの帯(追加要件6)', () => {
  it('打ちかけでなければ何も出さず、従来の案内を変えない', () => {
    expect(boltedJointStatus(null, null)).toBeNull();
    expect(describeStatus({ ...quiet(), assemblyBoltedJointStatus: null }).text).toBe(t('statusBar.ready'));
  });

  it.each([0, 1, 2, 3])('%d 面を選んだ時は何面目かと次に選ぶ面を、赤くせずに出す', (count) => {
    const status = boltedJointStatus(boltedDraft(count), count < 2 ? null : { kind: 'issue', issue: { kind: 'needPicks', count } });
    const next = t(BOLTED_JOINT_PICK_GUIDE_KEYS[count] ?? 'assembly.boltedJoint.pickHoleA');
    expect(status).toEqual({ failed: false, text: t('assembly.status.boltedJointStep')
      .replace('{count}', String(count + 1)).replace('{total}', '4').replace('{next}', next) });
    expect(status?.text).toContain(`${String(count + 1)}/4`);
    const line = describeStatus({ ...quiet(), assemblyBoltedJointStatus: status });
    expect([line.kind, line.text]).toEqual(['guide', status?.text]);
  });

  it('選ぶ順は 穴A・当てる面A・穴B・当てる面B で、窓の文と同じキー', () => {
    expect(BOLTED_JOINT_PICK_GUIDE_KEYS).toEqual(['assembly.boltedJoint.pickHoleA', 'assembly.boltedJoint.pickFaceA',
      'assembly.boltedJoint.pickHoleB', 'assembly.boltedJoint.pickFaceB']);
  });

  it('4 面がそろって締結できる時は Enter と Esc を案内する', () => {
    const status = boltedJointStatus(boltedDraft(4), { kind: 'plan', result: { ok: true, plan: READY_PLAN } });
    expect(status).toEqual({ failed: false, text: t('assembly.status.boltedJointReady') });
    expect(status?.text).toContain('Enter');
    expect(status?.text).toContain('Esc');
  });

  it('形の計算待ち・予告前は赤くせず、選択や欄の誤りと断る理由は赤で窓と同じ文を出す', () => {
    const waiting = t('assembly.status.boltedJointIssue').replace('{reason}', t('assembly.boltedJoint.issue.stale'));
    expect(boltedJointStatus(boltedDraft(4), null)).toEqual({ failed: false, text: waiting });
    expect(boltedJointStatus(boltedDraft(4), { kind: 'issue', issue: { kind: 'stale' } }))
      .toEqual({ failed: false, text: waiting });
    const value = boltedJointStatus(boltedDraft(4), { kind: 'issue', issue: { kind: 'value', field: 'protrusion' } });
    expect(value).toEqual({ failed: true,
      text: t('assembly.status.boltedJointIssue').replace('{reason}', t('assembly.boltedJoint.issue.value')) });
    const refused = boltedJointStatus(boltedDraft(4), { kind: 'plan', result: { ok: false, rejections: [
      { code: 'facesNotInContact', detail: {} }, { code: 'axesNotCoaxial', detail: {} }] } });
    expect(refused?.failed).toBe(true);
    expect(refused?.text).toContain(t('assembly.boltedJoint.reason.facesNotInContact'));
    const line = describeStatus({ ...quiet(), assemblyBoltedJointStatus: refused });
    expect(line.kind).toBe('failure');
  });

  it('計算中も選ぶ順の案内を残し、ファイルの失敗は締結の案内より先に出す', () => {
    const status = boltedJointStatus(boltedDraft(1), null);
    const computing = describeStatus({ ...quiet(), assemblyBoltedJointStatus: status, isComputing: true });
    expect(computing.text).toBe(status?.text);
    expect(computing.activity).not.toBeNull();
    const failed = describeStatus({ ...quiet(), assemblyBoltedJointStatus: status, errorMessage: '読めません。' });
    expect(failed.kind).toBe('failure');
    expect(failed.text).toContain('読めません。');
  });

  it('打ちかけ中の案内は他の組立の操作案内より先に出す', () => {
    const status = boltedJointStatus(boltedDraft(0), null);
    const line = describeStatus({ ...quiet(), assemblyBoltedJointStatus: status,
      assemblyOperationStatus: assemblyToolGuide('bom') });
    expect(line.text).toBe(status?.text);
  });

  it('全ての断る理由・下書きの誤り・案内のキーが翻訳にある', () => {
    const keys: readonly string[] = MESSAGE_KEYS;
    const required = [
      ...REJECTION_CODES.map((code) => `assembly.boltedJoint.reason.${code}`),
      ...DRAFT_ISSUES.map((kind) => `assembly.boltedJoint.issue.${kind}`),
      ...BOLTED_JOINT_PICK_GUIDE_KEYS,
      'assembly.status.boltedJointStep', 'assembly.status.boltedJointReady', 'assembly.status.boltedJointIssue',
      ASSEMBLY_TOOL_GUIDE_KEYS.boltedJoint, ASSEMBLY_TOOL_GUIDE_KEYS.releaseFastening,
    ];
    expect(required.filter((key) => !keys.includes(key))).toEqual([]);
    for (const code of REJECTION_CODES) {
      const status = boltedJointStatus(boltedDraft(4), { kind: 'plan', result: { ok: false, rejections: [{ code, detail: {} }] } });
      expect(status?.text).toContain(t(`assembly.boltedJoint.reason.${code}`));
    }
  });

  it('入口と組の数の断り・detail ごとの案内・まとめての締結の文が翻訳にあり、状態欄が同じ文を出す', () => {
    const keys: readonly string[] = MESSAGE_KEYS;
    const required = [...EXTENSION_CODES.map((code) => `assembly.boltedJoint.reason.${code}`),
      ...DETAIL_GUIDES.map(([, , key]) => key), 'assembly.status.boltedJointSetReady', 'assembly.boltedJoint.holeReason',
      'assembly.boltedJoint.holeReasonShort', 'assembly.boltedJoint.holeLabel', 'assembly.boltedJoint.holeMissing'];
    expect(required.filter((key) => !keys.includes(key))).toEqual([]);
    for (const code of EXTENSION_CODES) {
      const status = boltedJointStatus(boltedDraft(4), { kind: 'set', result: { ok: false, rejections: [{ code, detail: {} }], holes: [] },
        pairs: [] });
      expect(status).toEqual({ failed: true,
        text: t('assembly.status.boltedJointIssue').replace('{reason}', t(`assembly.boltedJoint.reason.${code}`)) });
    }
    for (const [code, reason, key] of DETAIL_GUIDES) {
      const status = boltedJointStatus(boltedDraft(4), { kind: 'plan', result: { ok: false, rejections: [{ code, detail: { reason } }] } });
      expect(status?.text).toBe(t('assembly.status.boltedJointIssue').replace('{reason}', t(key)));
    }
  });

  it('まとめて締結する時は、組の数を案内し、断られた組は番号を付けて出す。1 組だけの時の文は今までのまま', () => {
    const joint: BoltedJointSetPlan['joints'][number] = { joint: READY_PLAN, headKind: 'hex' };
    const pair = { first: { component: '板A', position: [20, 15, 5] as const }, second: { component: '板B', position: [0, 15, 5] as const } };
    expect(boltedJointStatus(boltedDraft(4), { kind: 'set', result: { ok: true, plan: { joints: [joint] } }, pairs: [pair] }))
      .toEqual({ failed: false, text: t('assembly.status.boltedJointReady') });
    expect(boltedJointStatus(boltedDraft(4), { kind: 'set', result: { ok: true, plan: { joints: [joint, joint, joint] } },
      pairs: [pair, pair, pair] })).toEqual({ failed: false, text: t('assembly.status.boltedJointSetReady').replace('{count}', '3') });
    const coaxial = t('assembly.boltedJoint.reason.axesNotCoaxial');
    const refused = boltedJointStatus(boltedDraft(4), { kind: 'set', result: { ok: false, rejections: [], holes: [
      { index: 1, rejections: [{ code: 'axesNotCoaxial', detail: {} }], entryRejections: [] }] }, pairs: [pair, pair] });
    const reason = t('assembly.boltedJoint.holeReasonShort').replace('{hole}', '2').replace('{reason}', coaxial);
    expect(refused).toEqual({ failed: true, text: t('assembly.status.boltedJointIssue').replace('{reason}', reason) });
    const single = boltedJointStatus(boltedDraft(4), { kind: 'set', result: { ok: false, rejections: [], holes: [
      { index: 0, rejections: [{ code: 'axesNotCoaxial', detail: {} }], entryRejections: [] }] }, pairs: [pair] });
    expect(single).toEqual({ failed: true, text: t('assembly.status.boltedJointIssue').replace('{reason}', coaxial) });
  });

  it('組めない穴(自動の対応付け)は、頭側か相手側か・見つからない・2 つ以上・取り合いで案内を分ける', () => {
    const pair = { first: { component: '板A', position: [20, 15, 5] as const }, second: null };
    for (const [detail, key] of PAIR_GUIDES) {
      const status = boltedJointStatus(boltedDraft(4), { kind: 'set', result: { ok: false, rejections: [], holes: [
        { index: 1, rejections: [], entryRejections: [{ code: 'holePairMissing', detail }] }] }, pairs: [pair, pair] });
      expect(status?.text).toBe(t('assembly.status.boltedJointIssue')
        .replace('{reason}', t('assembly.boltedJoint.holeReasonShort').replace('{hole}', '2').replace('{reason}', t(key))));
    }
    const keys: readonly string[] = MESSAGE_KEYS;
    expect(PAIR_GUIDES.map(([, key]) => key).filter((key) => !keys.includes(key))).toEqual([]);
  });
});

describe('外観の案内と警告(FR-1106〜1110、P5 タスク11)', () => {
  it('外観の道具を選ぶと「面か立体を選んでください」の案内を出す', () => {
    expect(guideKeyFor('appearance', 0)).toBe('statusBar.guide.appearance');
    const line = describeStatus({ ...quiet(), activeTool: 'appearance', selectionKind: 'face' });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('statusBar.guide.appearance'));
  });

  it('外観を割り当てられなかった理由を、頭の言葉を付けずにそのまま出す', () => {
    const line = describeStatus({
      ...quiet(),
      appearanceErrorKey: 'appearanceError.tooManyMaterials',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(t('appearanceError.tooManyMaterials'));
  });

  it('選び直せなかった割り当てがあれば件数を入れて警告する(FR-1106)', () => {
    const line = describeStatus({ ...quiet(), appearanceMissingCount: 3 });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe('色を付けた面が 3 か所見つかりません。形が変わったため、選び直してください。');
  });

  it('見つからない割り当てが 0 件なら何も出さない(道具の案内へ戻る)', () => {
    expect(describeStatus({ ...quiet(), appearanceMissingCount: 0 }).text).toBe(
      t('statusBar.ready'),
    );
  });

  it('いま押したボタンへの断りは、見つからない割り当ての警告より先に出る(NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      appearanceErrorKey: 'appearanceError.noTarget',
      appearanceMissingCount: 2,
    });
    expect(line.text).toBe(t('appearanceError.noTarget'));
  });

  it('外観の欄を渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus(quiet()).text).toBe(t('statusBar.ready'));
  });
});

describe('基本形状 5 種の案内(FR-429、FR-905、P5 タスク18)', () => {
  const PRIMITIVE_TOOLS = ['sphere', 'box', 'cylinder', 'cone', 'torus'] as const;

  it('5 種とも自分の案内キーを返す(`Record<NumericInputToolId>` の網羅)', () => {
    for (const tool of PRIMITIVE_TOOLS) {
      expect(guideKeyFor(tool, 0), tool).toBe(`statusBar.guide.${tool}`);
    }
  });

  it('立体を選んでいても、基本形状の道具ならブーリアンの案内に化けない', () => {
    // ブーリアンの案内は「選択」の道具のときだけ(guideKeyFor の約束)。
    for (const tool of PRIMITIVE_TOOLS) {
      expect(guideKeyFor(tool, 2), tool).toBe(`statusBar.guide.${tool}`);
    }
  });

  it('帯には案内として出て、赤くならない(断りではない)', () => {
    for (const tool of PRIMITIVE_TOOLS) {
      const line = describeStatus({ ...quiet(), activeTool: tool });
      expect(line.kind, tool).toBe('guide');
      expect(line.text, tool).toBe(t(`statusBar.guide.${tool}`));
    }
  });

  it('加工の段階的な案内は持たない(選択が進んでも基本案内のまま)', () => {
    for (const tool of PRIMITIVE_TOOLS) {
      expect(machiningGuideText(tool, 3, 2), tool).toBeNull();
    }
  });
});

describe('面をつなぐ・ロフトの案内(FR-430、FR-410、FR-905、P5 タスク27)', () => {
  const RULED_TOOLS = ['ruled', 'loft'] as const;

  it('2 種とも自分の案内キーを返す(`Record<NumericInputToolId>` の網羅)', () => {
    for (const tool of RULED_TOOLS) {
      expect(guideKeyFor(tool, 0), tool).toBe(`statusBar.guide.${tool}`);
    }
  });

  it('立体を選んでいても、これらの道具ならブーリアンの案内に化けない', () => {
    for (const tool of RULED_TOOLS) {
      expect(guideKeyFor(tool, 2), tool).toBe(`statusBar.guide.${tool}`);
    }
  });

  it('帯には案内として出て、赤くならない(断りではない)', () => {
    for (const tool of RULED_TOOLS) {
      const line = describeStatus({ ...quiet(), activeTool: tool });
      expect(line.kind, tool).toBe('guide');
      expect(line.text, tool).toBe(t(`statusBar.guide.${tool}`));
    }
  });

  it('案内は「何をいくつ選ぶか」を伝える(NFR-UX-7)', () => {
    // 罫線面は球も選べることを添える(§0.a-0.26)。ロフトは順が意味を持つことを添える。
    expect(t('statusBar.guide.ruled')).toContain('球');
    expect(t('statusBar.guide.loft')).toContain('順');
  });

  it('加工の段階的な案内は持たない(選択が進んでも基本案内のまま)', () => {
    for (const tool of RULED_TOOLS) {
      expect(machiningGuideText(tool, 3, 2), tool).toBeNull();
    }
  });
});

describe('測る道具の案内と断り(FR-1101、FR-1102、P5 タスク32)', () => {
  it('測る道具を選んでいるときは「1 つか 2 つ選んで押す」を案内する(FR-905)', () => {
    expect(guideKeyFor('measure', 0)).toBe('statusBar.guide.measure');
    const line = describeStatus({ ...quiet(), activeTool: 'measure' });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(t('statusBar.guide.measure'));
  });

  it('立体を選んでいても道具の案内が優先する(ブーリアンの案内に押しのけられない)', () => {
    expect(guideKeyFor('measure', 2)).toBe('statusBar.guide.measure');
  });

  it('測れなかった理由を、頭の言葉を付けずにそのまま出す(NFR-UX-5)', () => {
    const line = describeStatus({
      ...quiet(),
      measureErrorKey: 'measureError.nothingSelected',
    });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe('測りたいものを 1 つか 2 つ選んでください。');
  });

  it('外観の断りが同時にあれば外観を先に出す(押した順に近いほうを見せる)', () => {
    const line = describeStatus({
      ...quiet(),
      appearanceErrorKey: 'appearanceError.noTarget',
      measureErrorKey: 'measureError.tooMany',
    });
    expect(line.text).toBe(t('appearanceError.noTarget'));
  });

  it('測る欄を渡さない呼び出しは今までどおり動く(欄は省略できる)', () => {
    expect(describeStatus(quiet()).text).toBe(t('statusBar.ready'));
  });
});

describe('P5 Should / Could 群 12 種の案内(FR-905、タスク48・49・50)', () => {
  /**
   * タスク49 が `SolidToolId` へ足した道具。案内は道具ごとに 1 本ずつある。
   *
   * **タスク50 で 16 → 12 になった。** 押し出しの終わり方・薄板・ざぐり/皿もみ・
   * 可変半径の R 面取りは独立した道具をやめ、押し出し・穴・R 面取りの段の中の
   * 選択肢とつまみにした(統括の決定 2026-09-06)。案内もそれぞれの道具のものを使う。
   */
  const SHAPE_TOOLS = [
    'draft',
    'mirrorSolid',
    'transform',
    'scale',
    'sweep',
    'rib',
    'emboss',
    'threadShaft',
    'pointPattern',
    'surface',
    'shell',
    'cut',
  ] as const;

  it('12 種とも自分の案内キーを返す(`Record<NumericInputToolId>` の網羅)', () => {
    expect(SHAPE_TOOLS).toHaveLength(12);
    for (const tool of SHAPE_TOOLS) {
      expect(guideKeyFor(tool, 0), tool).toBe(`statusBar.guide.${tool}`);
    }
  });

  it('案内の文はどれも空でなく、道具ごとに違う(FR-905)', () => {
    const texts = SHAPE_TOOLS.map((tool) => t(guideKeyFor(tool, 0)));
    for (const [index, text] of texts.entries()) {
      expect(text.length, SHAPE_TOOLS[index]).toBeGreaterThan(0);
    }
    expect(new Set(texts).size).toBe(SHAPE_TOOLS.length);
  });

  it('立体を選んでいても、これらの道具ならブーリアンの案内に化けない', () => {
    // ブーリアンの案内は「選択」の道具のときだけ(guideKeyFor の約束)。
    for (const tool of SHAPE_TOOLS) {
      expect(guideKeyFor(tool, 2), tool).toBe(`statusBar.guide.${tool}`);
    }
  });

  it('立体のミラーはスケッチのミラーと別の案内を出す(id がぶつからない)', () => {
    expect(guideKeyFor('mirrorSolid', 0)).toBe('statusBar.guide.mirrorSolid');
    expect(guideKeyFor('mirror', 0)).toBe('statusBar.guide.mirror');
    expect(t('statusBar.guide.mirrorSolid')).not.toBe(t('statusBar.guide.mirror'));
  });

  it('帯の 1 文にも道具の案内が出る(選択も進み具合も無いとき)', () => {
    for (const tool of SHAPE_TOOLS) {
      expect(describeStatus({ ...quiet(), activeTool: tool }).text, tool).toBe(
        t(`statusBar.guide.${tool}`),
      );
    }
  });
});

describe('球面上の点の案内(FR-431、P5 タスク22)', () => {
  it('球の上の交点を押すことと、緯度・経度を打てることの両方を伝える(NFR-UX-7)', () => {
    expect(guideKeyFor('sphereGridPoint', 0)).toBe('statusBar.guide.sphereGridPoint');
    const text = t(guideKeyFor('sphereGridPoint', 0));
    expect(text).toContain('交点');
    expect(text).toContain('緯度');
    expect(text).toContain('経度');
  });

  it('道具を選んでいる間は帯にその案内が出る', () => {
    expect(describeStatus({ ...quiet(), activeTool: 'sphereGridPoint' }).text).toContain('交点');
  });
});
/**
 * 書き出しの添え物と 3D プリントの点検(FR-803、FR-815。P6 タスク45・46)。
 *
 * 書き出しの添え物が**失敗の口へ入っていた**のがタスク45 の指摘で、そのとき帯は
 * 「計算に失敗しました: 面積 0 の三角形を 3 枚除きました」と赤く出ていた。
 */
describe('書き出しの添え物と点検の 1 文(P6 タスク45・46)', () => {
  it('書き出しの添え物は赤くならず、「計算に失敗しました:」も付かない', () => {
    const line = describeStatus({
      ...quiet(),
      exchangeNotice: '面積 0 の三角形を 3 枚除きました。',
    });

    expect(line.kind).toBe('saved');
    expect(line.text).toBe('面積 0 の三角形を 3 枚除きました。');
    expect(line.text.startsWith(t('statusBar.error'))).toBe(false);
  });

  it('同じ文を失敗の口(errorMessage)へ入れると赤くなる(直した前の姿)', () => {
    const line = describeStatus({
      ...quiet(),
      errorMessage: '面積 0 の三角形を 3 枚除きました。',
    });

    expect(line.kind).toBe('failure');
    expect(line.text.startsWith(t('statusBar.error'))).toBe(true);
  });

  it('点検の断りは赤く、理由の文をそのまま出す(頭の言葉は付けない)', () => {
    const line = describeStatus({
      ...quiet(),
      printCheckErrorMessage: t('printCheck.noBody'),
    });

    expect(line.kind).toBe('failure');
    expect(line.text).toBe(t('printCheck.noBody'));
  });

  it('点検の最中は「点検しています…」を出す(進み具合の細い帯は出さない)', () => {
    const line = describeStatus({ ...quiet(), inspectingPrint: true });

    expect(line.kind).toBe('computing');
    expect(line.text).toBe(t('printCheck.running'));
    expect(line.progress).toBeNull();
  });

  it('点検の最中でも、断りのほうが先に出る(押した操作への返事を優先する)', () => {
    const line = describeStatus({
      ...quiet(),
      inspectingPrint: true,
      printCheckErrorMessage: t('printCheck.unavailable'),
    });

    expect(line.kind).toBe('failure');
    expect(line.text).toBe(t('printCheck.unavailable'));
  });
});


describe('保存成功と初回timeline案内の優先順位', () => {
  it('実保存の成功通知は残っている一般timeline案内より先に出す', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.hint',
      fileMessage: { key: 'file.saved', failed: false }, rollback: { position: 1, total: 3 } });
    expect(line.kind).toBe('saved');
    expect(line.text).toBe(t('file.saved'));
    expect(line.hint).toBeNull();
    expect(line.progress).toBeNull();
    // 独立したつまみ位置の札は保存成功が出ても消さない。
    expect(line.rollbackLabel).toBe('途中まで戻しています(1 件目 / 3 件)');
    expect(line.selectionKindLabel).toBe(describeStatus(quiet()).selectionKindLabel);
  });

  it('ファイル通知がないときと消えた後は初回timeline案内を保つ', () => {
    const input = { ...quiet(), timelineNoticeKey: 'timeline.hint' as const };
    expect(describeStatus(input).text).toBe(t('timeline.hint'));
    expect(describeStatus({ ...input, fileMessage: { key: 'file.saved', failed: false } }).text).toBe(t('file.saved'));
    expect(describeStatus({ ...input, fileMessage: null }).text).toBe(t('timeline.hint'));
  });

  it('実timeline差し込み通知は一般案内扱いへ変えない', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.inserted',
      fileMessage: { key: 'file.saved', failed: false } });
    expect(line.kind).toBe('saved');
    expect(line.text).toBe(t('timeline.inserted'));
  });

  it('ファイル失敗は一般timeline案内より先に出す', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.hint',
      fileMessage: { key: 'file.openFailed', failed: true } });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(t('file.openFailed'));
  });

  it('重大エラーは保存成功と一般timeline案内に優先する', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.hint',
      fileMessage: { key: 'file.saved', failed: false }, errorMessage: '計算できません' });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.error')} 計算できません`);
  });

  it('実timelineの断りは保存成功に隠れない', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.hint',
      fileMessage: { key: 'file.saved', failed: false }, timelineRefusalMessage: '履歴を入れ替えられません' });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(`${t('statusBar.timelineError')} 履歴を入れ替えられません`);
  });

  it('中止は保存成功と一般timeline案内と進捗に優先する', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.hint',
      fileMessage: { key: 'file.saved', failed: false }, cancelled: true, progress: progressAt(1, 4) });
    expect(line.kind).toBe('cancelled');
    expect(line.text).toBe(t('statusBar.cancelled'));
    expect(line.progress).toBeNull();
  });

  it('進捗は保存成功と一般timeline案内に優先する', () => {
    const line = describeStatus({ ...quiet(), timelineNoticeKey: 'timeline.hint',
      fileMessage: { key: 'file.saved', failed: false }, progress: progressAt(2, 12) });
    expect(line.kind).toBe('progress');
    expect(line.progress).toEqual({ done: 3, total: 12, ratio: 0.25 });
    expect(line.hint).toBe(t('statusBar.progressHint'));
  });
});


describe('受動的な履歴ヒントと操作案内の共存', () => {
  const firstBoltedGuide = t('assembly.status.boltedJointStep').replace('{count}', '1')
    .replace('{total}', '4').replace('{next}', t('assembly.boltedJoint.pickHoleA'));
  const guides: readonly { readonly name: string; readonly input: Partial<StatusInput>; readonly text: string }[] = [
    { name: 'activeTool', input: { activeTool: 'line' }, text: t(guideKeyFor('line', 0)) },
    { name: 'constraintPick', input: { constraintPickMessage: '次の拘束対象' }, text: '次の拘束対象' },
    { name: 'dragging', input: { dragging: true }, text: t('statusBar.guide.dragging') },
    { name: 'assemblyOperation', input: { assemblyOperationStatus: assemblyToolGuide('placePart') }, text: assemblyToolGuide('placePart') },
    { name: 'assemblyMate', input: { assemblyMateActive: true, assemblyMateStatus: { text: t('assembly.mate.pickFirst'), failed: false } },
      text: t('assembly.mate.pickFirst') },
    { name: 'assemblyBoltedJoint', input: { assemblyBoltedJointStatus: boltedJointStatus(boltedDraft(0), null) }, text: firstBoltedGuide },
    { name: 'assemblyDrag', input: { assemblyDragNotice: 'dragging' }, text: t('assembly.drag.dragging') },
  ];

  it.each(guides)('$name の次の一手を初回履歴ヒントで隠さない', ({ input, text }) => {
    const line = describeStatus({ ...quiet(), ...input, timelineNoticeKey: 'timeline.hint' });
    expect(line.kind).toBe('guide');
    expect(line.text).toBe(text);
    expect(line.text).not.toBe(t('timeline.hint'));
    expect(line.activity).toBeNull();
  });

  it.each([
    ['complete', 'saved', 'assembly.drag.complete'],
    ['limited', 'guide', 'assembly.drag.limited'],
    ['cancelled', 'cancelled', 'assembly.drag.cancelled'],
  ] as const)('部品ドラッグの %s を残っている初回履歴ヒントで隠さない', (notice, kind, key) => {
    const base: StatusInput = { ...quiet(), timelineNoticeKey: 'timeline.hint', assemblyDragNotice: notice };
    const line = describeStatus(base);
    expect(line.kind).toBe(kind);
    expect(line.text).toBe(t(key));
    expect(line.progress).toBeNull();
    expect(line.activity).toBeNull();
    expect(describeStatus({ ...base, timelineNoticeKey: 'timeline.inserted' }).text).toBe(t('timeline.inserted'));
    expect(describeStatus({ ...base, errorMessage: '操作失敗' }).kind).toBe('failure');
    expect(describeStatus({ ...base, fileMessage: { key: 'file.openFailed', failed: true } }).text).toBe(t('file.openFailed'));
    expect(describeStatus({ ...base, fileMessage: { key: 'file.saved', failed: false } }).text).toBe(t('file.saved'));
    const progress = describeStatus({ ...base, progress: progressAt(1, 4) });
    expect(progress.kind).toBe('progress');
    expect(progress.progress).toEqual({ done: 2, total: 4, ratio: 0.5 });
  });

  it('未指定またはnullの任意入力と既定選択では受動ヒントを残す', () => {
    const base = { ...quiet(), timelineNoticeKey: 'timeline.hint' as const };
    const line = describeStatus({ ...base, constraintPickMessage: null, dragging: false,
      assemblyOperationStatus: null, assemblyMateActive: false, assemblyMateStatus: null,
      assemblyBoltedJointStatus: null, assemblyDragNotice: null });
    expect(line.text).toBe(t('timeline.hint'));
    expect(line.selectionKindLabel).toBe(describeStatus(quiet()).selectionKindLabel);
    expect(line).toEqual(describeStatus(base));
  });

  it('締結案内と履歴ヒントが同居しても重大な通知と進捗を保つ', () => {
    const base: StatusInput = { ...quiet(), timelineNoticeKey: 'timeline.hint',
      assemblyBoltedJointStatus: boltedJointStatus(boltedDraft(0), null) };
    expect(describeStatus({ ...base, fileMessage: { key: 'file.openFailed', failed: true } }).text).toBe(t('file.openFailed'));
    expect(describeStatus({ ...base, errorMessage: '操作失敗' }).kind).toBe('failure');
    expect(describeStatus({ ...base, cancelled: true }).text).toBe(t('statusBar.cancelled'));
    expect(describeStatus({ ...base, timelineNoticeKey: 'timeline.inserted' }).text).toBe(t('timeline.inserted'));
    expect(describeStatus({ ...base, fileMessage: { key: 'file.saved', failed: false } }).text).toBe(t('file.saved'));
    const progress = describeStatus({ ...base, progress: progressAt(1, 4) });
    expect(progress.text).toBe(firstBoltedGuide);
    expect(progress.progress).toEqual({ done: 2, total: 4, ratio: 0.5 });
    expect(progress.activity).not.toBeNull();
    const computing = describeStatus({ ...base, isComputing: true });
    expect(computing.text).toBe(firstBoltedGuide);
    expect(computing.activity).not.toBeNull();
    const memory = describeStatus({ ...base, kernelMemory: { usedBytes: 3.5 * 1024 ** 3, limitBytes: 4 * 1024 ** 3 } });
    expect(memory.kind).toBe('failure');
    expect(memory.text).toContain(t('statusBar.memoryNearLimit'));
  });
});


it.each(['jointRecordMissing', 'jointPartsChanged', 'jointPartsConstrained', 'jointGeometryChanged'] as const)(
  'shows the exact bolted edit refusal %s as a failure', (kind) => {
    const status = boltedJointStatus(boltedDraft(4), { kind: 'issue', issue: { kind } });
    expect(status).toEqual({ failed: true,
      text: t('assembly.status.boltedJointIssue').replace('{reason}', t(`assembly.boltedJoint.issue.${kind}`)) });
    const line = describeStatus({ ...quiet(), assemblyBoltedJointStatus: status });
    expect(line.kind).toBe('failure');
    expect(line.text).toBe(status?.text);
  });

/** 帯の 1 欄。basis は縮める前の幅、min は縮めても残る幅(図柄や中止のボタン)。 */
interface FlexSlot {
  readonly basis: number;
  readonly min: number;
  readonly shrink: number;
}

/**
 * CSS の flex の縮め方(Flexbox §9.7)。足りない幅は flex-shrink × 元の幅に比例して配り、最小の幅で
 * 止まった欄を外して配り直す。ブラウザーの計算を写した検査用の物差しで、製品は重み(flex-shrink)だけを持つ。
 */
function shrinkToFit(slots: readonly FlexSlot[], available: number): number[] {
  const sizes = slots.map((slot) => slot.basis);
  const frozen = slots.map((slot) => slot.shrink === 0);
  for (let round = 0; round < slots.length; round += 1) {
    const free = available - slots.reduce((sum, slot, index) => sum + (frozen[index] ? sizes[index] : slot.basis), 0);
    const scaled = slots.map((slot, index) => (frozen[index] ? 0 : slot.shrink * slot.basis));
    const total = scaled.reduce((sum, value) => sum + value, 0);
    let violated = false;
    slots.forEach((slot, index) => {
      if (frozen[index]) return;
      const target = free >= 0 || total === 0 ? slot.basis : slot.basis + free * (scaled[index] / total);
      sizes[index] = Math.max(target, slot.min);
      if (target < slot.min) {
        frozen[index] = true;
        violated = true;
      }
    });
    if (!violated) return sizes;
  }
  return sizes;
}

describe('帯の幅の割り当て(点検の指摘 1)', () => {
  /*
   * 1440 幅の帯の実測(説明書の画像 quad-four-views-screen): 左右の余白 12px×2、欄の間 12px、
   * コマンドの欄 168px、右の札(選ぶもの〜単位)518px、statusBar.ready の 1 文と印 558px。
   * 保存の印・復元の印・ファイル名・計算の進み具合は、縮めても図柄と中止のボタンが残る。
   */
  const FIXED = { shrink: 0 };
  /** 製品の表の最小の幅を px へ(em は帯の小さい字 11px で数える)。 */
  const minPx = (slot: Parameters<typeof statusBarSlotStyle>[0]): number => {
    const { minWidth } = statusBarSlotStyle(slot);
    return minWidth.endsWith('em') ? Number.parseFloat(minWidth) * 11 : Number.parseFloat(minWidth);
  };
  const slotOf = (slot: Parameters<typeof statusBarSlotStyle>[0], basis: number): FlexSlot =>
    ({ basis, min: minPx(slot), shrink: statusBarSlotStyle(slot).flexShrink });
  const scene = (save: FlexSlot | null, recovery: FlexSlot | null, message = 558, right = 518): Map<string, FlexSlot> =>
    new Map<string, FlexSlot>([
      ['file', slotOf('file', 70)],
      ['command', { basis: 168, min: 168, ...FIXED }],
      ...(save === null ? [] : [['save', save] as const]),
      ...(recovery === null ? [] : [['recovery', recovery] as const]),
      ['message', slotOf('message', message)],
      ['right', { basis: right, min: right, ...FIXED }],
    ]);
  const inner = (slots: Map<string, FlexSlot>, width: number): number => width - 24 - 12 * (slots.size - 1);
  const sizesAt = (slots: Map<string, FlexSlot>, width: number): Map<string, number> => {
    const names = [...slots.keys()];
    const sizes = shrinkToFit([...slots.values()], inner(slots, width));
    return new Map(names.map((name, index) => [name, sizes[index]]));
  };

  it('幅が足りない時は計算の進み具合・保存の印・ファイル名・復元の印の順に縮め、案内の 1 文は最後に縮める', () => {
    const order = ['progress', 'save', 'file', 'recovery', 'message'] as const;
    const weights = order.map((slot) => statusBarSlotStyle(slot).flexShrink);
    expect(weights.at(-1)).toBe(1);
    for (let index = 1; index < weights.length; index += 1) {
      expect(weights[index - 1], order[index - 1]).toBeGreaterThanOrEqual(weights[index] * 1000);
    }
  });

  it('縮めても残す最小の幅: 保存の印・復元の印・案内は図柄の幅、ファイル名は 4 文字、計算の進み具合は中身の幅', () => {
    // 最小の幅 0 の印は、帯が込むと幅 0 に潰れて見えなくなる(Linux の外部検査の失敗。C-02a の直し)。
    expect(Object.fromEntries((['progress', 'save', 'file', 'recovery', 'message'] as const)
      .map((slot) => [slot, statusBarSlotStyle(slot).minWidth]))).toEqual({
      progress: 'auto', save: '14px', file: '4em', recovery: '14px', message: '14px',
    });
  });

  it('1440 幅で保存していない変更と復元の待ちがあっても、案内の 1 文は全文の幅を受け取る(指摘 1 の画像の状態)', () => {
    // 復元の待ちは図柄だけ(14px)。「保存していない変更があります。」の文は帯に出さない。
    const slots = scene(null, slotOf('recovery', 14));
    expect(sizesAt(slots, 1440).get('message')).toBe(558);
  });

  it('保存中・復元の失敗が重なって幅が足りない時も、先の欄が最小まで縮むまで案内の 1 文は 1px も縮まない', () => {
    const slots = scene(slotOf('save', 150), slotOf('recovery', 120));
    for (let width = 1700; width >= 1000; width -= 5) {
      const sizes = sizesAt(slots, width);
      const lost = 558 - (sizes.get('message') ?? 0);
      const earlierAboveMin = ['save', 'file', 'recovery']
        .filter((name) => (sizes.get(name) ?? 0) > (slots.get(name)?.min ?? 0) + 0.5);
      if (earlierAboveMin.length > 0) expect(lost, `${String(width)}px: ${earlierAboveMin.join(',')}`).toBeLessThan(1);
    }
    // 1000 幅では先の欄が全て最小になってから、案内の 1 文が残りを譲る。
    const narrow = sizesAt(slots, 1000);
    expect([narrow.get('save'), narrow.get('file'), narrow.get('recovery')]).toEqual([14, 44, 14]);
    expect(narrow.get('message')).toBeLessThan(558);
  });

  it('かなが全角幅の字体(Linux)で帯が込んでも、保存の完了の印と案内の図柄は 14px を保ち、幅 0 にならない', () => {
    // 外部検査の Linux: 右の札 584px・案内 676px(52 字 × 13px)。保存の完了は図柄だけ(14px)。
    const slots = scene(slotOf('save', 14), null, 676 + 22, 584);
    for (let width = 1700; width >= 700; width -= 10) {
      const sizes = sizesAt(slots, width);
      expect(sizes.get('save'), `${String(width)}px の保存の印`).toBeGreaterThanOrEqual(14);
      expect(sizes.get('message'), `${String(width)}px の案内`).toBeGreaterThanOrEqual(14);
    }
  });
});

describe('ファイルを開けない・保存できない時の文(点検の指摘 11・2-3 (a))', () => {
  /** 何が起きたか・いまの文書の状態・次の手を、この順で含む事を決まった語で確かめる。 */
  const CASES: readonly (readonly [MessageKey, string, string, string])[] = [
    ['file.error.corrupted', '壊れているため開けず', 'いまの文書はそのままです', '選んでください'],
    ['file.error.tooOld', '古い形式のため、この版では開けず', 'いまの文書はそのままです', '保存し直してから開いてください'],
    ['file.error.tooNew', '新しい版の PointerCAD で保存された', 'いまの文書はそのままです', '更新してから開いてください'],
    ['file.error.wrongKind', '種類の違うファイルのため開けず', 'いまの文書はそのままです', '選び直してください'],
    ['file.error.tooLarge', '大きすぎるため開けず', 'いまの文書はそのままです', '選び直してください'],
    ['file.error.missingDocument', '中身が見つからないため開けず', 'いまの文書はそのままです', '選んでください'],
    ['file.error.invalidSize', '大きさが分からないため開けず', 'いまの文書はそのままです', '選び直してください'],
    ['file.openFailed', 'ファイルを開けず', 'いまの文書はそのままです', '選び直してください'],
    ['file.saveFailed', '保存できませんでした', '変更は残っている', 'もう一度保存してください'],
    ['autoSave.failed', '自動保存できませんでした', '変更はまだ保存されていない', 'ファイルへ保存してください'],
    ['restore.exportFailed', '書き出せませんでした', '控えは残っている', 'もう一度書き出してください'],
  ];

  it.each(CASES)('%s は、何が起きたか・文書の状態・次の手を 1〜2 文で示す', (key, happened, state, next) => {
    const line = describeStatus({ ...quiet(), fileMessage: { key, failed: true } });
    expect(line.kind).toBe('failure');
    const text = line.text;
    expect(text).toBe(t(key));
    const positions = [happened, state, next].map((phrase) => text.indexOf(phrase));
    expect(positions.every((position) => position >= 0), `${key}: ${text}`).toBe(true);
    expect([...positions].sort((a, b) => a - b), `${key}: 順番`).toEqual(positions);
    expect(text.endsWith('。'), text).toBe(true);
    expect(text.split('。').length - 1, `${key}: 文の数`).toBeLessThanOrEqual(2);
    expect(text).not.toMatch(/カーネル|OCCT|JSON|ZIP|Worker|ワーカー/u);
  });

  it('古い形式の文は、保存した時の版で保存し直す手を先に書き、STEP は「または」で添える(150 字以内)', () => {
    const text = t('file.error.tooOld');
    const order = ['保存した時の版の PointerCAD で開き', '保存し直してから開いてください', 'または', 'STEP']
      .map((phrase) => text.indexOf(phrase));
    expect(order.every((position) => position >= 0), text).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect([...text].length).toBeLessThanOrEqual(150);
  });

  it('開けない時の 6 文(点検の指摘 11)は全て次の手を持つ', () => {
    const keys = CASES.map(([key]) => key);
    for (const key of ['corrupted', 'tooOld', 'wrongKind', 'tooLarge', 'missingDocument', 'invalidSize'] as const) {
      expect(keys).toContain(`file.error.${key}`);
    }
  });
});
