/**
 * 部分組立の中だけの動きの表示(一時的な駆動)を、解いた組立へ重ねる。文書と解いた結果そのものは変えない。
 *
 * 部分組立の中の部品へ固定した部品(`attachedTo`)と、中の輪に掛けたベルト・チェーンは根の部品なので、中の動きの配置には入らない。
 * 相手が動いて見える所へ、ここで付け直す。
 */
import {
  composePlacement, nestedDriveRecords, placeNestedDriveParts,
  type AssemblyDocument, type Placement, type ResolvedAssembly, type RigidPlacement,
} from '@pointercad/model';

import { assemblyOccurrenceAt } from './mateTargetOccurrence.js';

type Placements = ReadonlyMap<string, RigidPlacement>;
/** 組の道の鍵(JSON) → その組の部品の、動かした世界の配置(store の shownOccurrencePlacements)。 */
type OccurrencePlacements = ReadonlyMap<string, Placements>;

function drivenSubAssemblies(owner: ResolvedAssembly, prefix: readonly string[],
  occurrences: OccurrencePlacements): Pick<ResolvedAssembly, 'subAssemblies'> {
  if (owner.subAssemblies === undefined) return {};
  return { subAssemblies: new Map([...owner.subAssemblies].map(([id, nested]) => {
    const path = [...prefix, id], driven = occurrences.get(JSON.stringify(path));
    return [id, { ...nested, resolved: { ...nested.resolved, ...drivenSubAssemblies(nested.resolved, path, occurrences),
      placements: driven === undefined ? nested.resolved.placements : new Map([...nested.resolved.placements, ...driven]) } }] as const;
  })) };
}

const rigidPlacement = ({ position: [x, y, z], rotation }: Placement): RigidPlacement =>
  ({ position: [x.value, y.value, z.value], rotation });

/** 中の動きで一緒に動く根の部品(中の部品へ固定した部品・中の輪に掛けたベルト)が在るか。 */
export function hasOccurrenceFollowers(document: AssemblyDocument): boolean {
  return document.components.some(({ attachedTo }) => attachedTo !== undefined) || nestedDriveRecords(document).length > 0;
}

/** 根の配置を `rootPlacements`、中の組の配置を `occurrences` に替え、固定した部品とベルトを相手の見える所へ付けた、画面に見える解決結果。 */
export function drivenAssembly(document: AssemblyDocument, resolved: ResolvedAssembly, rootPlacements: Placements,
  occurrences: OccurrencePlacements): ResolvedAssembly {
  const driven: ResolvedAssembly = { ...resolved, placements: rootPlacements, ...drivenSubAssemblies(resolved, [], occurrences) };
  const attached = document.components.flatMap(({ id, attachedTo, suppressed }): (readonly [string, RigidPlacement])[] => {
    if (attachedTo === undefined || suppressed) return [];
    const host = assemblyOccurrenceAt(document, driven, attachedTo.path)?.placement;
    return host === undefined ? [] : [[id, composePlacement(host, rigidPlacement(attachedTo.placement))]];
  });
  return placeNestedDriveParts(document, attached.length === 0 ? driven
    : { ...driven, placements: new Map([...rootPlacements, ...attached]) });
}

/** 画面に見える根の配置。中の動きか、一緒に動く根の部品が無ければ、渡した物をそのまま返す。 */
export function drivenRootPlacements(document: AssemblyDocument, resolved: ResolvedAssembly, rootPlacements: Placements,
  occurrences: OccurrencePlacements | undefined): Placements {
  if (occurrences === undefined || occurrences.size === 0 || !hasOccurrenceFollowers(document)) return rootPlacements;
  return drivenAssembly(document, resolved, rootPlacements, occurrences).placements;
}
