import type { SteelProfilePoint } from '../../../standard/steelSectionProfiles.js';
import type { CatalogSteelStock } from '../../types.js';

export interface WeldedSectionProfile {
  readonly kind: 'extruded';
  readonly points: readonly SteelProfilePoint[];
}

export interface SectionStockRow {
  readonly id: string;
  readonly page: 'b' | 'c';
  readonly heading: string;
  readonly locator: string;
  readonly callout: string;
  readonly grade: string | null;
  readonly finish: string | null;
  readonly dimensions: Readonly<Record<string, number>>;
  readonly availability?: CatalogSteelStock['availability'];
  readonly geometryEvidence?: 'nominalWelded';
  readonly stockLengthsMm?: readonly number[];
  readonly steelProfile?: { readonly catalog: string; readonly size: string };
  readonly profile?: WeldedSectionProfile;
}
