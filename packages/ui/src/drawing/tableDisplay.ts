import { drawingDimensionContext } from '@pointercad/model';
import { balloon, bomTable, tableLayout, createPaperFrame, holeTable, paperSizeOf, parameterTable, resolveStyle, revisionTable,
  type BalloonCircle, type BomColumnId, type DrawingDocument, type DrawingRenderElement,
  type DrawingTable, type InkBounds, type OutlinedText, type TableGeometry } from '@pointercad/drawing';
import { BOM_COLUMN_IDS, resolveDrawingAnnotationTarget, type DrawingSourceLibrary, type DrawingSourceResolution } from '@pointercad/model';
import { steelStockIssueText } from '../assembly/steelStockCsvExport.js';
import { materialLabel } from '../assembly/BomTable.js';
import { formatBomMass, mechanicalBomPrintName } from '../assembly/bomTableRows.js';
import { t } from '../i18n/t.js';
import { steelShapeLabelKey } from '../assembly/standardPartPicker.js';
import { drawingNoteGeometryElement } from './noteDisplay.js';
import { drawingTableRowOwner } from './drawingSelection.js';
import { drawingParameterRows } from './drawingNoteFields.js';
import { isParameterTableScope } from './drawingTableKinds.js';


export interface DrawingTableDisplay {
  readonly id: string;
  readonly bounds: InkBounds;
  readonly rowHeights: readonly number[];
  readonly rowComponentIds: readonly (readonly string[])[];
}
export interface DrawingTablesDisplay {
  readonly elements: readonly DrawingRenderElement[];
  readonly items: readonly DrawingTableDisplay[];
  readonly unresolved: readonly string[];
  readonly paperOverflows?: ReadonlySet<string>;
}

export function drawingTableNotices(display: DrawingTablesDisplay, source: DrawingSourceResolution | null): readonly string[] {
  const messages: string[] = [];
  if (display.paperOverflows?.size) messages.push(t('drawing.error.tableOverflow'));
  if (display.unresolved.some((id) => display.paperOverflows?.has(id) !== true && source?.holeTableErrors?.has(id) !== true)) {
    messages.push(t('drawing.table.unresolved'));
  }
  for (const id of display.unresolved) {
    const error = source?.holeTableErrors?.get(id);
    if (error !== undefined) messages.push(error);
  }
  return [...new Set(messages)];
}
function isBomColumn(value: string): value is BomColumnId { return BOM_COLUMN_IDS.some((id) => id === value); }
function numericOption(table: DrawingTable, key: string, fallback: number): number {
  const value = table.options[key];
  return value === undefined ? fallback : typeof value === 'number' ? value : NaN;
}
function tableElements(table: DrawingTable, geometry: TableGeometry): readonly DrawingRenderElement[] {
  const elements: DrawingRenderElement[] = [0.5, 0.25].map((width, index) => ({ ownerId: table.id, layerId: table.layerId,
    style: { ...table.style, lineWidth: width }, texts: index === 0 && table.kind !== 'bom' ? geometry.texts : [],
    curves: geometry.lines.filter((line) => line.widthMm === width).map((line) => ({ kind: 'segment', from: line.from, to: line.to })) }));
  if (table.kind === 'bom') {
    // textsは行順。行の境界を一度ずつ進め、長い部品表でも二重走査しない。
    let row = 0, bottom = table.position[1] - (geometry.rowHeights[0] ?? 0);
    for (const text of geometry.texts) {
      while (row + 1 < geometry.rowHeights.length && text.position[1] <= bottom) bottom -= geometry.rowHeights[++row];
      elements.push({ ownerId: drawingTableRowOwner(table.id, row), layerId: table.layerId, style: table.style, texts: [text] });
    }
  }
  return elements;
}

/** 出現(入れ子は「親/子」の id)が部品表の行に属するか。道を持たない行は部品の id で照らす。 */
function occurrenceBelongsToRow(row: NonNullable<DrawingSourceResolution['bomRows']>[number], id: string): boolean {
  const paths = row.occurrencePaths?.filter((path) => path.length > 0) ?? [];
  if (paths.length === 0) return row.componentIds.includes(id);
  return paths.some((path) => {
    const known = path.join('/');
    return id === known || id.startsWith(`${known}/`);
  });
}

/** 風船の番号に使う部品表の行: 選んだ出現が全部属する行(S-04)。 */
export function drawingBomRowsForOccurrences(source: DrawingSourceResolution | null, ids: readonly string[]) {
  return source?.bomRows?.filter((row) => ids.length > 0 && ids.every((id) => occurrenceBelongsToRow(row, id))) ?? [];
}

