import { expect, test } from '@playwright/test';
import { launchDesktop } from './electronAppFlow.js';

test('P12-13 実Electronで2ファイルを比較し、読込みの取消・破損・F1・現在の文書とUndoを通す', async ({ playwright }, info) => {
  const { documentDiffFlow } = await import('./documentDiffFlow.js');
  const { app } = await launchDesktop(playwright, info);
  try {
    const page = await app.firstWindow(), errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await documentDiffFlow(page, info, app); expect(errors).toEqual([]);
  } finally { await app.close(); }
});

test('P12-14 実Electronで保存した2つの立体の追加・削除・共通部分を表示し、現在の部品とUndoを保つ', async ({ playwright }, info) => {
  const { documentMaterialDiffFlow } = await import('./documentMaterialDiffFlow.js');
  const { app } = await launchDesktop(playwright, info);
  try {
    const page = await app.firstWindow(), errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await documentMaterialDiffFlow(page, info, app); expect(errors).toEqual([]);
  } finally { await app.close(); }
});
