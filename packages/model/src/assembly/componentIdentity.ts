/** 部品の系譜と、2 つの一式の行が同じ部品かの判定。 */
import type { PartDocument } from '../part/types.js';
import { partFileOf, partOf, type PartLibrary } from './partLibrary.js';
import { standardPartRole } from './representationChange.js';
import type { AssemblyComponent } from './types.js';

/** A tagged UUID identifies lineage; it does not authenticate file contents. */
export function hasPartLineageId(document: PartDocument): boolean {
  return /^part-uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(document.id);
}

/**
 * `library` の行 `component` と、`otherLibrary` の行 `other` が同じ部品か。部品は元の文書の id で比べる。前の版の部品は別の
 * ファイルでも id が同じなので、系譜の id でない時は元のファイル名も同じ時だけ同じ部品。規格部品は種類(族)で比べ、呼び・長さは
 * 比べない。部分組立どうしは同じ(中の部品は呼び手が道の先の段で比べる)。
 */
export function isSameComponent(component: AssemblyComponent, library: PartLibrary,
  other: AssemblyComponent, otherLibrary: PartLibrary): boolean {
  const { source } = component, { source: otherSource } = other;
  if (source.kind === 'part' && otherSource.kind === 'part') {
    const document = partOf(library, source.partRef);
    return document !== undefined && document.id === partOf(otherLibrary, otherSource.partRef)?.id && (hasPartLineageId(document)
      || partFileOf(library, source.partRef)?.fileName === partFileOf(otherLibrary, otherSource.partRef)?.fileName);
  }
  return source.kind === otherSource.kind && standardPartRole(component) === standardPartRole(other);
}
