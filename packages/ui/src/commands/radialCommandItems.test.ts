import { findHelpTopic } from '@pointercad/help-content';
import { describe, expect, it } from 'vitest';
import { commandDefinition, placementTurnOf, type CommandId, type CommandDocumentKind } from './commandDefinitions.js';
import { placementRadialCommandIds, radialCommandIds, radialCommandDescription, radialCommandLabel } from './radialCommandItems.js';
import { t } from '../i18n/t.js';
import type { RadialMenuSlot } from './radialMenuGeometry.js';

function radialCommandAt(kind: CommandDocumentKind, slot: RadialMenuSlot, connectPoints = false,
  faceFromPoints = false, pointAtReference = false): CommandId | null {
  const id = radialCommandIds(kind, connectPoints, faceFromPoints, pointAtReference)[slot], definition = commandDefinition(id);
  return definition?.documentKinds.includes(kind) === true ? id : null;
}

describe('放射メニューは画面の8道具を既存の操作入口へつなぐ', () => {
  it('点の選択時だけ線分を共通の2点接続へ切り替え、ほかの7項目を保つ', () => {
    const ordinary = radialCommandIds('part'), selected = radialCommandIds('part', true);
    expect(selected[1]).toBe('sketch.connectPoints');
    expect(selected.filter((_, index) => index !== 1)).toEqual(ordinary.filter((_, index) => index !== 1));
    expect(radialCommandAt('part', 1, true)).toBe('sketch.connectPoints');
    expect(commandDefinition(selected[1])?.enabledBy).toBe('connectPoints');
    expect(t(commandDefinition(selected[1])?.labelKey ?? 'radial.unavailable')).toBe('2点をつなげる');
    expect(radialCommandDescription(selected[1])).toBe(t('sketch.connect.hint'));
    expect(radialCommandIds('drawing', true)).toBe(radialCommandIds('drawing'));
  });
  it('3点以上の選択では同じ位置を点で面を張る操作へ切り替え、ほかの7項目を保つ', () => {
    const ordinary = radialCommandIds('part'), face = radialCommandIds('part', true, true);
    expect(face[1]).toBe('sketch.faceFromPoints');
    expect(face.filter((_, index) => index !== 1)).toEqual(ordinary.filter((_, index) => index !== 1));
    expect(radialCommandIds('part', false, true)).toEqual(face);
    expect(new Set(face).size).toBe(8);
    expect(radialCommandAt('part', 1, true, true)).toBe('sketch.faceFromPoints');
    expect(commandDefinition(face[1])).toMatchObject({ enabledBy: 'faceFromPoints', documentKinds: ['part'],
      helpTopic: 'sketch-tools', shortcuts: [] });
    expect(findHelpTopic(commandDefinition(face[1])?.helpTopic ?? '')).toBeDefined();
    expect(t(commandDefinition(face[1])?.labelKey ?? 'radial.unavailable')).toBe('点で面を張る');
    expect(radialCommandDescription(face[1])).toBe(t('sketch.facePoints.hint'));
    expect(radialCommandIds('assembly', true, true)).toBe(radialCommandIds('assembly'));
    expect(radialCommandIds('drawing', true, true)).toBe(radialCommandIds('drawing'));
  });
  it('基準点を1つ選んだときだけ同じ位置を基準点に点を置く操作へ切り替え、ほかの7項目を保つ', () => {
    const ordinary = radialCommandIds('part'), reference = radialCommandIds('part', true, false, true);
    expect(reference[1]).toBe('sketch.pointAtReference');
    expect(reference.filter((_, index) => index !== 1)).toEqual(ordinary.filter((_, index) => index !== 1));
    expect(new Set(reference).size).toBe(8);
    expect(radialCommandAt('part', 1, true, false, true)).toBe('sketch.pointAtReference');
    expect(commandDefinition(reference[1])).toMatchObject({ enabledBy: 'pointAtReference', documentKinds: ['part'],
      helpTopic: 'sketch-tools', shortcuts: [] });
    expect(findHelpTopic(commandDefinition(reference[1])?.helpTopic ?? '')).toBeDefined();
    expect(t(commandDefinition(reference[1])?.labelKey ?? 'radial.unavailable')).toBe('基準点に点を置く');
    expect(radialCommandDescription(reference[1])).toBe(t('radial.pointAtReferenceHint'));
    expect(radialCommandDescription(reference[1])).not.toBe(t('radial.unavailable'));
    expect(radialCommandIds('part', true)[1]).toBe('sketch.connectPoints');
    expect(radialCommandIds('assembly', false, false, true)).toBe(radialCommandIds('assembly'));
    expect(radialCommandIds('drawing', false, false, true)).toBe(radialCommandIds('drawing'));
  });
  it.each(['part', 'assembly', 'drawing'] as const)('%sの全方向に固有で実行範囲が一致する操作と説明を持つ', kind => {
    const ids = radialCommandIds(kind);
    expect(ids).toHaveLength(8); expect(new Set(ids).size).toBe(8);
    for (const slot of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
      const definition = commandDefinition(ids[slot]);
      expect(radialCommandAt(kind, slot)).toBe(ids[slot]);
      expect(definition?.documentKinds).toContain(kind);
      expect(findHelpTopic(definition?.helpTopic ?? '')).toBeDefined();
      expect(radialCommandDescription(ids[slot])).not.toBe(t('radial.unavailable'));
      expect(radialCommandDescription(ids[slot]).trim()).not.toBe('');
    }
  });
  it('置く途中の 8 つ(R-03)は組立の命令で、向かい合う項目が逆の回しになり、短い名前と説明を持つ。ほかの命令の名前は命令の名前のまま', () => {
    const ids = placementRadialCommandIds();
    expect(ids).toEqual(['placement.turnXPlus', 'placement.turnYPlus', 'placement.turnZPlus', 'placement.angleInput',
      'placement.turnXMinus', 'placement.turnYMinus', 'placement.turnZMinus', 'placement.resetTurns']);
    for (const [forward, back] of [[0, 4], [1, 5], [2, 6]] as const) {
      const turn = placementTurnOf(ids[forward]);
      if (turn === null) throw new Error('a placement turn is expected');
      expect(placementTurnOf(ids[back])).toEqual({ axis: turn.axis, angleDeg: -turn.angleDeg });
    }
    const labels = ['X +90°', 'Y +90°', 'Z +90°', '角度を数で', 'X -90°', 'Y -90°', 'Z -90°', '向きを戻す'];
    for (const slot of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
      const definition = commandDefinition(ids[slot]);
      expect(definition?.documentKinds).toEqual(['assembly']);
      expect(findHelpTopic(definition?.helpTopic ?? '')).toBeDefined();
      expect(radialCommandLabel(ids[slot], definition?.labelKey ?? 'radial.unavailable')).toBe(labels[slot]);
      expect(radialCommandDescription(ids[slot])).not.toBe(t('radial.unavailable'));
    }
    expect(radialCommandDescription('placement.turnZMinus')).toBe(t('radial.placementTurnHint'));
    expect(radialCommandDescription('placement.angleInput')).toBe(t('radial.placementAngleHint'));
    expect(radialCommandDescription('placement.resetTurns')).toBe(t('radial.placementResetHint'));
    expect(radialCommandLabel('history.undo', 'toolbar.history.undo')).toBe(t('toolbar.history.undo'));
  });
  it('組立で部品を 1 つ選んでいる時だけ、右上(規格部品を置く)を「選んだ部品を回す」に替え、ほかの 7 項目を保つ(R-04)', () => {
    const ordinary = radialCommandIds('assembly'), selected = radialCommandIds('assembly', false, false, false, {}, true);
    expect(ordinary[1]).toBe('toolbar.assembly.placeStandardPart');
    expect(selected[1]).toBe('assembly.rotateComponent');
    expect(selected.filter((_, index) => index !== 1)).toEqual(ordinary.filter((_, index) => index !== 1));
    expect(new Set(selected).size).toBe(8);
    const definition = commandDefinition(selected[1]);
    expect(definition).toMatchObject({ enabledBy: 'componentRotation', documentKinds: ['assembly'], helpTopic: 'assembly-place',
      shortcuts: [] });
    expect(findHelpTopic(definition?.helpTopic ?? '')).toBeDefined();
    expect(radialCommandLabel(selected[1], definition?.labelKey ?? 'radial.unavailable')).toBe('選んだ部品を回す');
    expect(radialCommandDescription(selected[1])).toBe(t('radial.rotateComponentHint'));
    expect(radialCommandIds('part', false, false, false, {}, true)).toBe(radialCommandIds('part'));
    expect(radialCommandIds('drawing', false, false, false, {}, true)).toBe(radialCommandIds('drawing'));
  });
});
