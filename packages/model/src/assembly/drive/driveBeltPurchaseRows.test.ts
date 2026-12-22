/**
 * 呼びと長さ(歯付きベルトは幅も)が同じベルトは、掛けた輪の組や形の表し方が違っても、部品表で 1 行にまとまる(Q-06)。
 * 掛ける命令(planDriveCommand)で製品の表のベルトを 2 本掛け、部品表の行と、形の作り分けの鍵(partKeyOf)を見る。
 */
import { expressionValueFromNumber } from '@pointercad/expression';
import { describe, expect, it } from 'vitest';

import { addComponent, createComponentFor } from '../assemblyEdit.js';
import { buildBom, type BomResolvedData } from '../bom.js';
import { CATALOG_FAMILY_ID } from '../catalog/familyIds.js';
import { PRODUCT_CATALOG_REGISTRY } from '../catalog/registry.js';
import { createCatalogItemSource } from '../catalog/source.js';
import { createAssemblyDocument } from '../createAssemblyDocument.js';
import { rigidPlacementOf } from '../fastening/frames.js';
import { partKeyOf } from '../resolveAssembly.js';
import type { AssemblyComponent, AssemblyDocument } from '../types.js';
import { planDriveCommand, type DriveCommandRequest } from './applyDrive.js';
import { driveProfileOf, PRODUCT_DRIVE_CATALOG } from './driveCatalog.js';

