import { exactExpressionValueFromNumber } from '@pointercad/expression';

/**
 * 伝動の力を梁の端へ移す時(beamSession.ts の 'transmission-force')に置き換わる、その端の前の荷重。
 * 移す操作は端の荷重を置き換える(何回押しても同じ)。黙って消さないよう、伝動の値と違う荷重が入っていた時だけ
 * 前の式の文字(X・Y・Z)を返し、画面が知らせる。空の欄と 0 の欄(梁の欄の初めの値。beamSession.ts の zeroFields)は
 * 荷重が無いとみなす。伝動の値と同じ文字(同じ力をもう一度移した時)は置き換えに数えない。
 */
export function replacedEndForce(
  previous: readonly [string, string, string], force: readonly [number, number, number],
): readonly [string, string, string] | null {
  const loaded = previous.some((text, index) => {
    const source = text.trim();
    return source !== '' && Number(source) !== 0 && source !== exactExpressionValueFromNumber(force[index] ?? 0).source;
  });
  return loaded ? previous : null;
}
