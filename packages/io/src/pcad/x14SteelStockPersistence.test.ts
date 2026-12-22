import { expressionValueFromNumber as expression } from '@pointercad/expression';
import { createKernelApi } from '@pointercad/kernel';
import { loadOcctForNode } from '@pointercad/kernel/testing/occt-node';
import {
  assemblySchemaWithoutWorkerPoses, DRIVE_RECORDS_SCHEMA,
  addComponent, buildBom, buildStandardPartFromSource, buildSteelStockList, catalogItemRejection, createAssemblyDocument,
  createCatalogItemSource, createComponentFor, createDirectKernelBridge, PRODUCT_CATALOG_REGISTRY, recomputePart, resolveAssembly,
  type AssemblyDocument, type BomRow, type SolidBody, type SteelStockList,
} from '@pointercad/model';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { readPcadaFile, writePcadaFile } from './pcadFile.js';

interface Specimen {
  readonly family: string;
  readonly item: string;
  readonly input: Readonly<Record<string, string>>;
}

type Family = NonNullable<ReturnType<typeof PRODUCT_CATALOG_REGISTRY.loaded>>;

const round: Specimen = { family: 'steel-stock-round-bars', item: 'round-SS400-28', input: { length: '250+50' } };
const road: Specimen = { family: 'steel-road-plate-measured', item: 'road-plate-19-1524-3048', input: { holes: '[[0,0,30]]' } };
const checker: Specimen = { family: 'steel-checker-plate-measured', item: 'checker-plate-2.3-914-1829-uncoated',
  input: { treads: '[12,8,6,2,300,600,0,0,300,45]' } };
const expanded: Specimen = { family: 'steel-stock-expanded-sheets', item: 'expanded-0c9ed2a2a654650f',
  input: { longAxis: '表記の2番目の辺', phaseLong: '0', phaseShort: '0', bondLength: '4', tiltDegrees: '879/60' } };
const options = { savedAt: '2026-12-14T00:00:00.000Z' };
const bridge = createDirectKernelBridge(createKernelApi(loadOcctForNode));
beforeAll(async () => { await loadOcctForNode(); }, 180_000);
afterAll(() => { bridge.dispose(); });

function specimenRow(specimen: Specimen): { family: Family; row: Family['rows'][number] } {
  const family = PRODUCT_CATALOG_REGISTRY.loaded(specimen.family);
  const row = family?.rows.find(({ key }) => key === specimen.item);
  if (family === undefined || row === undefined) throw new Error(`Missing X-14 acceptance source: ${specimen.item}`);
  return { family, row };
}

function placeSpecimen(assembly: AssemblyDocument, specimen: Specimen, index: number): AssemblyDocument {
  const { family, row } = specimenRow(specimen);
  const source = createCatalogItemSource(family, row, specimen.input);
  expect(catalogItemRejection(source, PRODUCT_CATALOG_REGISTRY)).toBeNull();
  const component = createComponentFor(assembly, source, { partName: family.partName(row, specimen.input),
    placement: { position: [expression(index * 4000), expression(35), expression(5)],
      rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } });
  return addComponent(assembly, { ...component, ...(row.densityMaterialId === undefined ? {} : { materialId: row.densityMaterialId }) });
}

function extent(body: SolidBody, axis: 0 | 1 | 2): number {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  const positions = body.mesh.positions;
  for (let n = axis; n < positions.length; n += 3) {
    low = Math.min(low, positions[n]);
    high = Math.max(high, positions[n]);
  }
  return high - low;
}

function topProjectionContains(body: SolidBody, x: number, y: number): boolean {
  const origin = body.coordinateFrame?.origin ?? [0, 0, 0];
  const px = x - origin[0];
  const py = y - origin[1];
  const { indices, positions } = body.mesh;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
    const abX = positions[b] - positions[a], abY = positions[b + 1] - positions[a + 1];
    const acX = positions[c] - positions[a], acY = positions[c + 1] - positions[a + 1];
    const determinant = abX * acY - abY * acX;
    if (Math.abs(determinant) < 1e-8) continue;
    const ax = px - positions[a], ay = py - positions[a + 1];
    const u = (ax * acY - ay * acX) / determinant;
    const v = (abX * ay - abY * ax) / determinant;
    if (u >= -1e-8 && v >= -1e-8 && u + v <= 1 + 1e-8) return true;
  }
  return false;
}

