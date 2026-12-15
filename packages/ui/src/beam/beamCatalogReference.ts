import type { catalogBeamSection } from '@pointercad/model';
import type { PropertySource } from '@pointercad/model/beam-analysis';

export function legacyCatalogSectionReference(
  catalog: ReturnType<typeof catalogBeamSection>,
  section: PropertySource,
  frame: PropertySource,
): string | null {
  if (!catalog.ok || catalog.legacyReference === null) return null;
  const matches = (source: PropertySource): boolean =>
    source.kind === 'published' && source.condition === '' && source.reference === catalog.legacyReference;
  return matches(section) && matches(frame) ? catalog.reference : null;
}
