/**
 * 置いた規格部品の形の表し方を替える操作(X-15c)の知らせの文。ComponentRepresentationControls.tsx が、
 * startRepresentationChange の結果から作って出す。
 */
import type { RepresentationReferenceKind } from '@pointercad/model';

import { t, type MessageKey } from '../i18n/t.js';
import type { startRepresentationChange } from './replaceActions.js';

/** 部品を指す記録の種類の、画面の語(それぞれの道具の題)。 */
const KIND_KEYS = {
  boltedJoint: 'assembly.boltedJoint.title', contextReference: 'assembly.context.title', weld: 'assembly.filletWeld.title',
} as const satisfies Record<RepresentationReferenceKind, MessageKey>;

/**
 * 替えなかった部品が在る時の知らせ(無ければ null)。全部を断った時は断りの文、一部を残した時は残した数の文。どちらも、何が指して
 * いるかを画面の語で並べる。形を作れなかった時はその文。残した数の文は、替えた後(`applied`)は「替えていません」の文、確かめの
 * 窓を開いた時(`confirm`。まだ何も替えていない)は「替えません」の文にする。
 */
export function representationNoticeText(
  { result, held, kinds }: Awaited<ReturnType<typeof startRepresentationChange>>,
): string | null {
  const names = kinds.map((kind) => t(KIND_KEYS[kind])).join(t('display.listSeparator'));
  if (result === 'referenced') return t('assembly.representation.referenced').replace('{kinds}', names);
  if (result === 'unavailable') return t('assembly.representation.unavailable');
  if (held === 0 || (result !== 'applied' && result !== 'confirm')) return null;
  const key = result === 'confirm' ? 'assembly.representation.heldPending' : 'assembly.representation.held';
  return t(key).replace('{count}', String(held)).replace('{kinds}', names);
}
