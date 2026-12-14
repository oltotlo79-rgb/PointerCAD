import { describe, expect, it } from 'vitest';
import { FIRST_ANGLE_DRAWING_SCHEMA, THIRD_ANGLE_DIRECTIONS, type DrawingDocument, type DrawingView, type Point2 } from '@pointercad/drawing';
import { createDrawingDocument, DRAWING_SCHEMA_VERSION, type ResolvedDrawing } from '@pointercad/model';
import { applyDrawingProjectionMethod, suggestedFirstAngleViewPosition } from './drawingProjectionMethod.js';

function view(kind: 'front' | 'top' | 'right', position: Point2): DrawingView {
  const { normal, xDir } = THIRD_ANGLE_DIRECTIONS[kind];
  return { id: kind, name: kind, kind, position, scale: null, direction: normal, xDir, showHidden: true, showCenterLines: true, layerId: 'layer-1' };
}

/** 用紙上の位置と縮尺だけを持つ投影結果。線の無い図は用紙へのはみ出しの判定に入らない(drawingProjectionMethod.ts:92)。 */
function projectionOf(document: DrawingDocument): Extract<ResolvedDrawing, { readonly ok: true }> {
  return { ok: true, cancelled: false, failures: [], views: document.views.map((item) => ({ viewId: item.id, name: item.name,
    position: item.position, scale: item.scale ?? document.sheet.scale, visible: [], hidden: [], cuttingCurves: [] })) };
}

const third: DrawingDocument = { ...createDrawingDocument('図面', { sourceRef: 'source-1', sourceKind: 'part', path: '',
  fileName: 'part.pcad', contentHash: '', importedAt: '' }), views: [view('front', [200, 180]), view('top', [200, 250]), view('right', [300, 180])] };
const switchTo = (document: DrawingDocument, projectionMethod: 'first' | 'third'): DrawingDocument | null =>
  applyDrawingProjectionMethod(document, { ...document.sheet, projectionMethod }, new Map(), DRAWING_SCHEMA_VERSION, projectionOf(document));

describe('第一角法へ切り替えると投影の図の置き場所が入れ替わる(S-02)', () => {
  it('平面図を正面図の下へ、右側面図を正面図の左へ、正面図からの距離を保って移す', () => {
    const first = switchTo(third, 'first');
    expect(first?.sheet.projectionMethod).toBe('first');
    expect(first?.views.map(({ id, position }) => [id, position])).toEqual([['front', [200, 180]], ['top', [200, 110]], ['right', [100, 180]]]);
    expect(first?.schemaVersion).toBe(FIRST_ANGLE_DRAWING_SCHEMA);
  });
  it('第三角法へ戻すと元の置き場所と保存の版へ戻る', () => {
    const first = switchTo(third, 'first');
    expect(first).not.toBeNull();
    expect(first === null ? null : switchTo(first, 'third')).toEqual(third);
  });
});

describe('第一角法の図面へ図を足す時に勧める初めの座標(S-02)', () => {
  const first: DrawingDocument = { ...third, sheet: { ...third.sheet, projectionMethod: 'first' } };
  it('平面図は正面図と表題欄の上端の中間、右側面図は正面図と内枠の左端の中間を勧める', () => {
    // A3横の内枠は左20・下10、表題欄の高さは56(paper/frame.ts・paper/titleBlock.ts)。
    expect(suggestedFirstAngleViewPosition(first, 'namedView-top')).toEqual([200, 123]);
    expect(suggestedFirstAngleViewPosition(first, 'namedView-right')).toEqual([110, 180]);
    expect(suggestedFirstAngleViewPosition(first, 'namedView-front')).toBeUndefined();
  });
  it('第三角法・正面図が1つに決まらない・展開図の図面では勧めない', () => {
    const twoFronts: DrawingDocument = { ...first, views: [...first.views, { ...view('front', [100, 100]), id: 'front-2' }] };
    const flat: DrawingDocument = { ...first, source: { ...first.source,
      flatSheet: { partId: 'part-1', sourceFeatureId: 'feature-1', fixedPanelId: 'panel-1', seamConnectionIds: [] } } };
    for (const document of [third, twoFronts, flat]) expect(suggestedFirstAngleViewPosition(document, 'namedView-top')).toBeUndefined();
  });
});
