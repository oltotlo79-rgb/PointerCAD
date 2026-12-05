import { env } from 'node:process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { webSecurityPolicy } from './build/securityPolicy.js';
import { occtPreviewHeaders } from './build/occtPreviewHeaders.js';
import { startupPage } from './build/startupPage.js';
import { previewStartupAssets } from './build/previewStartupAssets.js';
import { runtimeNotices } from '../../scripts/vite/runtimeNotices.mjs';
import { mathNotices } from '../../scripts/vite/mathNotices.mjs';
import { exactMathAssets } from '../../scripts/vite/exactMathAssets.mjs';
import { femRuntimeAssets } from '../../scripts/vite/femRuntimeAssets.mjs';
import { FEM_WORKER_CONTENT_SECURITY_POLICY } from '@pointercad/ui/security-policy';
import { offlineServiceWorker } from '../../scripts/vite/offlineServiceWorker.mjs';
import { startupGuard } from '../../scripts/vite/startupGuard.mjs';
import { appVersionDefine } from '../../scripts/vite/appVersion.mjs';
import { workerOutputOptions } from '../../scripts/vite/workerChunks.mjs';
import { assertDeferredSmallHelp, smallHelpChunk } from './src/helpChunkPolicy.js';

const OCCT_WASM_IMPORT = 'opencascade.js/dist/opencascade.full.wasm?url';
const OCCT_WASM_VIRTUAL_ID = '\0pointercad:occt-wasm-url-disabled';
const OCCT_WASM_PATH = fileURLToPath(
  new URL(
    '../../packages/kernel/node_modules/opencascade.js/dist/opencascade.full.wasm',
    import.meta.url,
  ),
);

/**
 * Pages の 1 ファイル 25 MiB 制限を越える OCCT WASM を、ビルド時だけ gzip 資産へ置き換える。
 * serve と Electron の Vite 設定にはこのプラグインが入らないため、従来の `?url` が残る。
 */
function occtAssets(emitAssets = true): Plugin {
  return {
    name: 'pointercad-occt-assets',
    apply: 'build',
    enforce: 'pre',
    resolveId(source) {
      if (source === OCCT_WASM_IMPORT) {
        return OCCT_WASM_VIRTUAL_ID;
      }
      return undefined;
    },
    load(id) {
      if (id === OCCT_WASM_VIRTUAL_ID) {
        // Web の本番ビルドは manifest 経路だけを使う。空文字なら loader が欠落を検出できる。
        return 'export default "";';
      }
      return undefined;
    },
    generateBundle() {
      if (!emitAssets) {
        return;
      }
      const source = readFileSync(OCCT_WASM_PATH);
      const sha256 = createHash('sha256').update(source).digest('hex');
      const compressed = gzipSync(source, { level: 9 });
      if (source.byteLength > 64 * 1024 * 1024 || compressed.byteLength > 25 * 1024 * 1024) {
        throw new Error('OCCT stream 資産が復号または配信の上限を超えています。');
      }
      const fileName = `occt/opencascade.full-${sha256.slice(0, 16)}.bin`;
      const streamFile = `stream/opencascade.full-${sha256}.wasm`;
      const transportSha256 = createHash('sha256').update(compressed).digest('hex');
      const manifest = {
        byteLength: source.byteLength,
        sha256,
        compression: 'gzip',
        parts: [
          { order: 0, file: fileName.slice('occt/'.length), byteLength: compressed.byteLength },
        ],
        stream: {
          file: streamFile,
          compression: 'gzip',
          transportByteLength: compressed.byteLength,
          transportSha256,
          decodedByteLength: source.byteLength,
          decodedSha256: sha256,
        },
      };

      this.emitFile({ type: 'asset', fileName, source: compressed });
      // The encoded HTTP entity is the same gzip bytes as the legacy .bin asset.
      this.emitFile({ type: 'asset', fileName: `occt/${streamFile}`, source: compressed });
      this.emitFile({
        type: 'asset',
        fileName: 'occt/manifest.json',
        source: `${JSON.stringify(manifest, undefined, 2)}\n`,
      });
    },
  };
}

/** WASM の並列実行に必要な隔離状態を作る(FR-1003)。開発時も配信時と同じ条件にする。 */
const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/**
 * 出力の分け方(P5 §5.1「主チャンク 500kB 未満」、NFR-PF-5)。
 *
 * **後から読むもの(3D 表示・幾何カーネル)はここで名前を付けない。** 名前を付けると
 * その一群が 1 つの塊になり、起動時から読む側と混ざった瞬間に**全部が起動時に読まれる**。
 * だから `three` と `opencascade.js` は素通しにして、`ViewportCanvas` の `lazy` と
 * Worker の中の `import()` が作る塊のままにする。
 *
 * ここで名前を付けるのは、**起動時に必ず要るが、他のどこからも呼び返されないもの**だけ
 * (依存が一方向に閉じているもの)。輪(循環)をまたいで塊を割ると、読み込みの順番が
 * 変わって初期化の途中の値を見てしまうことがあるため、輪の内側(`packages/ui/src` の
 * shell / sketch / solid は互いを呼び合う)は割らない。
 *
 * 分けたものは起動時に**並列で**読まれるので、読む総量は変わらない。効くのは
 * 「1 本の巨大なファイルにしない」ことと、次の版で変わっていない塊がブラウザの
 * 控えから使えること(NFR-PF-5 の「2 回目 3 秒」)。
 */
