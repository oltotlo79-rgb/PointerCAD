import { catalogItemRejection, createCatalogItemSource } from './catalog/source.js';
import { PRODUCT_CATALOG_REGISTRY } from './catalog/registry.js';
import { nextComponentNameFor } from './componentNames.js';
import type { ReplacementPlan } from './replaceComponent.js';
import type { StandardPartSource } from './resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument } from './types.js';

const FAMILY = 'connector-box';
const STANDARD = 'pipe-holder-55x37.4x30-al-fe-68g';
const CONDUCTIVE = 'pipe-holder-55x37.4x30-al-fe-69g';

function holderSource(component: AssemblyComponent): StandardPartSource | null {
  const source = component.source;
  return source.kind === 'standardPart' && source.catalog === 'catalogItem' && source.options.family === FAMILY
    && (source.options.item === STANDARD || source.options.item === CONDUCTIVE) ? source : null;
}

export function hasCatalogVariantReplacement(component: AssemblyComponent): boolean {
  return holderSource(component) !== null;
}

export async function ensureCatalogVariantReplacementInputs(): Promise<void> {
  await PRODUCT_CATALOG_REGISTRY.ensure([FAMILY]);
}

export interface CatalogVariantReplacement {
  readonly replacement: ReplacementPlan;
  readonly changedCount: number;
}

export function planCatalogVariantReplacement(document: AssemblyDocument, componentId: string): CatalogVariantReplacement | null {
  const selected = document.components.find(component => component.id === componentId);
  const source = selected === undefined ? null : holderSource(selected);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(FAMILY);
  if (source === null || family === undefined || family.options.length !== 0) return null;
  const key = source.options.item;
  const oppositeKey = key === STANDARD ? CONDUCTIVE : STANDARD;
  const before = family.rows.find(row => row.key === key);
  const after = family.rows.find(row => row.key === oppositeKey);
  if (before?.verified !== true || after?.verified !== true) return null;
  const beforePart = family.build(before, {}), afterPart = family.build(after, {});
  // Both catalog generators must produce the same feature identities and geometry.
  if (beforePart === null || afterPart === null
    || JSON.stringify({ ...beforePart, name: '' }) !== JSON.stringify({ ...afterPart, name: '' })) return null;

  const targets = document.components.filter(component => holderSource(component)?.options.item === key);
  if (targets.some(({ source }) => source.kind !== 'standardPart' || catalogItemRejection(source, PRODUCT_CATALOG_REGISTRY) !== null)) return null;
  const targetIds = new Set(targets.map(({ id }) => id));
  const nextSource = createCatalogItemSource(family, after);
  const names = { before: family.partName(before, {}), after: family.partName(after, {}) };
  const usedNames = new Set(document.components.map(({ name }) => name));
  const components = document.components.map(component => {
    if (!targetIds.has(component.id)) return component;
    const name = nextComponentNameFor(component.name, names, usedNames);
    usedNames.add(name);
    return { ...component, name, source: nextSource };
  });
  const replacement: ReplacementPlan = { before: document, after: { ...document, components }, componentId, nextSource,
    matchedCount: 0, unmatchedCount: 0, affectedCount: 0, unresolvedIds: [] };
  return { replacement, changedCount: targets.length };
}
