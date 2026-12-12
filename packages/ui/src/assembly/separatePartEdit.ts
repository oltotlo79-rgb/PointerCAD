/**
 * 複写の「この配置だけ別の部品にして直す」(W-07。一覧の L-03 の b)。同じ部品の定義を 2 か所以上で使う配置は、組立内で編集を
 * 断る(文脈の参照の書き先が配置ごとに違うため。partEditActions.ts の targetPartShared)。この配置だけ、部品の定義の写しを
 * 新しい ref で抱き込み、配置の部品をそれに替えて(元に戻す 1 回)、組立内で編集に入る。ほかの配置は元の定義のまま。
 *
 * - 写しは中身も添付も同じなので、embedPart(同じ中身は 2 回抱き込まない)を通さず、素性の行を新しい ref で 1 行足す。ファイル名・
 *   相対パス・ハッシュ・取り込みの時刻は元のまま(どのファイルから取り込んだかは同じ)。保存の形は変えない(素性の行が増えるだけ)。
 * - 平面の結び付け(contextReferences の plane)が、この配置を先か元として元の ref を書いている時は、新しい ref へ書き替える
 *   (書き替えないと、部品の ref の照らしで外れる。model の contextReference.ts)。
 * - 入る前の照らしは組立内で編集と同じで、断る理由が「複写」だけの時に限る(ほかの理由は今までの文で断る)。
 * - 写しに替えた後の状態でも組立内で編集の照らし(添付を写しの ref で保存できるか、など)を入れる前に通し、断る時は写しを入れず
 *   その理由の文を返す(入れなかった写しを残さない。理由の文を「複写」の文と取り違えない)。
 */
import { findComponent, nextPartRef, partFileOf, replaceComponent, type AssemblyDocument, type PartLibrary } from '@pointercad/model';

import type { MessageKey } from '../i18n/t.js';
import type { AppState } from '../store/appState.js';
import { assemblyPartEditRefusal } from '../store/partEditActions.js';
import { useAppStore } from '../store/useAppStore.js';

/** 何かの理由で入れない時の文(理由の文が無い時)。 */
const UNAVAILABLE: MessageKey = 'assembly.partEdit.unavailable';

interface SeparatedPart {
  readonly document: AssemblyDocument;
  readonly library: PartLibrary;
  readonly partRef: string;
}

/** この配置を先か元にした平面の結び付けが元の ref を書いていれば、新しい ref へ書き替えた文書。無ければ同じ文書。 */
function retargetPlaneLinks(document: AssemblyDocument, componentId: string, from: string, to: string): AssemblyDocument {
  const links = document.contextReferences;
  if (links === undefined) return document;
  let changed = false;
  const next = links.map((link) => {
    const plane = link.plane;
    if (plane === undefined) return link;
    const target = link.targetComponentId === componentId && plane.targetPartRef === from;
    const source = link.sourceComponentId === componentId && plane.sourcePartRef === from;
    if (!target && !source) return link;
    changed = true;
    return { ...link, plane: { ...plane, ...(target ? { targetPartRef: to } : {}), ...(source ? { sourcePartRef: to } : {}) } };
  });
  return changed ? { ...document, contextReferences: next } : document;
}

/** 配置 componentId だけが部品の定義の写しを使う文書と一式。部品のファイルの配置でない・定義が揃わない時は null。 */
function separatePartDefinition(document: AssemblyDocument, library: PartLibrary, componentId: string): SeparatedPart | null {
  const component = findComponent(document, componentId);
  if (component?.source.kind !== 'part') return null;
  const from = component.source.partRef;
  const part = library.parts.get(from), attachments = library.attachments.get(from), file = partFileOf(library, from);
  if (part === undefined || attachments === undefined || file === undefined) return null;
  const partRef = nextPartRef(library);
  const parts = new Map(library.parts).set(partRef, part);
  const attachmentTable = new Map(library.attachments).set(partRef, attachments);
  const placed = replaceComponent(document, componentId, { ...component, source: { kind: 'part', partRef } });
  return { document: retargetPlaneLinks(placed, componentId, from, partRef), partRef,
    library: { ...library, partFiles: [...library.partFiles, { ...file, ref: partRef }], parts, attachments: attachmentTable } };
}

/**
 * 写しに替えた後の状態(組立・部品の一式・履歴の今)で、組立内で編集を断る理由。断らない時は null。applyAssembly が書く 3 つを
 * 写しに替えた形で照らすので、beginAssemblyPartEdit と同じ条件になる(添付を写しの ref で保存できない時は添付の理由)。
 */
function separatedRefusal(state: AppState, separated: SeparatedPart, componentId: string): MessageKey | null {
  const history = state.assemblyUndoStack;
  if (history === null) return UNAVAILABLE;
  const present = { ...history.present, document: separated.document, library: separated.library };
  return assemblyPartEditRefusal({ ...state, assembly: separated.document, assemblyLibrary: separated.library,
    assemblyUndoStack: { ...history, present } }, componentId);
}

/**
 * 押した時の流れ。組立内で編集を断る理由が「複写」だけで、写しに替えた後なら入れる時に、写しに替えた文書を 1 回入れて(元に戻す
 * 1 回で戻る)、組立内で編集に入る。入った時は null。断った時は何も変えず(写しを残さず)、理由の文の鍵を返す。
 */
export function beginSeparatedPartEdit(componentId: string): MessageKey | null {
  const state = useAppStore.getState();
  const refusal = assemblyPartEditRefusal(state, componentId);
  if (state.assembly === null || refusal !== 'assembly.partEdit.refusal.targetPartShared') return refusal ?? UNAVAILABLE;
  const separated = separatePartDefinition(state.assembly, state.assemblyLibrary, componentId);
  if (separated === null) return UNAVAILABLE;
  const blocked = separatedRefusal(state, separated, componentId);
  if (blocked !== null) return blocked;
  state.applyAssembly(separated.document, separated.library);
  if (useAppStore.getState().beginAssemblyPartEdit(componentId)) return null;
  // 照らしを通った後に入れなかった時(起こらない筈の食い違い)も、入れた写しを戻して残さない。
  if (useAppStore.getState().assembly === separated.document) useAppStore.getState().undo();
  return UNAVAILABLE;
}
