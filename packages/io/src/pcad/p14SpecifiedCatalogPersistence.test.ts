import { expressionValueFromNumber } from '@pointercad/expression';
import {
  buildStandardPartFromSource, createAssemblyDocument, createCatalogItemSource, DEFAULT_COMPONENT_PLACEMENT,
  PRODUCT_CATALOG_REGISTRY, resolveAssembly, type AssemblyComponent,
} from '@pointercad/model';
import { expect, it } from 'vitest';

import { readPcadaFile, writePcadaFile } from './pcadFile.js';

const INPUTS = [
  ['shaft-holder-specified', { width: '64', depth: '24', height: '36', shaftDiameter: '10+6', mountDiameter: '6', mountSpacing: '44' }],
  ['ball-screw-specified', { shaftDiameter: '20', shaftLength: '60*2', lead: '5', grooveDepth: '1', endMargin: '10',
    nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37' }],
] as const;

it('寸法指定の保持具とボールねじを組立で保存し、式・配置・版を維持して復元する', async () => {
  await PRODUCT_CATALOG_REGISTRY.ensure(INPUTS.map(([id]) => id));
  const components = INPUTS.map(([id, values], index): AssemblyComponent => {
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    const row = family?.rows.find(({ key }) => key === 'specified');
    if (family === undefined || row === undefined) throw new Error(id);
    return { id: `component-${index + 1}`, name: family.partName(row, values), source: createCatalogItemSource(family, row, values),
      placement: { ...DEFAULT_COMPONENT_PLACEMENT,
        position: [expressionValueFromNumber(index * 150), expressionValueFromNumber(0), expressionValueFromNumber(0)] },
      fixed: false, visible: true, suppressed: false };
  });
  const document = { ...createAssemblyDocument('寸法指定の機械要素'), components };
  const options = { savedAt: '2026-12-13T00:00:00.000Z' };
  const bytes = await writePcadaFile(document, options);
  const restored = await readPcadaFile(bytes);
  if (!restored.ok) throw new Error(`${restored.error.code}: ${restored.error.message}`);
  expect(restored.document.schemaVersion).toBe(document.schemaVersion);
  expect(restored.document.components).toEqual(document.components);
  expect(await writePcadaFile(restored.document, options)).toEqual(bytes);
  const assembly = resolveAssembly(restored.document, { standardPart: buildStandardPartFromSource });
  expect(assembly.errors).toEqual([]);
  expect(assembly.parts.size).toBe(2);
});