function raisedCheckerCorner(body: SolidBody): boolean {
  const origin = body.coordinateFrame?.origin ?? [0, 0, 0];
  const positions = body.mesh.positions;
  for (let n = 0; n < positions.length; n += 3) {
    const x = positions[n] + origin[0];
    const y = positions[n + 1] + origin[1];
    const z = positions[n + 2] + origin[2];
    if (x >= -457.01 && x < -447 && y >= -914.51 && y < -904.5 && z > 3.3) return true;
  }
  return false;
}

function expectPhysicalStock(bodies: readonly SolidBody[]): void {
  const [bar, plate, tread, mesh] = bodies;
  expect(extent(bar, 0)).toBeCloseTo(28, 3);
  expect(extent(bar, 2)).toBeCloseTo(300, 3);
  expect(bar.volume).toBeCloseTo(Math.PI * 14 ** 2 * 300, 3);
  expect(plate.volume).toBeCloseTo(19 * (1524 * 3048 - Math.PI * 15 ** 2), 2);
  expect(topProjectionContains(plate, 0, 0)).toBe(false);
  expect(topProjectionContains(plate, 16, 0)).toBe(true);
  expect(extent(tread, 0)).toBeCloseTo(914, 3);
  expect(extent(tread, 1)).toBeCloseTo(1829, 3);
  expect(extent(tread, 2)).toBeCloseTo(4.3, 3);
  expect(tread.volume).toBeGreaterThan(914 * 1829 * 2.3);
  expect(raisedCheckerCorner(tread)).toBe(true);
  expect(extent(mesh, 0)).toBeCloseTo(1829, 2);
  expect(extent(mesh, 1)).toBeCloseTo(914, 2);
  expect(extent(mesh, 2)).toBeGreaterThan(1.2);
  expect(topProjectionContains(mesh, 30.5, 12)).toBe(true);
  expect(topProjectionContains(mesh, 45.75, 12)).toBe(false);
}

it('実測鋼材を実形へ復元し、丸鋼だけを切断に、全品を部品表に保持する（X-14）', async () => {
  const samples = [round, road, checker, expanded];
  await PRODUCT_CATALOG_REGISTRY.ensure(samples.map(({ family }) => family));
  const document = samples.reduce(placeSpecimen, createAssemblyDocument('鋼材の寸法と保存'));
  const bytes = await writePcadaFile(document, options);
  const opened = await readPcadaFile(bytes);
  if (!opened.ok) throw new Error(opened.error.code);
  expect(opened.document).toEqual(document);
  expect(await writePcadaFile(opened.document, options)).toEqual(bytes);
  const assembly = resolveAssembly(opened.document, { standardPart: buildStandardPartFromSource });
  expect(assembly.errors).toEqual([]);
  const measured = new Map<string, readonly SolidBody[]>();
  const physical: SolidBody[] = [];
  for (const [index, component] of opened.document.components.entries()) {
    const key = assembly.partKeys.get(component.id);
    const part = component.source.kind === 'standardPart' ? buildStandardPartFromSource(component.source) : null;
    if (key === undefined || !assembly.parts.has(key) || part === null) throw new Error(`Could not resolve ${component.id}`);
    expect(assembly.placements.get(component.id)?.position).toEqual([index * 4000, 35, 5]);
    const { family, item } = samples[index];
    console.info('[X-14 stock recompute]', { phase: 'start', family, item });
    const startedAt = performance.now();
    try {
      const result = await recomputePart(part, bridge, { partId: key });
      expect(result.errors).toEqual([]);
      expect(result.cancelled).toBe(false);
      expect(result.bodies).toHaveLength(1);
      const body = result.bodies[0];
      if (body?.isValid !== true) {
        console.error('[X-14 stock body]', {
          family, item, component: component.id, feature: body?.featureId, kind: body?.bodyKind,
          triangles: body?.mesh.triangleCount, volume: String(body?.volume), faces: body?.faces.length,
        });
      }
      expect(body?.isValid).toBe(true);
      expect(body?.bodyKind).toBe('solid');
      measured.set(key, result.bodies);
      physical.push(body);
    } finally {
      const elapsedMs = performance.now() - startedAt;
      try {
        await bridge.releasePart(key);
      } finally {
        console.info('[X-14 stock recompute]', {
          phase: 'end', family, item, elapsedMs, releaseMs: performance.now() - startedAt - elapsedMs,
        });
      }
    }
  }
  expectPhysicalStock(physical);
  const bom = buildBom(opened.document, { partKeys: assembly.partKeys, bodies: measured });
  expect(bom).toHaveLength(4);
  expect(bom.find(row => row.name.includes('丸鋼'))).toMatchObject({
    quantity: 1, catalogMaterialLabel: 'SS400',
  } satisfies Required<Pick<BomRow, 'quantity' | 'catalogMaterialLabel'>>);
  expect(bom.find(row => row.name.includes('敷板'))).toMatchObject({
    quantity: 1, catalogMaterialLabel: '鋼種未公表', massEach: null,
  } satisfies Required<Pick<BomRow, 'quantity' | 'catalogMaterialLabel' | 'massEach'>>);
  expect(bom.find(row => row.name.includes('縞板'))?.massEach).toBeGreaterThan(0);
  const cutting = buildSteelStockList(opened.document);
  expect(cutting.rows).toEqual([]);
  expect(cutting.catalogRows).toHaveLength(1);
  expect(cutting.catalogRows[0]).toMatchObject({
    itemKey: round.item, materialLabel: 'SS400', lengthMm: 300, quantity: 1, totalLengthMm: 300,
  } satisfies Pick<SteelStockList['catalogRows'][number],
    'itemKey' | 'materialLabel' | 'lengthMm' | 'quantity' | 'totalLengthMm'>);
}, 180_000);

