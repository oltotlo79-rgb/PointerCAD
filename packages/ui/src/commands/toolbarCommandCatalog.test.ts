import { describe, expect, it } from 'vitest';
import { findHelpTopic } from '@pointercad/help-content';
import { t } from '../i18n/t.js';
import { TOOLBAR_COMMAND_CATALOG, toolbarCommandId } from './toolbarCommandCatalog.js';
import { COMMAND_DEFINITIONS, commandDefinition } from './commandDefinitions.js';

describe('toolbar command catalog', () => {
  it('部品・組立・板金・図面の操作を登録し、保存の別入口を二重に割り当てない', () => {
    expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.sourceId === 'dimension3d')).toEqual([{
      id: 'toolbar.assemblyUtility.dimension3d', group: 'assemblyUtility', sourceId: 'dimension3d',
      labelKey: 'measure.dimension3d.section', tooltipKey: 'measure.dimension3d.toolHint',
      documentKinds: ['assembly'], helpTopic: 'mate',
    }]);
    // 規格品の入口(X-01・X-02)は部品・組立の両方の 1 項目。数の区切りから群ごと外して、ここで確かめる(既定のキーは持たない)。
    expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.group === 'catalog')).toEqual([{
      id: 'toolbar.catalog.standardParts', group: 'catalog', sourceId: 'standardParts',
      labelKey: 'toolbar.catalog.standardParts', tooltipKey: 'toolbar.catalog.standardPartsTooltip',
      documentKinds: ['part', 'assembly'], helpTopic: 'standard-parts',
    }]);
    expect(commandDefinition('toolbar.catalog.standardParts')?.shortcuts).toEqual([]);
    const expandedGroups = TOOLBAR_COMMAND_CATALOG.filter(entry => !['sheetMetal', 'script', 'drawing', 'view', 'plane', 'reference', 'snap', 'assemblyUtility', 'analysis', 'catalog'].includes(entry.group));
    // ベルト・チェーン(第 43 回の束)も「組む」の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'driveBelt')).toEqual([{
      id: 'toolbar.assembly.driveBelt', group: 'assembly', sourceId: 'driveBelt',
      labelKey: 'assembly.tool.driveBelt', tooltipKey: 'assembly.drive.tooltip',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    // The ninth assembly item is circular weld; keep all pre-existing count partitions below.
    expect(expandedGroups.filter(entry => entry.sourceId === 'circularFilletWeld')).toEqual([{
      id: 'toolbar.assembly.circularFilletWeld', group: 'assembly', sourceId: 'circularFilletWeld',
      labelKey: 'assembly.circularFilletWeld.title', tooltipKey: 'assembly.circularFilletWeld.pickPlane',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    // フレームの溝に締結(J-02 P6b)は「組む」の 1 項目。下の今までの数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'frameSlotFastening')).toEqual([{
      id: 'toolbar.assembly.frameSlotFastening', group: 'assembly', sourceId: 'frameSlotFastening',
      labelKey: 'assembly.frameSlot.tool', tooltipKey: 'assembly.frameSlot.toolTooltip',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    // 結合の入れ替えと伸縮(E-13)も「組む」の項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'jointSwap' || entry.sourceId === 'memberStretch')
      .map(entry => [entry.id, entry.labelKey, entry.helpTopic])).toEqual([
      ['toolbar.assembly.jointSwap', 'assembly.tool.jointSwap', 'assembly-place'],
      ['toolbar.assembly.memberStretch', 'assembly.tool.memberStretch', 'assembly-place'],
    ]);
    // 寸法で動かす(配置の補助 P-A)も「組む」の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'dimensionMove')).toEqual([{
      id: 'toolbar.assembly.dimensionMove', group: 'assembly', sourceId: 'dimensionMove',
      labelKey: 'assembly.tool.dimensionMove', tooltipKey: 'assembly.dimensionMove.tooltip',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    // ベルト・チェーン(Q-04)も「組む」の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'driveBelt')).toEqual([{
      id: 'toolbar.assembly.driveBelt', group: 'assembly', sourceId: 'driveBelt',
      labelKey: 'assembly.tool.driveBelt', tooltipKey: 'assembly.drive.tooltip',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    expect(expandedGroups.filter(entry => entry.sourceId === 'placeWorker')).toEqual([{
      id: 'toolbar.assembly.placeWorker', group: 'assembly', sourceId: 'placeWorker',
      labelKey: 'assembly.worker.title', tooltipKey: 'assembly.worker.toolGuide',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    expect(expandedGroups.filter(entry => entry.sourceId === 'createPart')).toEqual([{
      id: 'toolbar.assembly.createPart', group: 'assembly', sourceId: 'createPart',
      labelKey: 'assembly.tool.createPart', tooltipKey: 'assembly.tool.createPartTooltip',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    // 押し引き(M-05 4-1a)は「加工」の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'pushPull')).toEqual([{
      id: 'toolbar.solidMachining.pushPull', group: 'solidMachining', sourceId: 'pushPull',
      labelKey: 'toolbar.machining.pushPull', tooltipKey: 'toolbar.machining.pushPullTooltip',
      documentKinds: ['part'], helpTopic: 'shape-edit',
    }]);
    // 曲線パターン(T-07)も「加工」の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'curvePattern')).toEqual([{
      id: 'toolbar.solidMachining.curvePattern', group: 'solidMachining', sourceId: 'curvePattern',
      labelKey: 'toolbar.machining.curvePattern', tooltipKey: 'toolbar.machining.curvePatternTooltip',
      documentKinds: ['part'], helpTopic: 'pattern',
    }]);
    // 接合チェック(E-09)も「組む」の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'jointCheck')).toEqual([{
      id: 'toolbar.assembly.jointCheck', group: 'assembly', sourceId: 'jointCheck',
      labelKey: 'assembly.tool.jointCheck', tooltipKey: 'assembly.jointCheck.tooltip',
      documentKinds: ['assembly'], helpTopic: 'assembly-place',
    }]);
    // 作例を開く(J-06b)は「ファイル」の一覧の 1 項目。同じく数の区切りから外して、ここで確かめる。
    expect(expandedGroups.filter(entry => entry.sourceId === 'openExample')).toEqual([{
      id: 'toolbar.fileMenu.openExample', group: 'fileMenu', sourceId: 'openExample',
      labelKey: 'examples.menu', tooltipKey: 'examples.menuTooltip',
      documentKinds: ['part'], helpTopic: 'tutorial',
    }]);
    const surfaceTools = ['thicken', 'offsetBody', 'blend'];
    expect(expandedGroups.filter(entry => surfaceTools.includes(entry.sourceId))).toEqual(surfaceTools.map(sourceId => ({
      id: toolbarCommandId('solidMachining', sourceId), sourceId, group: 'solidMachining',
      labelKey: `toolbar.machining.${sourceId}`, tooltipKey: `toolbar.machining.${sourceId}Tooltip`,
      documentKinds: ['part'], helpTopic: 'function-surface',
    })));
    const originalGroups = expandedGroups.filter(entry => !surfaceTools.includes(entry.sourceId)
      && entry.id !== 'toolbar.assembly.circularFilletWeld'
      && entry.id !== 'toolbar.assembly.frameSlotFastening' && entry.id !== 'toolbar.assembly.jointCheck'
      && entry.id !== 'toolbar.assembly.jointSwap' && entry.id !== 'toolbar.assembly.memberStretch'
      && entry.id !== 'toolbar.assembly.createPart' && entry.id !== 'toolbar.assembly.placeWorker'
      && entry.id !== 'toolbar.solidMachining.pushPull' && entry.id !== 'toolbar.solidMachining.curvePattern'
      && entry.id !== 'toolbar.assembly.dimensionMove' && entry.id !== 'toolbar.assembly.driveBelt'
      && entry.id !== 'toolbar.fileMenu.openExample');
    // GR-30 が「見た目」へ「図形の測定値」を1行足したので 109 → 110(Q1=A4)。
    // R16 adds exactly one shared save-point command; drawing aliases it.
    // 追加要件6 が「組む」へ「ボルトで締結」「締結を外す」の2項目を足したので 111 → 113。
    // 溶接(weld-beads-r1)が「組む」へ「すみ肉溶接」の1項目を足したので 113 → 114。
    // 面の移動は加工へ1項目だけ追加し、既存114項目を保つ。
    // EX-13 adds midpoint, point-on-curve and the two signed axis distances: 115 -> 119.
    const addedConstraints = ['midpoint', 'pointOnCurve', 'horizontalDistance', 'verticalDistance'];
    // 第 44 回の束 A が「拘束」へ同一直線・円弧の接続・点の水平・点の垂直・曲率の接続・円弧の長さの 6 項目、
    // 「合わせる」へ直角・対称・幅の 3 項目を足したので 121 → 130。
    const bundleAConstraints = ['collinear', 'arcTangent', 'horizontalPoints', 'verticalPoints', 'arcLength', 'curvatureJoin'];
    const bundleAMates = ['perpendicular', 'symmetric', 'width'];
    expect(originalGroups.filter(entry => (entry.group === 'constraint' && bundleAConstraints.includes(entry.sourceId))
      || (entry.group === 'mate' && bundleAMates.includes(entry.sourceId))).map(entry => entry.id)).toEqual([
      ...bundleAConstraints.map(sourceId => toolbarCommandId('constraint', sourceId)),
      ...bundleAMates.map(sourceId => toolbarCommandId('mate', sourceId)),
    ]);
    expect(originalGroups.filter(entry => entry.group === 'constraint' && bundleAConstraints.includes(entry.sourceId)))
      .toMatchObject(bundleAConstraints.map(sourceId => ({
        id: toolbarCommandId('constraint', sourceId), group: 'constraint', sourceId,
        labelKey: `constraint.kind.${sourceId}`, tooltipKey: `toolbar.constraint.${sourceId}Tooltip`, helpTopic: 'constraints',
      })));
    expect(originalGroups).toHaveLength(130);
    const directEdits = ['holeTranslate', 'faceRotate'];
    expect(originalGroups.filter(entry => directEdits.includes(entry.sourceId))).toMatchObject(directEdits.map(sourceId =>
      ({ id: toolbarCommandId('solidMachining', sourceId), sourceId, group: 'solidMachining',
        labelKey: `toolbar.machining.${sourceId}`, helpTopic: 'shape-edit' })));
    expect(originalGroups.filter(entry => !directEdits.includes(entry.sourceId))).toHaveLength(128);
    expect(originalGroups.filter(entry => entry.group === 'constraint' && addedConstraints.includes(entry.sourceId)))
      .toMatchObject(addedConstraints.map(sourceId => ({
        id: toolbarCommandId('constraint', sourceId), group: 'constraint', sourceId,
        labelKey: `constraint.kind.${sourceId}`, tooltipKey: `toolbar.constraint.${sourceId}Tooltip`, helpTopic: 'constraints',
      })));
    const previousGroups = originalGroups.filter(entry => !directEdits.includes(entry.sourceId)
      && (entry.group !== 'constraint' || !addedConstraints.includes(entry.sourceId)));
    expect(previousGroups).toHaveLength(124);
    expect(previousGroups.filter(entry => entry.sourceId !== 'faceOffset')).toHaveLength(123);
    expect(originalGroups.filter(entry => entry.sourceId === 'faceOffset')).toEqual([
      expect.objectContaining({ id: toolbarCommandId('solidMachining', 'faceOffset'),
        group: 'solidMachining', labelKey: 'toolbar.machining.faceOffset' }),
    ]);
    expect(new Set(TOOLBAR_COMMAND_CATALOG.map((entry) => entry.id)).size).toBe(TOOLBAR_COMMAND_CATALOG.length);
    // M-08 が板金へ「板金へ変換」の 1 項目を足したので 5 → 6。
    expect(TOOLBAR_COMMAND_CATALOG.filter(item => item.group === 'sheetMetal')).toHaveLength(6);
    expect(TOOLBAR_COMMAND_CATALOG.filter(item => item.group === 'drawing').length).toBeGreaterThan(35);
    expect(TOOLBAR_COMMAND_CATALOG.find((entry) => entry.id === 'file.save')?.labelKey).toBe('toolbar.file.save');
    expect(TOOLBAR_COMMAND_CATALOG.find((entry) => entry.id === 'file.saveAs')?.sourceId).toBe('saveAs');
  });

  it('keeps generated IDs stable while reusing descriptor source IDs', () => {
    expect(toolbarCommandId('shape', 'rectangle')).toBe('toolbar.shape.rectangle');
    expect(toolbarCommandId('solidCombine', 'subtract')).toBe('toolbar.solidCombine.subtract');
  });

  it('固定するは組み立ての固定操作の説明を開く', () => {
    expect(commandDefinition(toolbarCommandId('assembly', 'toggleFixed'))?.helpTopic).toBe('assembly');
    expect(findHelpTopic('assembly')).toBeDefined();
  });

  it.each([
    ['annotation', 'surface-finish'], ['note', 'drawing-note'], ['refreshSource', 'drawing'],
    ['centerMark', 'drawing-views'], ['hidden', 'drawing-views'], ['centers', 'drawing-views'],
    ['return', 'drawing-export'], ['datum', 'gdt'], ['weld', 'welding'],
  ])('図面の%sは同じメニュー内の別操作ではなく、その操作の説明を開く', (action, topic) => {
    expect(commandDefinition(toolbarCommandId('drawing', action))?.helpTopic).toBe(topic);
    expect(findHelpTopic(topic)).toBeDefined();
  });

  it('全項目に実際の実行登録と存在する説明を持ち、一覧から黙って落とさない', () => {
    for (const entry of TOOLBAR_COMMAND_CATALOG) {
      expect(commandDefinition(entry.id)?.labelKey, entry.id).toBe(entry.labelKey);
      expect(findHelpTopic(entry.helpTopic), entry.id).toBeDefined();
    }
    for (const definition of COMMAND_DEFINITIONS) expect(findHelpTopic(definition.helpTopic), definition.id).toBeDefined();
    expect(toolbarCommandId('drawing', 'saveAs')).toBe('file.saveAs');
    expect(toolbarCommandId('drawing', 'open')).toBe('file.open');
  });
});

