import * as Comlink from 'comlink';

import { loadOcctForBrowser } from '../occt/loadOcct.browser.js';
import { cafMeshImportDiagnosticOf, ShapeImportError } from '../occt/exchangeShared.js';
import { createKernelApi, type WorkerKernelApi } from './kernelApi.js';
import { OcctModulePort } from './occtModulePort.js';

// UI スレッドでは幾何演算をしない(rules/04-設計の規律.md、NFR-PF-4)。
const occtPort = new OcctModulePort();
self.addEventListener('message', (event) => occtPort.handleBootstrap(event));
const api = createKernelApi(() => loadOcctForBrowser(() => occtPort.getModule(), () => occtPort.reportInitialized()));
const workerApi: WorkerKernelApi = {
  ...api,
  async importShape(request) {
    try {
      return await api.importShape(request);
    } catch (error) {
      if (error instanceof ShapeImportError) {
        return { kind: 'failed', message: error.message, diagnostic: error.diagnostic };
      }
      if (request.format === 'obj' || request.format === 'gltf') {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        const diagnostic = cafMeshImportDiagnosticOf(error);
        if (diagnostic !== undefined && error instanceof Error) {
          return { kind: 'failed', message: error.message, diagnostic };
        }
        console.error('PointerCAD exchange', request.format.toUpperCase(), error);
        return { kind: 'failed', message: '', diagnostic: { code: 'internal', detail: '' } };
      }
      throw error;
    }
  },
};
Comlink.expose(workerApi);
