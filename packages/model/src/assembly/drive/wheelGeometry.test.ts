import { describe, expect, it } from 'vitest';

import { wheelReferenceRadius } from './wheelGeometry.js';

/** 期待値は z·p/(2π)・p/(2 sin(π/z)) を倍精度で計算した全桁。12 桁(差 5e-13 未満)で比べる。 */
const RADIUS_DIGITS = 12;

describe('輪の基準半径', () => {
  it('歯付きのプーリーはピッチ円の周が歯数 × ピッチ', () => {
    expect(wheelReferenceRadius({ type: 'toothedPulley', toothCount: 20, pitch: 5.08 })).toBeCloseTo(16.170142218136565, RADIUS_DIGITS);
    expect(wheelReferenceRadius({ type: 'toothedPulley', toothCount: 40, pitch: 5.08 })).toBeCloseTo(32.34028443627313, RADIUS_DIGITS);
  });

  it('スプロケットはピッチ円の上の隣の歯の弦がピッチ', () => {
    const radius = wheelReferenceRadius({ type: 'sprocket', toothCount: 15, pitch: 12.7 });
    expect(radius).toBeCloseTo(30.54181308912523, RADIUS_DIGITS);
    expect(2 * (radius ?? 0) * Math.sin(Math.PI / 15)).toBeCloseTo(12.7, RADIUS_DIGITS);
    expect(wheelReferenceRadius({ type: 'sprocket', toothCount: 30, pitch: 12.7 })).toBeCloseTo(60.74900368276073, RADIUS_DIGITS);
  });

  it('基準の径は半分にし、線のずれを足す', () => {
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: 100 })).toBe(50);
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: 97, lineOffset: 1.5 })).toBe(50);
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: 100, lineOffset: -1.5 })).toBe(48.5);
  });

  it('歯数・ピッチ・径が正しくない時と、半径が 0 以下になる時は null', () => {
    expect(wheelReferenceRadius({ type: 'toothedPulley', toothCount: 2, pitch: 5.08 })).toBeNull();
    expect(wheelReferenceRadius({ type: 'toothedPulley', toothCount: 20.5, pitch: 5.08 })).toBeNull();
    expect(wheelReferenceRadius({ type: 'toothedPulley', toothCount: 20, pitch: 0 })).toBeNull();
    expect(wheelReferenceRadius({ type: 'sprocket', toothCount: 15, pitch: Number.NaN })).toBeNull();
    expect(wheelReferenceRadius({ type: 'sprocket', toothCount: Number.POSITIVE_INFINITY, pitch: 12.7 })).toBeNull();
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: -1 })).toBeNull();
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: Number.POSITIVE_INFINITY })).toBeNull();
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: 100, lineOffset: Number.NaN })).toBeNull();
    expect(wheelReferenceRadius({ type: 'referenceDiameter', diameter: 100, lineOffset: -50 })).toBeNull();
  });
});
