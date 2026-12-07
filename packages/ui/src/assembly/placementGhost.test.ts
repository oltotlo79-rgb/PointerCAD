/**
 * 置く途中の仮の姿の形の箱(R-01): 置く物と同じ形の部品が今の表示に在る時だけ、その網(座標の原点を足す)の、部品の座標の外接箱。
 * 複写(R-05)は元の部品の表示の鍵の網から作る。表示に無い規格部品・族の行は、部品の元から見積もった箱(R-06)。
 */
import { partKeyOf, type SolidBody } from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { standardPlacedTarget } from './catalogSearch.js';
import { estimatedPartBox } from './placementEstimate.js';
import { placementEstimatedBox, placementGhostBox } from './placementGhost.js';
import { commitStandardPartChoice, DEFAULT_STANDARD_PART_PICKER } from './standardPartPicker.js';

const { choiceKey, dimensionSeries, threadSeries } = DEFAULT_STANDARD_PART_PICKER;
const bolt = { kind: 'standardPart' as const, category: 'hexBolt' as const, choiceKey, lengthSource: '30', dimensionSeries, threadSeries,
  accessory: undefined, recent: standardPlacedTarget('hexBolt', choiceKey, dimensionSeries, { material: 'SS400', shape: null }, '30') };

/** 置く時と同じ選び方で作るボルトの形の鍵。 */
function boltKey(): string {
  const selected = commitStandardPartChoice('hexBolt', choiceKey, '30', dimensionSeries, threadSeries);
  if (!selected.ok) throw new Error('ボルトを選べない');
  return partKeyOf(selected.value.source);
}

/** 網の点 (0〜10, −2〜2, 0〜30) と座標の原点 (5, 0, 1) を持つ形(部品の座標では (5〜15, −2〜2, 1〜31))。 */
function body(): SolidBody {
  return { featureId: 'body', mesh: { positions: new Float32Array([0, -2, 0, 10, 2, 30, 4, 0, 15]), normals: new Float32Array(),
    indices: new Uint32Array([0, 1, 2]), edgePositions: new Float32Array(), triangleCount: 1 },
  coordinateFrame: { space: 'local', origin: [5, 0, 1], maximumFloat32ErrorMm: 0 },
  volume: 1, isValid: true, faces: [], edges: [], vertices: [], threadMarks: [] };
}

describe('置く途中の仮の姿の形の箱(R-01)', () => {
  it('同じ形の部品が表示に在れば、その網の外接箱(部品の座標)。同じ網なら同じ箱の物を返す', () => {
    const shown = [body()];
    const box = placementGhostBox(bolt, new Map([[boltKey(), shown]]));
    expect(box).toEqual({ min: [5, -2, 1], max: [15, 2, 31] });
    expect(placementGhostBox(bolt, new Map([[boltKey(), shown]]))).toBe(box);
    expect(placementGhostBox({ ...bolt }, new Map([[boltKey(), shown]]))).toBe(box);
  });

  it('同じ形が表示に無い・表示が無い・部品のファイル・置く物が無い・選べない置く物の時は null', () => {
    expect(placementGhostBox(bolt, new Map())).toBeNull();
    expect(placementGhostBox(bolt, new Map([['別の形', [body()]]]))).toBeNull();
    expect(placementGhostBox(bolt, null)).toBeNull();
    expect(placementGhostBox({ kind: 'partFile' }, new Map([[boltKey(), [body()]]]))).toBeNull();
    expect(placementGhostBox(null, new Map([[boltKey(), [body()]]]))).toBeNull();
    expect(placementGhostBox({ ...bolt, choiceKey: '表に無い呼び' }, new Map([[boltKey(), [body()]]]))).toBeNull();
  });

  it('複写(R-05)は元の部品の表示の鍵の網の外接箱。鍵が無い・その鍵の網が表示に無い・表示の鍵を渡さない時は null', () => {
    const shown = [body()];
    const bodies = new Map([['箱の部品', shown]]);
    const partKeys = new Map([['component-2', '箱の部品'], ['component-3', '別の部品']]);
    const box = placementGhostBox({ kind: 'copy', componentId: 'component-2' }, bodies, partKeys);
    expect(box).toEqual({ min: [5, -2, 1], max: [15, 2, 31] });
    // 箱は網の並びごとに覚える(同じ網なら同じ箱の物)。
    expect(placementGhostBox({ kind: 'copy', componentId: 'component-2' }, bodies, partKeys)).toBe(box);
    expect(placementGhostBox({ kind: 'copy', componentId: 'component-9' }, bodies, partKeys)).toBeNull();
    expect(placementGhostBox({ kind: 'copy', componentId: 'component-3' }, bodies, partKeys)).toBeNull();
    expect(placementGhostBox({ kind: 'copy', componentId: 'component-2' }, bodies)).toBeNull();
    expect(placementGhostBox({ kind: 'copy', componentId: 'component-2' }, null, partKeys)).toBeNull();
    // 部品のファイルは表示の鍵を渡しても null(取り込む前の形は表示に無い)。
    expect(placementGhostBox({ kind: 'partFile' }, bodies, partKeys)).toBeNull();
  });
});

describe('初めて置く部品の見積もりの箱(R-06)', () => {
  it('規格部品は、置く時と同じ選び方の部品の元から見積もった箱。同じ置く物なら同じ箱の物を返す', () => {
    const selected = commitStandardPartChoice('hexBolt', choiceKey, '30', dimensionSeries, threadSeries);
    if (!selected.ok) throw new Error('ボルトを選べない');
    const box = placementEstimatedBox(bolt);
    expect(box).not.toBeNull();
    expect(box).toEqual(estimatedPartBox(selected.value.source));
    expect(placementEstimatedBox(bolt)).toBe(box);
  });

  it('部品のファイル・複写・置く物が無い・選べない置く物・読み込んでいない族の行は null(仮の姿は向きの印だけ)', () => {
    expect(placementEstimatedBox({ kind: 'partFile' })).toBeNull();
    expect(placementEstimatedBox({ kind: 'copy', componentId: 'component-2' })).toBeNull();
    expect(placementEstimatedBox(null)).toBeNull();
    expect(placementEstimatedBox({ ...bolt, choiceKey: '表に無い呼び' })).toBeNull();
    expect(placementEstimatedBox({ kind: 'catalogItem', familyId: '読み込んでいない族', itemKey: '行', values: undefined,
      accessory: undefined, recent: bolt.recent })).toBeNull();
  });
});
