import type { PartFileDeps } from '../../file/partFile.js';
import type { EditToolReadiness } from '../../sketch/editCommands.js';
import type { AppState } from '../../store/appState.js';
import { activeDocumentKind } from '../../store/documentKind.js';
import { useAppStore } from '../../store/useAppStore.js';
import { assemblyBuildReadiness, chooseAssemblyBuild } from './assemblyToolActions.js';
import { runNewAssembly } from './fileToolbarActions.js';

/**
 * 規格品の入口(X-01)を押せるか。組立では「組む」の「規格部品」と同じ条件(配置や合致の途中・計算中は断る)。
 * 部品では新しいアセンブリを作ってから開くので断らない。組立の中の部品を編集している間は、編集を黙って閉じないよう断る。
 * 部品で計算中・打ちかけの入力でも断らないのは、今の「新しいアセンブリ」(fileToolbarActions.tsx の runNewAssembly)と同じ扱いにそろえるため。
 */
export function standardPartsEntryReadiness(state: AppState): EditToolReadiness {
  if (state.partEdit !== null) return { ready: false, reasonKey: 'command.unavailable.partEditCatalog' };
  if (activeDocumentKind(state) !== 'assembly') return { ready: true, reasonKey: null };
  const readiness = assemblyBuildReadiness(state, 'placeStandardPart');
  return readiness.ready || !state.isComputing ? readiness : { ready: false, reasonKey: 'command.unavailable.computing' };
}

/**
 * 規格品の窓を開く。組立ではそのまま開く。部品では新しいアセンブリを作り(未保存の変更がある時は、今の新しいアセンブリと
 * 同じ確かめの窓を通す)、作れた時だけ窓を開く。確かめで取り消した時は部品のまま何も変えない。窓が開いたかを返す。
 */
export async function openStandardPartsEntry(deps?: PartFileDeps): Promise<boolean> {
  const openPicker = (): boolean => {
    chooseAssemblyBuild('placeStandardPart');
    return useAppStore.getState().standardPartPickerOpen;
  };
  if (activeDocumentKind(useAppStore.getState()) === 'assembly') return openPicker();
  let opened = false;
  await runNewAssembly(deps, { openStandardPartPicker: true, onCreated: () => {
    opened = useAppStore.getState().standardPartPickerOpen;
  } });
  return opened;
}