function manualChunks(id: string): string | undefined {
  const helpChunk = smallHelpChunk(id);
  if (helpChunk !== undefined) return helpChunk;
  const path = id.replace(/\\/g, '/');

  // Vite shares this helper with the editor. Keep it outside pcad-core, otherwise
  // the bootstrap entry would statically require the very asset it must recover.
  if (id === '\0vite/preload-helper.js') return 'bootstrap-loader';

  if (path.includes('/node_modules/')) {
    // 画面の土台。版が上がるまで中身が変わらないので、控えが効きやすい。
    if (/\/node_modules\/(?:react-dom|react|scheduler|zustand)\//.test(path)) {
      return 'vendor-react';
    }
    // 下流の一群だけが使う外部の部品なので、下流と同じ塊に置く。
    // decimal.js は式の任意精度、fflate は `.pcad` の圧縮、comlink は Worker との往復。
    if (/\/node_modules\/(?:decimal\.js|fflate|comlink)\//.test(path)) {
      return 'pcad-core';
    }
    // three.js と opencascade.js はここへ来る。名前を付けない(上の理由)。
    return undefined;
  }

  // 文言の表(`i18n/ja/*.json` と、それを 1 つに合わせる `i18n/ja.ts`。P6 タスク52 で
  // 機能ごとに分けた)。何も読み込まない葉なので、単独の塊にしても順番の心配がない。
  // **合わせる側もここへ入れる。** 分けた JSON だけを名前付きの塊にすると、合わせる
  // 1 行だけが起動時の塊に残り、塊をまたぐ参照が 9 本に増えるため。
  if (path.includes('/packages/ui/src/i18n/ja/') || path.endsWith('/packages/ui/src/i18n/ja.ts')) {
    return 'messages';
  }
  // アイコンはインライン SVG の塊で、これも何も読み込まない葉(icons.tsx の冒頭の注釈)。
  if (path.endsWith('/packages/ui/src/shell/icons.tsx')) {
    return 'icons';
  }
  // 部品の解決・式・カーネルの口・`.pcad` の読み書き。依存方向は
  // ui → model → kernel / expression の一方向なので(rules/04)、ui から見ると
  // 呼び返しの無い下流にあたる。
  if (/\/packages\/(?:model|expression|kernel|drawing|io)\//.test(path)) {
    return 'pcad-core';
  }

  return undefined;
}

const previewStartup = env.VITE_PCAD_E2E === '1'
  && env.PCAD_DEDICATED_MEASUREMENT === undefined && env.PCAD_MANUAL_CAPTURE === undefined
  ? previewStartupAssets() : undefined;

export default defineConfig({
  // アプリの版は根の package.json の version だけ(desktop と ui の単体の設定と同じ名前・同じ値)。
  define: appVersionDefine(),
  plugins: [react(), occtAssets(), startupPage(), startupGuard(), previewStartup?.web,
    { name: 'pointercad-deferred-help-chunks', generateBundle(_options, bundle) { assertDeferredSmallHelp(bundle, true); } }, webSecurityPolicy(), occtPreviewHeaders(), mathNotices(), runtimeNotices(), exactMathAssets(), femRuntimeAssets(FEM_WORKER_CONTENT_SECURITY_POLICY), offlineServiceWorker()],
  // Emscripten のグルーコードを事前バンドルさせない。Node 専用の分岐が含まれるため。
  optimizeDeps: { exclude: ['opencascade.js'] },
  // 幾何カーネルの Worker は ES モジュールとして出力する。
  // Worker の中で実行時 import() を使うため(packages/kernel/src/occt/loadOcct.browser.ts)。
  // Worker の出力は入口と後から読む物の 2 本まで(族を足してもファイルを増やさない。理由は workerChunks.mjs)。
  worker: { format: 'es', plugins: () => [occtAssets(false), previewStartup?.workerPlugin()],
    rolldownOptions: { output: workerOutputOptions() } },
  build: {
    target: 'esnext',
    // 50MB の WASM が誤って埋め込まれないよう、資産の埋め込みを無効にする。
    assetsInlineLimit: 0,
    // 主チャンクを 500kB 未満に保つ(P5 §5.1)。分け方の理由は上の manualChunks にある。
    rollupOptions: { output: {
      manualChunks,
      assetFileNames: ({ originalFileNames }) => {
        // Help and the assembled manual use the same PNG at the manual's existing URL.
        const capture = originalFileNames.find(path =>
          /(?:^|\/)packages\/help-content\/docs\/ja\/images\/[a-zA-Z0-9_-]+\.png$/u.test(path));
        return capture === undefined ? 'assets/[name]-[hash].[ext]' : 'manual/images/' + capture.slice(capture.lastIndexOf('/') + 1);
      },
    } },
  },
  server: { headers: crossOriginIsolationHeaders },
  preview: { headers: crossOriginIsolationHeaders },
});