/** 用紙・PDF・SVG・画像・印刷へ同じ表と風船を渡す。集計行は保存文書へ戻さない(係数の表の行も、library の元の部品から作る)。 */
export function displayDrawingTables(document: DrawingDocument, source: DrawingSourceResolution | null,
  library: DrawingSourceLibrary, outline: (text: string, size: number) => OutlinedText): DrawingTablesDisplay {
  const elements: DrawingRenderElement[] = [], items: DrawingTableDisplay[] = [], unresolved: string[] = [];
  const paper = paperSizeOf(document.sheet.paperSizeId);
  if (paper === undefined) return { elements, items, unresolved: document.tables.map((table) => table.id) };
  const bounds = createPaperFrame(paper).inner;
  const paperOverflows = new Set<string>();
  const measureText = (text: string, size: number) => outline(text, size).metrics;
  for (const table of document.tables) {
    let geometry: TableGeometry | null = null;
    let rowComponentIds: readonly (readonly string[])[] = [];
    const common = { position: table.position, bounds, measureText, reportPaperOverflow: () => { paperOverflows.add(table.id); },
      textHeightMm: numericOption(table, 'textHeight', document.sheet.textHeight ?? 3.5), rowHeightMm: numericOption(table, 'rowHeight', 7) };
    if (table.kind === 'bom' && table.options.stockList === true && source?.steelStockList !== undefined) {
      const stock = source.steelStockList;
      const headings = [t('assembly.steel.shape'), t('assembly.steel.material'), t('assembly.steel.csv.productStandard'),
        `${t('assembly.steel.stockLength')} (mm)`, t('assembly.steel.quantity'), `${t('assembly.steel.finishedLength')} (mm)`];
      const rows = stock.rows.map((row) => [`${t(steelShapeLabelKey(row.product.catalog, row.product.materialGrade))} ${row.product.size}`, row.product.materialGrade,
        `${row.product.productStandard} / ${row.product.materialStandard}\n${t('assembly.steel.csv.catalogRevision')}: ${row.catalogRevision}\n${t('assembly.steel.csv.generatorRevision')}: ${row.generatorRevision}`, String(row.lengthMm), String(row.quantity),
        row.finishedLengthMm === null ? t('assembly.steel.finishedUnknown') : String(row.finishedLengthMm)]);
      rows.push(...stock.issues.map((issue) => [t('assembly.steel.csv.omitted'), '', '', '', '', steelStockIssueText(issue)]));
      geometry = tableLayout({ ...common, columns: headings.map((heading, index) => ({ heading,
        widthMm: [30, 22, 38, 24, 14, 42][index] ?? 42 })), rows });
      rowComponentIds = stock.rows.map((row) => row.componentIds);
    } else if (table.kind === 'bom' && table.options.stockList !== true && source?.bomRows !== undefined) {
      const columns = table.columns.filter(isBomColumn);
      const direction = table.options.direction ?? 'bottomToTop', sortBy = table.options.sortBy ?? 'number';
      if (columns.length === table.columns.length && (direction === 'bottomToTop' || direction === 'topToBottom')
        && (sortBy === 'number' || sortBy === 'name' || sortBy === 'quantity' || sortBy === 'mass')) {
        const columnWidths: Partial<Record<BomColumnId, number>> = {};
        for (const id of columns) if (table.options[`width.${id}`] !== undefined) columnWidths[id] = numericOption(table, `width.${id}`, NaN);
        // 部品表の画面と同じ決まり: 材質の無い族の部品で行が密度の材質を持たない時は行の材質の表示(統括 22:5x の (d))。
        const rows = source.bomRows.map((row) => {
          const displayName = mechanicalBomPrintName(row);
          return { ...row, materialName: row.catalogMaterialLabel ?? materialLabel(row.materialId, row.materialName),
            ...(displayName === undefined ? {} : { displayName }) };
        });
        const bom = bomTable({ ...common, rows, columns, direction, sortBy, columnWidths,
          sortDescending: table.options.sortDescending === true, formatMass: formatBomMass, unknownMassText: '',
          headings: { number: t('assembly.bom.column.number'), name: t('assembly.bom.column.name'),
            quantity: t('assembly.bom.column.quantity'), material: t('assembly.bom.column.material'),
            mass: t('assembly.bom.column.mass'), configuration: t('assembly.bom.column.configuration') } });
        geometry = bom;
        const shown = [...new Set(source.dimensionInstances?.flatMap((instance) =>
          instance.componentId === undefined ? [] : [instance.componentId]) ?? [])];
        rowComponentIds = bom?.rowKeys.map((key) => {
          const row = source.bomRows?.find((candidate) => candidate.rowKey === key);
          return row === undefined ? [] : shown.length === 0 ? row.componentIds : shown.filter((id) => occurrenceBelongsToRow(row, id));
        }) ?? [];
      }
    } else if (table.kind === 'revision' && (table.rows ?? []).every((row) => row.length === 4)) {
      geometry = revisionTable({ ...common, rows: (table.rows ?? []).map((row) => ({ revision: row[0], date: row[1], description: row[2], approvedBy: row[3] })),
        headings: { revision: t('drawing.table.revision'), date: t('drawing.table.date'),
          description: t('drawing.table.description'), approvedBy: t('drawing.table.approvedBy') } });
    } else if (table.kind === 'parameter' && isParameterTableScope(table.options.scope)) {
      const rows = drawingParameterRows(document, library, table.options.scope);
      if (rows !== null) geometry = parameterTable({ ...common, rows, headings: { name: t('parameterPanel.nameLabel'),
        value: t('drawing.table.parameterValue'), unit: t('parameterPanel.unitLabel'), description: t('parameterPanel.descriptionLabel') } });
    } else if (table.kind === 'hole') {
      const holes = source?.holeTables?.get(table.id);
      const viewId = table.options.viewId;
      if (holes?.ok === true && source !== null && typeof viewId === 'string') {
        const callouts = holes.rows.map((row, index) => {
          const target = resolveDrawingAnnotationTarget({ kind: 'point', viewId, paperPoint: [0, 0], modelPoint: row.center },
            document, drawingDimensionContext(source));
          const metrics = measureText(row.symbol, common.textHeightMm);
          if (target === null || metrics === null) return null;
          const width = metrics.inkBounds.right - metrics.inkBounds.left;
          const height = metrics.inkBounds.top - metrics.inkBounds.bottom;
          // 記号は実字体の幅で紙内へ置く。穴の座標は移動させない。
          return { rowId: row.id, target, position: [
            Math.max(bounds.left + 2, Math.min(bounds.right - width - 2, target[0] + 8)),
            Math.max(bounds.bottom + 2, Math.min(bounds.top - height - 2, target[1] + 8 + index * common.textHeightMm * 1.4)),
          ] as const };
        });
        if (callouts.every((item) => item !== null)) {
          const result = holeTable({ ...common, rows: holes.rows, callouts,
            headings: { symbol: t('drawing.table.symbol'), x: 'X', y: 'Y', diameter: t('drawing.table.diameter'), depth: t('drawing.table.depth') },
            throughText: t('drawing.table.through'), formatLength: (value) => String(Number(value.toFixed(3))) });
          geometry = result;
          if (result !== null) for (const callout of result.callouts) {
            elements.push({ ...drawingNoteGeometryElement({ id: table.id, layerId: table.layerId, style: table.style }, callout.geometry), viewId });
          }
        }
      }
    }
    if (geometry === null) { unresolved.push(table.id); continue; }
    elements.push(...tableElements(table, geometry));
    items.push({ id: table.id, rowComponentIds, rowHeights: geometry.rowHeights,
      bounds: { left: table.position[0], right: table.position[0] + geometry.widthMm,
        top: table.position[1], bottom: table.position[1] - geometry.heightMm } });
  }
  const occupied: BalloonCircle[] = [];
  for (const item of document.balloons) {
    const matches = drawingBomRowsForOccurrences(source, item.componentIds);
    const target = item.sourceTarget === undefined ? item.leader[0] : source === null ? null
      : resolveDrawingAnnotationTarget(item.sourceTarget, document, drawingDimensionContext(source));
    const geometry = matches.length !== 1 || target == null ? null : balloon({ itemNumber: matches[0].number,
      bomNumbers: new Set(source?.bomRows?.map((row) => row.number)), position: item.position, target,
      targetKind: item.targetKind ?? 'edge', heightMm: document.sheet.textHeight ?? 3.5, occupied, measureText });
    if (geometry === null) { unresolved.push(item.id); continue; }
    const { center, radius } = geometry.circle;
    if (center[0] - radius < bounds.left || center[0] + radius > bounds.right
      || center[1] - radius < bounds.bottom || center[1] + radius > bounds.top) { unresolved.push(item.id); continue; }
    if (resolveStyle(item, document.layers)?.visible === true) occupied.push({ center, radius });
    elements.push({ ownerId: item.id, layerId: item.layerId, style: item.style,
      curves: [{ kind: 'arc', ...geometry.circle }, ...geometry.lines.map((line) => ({ kind: 'segment' as const, ...line }))], texts: [geometry.text],
      fills: geometry.arrow === null ? [] : [{ fillRule: 'nonzero', subpaths: [{ commands: [
        { kind: 'M', to: geometry.arrow.points[0] }, { kind: 'L', to: geometry.arrow.points[1] },
        { kind: 'L', to: geometry.arrow.points[2] }, { kind: 'Z' }] }] }] });
    if (geometry.dot !== null) elements.push({ ownerId: item.id, layerId: item.layerId,
      style: { ...item.style, lineWidth: geometry.dot.radius }, curves: [{ kind: 'arc', center: geometry.dot.center,
        radius: geometry.dot.radius / 2, startAngle: 0, endAngle: 2 * Math.PI }] });
    items.push({ id: item.id, bounds: { left: center[0] - radius, right: center[0] + radius,
      top: center[1] + radius, bottom: center[1] - radius }, rowHeights: [], rowComponentIds: [item.componentIds] });
  }
  return { elements, items, unresolved, ...(paperOverflows.size === 0 ? {} : { paperOverflows }) };
}
