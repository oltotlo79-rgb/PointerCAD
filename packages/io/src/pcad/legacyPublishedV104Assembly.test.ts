import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

import { buildStandardPartFromSource } from '@pointercad/model';
import type { AssemblyDocument, StandardPartSource } from '@pointercad/model';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import fixture from './legacyPublishedV104Assembly.fixture.json';
import { readPcadaFile } from './pcadFile.js';

const FASTENER_REVISION = 'jis-2026-09-08-r1';

function standardSource(catalog: StandardPartSource['catalog'], size: string,
  options: StandardPartSource['options'] = {}): StandardPartSource {
  return { kind: 'standardPart', catalog, size, options, catalogRevision: FASTENER_REVISION, generatorRevision: '1' };
}

const ANNEX_COARSE = { dimensionSeries: 'annexJA', threadSeries: 'coarse' };
const STEEL: StandardPartSource = {
  kind: 'standardPart', catalog: 'hBeam', size: 'H 150×150×7×10',
  options: { condition: 'hotRolled-heatTreatmentUnspecified', evidence: 'wideFlange', length: '1000',
    materialGrade: 'SS400', materialStandard: 'JIS G 3101', productStandard: 'JIS G 3192',
    steelProduct: 'SS400:hBeam:H 150×150×7×10' },
  catalogRevision: 'jp-steel-2026-10-10-r1', generatorRevision: '3-steel-profile-1',
};
const EXPECTED = [
  ['component-1', standardSource('hexBolt', 'M10', { dimensionSeries: 'annexJA', threadSeries: 'fine', length: '30' })],
  ['component-2', standardSource('hexNut', 'M8', ANNEX_COARSE)],
  ['component-3', standardSource('plainWasher', 'M8')],
  ['component-4', standardSource('springWasher', 'M3')],
  ['component-5', standardSource('socketHeadCapScrew', 'M8', { threadSeries: 'fine', length: '30' })],
  ['component-6', standardSource('panHeadScrew', 'M8', { threadSeries: 'coarse', length: '30' })],
  ['component-7', standardSource('deepGrooveBallBearing', '6000')],
  ['component-8', STEEL],
  ['component-9', standardSource('hexBolt', 'M8', { ...ANNEX_COARSE, length: '40' })],
  ['component-10', standardSource('plainWasher', 'M8')],
  ['component-11', standardSource('plainWasher', 'M8')],
  ['component-12', standardSource('springWasher', 'M8')],
  ['component-13', standardSource('hexNut', 'M8', ANNEX_COARSE)],
];

function partOf(document: AssemblyDocument, componentId: string) {
  const source = document.components.find(component => component.id === componentId)?.source;
  const part = source?.kind === 'standardPart' ? buildStandardPartFromSource(source) : null;
  if (part === null) throw new Error(`Legacy source did not produce a part: ${componentId}`);
  return part;
}

function checkAccessory(document: AssemblyDocument): void {
  expect(document.accessorySets).toEqual([{
    id: 'accessory-1', setId: 'bolt-washer-nut', hostComponentId: 'component-9',
    accessories: [
      { componentId: 'component-10', role: 'headWasher' }, { componentId: 'component-11', role: 'nutWasher' },
      { componentId: 'component-12', role: 'springWasher' }, { componentId: 'component-13', role: 'nut' },
    ],
    choices: { ends: 'both', endReference: 'member', itemKey: 'M8', gripMm: 25.5, springWasher: true },
  }]);
  expect(document.components.map(component => [
    component.id, component.rigidGroupId ?? null,
    component.placement.position.map(coordinate => coordinate.value), component.placement.rotation,
  ])).toEqual([
    ['component-1', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-2', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-3', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-4', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-5', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-6', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-7', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-8', null, [0, 0, 0], [0, 0, 0, 1]],
    ['component-9', 'fastening-1', [0, 0, 0], [0, 0, 0, 1]],
    ['component-10', 'fastening-1', [0, 0, 1.6], [1, 0, 0, 0]],
    ['component-11', 'fastening-1', [0, 0, 27.1], [0, 0, 0, 1]],
    ['component-12', 'fastening-1', [0, 0, 28.7], [0, 0, 0, 1]],
    ['component-13', 'fastening-1', [0, 0, 30.7], [0, 0, 0, 1]],
  ]);
}

function checkGeometry(document: AssemblyDocument): void {
  for (const component of document.components) expect(partOf(document, component.id).solids.length).toBeGreaterThan(0);
  for (const washerId of ['component-4', 'component-12']) {
    expect(partOf(document, washerId).solids.map(feature => feature.kind === 'boolean' ? feature.operation : feature.kind))
      .toEqual(['primitive', 'primitive', 'subtract', 'primitive', 'subtract']);
  }
  expect(partOf(document, 'component-6').solids[0]).toMatchObject({
    kind: 'primitive', shape: { kind: 'cylinder', radius: { value: 7 }, height: { value: 5.2 } },
  });
  expect(partOf(document, 'component-8').solids[0]).toMatchObject({
    kind: 'extrude', distance: { source: '1000', value: 1000 },
  });
}

describe(`公開 ${fixture.writerRelease} が現物を保存した旧規格部品アセンブリ`, () => {
  it('ZIP原本の八分類、旧規格指定と形、締結の親子と配置を現行readerで開き直す', async () => {
    const archive = Buffer.from(fixture.archiveBase64, 'base64');
    expect(archive.length).toBe(1821);
    expect(createHash('sha256').update(archive).digest('hex'))
      .toBe('2bde03a9a18c639637fc9611ed187d528a173ffe7f8d7a90c128a9a6f30e8ef6');
    const archived = unzipSync(new Uint8Array(archive))['document.json'];
    if (archived === undefined) throw new Error('document.json missing');
    expect(createHash('sha256').update(archived).digest('hex')).toBe(fixture.archivedDocumentSha256);
    const opened = await readPcadaFile(archive);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    expect(opened.savedAt).toBe('2026-12-10T18:22:22.919Z');
    expect(opened.document.schemaVersion).toBe(23);
    expect(opened.document.components.map(component => [component.id, component.source])).toEqual(EXPECTED);
    checkAccessory(opened.document);
    checkGeometry(opened.document);
  });
});