const NO_BODIES: BomResolvedData = { partKeys: new Map(), bodies: new Map() };
const V_PULLEY = { boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' };

interface Wheel {
  readonly item: string;
  readonly values: Readonly<Record<string, string>>;
}

interface Belt {
  readonly family: string;
  readonly wheels: readonly [Wheel, Wheel];
  readonly secondX: number;
  readonly request: Pick<DriveCommandRequest, 'kind' | 'profileKey' | 'widthKey' | 'selection'>;
}

/** 輪 2 つを Y の位置をずらして置き、ベルトを 1 本掛けた文書。 */
async function hang(before: AssemblyDocument, { family: familyId, wheels, secondX, request }: Belt, y: number): Promise<AssemblyDocument> {
  const profile = driveProfileOf(PRODUCT_DRIVE_CATALOG, request.kind, request.profileKey);
  if (profile === null) throw new Error(`呼びがありません: ${request.profileKey}`);
  await PRODUCT_CATALOG_REGISTRY.ensure([familyId, profile.family.id]);
  const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
  let document = before;
  const ids: string[] = [];
  for (const [index, { item, values }] of wheels.entries()) {
    const row = family?.rows.find(({ key }) => key === item);
    if (family === undefined || row === undefined) throw new Error(`プーリーの行がありません: ${item}`);
    const component = createComponentFor(document, createCatalogItemSource(family, row, values), { partName: family.partName(row, values),
      placement: { position: [expressionValueFromNumber(index * secondX), expressionValueFromNumber(y), expressionValueFromNumber(0)],
        rotation: [0, 0, 0, 1] } });
    document = addComponent(document, component);
    ids.push(component.id);
  }
  const placements = new Map(document.components.map(({ id, placement }) => [id, rigidPlacementOf(placement)]));
  const result = planDriveCommand(document, placements, PRODUCT_DRIVE_CATALOG,
    { ...request, members: [{ componentId: ids[0] }, { componentId: ids[1] }], move: 1 });
  if (!result.ok || result.document === null) throw new Error(`掛けられません: ${request.profileKey}`);
  return result.document;
}

/** 掛けたベルトの部品(記録の順)。 */
function beltsOf(document: AssemblyDocument): readonly AssemblyComponent[] {
  const ids = (document.drives ?? []).flatMap(({ componentIds }) => componentIds);
  return document.components.filter(({ id }) => ids.includes(id));
}

function beltRows(document: AssemblyDocument, resolved: BomResolvedData = NO_BODIES) {
  const ids = beltsOf(document).map(({ id }) => id);
  return buildBom(document, resolved).filter(({ componentIds }) => componentIds.some((id) => ids.includes(id)));
}

function timing(first: string, second: string, selection = 100): Belt {
  return { family: CATALOG_FAMILY_ID.timingPulleyTrapezoidal, wheels: [{ item: first, values: {} }, { item: second, values: {} }], secondX: 150,
    request: { kind: 'timingBelt', profileKey: 'XL', widthKey: '031', selection } };
}

function vBelt(first: string, second: string): Belt {
  return { family: CATALOG_FAMILY_ID.classicalVPulley, secondX: 300, request: { kind: 'vBelt', profileKey: 'A', selection: 1016 },
    wheels: [{ item: 'A-1', values: { ...V_PULLEY, datumDiameter: first } }, { item: 'A-1', values: { ...V_PULLEY, datumDiameter: second } }] };
}

/** 2 本目のベルトを、省いた形に替えた文書。 */
function withSecondSimplified(document: AssemblyDocument): AssemblyDocument {
  const second = beltsOf(document).at(1);
  return { ...document, components: document.components.map((component) => component === second && component.source.kind === 'standardPart'
    ? { ...component, source: { ...component.source, options: { ...component.source.options, representation: 'simplified' } } } : component) };
}

describe('同じ呼びと長さのベルトの部品表の行(Q-06)', () => {
  it.each([
    { name: '歯付きベルト XL 歯数100 幅7.9', belts: [timing('XL-031-20', 'XL-031-20'), timing('XL-031-20', 'XL-031-32')] },
    { name: 'Vベルト A 長さ1016', belts: [vBelt('100', '100'), vBelt('100', '200')] },
  ])('$name: 輪の組が違う 2 本は 1 行・数 2 で、形の鍵は別のまま', async ({ name, belts }) => {
    let document = createAssemblyDocument('組立');
    for (const [index, belt] of belts.entries()) document = await hang(document, belt, index * 1000);
    const driven = beltsOf(document);
    expect(new Set(driven.map(({ source }) => partKeyOf(source))).size).toBe(2);
    expect(beltRows(document)).toMatchObject([{ name, quantity: 2, componentIds: driven.map(({ id }) => id) }]);
  });

  it('表し方だけが違う 2 本は 1 行・数 2 で、質量は 2 本の実の和になる', async () => {
    const belt = timing('XL-031-20', 'XL-031-20');
    const hung = withSecondSimplified(await hang(await hang(createAssemblyDocument('組立'), belt, 0), belt, 1000));
    const document: AssemblyDocument = { ...hung, components: hung.components.map((component) => ({ ...component, materialId: 'steel' })) };
    const [first, second] = beltsOf(document).map(({ source }) => partKeyOf(source));
    expect(first).not.toBe(second);
    const [shared, ...others] = beltRows(document, { partKeys: new Map(), bodies: new Map([[first, [{ volume: 1000 }]], [second, [{ volume: 3000 }]]]) });
    expect(others).toEqual([]);
    expect(shared.quantity).toBe(2);
    // 鋼 7.85 g/cm³ の 1 cm³ と 3 cm³。
    expect(shared.massTotal).toBeCloseTo(31.4, 9);
    expect(shared.massEach).toBeCloseTo(15.7, 9);
    // 1 本でも形が無ければ、質量は出さない。
    expect(beltRows(document, { partKeys: new Map(), bodies: new Map([[first, [{ volume: 1000 }]]]) }))
      .toMatchObject([{ quantity: 2, massEach: null, massTotal: null }]);
  });

  it('長さが違うベルトは、別の行のまま', async () => {
    const document = await hang(await hang(createAssemblyDocument('組立'), timing('XL-031-20', 'XL-031-20'), 0),
      timing('XL-031-20', 'XL-031-20', 110), 1000);
    expect(beltRows(document).map(({ quantity }) => quantity)).toEqual([1, 1]);
  });
});