it('保存点は部品・組立・図面で同じcommand IDと説明を使い、二重登録しない', () => {
  const id = toolbarCommandId('fileMenu', 'savePoints');
  expect(toolbarCommandId('drawing', 'savePoints')).toBe(id);
  expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.id === id)).toHaveLength(1);
  expect(commandDefinition(id)?.documentKinds).toEqual(['part', 'assembly', 'drawing']);
  expect(commandDefinition(id)?.helpTopic).toBe('save-and-open');
});

it('registers nine analysis entries separately while preserving the original command partitions', () => {
  const entries = TOOLBAR_COMMAND_CATALOG.filter(entry => entry.group === 'analysis');
  expect(entries.map(entry => [entry.sourceId, entry.documentKinds])).toEqual([
    ['beam', ['assembly']], ['plasticBar', ['part', 'assembly']], ['fatigue', ['part', 'assembly']],
    ['fatigueStrain', ['part', 'assembly']], ['fatigueLocalCycle', ['part', 'assembly']],
    ['solidAnalysis', ['part']], ['solidPlastic', ['part']], ['solidFinite', ['part']], ['shellAnalysis', ['part']],
  ]);
  for (const entry of entries) {
    expect(entry.id).toBe(`toolbar.analysis.${entry.sourceId}`);
    expect(commandDefinition(entry.id)).toMatchObject({ labelKey: entry.labelKey, documentKinds: entry.documentKinds, helpTopic: 'strength' });
    expect(findHelpTopic(entry.helpTopic)?.path).toBe('docs/ja/strength.md');
  }
  expect(commandDefinition('toolbar.look.strength')?.helpTopic).toBe('strength');
});

