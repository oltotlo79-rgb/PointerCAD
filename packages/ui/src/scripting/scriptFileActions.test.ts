import { ScriptFileWriteError } from '@pointercad/io';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import scriptMessages from '../i18n/ja/script.json';
import { t } from '../i18n/t.js';
import { resetTestStore } from '../store/testing/createTestStore.js';
import { useAppStore } from '../store/useAppStore.js';
import { saveScriptFile } from './scriptFileActions.js';
import type * as ImportedIoTypes from '@pointercad/io';

/**
 * 自動作図のファイルの保存の失敗の道(L-11: 断りの文を符号と鍵へ移した所)。
 * 符号化(encodeScriptFile)の断りだけを差し替え、ほかは実物を使う。
 */
const encodeGate = vi.hoisted(() => ({ failure: null as Error | null }));

vi.mock('@pointercad/io', async (importOriginal) => {
  const actual = await importOriginal<typeof ImportedIoTypes>();
  return {
    ...actual,
    encodeScriptFile: (...args: Parameters<typeof actual.encodeScriptFile>) => {
      if (encodeGate.failure !== null) return Promise.reject(encodeGate.failure);
      return actual.encodeScriptFile(...args);
    },
  };
});

const draft = { scriptId: 'save-failure', name: '保存の断り', icon: 'code' as const, source: 'work()', modules: [], seed: '1',
  time: '2026-11-30T00:00:00Z' };
const save = vi.fn<(fileName: string, kind: string, bytes: Uint8Array) => Promise<boolean>>();

beforeEach(() => {
  resetTestStore();
  encodeGate.failure = null;
  save.mockReset();
  useAppStore.setState({ scriptDraft: draft, scriptMessage: null,
    fileGateway: { ...useAppStore.getState().fileGateway, saveFileAs: save } });
});

describe('自動作図のファイルの保存の断り(符号 → 鍵 → 文)', () => {
  it.each([
    ['byteLimit', 'script.saveRefused.byteLimit', '処理ファイルの大きさが上限を超えています。'],
    ['invalidData', 'script.saveRefused.invalidData', '処理の名前・設定・内容を確認してください。'],
  ] as const)('符号 %s の断りは鍵 %s の文を出し、保存の窓を開かない', async (code, key, ioText) => {
    encodeGate.failure = new ScriptFileWriteError(code, ioText);
    await saveScriptFile();
    expect(useAppStore.getState().scriptMessage).toBe(scriptMessages[key]);
    expect(t(key)).toBe(scriptMessages[key]);
    expect(scriptMessages[key]).toBe(ioText);
    expect(save).not.toHaveBeenCalled();
  });

  it('符号を持たない失敗(保存の窓の例外)は今までどおり script.saveFailed の文を出す', async () => {
    save.mockRejectedValue(new Error('disk full'));
    await saveScriptFile();
    expect(save).toHaveBeenCalledOnce();
    expect(useAppStore.getState().scriptMessage).toBe(scriptMessages['script.saveFailed']);
  });

  it('断りを受けた時に下書きが替わっていれば、文を出さない', async () => {
    const changed = { ...draft, source: 'work(2)' };
    save.mockImplementation(() => {
      useAppStore.setState({ scriptDraft: changed });
      return Promise.reject(new ScriptFileWriteError('byteLimit', '処理ファイルの大きさが上限を超えています。'));
    });
    await saveScriptFile();
    expect(useAppStore.getState().scriptMessage).toBeNull();
    expect(useAppStore.getState().scriptDraft).toBe(changed);
  });
});
