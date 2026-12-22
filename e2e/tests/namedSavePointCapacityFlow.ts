import type { ElectronApplication, Page, TestInfo } from '@playwright/test';
import { readArchive, readPcadFile, writePcadFile } from '../../packages/io/src/index.js';



export { readArchive, readPcadFile, writePcadFile };
export async function namedSavePointCapacityFlow(page: Page, info: TestInfo, app?: ElectronApplication): Promise<void> {
  const { namedSavePointCapacityRuntime } = await import('./namedSavePointCapacityRuntime.js');
  return namedSavePointCapacityRuntime.namedSavePointCapacityFlow(page, info, app,
    app === undefined ? undefined : async request => {
      const transported = await app.evaluate(async ({ webContents }, request) => {
          const owner = webContents.fromId(request.webContentsId);
          if (owner === undefined || owner.isDestroyed()) throw new Error('Oracle window unavailable');
          if (!request.url.startsWith('blob:') || !/^pointercad-capacity-oracle:[a-f0-9-]{36}$/.test(request.nativeBlobKey)
            || request.byteLength < 0 || request.byteLength >= 8 * 1024 * 1024) throw new Error('Invalid bounded oracle Blob');
          // Read the exact retained Blob, without fetch or any CSP exception.
          const buffer: unknown = await owner.executeJavaScript(`(async () => {
            const blob = Reflect.get(globalThis, ${JSON.stringify(request.nativeBlobKey)});
            if (!(blob instanceof Blob) || blob.size !== ${request.byteLength} || blob.size >= 8 * 1024 * 1024)
              throw new Error('Owned oracle Blob size changed');
            let timer;
            try {
              return await Promise.race([blob.arrayBuffer(), new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Owned oracle Blob read timed out')), 25_000);
              })]);
            } finally { clearTimeout(timer); }
          })()`);
          if (!(buffer instanceof ArrayBuffer)) throw new Error('Native oracle transport did not return binary');
          const bytes = Buffer.from(buffer);
          if (bytes.length !== request.byteLength) throw new Error('Native oracle Blob length changed');
          const { open } = process.getBuiltinModule('fs/promises');
          const file = await open(request.path, 'wx');
          try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
          return { byteLength: bytes.length, webContentsId: owner.id };
        }, request);
      return transported;
    });
}