it('組立の吸着の命令は入切・端点・中点(部材の分割点)・方眼だけを公開する', () => {
  expect(commandDefinition('toolbar.view.snap')?.documentKinds).toEqual(['part', 'assembly']);
  expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.group === 'snap' && entry.documentKinds.includes('assembly'))
    .map(entry => entry.sourceId)).toEqual(['endpoint', 'midpoint', 'grid']);
});

it('視点の命令に標準の 6 方向を実名で持ち、部品・組立で使えて視点の章を開く(既定のキーは持たない)', () => {
  // 視点の群は上の数の分割から外してあるので、群の並びと 6 方向をここで実名で確かめる。
  expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.group === 'view').map(entry => entry.sourceId)).toEqual([
    'shaded', 'shadedWithEdges', 'wireframe', 'section', 'grid', 'chaining', 'snap', 'home',
    'front', 'back', 'right', 'left', 'top', 'bottom', 'fitAll', 'fitSelection', 'previousView', 'matchWorkPlane',
  ]);
  // 全体を表示・選択に合わせる・直前の視点へ戻る(B-08c)も、部品・組立で使え、視点の章を開き、既定のキーは持たない。
  for (const [sourceId, labelKey, label] of [
    ['fitAll', 'toolbar.viewFit.all', '全体を表示'], ['fitSelection', 'toolbar.viewFit.selection', '選択に合わせる'],
    ['previousView', 'toolbar.viewHistory.previous', '直前の視点へ戻る'],
  ] as const) {
    const id = `toolbar.view.${sourceId}` as const;
    expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.id === id)).toEqual([{
      id, group: 'view', sourceId, labelKey, tooltipKey: `${labelKey}Tooltip`, documentKinds: ['part', 'assembly'], helpTopic: 'viewport',
    }]);
    expect(t(labelKey)).toBe(label);
    expect(t(`${labelKey}Tooltip`).startsWith(`${label}: `)).toBe(true);
    expect(commandDefinition(id)?.shortcuts).toEqual([]);
  }
  const expected = [
    ['front', '正面から見る'], ['back', '背面から見る'], ['right', '右から見る'],
    ['left', '左から見る'], ['top', '上から見る'], ['bottom', '下から見る'],
  ] as const;
  for (const [sourceId, label] of expected) {
    const id = `toolbar.view.${sourceId}` as const;
    expect(TOOLBAR_COMMAND_CATALOG.filter(entry => entry.id === id)).toEqual([{
      id, group: 'view', sourceId, labelKey: `toolbar.viewOrientation.${sourceId}`,
      tooltipKey: `toolbar.viewOrientation.${sourceId}Tooltip`, documentKinds: ['part', 'assembly'], helpTopic: 'viewport',
    }]);
    expect(t(`toolbar.viewOrientation.${sourceId}`)).toBe(label);
    expect(t(`toolbar.viewOrientation.${sourceId}Tooltip`).startsWith(`${label}: `)).toBe(true);
    expect(commandDefinition(id)?.shortcuts).toEqual([]);
  }
  expect(findHelpTopic('viewport')?.path).toBe('docs/ja/viewport.md');
});
