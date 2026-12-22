import { FailureTextError } from '@pointercad/model';
import { describe, expect, it } from 'vitest';
import { t } from './t.js';
import { thrownFailureMessage } from './thrownFailureMessage.js';

describe('投げられた失敗の文', () => {
  it('鍵と値を運ぶ例外は、値を差し込んだ表の文にする', () => {
    const error = new FailureTextError({ key: 'featureTree.historyRefusal.outsideHistory', parameters: { name: '穴1' } });
    expect(thrownFailureMessage(error, 'sheetMetal.computeFailed')).toBe('穴1を置こうとした位置が履歴の外です。');
  });

  it('ほかの例外は例外の文のまま、例外でない値は決まった文にする', () => {
    expect(thrownFailureMessage(new Error('stopped'), 'sheetMetal.computeFailed')).toBe('stopped');
    expect(thrownFailureMessage('stopped', 'sheetMetal.computeFailed')).toBe(t('sheetMetal.computeFailed'));
  });
});
