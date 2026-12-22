/**
 * 形の表し方を替える操作(X-15c)の知らせの文。確かめの窓を開いた時(まだ何も替えていない)に「替えました」と書かない事、
 * 残した数が 0 の時に知らせない事を、結果の種類ごとに見る。
 */
import { describe, expect, it } from 'vitest';

import { t, type MessageKey } from '../i18n/t.js';
import { representationNoticeText } from './representationNotice.js';

const filled = (key: MessageKey, held: number, kinds: string): string =>
  t(key).replace('{count}', String(held)).replace('{kinds}', kinds);

describe('形の表し方を替える操作の知らせの文', () => {
  const bolted = t('assembly.boltedJoint.title');

  it('残した部品が在る時、確かめの窓を開いた時は「替えません」の文、替えた後は「替えていません」の文。残した数が 0 なら出さない', () => {
    const confirm = representationNoticeText({ result: 'confirm', held: 2, kinds: ['boltedJoint'] });
    const applied = representationNoticeText({ result: 'applied', held: 1, kinds: ['boltedJoint'] });
    expect(confirm).toBe(filled('assembly.representation.heldPending', 2, bolted));
    expect(applied).toBe(filled('assembly.representation.held', 1, bolted));
    expect(confirm).not.toBe(filled('assembly.representation.held', 2, bolted));
    for (const text of [confirm, applied]) expect(text).not.toMatch(/[{}]/u);
    expect(representationNoticeText({ result: 'confirm', held: 0, kinds: [] })).toBeNull();
    expect(representationNoticeText({ result: 'applied', held: 0, kinds: [] })).toBeNull();
    expect(representationNoticeText({ result: 'none', held: 1, kinds: ['weld'] })).toBeNull();
  });

  it('全部を断った時は、指す記録の種類を画面の語で並べた断りの文。形を作れなかった時はその文', () => {
    const names = [bolted, t('assembly.filletWeld.title')].join(t('display.listSeparator'));
    expect(representationNoticeText({ result: 'referenced', held: 2, kinds: ['boltedJoint', 'weld'] }))
      .toBe(t('assembly.representation.referenced').replace('{kinds}', names));
    expect(representationNoticeText({ result: 'unavailable', held: 0, kinds: [] })).toBe(t('assembly.representation.unavailable'));
  });
});
