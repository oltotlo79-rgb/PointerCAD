/**
 * 鋼材を部品にして直す(W-08。一覧の L-01 の鋼材)。規格部品の鋼材は寸法表の出どころを保存して形を毎回作るので、穴や切り欠きを
 * 足せない。置いた鋼材 1 つを、同じ形の普通の部品文書(鋼材の出どころ steelStockSource を持つ。編集できる鋼材と同じ物)に替えて
 * 組立の部品のライブラリーへ抱き込み、配置の source を 'part' にする(元に戻す 1 回で戻る)。続けて組立内で編集に入る。
 *
 * - 部品文書は寸法表から作り直した物で、id だけ新しい系譜の id にする(steelEditablePart.ts の buildEditableSteelPart と同じ。
 *   同じ鋼材を 2 つ替えても別の定義になり、1 つずつ組立内で直せる)。保存の形は変えない(前からある欄だけ)。
 * - 配置の id・名前・材質・位置・外観は変えない: 部品表の呼び(配置の名前)と材質、形からの質量はそのまま。鋼材の一覧は部品文書の
 *   steelStockSource から同じ行に数える(model の steelStockList.ts)。
 * - 断る: ほかの操作の途中・部品を直している・鋼材でない(作れない・鋼材の出どころが無い)・付属(端のキャップなど)の組の
 *   持ち主(付属の付け直しは規格部品の寸法で決まるため)・系譜の id を作れない・抱き込めない・抱き込む間に組立が替わった。
 * - 梁の解析の入力が部材として指している鋼材は、替えると形の出どころ(部品の鍵)が替わってその解析が解けなくなる(model の
 *   standardBeamAdapter の changed-source)。断らないが、釦の下に押す前の知らせを出す(steelBeamInputCount)。
 */
import {
  buildStandardPartFromSource, embedPart, findComponent, replaceComponent, type AssemblyComponent, type AssemblyDocument,
  type EmbedPartResult, type PartDocument,
} from '@pointercad/model';

import type { AppState } from '../store/appState.js';
import { createPartLineageId } from '../store/documentIdentity.js';
import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { componentRotationBusy } from './componentRotationOpen.js';
import { editableFileName } from './steelEditablePart.js';

export type SteelToPartOutcome = 'editing' | 'converted' | 'busy' | 'notSteel' | 'accessories' | 'failed' | 'stale';

const operationBusy = (state: AppState): boolean => componentRotationBusy(state) || state.partEdit !== null;

/**
 * 保存した梁の解析の入力のうち、この配置を指している物の数(部材の occurrencePath などに配置の id が入る。数え方は model の
 * componentReferenceCount と同じく、記録の JSON に引用符つきの id が入るか)。
 */
export function steelBeamInputCount(document: AssemblyDocument, componentId: string): number {
  const quoted = JSON.stringify(componentId);
  return (document.beamAnalysisInputs?.analyses ?? []).filter((input) => JSON.stringify(input).includes(quoted)).length;
}

/** 寸法表から作り直した、鋼材の出どころを持つ部品文書。作れない・鋼材でない時は null。 */
function steelPartDocument(component: AssemblyComponent): PartDocument | null {
  if (component.source.kind !== 'standardPart') return null;
  let internalFailure = false;
  const document = buildStandardPartFromSource(component.source, () => { internalFailure = true; });
  if (internalFailure || document === null || document.solids.length === 0 || document.steelStockSource === undefined) return null;
  return document;
}

/**
 * 押した時の流れ。替えて組立内で編集に入れたら 'editing'、替えたが編集に入れなかったら 'converted'(替えたのは元に戻す 1 回で
 * 戻る)。ほかは断った理由で、何も変えない。
 */
export async function convertSteelComponentToPart(componentId: string,
  lineageId: () => string = createPartLineageId): Promise<SteelToPartOutcome> {
  const before = useAppStore.getState();
  const { assembly, assemblyLibrary: library } = before;
  if (assembly === null || operationBusy(before)) return 'busy';
  const component = findComponent(assembly, componentId);
  const built = component === undefined ? null : steelPartDocument(component);
  if (component === undefined || built === null) return 'notSteel';
  if ((assembly.accessorySets ?? []).some((record) => record.hostComponentId === componentId)) return 'accessories';
  const request = beginDocumentRequest('assembly.convertSteelComponent', before);
  let embedded: EmbedPartResult;
  try {
    // 安全な乱数が無くて系譜の id を作れない時は、共有の id に落とさずに断る(steelEditablePart.ts と同じ)。
    const document = { ...built, id: lineageId() };
    embedded = await embedPart(library, document, editableFileName(document), '');
  } catch {
    return request.isCurrent() ? 'failed' : 'stale';
  }
  const current = useAppStore.getState();
  if (!request.isCurrent() || operationBusy(current)) return 'stale';
  current.applyAssembly(replaceComponent(assembly, componentId, { ...component, source: { kind: 'part', partRef: embedded.partRef } }),
    embedded.library);
  return useAppStore.getState().beginAssemblyPartEdit(componentId) ? 'editing' : 'converted';
}
