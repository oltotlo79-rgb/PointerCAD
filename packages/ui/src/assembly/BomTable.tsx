import {
  BOM_COLUMN_IDS,
  BOM_SORT_KEYS,
  buildBom,
  type BomBody,
  type BomColumnId,
  type BomSortKey,
} from '@pointercad/model';
import { useState } from 'react';

import { t, type MessageKey } from '../i18n/t.js';
import { useAppStore } from '../store/useAppStore.js';
import { bomTableRows } from './bomTableRows.js';
import { BomCsvButton, BOM_SOURCE_LABELS } from './BomCsvButton.js';

const EMPTY_PART_KEYS: ReadonlyMap<string, string> = new Map();
const EMPTY_BODIES: ReadonlyMap<string, readonly BomBody[]> = new Map();

const COLUMN_LABEL_KEYS: Readonly<Record<BomColumnId, MessageKey>> = {
  number: 'assembly.bom.column.number',
  name: 'assembly.bom.column.name',
  quantity: 'assembly.bom.column.quantity',
  material: 'assembly.bom.column.material',
  mass: 'assembly.bom.column.mass',
  configuration: 'assembly.bom.column.configuration',
};

const SORT_LABEL_KEYS: Readonly<Record<BomSortKey, MessageKey>> = {
  number: 'assembly.bom.sort.number',
  name: 'assembly.bom.sort.name',
  quantity: 'assembly.bom.sort.quantity',
  mass: 'assembly.bom.sort.mass',
};

const MATERIAL_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  steel: 'material.steel',
  stainless: 'material.stainless',
  aluminum: 'material.aluminum',
  brass: 'material.brass',
  copper: 'material.copper',
  titanium: 'material.titanium',
  abs: 'material.abs',
  pc: 'material.pc',
  nylon: 'material.nylon',
  acrylic: 'material.acrylic',
  pla: 'material.pla',
  glass: 'material.glass',
  rubber: 'material.rubber',
  'wood-hinoki': 'material.wood-hinoki',
  'wood-sugi': 'material.wood-sugi',
  'wood-oak': 'material.wood-oak',
  'wood-walnut': 'material.wood-walnut',
  'wood-teak': 'material.wood-teak',
  'wood-maple': 'material.wood-maple',
};

function isBomSortKey(value: string): value is BomSortKey {
  return BOM_SORT_KEYS.some((key) => key === value);
}

export function materialLabel(materialId: string, fallback: string): string {
  const key = MATERIAL_LABEL_KEYS[materialId];
  return key === undefined ? fallback : t(key);
}

