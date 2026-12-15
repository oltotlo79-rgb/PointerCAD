import { PRODUCT_CATALOG_REGISTRY, type AssemblyDocument, type ComponentSource, type PartLibrary } from '@pointercad/model';
import { useEffect, useState } from 'react';

import { t } from '../i18n/t.js';
import { activeDocumentKind } from '../store/documentKind.js';
import { useAppStore } from '../store/useAppStore.js';
import { collectAssemblyPartSources } from './attachAssembly.js';
import { ensureDocumentCatalogFamilies } from './catalogFamilyLoading.js';

type StandardPartSource = Extract<ComponentSource, { readonly kind: 'standardPart' }>;

function pendingSteelCatalogSources(assembly: AssemblyDocument, library: PartLibrary): readonly StandardPartSource[] {
  const { references, standardSources } = collectAssemblyPartSources(assembly, library);
  const needed = new Map<string, StandardPartSource>();
  for (const key of references) {
    const source = standardSources.get(key) ?? library.parts.get(key)?.steelStockSource;
    if (source?.catalog !== 'catalogItem') continue;
    const id = source.options.family;
    if (id === undefined || needed.has(id) || PRODUCT_CATALOG_REGISTRY.entry(id)?.group !== 'steel'
      || PRODUCT_CATALOG_REGISTRY.loaded(id) !== undefined) continue;
    needed.set(id, source);
  }
  return [...needed.values()];
}

/** Load the document's outstanding X-14 references using the normal coalesced registry entry. */
export function loadSteelStockCatalog(assembly: AssemblyDocument, library: PartLibrary): Promise<readonly string[]> | null {
  const sources = pendingSteelCatalogSources(assembly, library);
  return sources.length === 0 ? null : ensureDocumentCatalogFamilies(sources);
}

interface Observation {
  readonly documentId: string;
  readonly version: number;
  readonly assembly: AssemblyDocument;
  readonly library: PartLibrary;
  readonly errors: readonly string[];
}

/** The table never publishes an incomplete X-14 list as an empty or complete one. */
export function useSteelStockCatalog(assembly: AssemblyDocument | null, library: PartLibrary, open: boolean): string | null {
  const documentId = useAppStore(state => state.activeDocumentId);
  const version = useAppStore(state => state.documentVersion);
  const [observation, setObservation] = useState<Observation | null>(null);
  useEffect(() => {
    if (!open || assembly === null || activeDocumentKind(useAppStore.getState()) !== 'assembly') return;
    const loading = loadSteelStockCatalog(assembly, library);
    if (loading === null) return;
    let live = true;
    void loading.then(errors => {
      const state = useAppStore.getState();
      if (live && activeDocumentKind(state) === 'assembly' && state.activeDocumentId === documentId
        && state.documentVersion === version && state.assembly === assembly && state.assemblyLibrary === library) {
        setObservation({ documentId, version, assembly, library, errors });
      }
    });
    return () => { live = false; };
  }, [assembly, documentId, library, open, version]);
  if (!open || assembly === null || pendingSteelCatalogSources(assembly, library).length === 0) return null;
  const error = observation?.documentId === documentId && observation.version === version && observation.assembly === assembly
    && observation.library === library ? observation.errors[0] : undefined;
  return error ?? t('catalog.loading.inProgress');
}
