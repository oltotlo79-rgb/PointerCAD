import { env } from 'node:process';

/**
 * 置く時のねじ山を省いた形にする端末の設定(X-15。2026-12-19 の利用者の指示「テストでは省略していい」。待ちの上限は変えない)。
 * playwright.config.ts の use の storageState が、Playwright の作る全部の browser context にこれを置く。
 * 鍵と欄は ui の settings.ts の STORAGE_KEY と placementThreadRepresentation。theme・uiScale は既定と同じ値(無いと設定全体が
 * 既定へ戻る)。同じ文字を ui の settings.test.ts が読んで、この欄だけが既定と違う事を確かめる。
 * 説明書の撮影(PCAD_MANUAL_CAPTURE。値は playwright.config.ts が確かめる)は製品の既定で撮るので、置かない(undefined)。
 * Electron は Playwright の storageState が届かないので、tests/placementThreadSettingFlow.ts で設定の窓から選ぶ。
 */
export function simplifiedThreadStorageState(origin: string) {
  if (env.PCAD_MANUAL_CAPTURE !== undefined) return undefined;
  return {
    cookies: [],
    origins: [{ origin, localStorage: [{ name: 'pointercad.settings',
      value: JSON.stringify({ theme: 'dark', uiScale: 100, placementThreadRepresentation: 'simplified' }) }] }],
  };
}