/** 右の既存プロパティ区画へ置く部品表。設定変更は通常のUndo 1段として確定する。 */
export function BomTable(): React.JSX.Element {
  const document = useAppStore((state) => state.assembly);
  const view = useAppStore((state) => state.assemblyView);
  const selection = useAppStore((state) => state.selection);
  const library = useAppStore((state) => state.assemblyLibrary);
  const [showStandard, setShowStandard] = useState(false);

  if (document === null) return <></>;
  const currentView = view?.sourceDocument === document ? view : null;
  const rows = buildBom(document, {
    partKeys: currentView?.resolved.partKeys ?? EMPTY_PART_KEYS,
    bodies: currentView?.bodies ?? EMPTY_BODIES,
    documents: library.parts,
  }, document.bom);
  const tableRows = bomTableRows(rows, selection, materialLabel);
  const hasVisibleColumns = document.bom.columns.length > 0 || showStandard;
  const requiresCatalog = document.components.some(({ source, suppressed }) =>
    !suppressed && source.kind === 'standardPart' && source.catalog === 'catalogItem');
  const catalogPending = requiresCatalog && currentView === null;
  const catalogWaiting = catalogPending ? t('assembly.bom.csv.waitingForCatalog') : undefined;
  const catalogWaitingGuide = catalogPending ? t('assembly.bom.csv.waitingForCatalogGuide') : undefined;

  const applySettings = (next: typeof document.bom): void => {
    useAppStore.getState().applyAssembly({ ...document, bom: next });
  };

  return (
    <section className="pcad-section pcad-bom">
      <h3 className="pcad-section__title">{t('assembly.bom.title')}</h3>
      <div className="pcad-bom__settings">
        <label className="pcad-bom__sort">
          <span>{t('assembly.bom.sort')}</span>
          <select
            value={document.bom.sortBy}
            aria-label={t('assembly.bom.sort')} title={t('assembly.guide.bomSort')}
            onChange={(event) => {
              if (isBomSortKey(event.target.value)) {
                applySettings({ ...document.bom, sortBy: event.target.value });
              }
            }}
          >
            {BOM_SORT_KEYS.map((sortKey) => (
              <option key={sortKey} value={sortKey}>{t(SORT_LABEL_KEYS[sortKey])}</option>
            ))}
          </select>
        </label>
        <fieldset className="pcad-bom__columns">
          <legend>{t('assembly.bom.columns')}</legend>
          {BOM_COLUMN_IDS.map((column) => (
            <label key={column}>
              <input
                type="checkbox"
                title={t('assembly.guide.bomColumn').replace('{column}', t(COLUMN_LABEL_KEYS[column]))} checked={document.bom.columns.includes(column)}
                onChange={(event) => {
                  const columns = BOM_COLUMN_IDS.filter((candidate) =>
                    candidate === column ? event.target.checked : document.bom.columns.includes(candidate));
                  applySettings({ ...document.bom, columns });
                }}
              />
              <span>{t(COLUMN_LABEL_KEYS[column])}</span>
            </label>
          ))}
          <label>
            <input type="checkbox" checked={showStandard} title={t('assembly.bom.showStandardGuide')}
              onChange={(event) => { setShowStandard(event.currentTarget.checked); }} />
            <span>{t('assembly.bom.showStandard')}</span>
          </label>
        </fieldset>
        <label className="pcad-bom__expand">
          <input
            type="checkbox"
            title={t('assembly.guide.bomExpand')} checked={document.bom.expandSubAssemblies}
            onChange={(event) => {
              applySettings({ ...document.bom, expandSubAssemblies: event.target.checked });
            }}
          />
          <span>{t('assembly.bom.expandSubAssemblies')}</span>
        </label>
      </div>

      {requiresCatalog ? <p role="status" className="pcad-status-line pcad-bom__status" title={catalogWaitingGuide}>
        {catalogWaiting}</p> : null}
      {tableRows.length === 0 ? null : <BomCsvButton document={document} rows={tableRows} columns={document.bom.columns}
        labels={COLUMN_LABEL_KEYS} requiresCatalog={requiresCatalog} disabled={catalogPending} />}

      {tableRows.length === 0 ? (
        <p className="pcad-bom__empty">{t('assembly.bom.empty')}</p>
      ) : !hasVisibleColumns ? (
        <p className="pcad-bom__empty">{t('assembly.bom.noColumns')}</p>
      ) : (
        <div className="pcad-bom__scroll">
          <table className="pcad-bom__table">
            <thead>
              <tr>
                {document.bom.columns.map((column) => (
                  <th key={column} scope="col">{t(COLUMN_LABEL_KEYS[column])}</th>
                ))}
                {showStandard ? BOM_SOURCE_LABELS.map((key) => <th key={key} scope="col">{t(key)}</th>) : null}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row) => (
                <tr
                  key={row.key}
                  className={row.active ? 'pcad-bom__row pcad-bom__row--active' : 'pcad-bom__row'}
                  aria-selected={row.active}
                  tabIndex={0}
                  onClick={() => {
                    useAppStore.getState().setSelection(row.componentIds);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      useAppStore.getState().setSelection(row.componentIds);
                    }
                  }}
                >
                  {document.bom.columns.map((column) => (
                    <td key={column} title={column === 'mass' ? row.massTitle : undefined}>{row.cells[column]}</td>
                  ))}
                  {showStandard ? <>
                    <td>{row.standardCells?.[0] ?? ''}</td>
                    <td>{row.standardCells?.[1] ?? ''}</td>
                  </> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
