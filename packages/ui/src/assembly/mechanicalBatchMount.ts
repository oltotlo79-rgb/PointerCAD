import { dotVec3, lengthVec3, sameMateTargetOccurrence, subVec3, withinMagnitude, type AssemblyDocument, type MateTarget, type Vec3 } from '@pointercad/model';
import type { AssemblyView } from '../store/assemblySlice.js';
import { mountedMechanicalDocument, type MechanicalMountFixture } from './mechanicalMount.js';

export interface MechanicalMountSite {
  readonly axis: MateTarget;
  readonly seat: MateTarget;
  readonly contact: Vec3;
  readonly direction: Vec3;
}

type Fixture = MechanicalMountFixture;

/** Compare the supported site in world space, independently of face fingerprints. */
export function hasMechanicalMountSite(sites: readonly MechanicalMountSite[], site: MechanicalMountSite): boolean {
  // These are the assembly fastening tolerances for coincident positions and parallel directions.
  const lengthToleranceMm = 1e-6;
  const directionTolerance = 1e-9;
  return sites.some((existing) => sameMateTargetOccurrence(existing.axis, site.axis)
    && withinMagnitude(lengthVec3(subVec3(existing.contact, site.contact)), lengthToleranceMm)
    && withinMagnitude(1 - Math.abs(dotVec3(existing.direction, site.direction)), directionTolerance));
}

/** Build each validated mounting on a temporary document. No partial result is returned. */
export function mountedMechanicalBatch(document: AssemblyDocument, view: AssemblyView,
  fixture: Fixture, sites: readonly MechanicalMountSite[]): AssemblyDocument | null {
  if (view.sourceDocument !== document || sites.length < 2) return null;
  let next = document;
  const accepted: MechanicalMountSite[] = [];
  for (const site of sites) {
    if (hasMechanicalMountSite(accepted, site)) return null;
    const mounted = mountedMechanicalDocument(next, view, { ...fixture, axis: site.axis, seat: site.seat });
    if (mounted === null) return null;
    next = mounted;
    accepted.push(site);
  }
  return next;
}