const referenceTube: Specimen = { family: 'steel-stock-rect-tubes', item: 'd-ff49790053f16b56', input: { length: '50' } };
const measuredTube: Specimen = { ...referenceTube, input: { ...referenceTube.input, measurements: '[4,2]' } };
const otherTube: Specimen = { ...referenceTube, item: 'd-5f19ca7c2a0482f7' };

async function reopened(document: AssemblyDocument): Promise<AssemblyDocument> {
  const opened = await readPcadaFile(await writePcadaFile(document, options));
  if (!opened.ok) throw new Error(opened.error.code);
  return opened.document;
}

function buildTube(component: AssemblyDocument['components'][number] | undefined) {
  if (component?.source.kind !== 'standardPart') throw new Error('Expected the saved tube catalog source');
  const part = buildStandardPartFromSource(component.source);
  if (part === null) throw new Error('Could not rebuild the saved tube');
  return { source: component.source, part };
}

it('角鋼管の角の実測値の有無を、開き直した部品・部品表・切断の一覧で分けて保つ（X-14）', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([referenceTube.family]);
  const document = [referenceTube, measuredTube, otherTube].reduce(placeSpecimen, createAssemblyDocument('角鋼管の角半径'));
  const opened = await reopened(document);
  // 実測値を保存した文書だけ、書く時に版が上がる(次の検査)。ほかの中身は書く前と同じ。
  expect(opened).toEqual({ ...document, schemaVersion: DRIVE_RECORDS_SCHEMA });
  expect(await writePcadaFile(opened, options)).toEqual(await writePcadaFile(document, options));

  const [savedReference, savedMeasurement, savedOtherSize] = opened.components.map(buildTube);
  expect(savedReference).toEqual(buildTube(document.components[0]));
  expect(savedReference.source.options).not.toHaveProperty('measurements');
  expect(savedMeasurement.source.options.measurements).toBe('[4,2]');
  expect(savedMeasurement).toEqual(buildTube(document.components[1]));
  expect(savedMeasurement.part.sketches).not.toEqual(savedReference.part.sketches);
  expect(savedOtherSize.source.options).toMatchObject({ item: otherTube.item, length: referenceTube.input.length });
  expect(savedOtherSize.source.options).not.toHaveProperty('measurements');

  const { family, row } = specimenRow(measuredTube);
  const edited = createCatalogItemSource(family, row, { ...savedMeasurement.source.options, measurements: '[5,2]' });
  expect(catalogItemRejection(edited, PRODUCT_CATALOG_REGISTRY)).toBeNull();
  expect(edited.options).toEqual({ ...savedMeasurement.source.options, measurements: '[5,2]' });
  expect(buildStandardPartFromSource(edited)?.sketches).not.toEqual(savedMeasurement.part.sketches);

  const referenceGeometry = row.steelStock?.geometry;
  const otherGeometry = specimenRow(otherTube).row.steelStock?.geometry;
  expect(referenceGeometry).not.toBe('measured');
  const assembly = resolveAssembly(opened, { standardPart: buildStandardPartFromSource });
  expect(assembly.errors).toEqual([]);
  const bom = buildBom(opened, { partKeys: assembly.partKeys, bodies: new Map<string, readonly SolidBody[]>() });
  expect(bom.map(({ quantity, standardDetails }) => [quantity, standardDetails?.steelStock?.stock.geometry,
    standardDetails?.steelStock?.sectionOptions.map(({ key, value }) => [key, value])])).toEqual([
    [1, referenceGeometry, []], [1, 'measured', [['measurements', '[4,2]']]], [1, otherGeometry, []],
  ]);
  const cutting = buildSteelStockList(opened).catalogRows;
  expect(cutting).toHaveLength(3);
  expect(cutting.filter(({ itemKey }) => itemKey === referenceTube.item)
    .map(({ steelStock, lengthMm, quantity }) => [steelStock?.stock.geometry, lengthMm, quantity])
    .sort(([left], [right]) => String(left).localeCompare(String(right))))
    .toEqual([['measured', 50, 1], [referenceGeometry, 50, 1]]);
  expect(cutting.find(({ itemKey }) => itemKey === otherTube.item)?.lengthMm).toBe(50);
});

