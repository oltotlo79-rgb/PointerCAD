/** Public types for the checked-in Worker output options (see workerChunks.mjs). */

/** The part of rolldown's chunking context the grouping reads. */
export interface WorkerModuleGraph {
  getModuleInfo(id: string): { readonly isEntry: boolean; readonly importers: readonly string[] } | null;
}

export interface WorkerChunkGroup {
  /** The entry's own chunk name for a module the entry reaches statically, otherwise DEFERRED_WORKER_CHUNK. */
  name(id: string, graph: WorkerModuleGraph): string;
  test(id: string): boolean;
  includeDependenciesRecursively: false;
}

export const DEFERRED_WORKER_CHUNK: 'worker-deferred';
export function workerOutputOptions(): { codeSplitting: { groups: [WorkerChunkGroup] } };