it('角の実測値を使った組立だけを新しい版で書き、使っていない組立の版は変えない（X-14）', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([referenceTube.family]);
  const plain = [referenceTube, otherTube].reduce(placeSpecimen, createAssemblyDocument('角鋼管'));
  const measured = placeSpecimen(plain, measuredTube, 2);
  expect(plain.schemaVersion).toBeLessThan(DRIVE_RECORDS_SCHEMA);
  expect(measured.schemaVersion).toBe(plain.schemaVersion);
  expect(await reopened(plain)).toEqual(plain);
  expect((await reopened(measured)).schemaVersion).toBe(DRIVE_RECORDS_SCHEMA);
  expect([plain, measured].map(assemblySchemaWithoutWorkerPoses)).toEqual([plain.schemaVersion, DRIVE_RECORDS_SCHEMA]);
});

it('角の実測値を入れた角鋼管が、入れた角の肉どおりの体積の立体 1 つになる（X-14）', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([measuredTube.family]);
  const { part } = buildTube(placeSpecimen(createAssemblyDocument('角鋼管の立体'), measuredTube, 0).components[0]);
  const partId = 'measured-rect-tube';
  try {
    const result = await recomputePart(part, bridge, { partId });
    expect(result.errors).toEqual([]);
    expect(result.bodies).toHaveLength(1);
    const [body] = result.bodies;
    expect([body.isValid, body.bodyKind]).toEqual([true, 'solid']);
    expect([extent(body, 0), extent(body, 1), extent(body, 2)].map((size) => Number(size.toFixed(3)))).toEqual([30, 50, 50]);
    // 外 30×50、板厚 1.6 の中空の四角から、外側 R4 と内側 R2 の角の分の差を引いた断面 × 長さ 50。
    expect(body.volume).toBeCloseTo((30 * 50 - 26.8 * 46.8 - (4 - Math.PI) * (4 ** 2 - 2 ** 2)) * 50, 3);
  } finally {
    await bridge.releasePart(partId);
  }
}, 180_000);

it('板端が公差内の縞と、位相が欠けた金網を確定前に拒否する（X-14）', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure([checker.family, expanded.family]);
  const almostTangent = [10, 6, 6, 2, 300, 600, 300, -3.937822673508929, 100, 30];
  const checkerItem = specimenRow(checker);
  const meshItem = specimenRow(expanded);
  expect(catalogItemRejection(createCatalogItemSource(checkerItem.family, checkerItem.row, { treads: JSON.stringify(almostTangent) })))
    .toMatchObject({ code: 'invalid-option-value', fields: ['treads'] });
  expect(catalogItemRejection(createCatalogItemSource(meshItem.family, meshItem.row, { ...expanded.input, phaseShort: '' })))
    .toMatchObject({ code: 'invalid-option-value', fields: ['phaseShort'] });
});
