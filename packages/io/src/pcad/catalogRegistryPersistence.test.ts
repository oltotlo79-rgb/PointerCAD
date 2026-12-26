/**
 * 登録の表(PRODUCT_CATALOG_REGISTRY)の全部の族の全部の行を、族ごとに 1 つのアセンブリに置いて保存し(JSON と ZIP)、開き直しても同じで、
 * 書き直した文字とバイトが一致し、組めて誤りが 0 で、部品の数が行の数と同じ事を確かめる(P2。族ごとの保存の検査を 1 つにした)。
 * 族と行の数は登録の表から導く。族を足しても、この検査は直さなくてよい。欄の値は製品の既定(行ごとの既定を含む)で、
 * 今までの族ごとの検査が既定でない値を渡していた族と、入力必須の P-14 の 2 族に、独立に決めた値を渡す。
 * 選ぶ窓に出さない行(listed: false)と、前の呼び(formerSizes)で保存した部品(前の版で保存したファイルの形)も、同じ書き手と読み手で開き直せる事を見る。
 */
import {
  addComponent, buildBom, buildStandardPartFromSource, CATALOG_FAMILY_ID, catalogItemRejection, createAssemblyDocument, createComponentFor, createStandardPartSource,
  joinRigidGroup, PRODUCT_CATALOG_REGISTRY, resolveAssembly, type AssemblyDocument, type StandardPartSource,
} from '@pointercad/model';
import { describe, expect, it } from 'vitest';

import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';
import { readPcadaFile, writePcadaFile } from './pcadFile.js';

const SAVE_OPTIONS = { savedAt: '2026-11-20T00:00:00.000Z' };
const FRAME_LENGTH = { length: '300' };
const PIPE_FRAME_LENGTH = { length: '500' };
const SMALL_FRAME_LENGTH = { length: '400' };
/**
 * 既定でない値を渡す族。値は今までの族ごとの保存の検査(k4b・k6)が渡していた物のまま。式の文字が保存に残る事も一緒に見る。
 * ここに無い族は製品の既定の値で置く(新しい族は、既定の値で全部の行が置ける事をここで確かめる)。
 */
const P14_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  'shaft-holder-specified': {
    width: '64', depth: '24', height: '36', shaftDiameter: '10+6', mountDiameter: '6', mountSpacing: '44',
  },
  'ball-screw-specified': {
    shaftDiameter: '20', shaftLength: '60*2', lead: '5', grooveDepth: '1', endMargin: '10',
    nutDiameter: '34', nutBore: '20.5', nutLength: '24', nutStart: '37',
  },
};
const PULLEY_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  [CATALOG_FAMILY_ID.classicalVPulley]: { datumDiameter: '200+60', boreDiameter: '20', mouthRadius: '0.3', grooveRootRadius: '1', edgeRadius: '2' },
  [CATALOG_FAMILY_ID.measuredRibbedPulley]: { outsideDiameter: '80', boreDiameter: '20', grooveCount: '6', groovePitch: '4',
  includedAngleDegrees: '42', crestRadius: '0.4', rootRadius: '0.55', endOffset: '3' },
};

const COUPLING_PATTERN = { circleDiameter: 72, count: 4, phaseDegrees: 15 };
const COUPLING_HUB = { flangeDiameter: 104, flangeThickness: 8, hubDiameter: 44, overallLength: 24 };
const COUPLING_BLANK = { kind: 'unmachined' };
const COUPLING_BORE = { kind: 'finished', diameter: '10+10', lowerDeviation: -0.05, upperDeviation: 0.05,
  keyway: { width: 4, depth: 2, phaseDegrees: 45 } };
const COUPLING_FIXED = { pattern: COUPLING_PATTERN, first: { ...COUPLING_HUB, bore: COUPLING_BORE, throughHoleDiameter: 8 },
  second: { ...COUPLING_HUB, bore: COUPLING_BLANK, throughHoleDiameter: 9 } };
const COUPLING_FLEXIBLE = { pattern: COUPLING_PATTERN, bolt: COUPLING_FIXED.first,
  bush: { ...COUPLING_HUB, bore: COUPLING_BLANK, insertHoleDiameter: 12, insertSeatDepth: 3 }, bushSeatEntry: 'outer' };
const COUPLING_DIMENSIONS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  [CATALOG_FAMILY_ID.fixedFlangedCouplingMeasured]: { dimensions: JSON.stringify(COUPLING_FIXED) },
  [CATALOG_FAMILY_ID.flexibleFlangedCouplingMeasured]: { dimensions: JSON.stringify(COUPLING_FLEXIBLE) },
};

const MEASURED_COIL = { wireDiameter: '1.5', meanDiameter: '8+8', pitch: '4', totalCoils: '4.25', handedness: 'right' };
const MEASURED_SPRINGS: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  [CATALOG_FAMILY_ID.openExtensionSpringMeasured]: { ...MEASURED_COIL,
    firstBendRadius: '2.5', firstBendAngle: '140', firstBendDirection: '180',
    secondBendRadius: '3', secondBendAngle: '130', secondBendDirection: '0' },
  [CATALOG_FAMILY_ID.torsionSpringArmsMeasured]: { ...MEASURED_COIL, handedness: 'left', firstArmLength: '8', secondArmLength: '9' },
};

const EXPLICIT_VALUES: Readonly<Partial<Record<string, Readonly<Record<string, string>>>>> = {
  ...P14_DIMENSIONS,
  ...PULLEY_DIMENSIONS,
  ...COUPLING_DIMENSIONS,
  ...MEASURED_SPRINGS,
  [CATALOG_FAMILY_ID.measuredSprocket]: { teeth: '15', pitch: '6.35*2', tipDiameter: '66', rootDiameter: '50',
  seatRadius: '4', seatAngle: '110', tipChord: '2', faceWidth: '8', boreDiameter: '16' },
  'parallel-pin': { length: '12*2' },
  'compression-spring': { wireDiameter: '1.6', meanDiameter: '12', freeLength: '40', totalCoils: '7.5' },
  't-slot-frame-series': { length: '750' },
  't-slot-frame-s6': FRAME_LENGTH, 't-slot-frame-s8': FRAME_LENGTH, 't-slot-frame-s10': FRAME_LENGTH,
  'aluminum-channel': FRAME_LENGTH, 'aluminum-square-pipe': FRAME_LENGTH, 'aluminum-round-bar': FRAME_LENGTH,
  'aluminum-flat-bar': FRAME_LENGTH, 'aluminum-angle': FRAME_LENGTH,
  't-slot-nut-bar': { length: '120' },
  'panel-cover-frame': PIPE_FRAME_LENGTH,
  'slot-long-part': FRAME_LENGTH,
  'pipe-frame': PIPE_FRAME_LENGTH, 'pipe-frame-slotted': PIPE_FRAME_LENGTH, 'pipe-frame-twin': PIPE_FRAME_LENGTH,
  't-slot-frame-small': SMALL_FRAME_LENGTH, 'bracket-stock': SMALL_FRAME_LENGTH,
  // 板の注文の寸法: 今までの k6 の板の検査が渡していた幅 100 × 高さ 50(どの行のサイズの上限にも収まる)。
  'panel-board-order': { width: '100', height: '50' },
};
const X14_MEASUREMENT_ROWS: Readonly<Partial<Record<string, number>>> = {
  "steel-checker-plate-measured": 26,
  "steel-road-plate-measured": 5,
  "steel-stock-column-backing-sets": 10,
  "steel-stock-expanded-sheets": 43,
  "steel-stock-rebars": 15,
  "steel-stock-single-bevel-bars": 2,
  "steel-stock-small-rect-tubes": 28,
  "x14-anti-slip-plates": 5,
  "x14-parallel-channel": 1,
  "x14-rail-50-measured": 1,
  "x14-rail-joints-measured": 5,
};
type SpecimenOptions = Readonly<Record<string, string>>;
// 入力経路の検査用の形。供給品の未公表寸法や製品既定値には使わない。
const X14_SPECIMENS: Readonly<Partial<Record<string, Readonly<Record<string, SpecimenOptions>>>>> = {
  "steel-checker-plate-measured": {"checker-plate-2.3-914-1829-uncoated":{"treads":"[12,8,6,2,300,600,0,0,300,45]"}},
  "steel-road-plate-measured": {"road-plate-19-1524-3048":{"holes":"[[0,0,30]]"}},
  "steel-stock-column-backing-sets": {"d-column-backing-6-200":{"profileSelection":"FB 6×25","opening":"160","contactRadius":"15","beadSide":"+X / −Y","beadReliefLength":"8","beadReliefDepth":"2","jointGap":"1"}},
  "steel-stock-expanded-sheets": {"expanded-0c9ed2a2a654650f":{"longAxis":"表記の2番目の辺","phaseLong":"0","phaseShort":"0","bondLength":"4","tiltDegrees":"879/60"}},
  "steel-stock-rebars": {"rebar-d10-SD295":{"length":"18","coreDiameter":"9","ribPitch":"6","ribRise":"0.6","ribWidth":"2","ribGap":"2","sideRibRise":"0.4"}},
  "steel-stock-single-bevel-bars": {"single-bevel-SS400-9x25":{"length":"12*5","bevelRun":"4","bevelLand":"3"},"single-bevel-SN490B-9x25":{"length":"12*5","bevelRun":"4","bevelLand":"3"}},
  "steel-stock-small-rect-tubes": {"d-d7abb67f97ea0273":{"length":"20+20","outsideRadius":"1"}},
  "x14-anti-slip-plates": {"x14-e-7701ba385c5dd799":{"measurements":"{\"section\":[[3,1,4],[6,0,2]],\"centers\":[[20,20]]}"}},
  "x14-parallel-channel": {"x14-parallel-channel-ss400-4.9x100x50":{"length":"100","rootRadius":"3","tipRadius":"1"}},
  "x14-rail-50-measured": {"x14-rail-50kg-measured":{"length":"100","profileSelection":"実測した製品","measurements":"[[-20,0],[20,0],[20,4],[4,4],[4,24],[12,24],[12,30],[-12,30],[-12,24],[-4,24],[-4,4],[-20,4]]"}},
  "x14-rail-joints-measured": {"x14-rail-joint-1":{"profileSelection":"実測した製品","measurements":"{\"length\":160,\"left\":[[-20,0],[-10,0],[-10,20],[-20,20]],\"right\":[[10,0],[20,0],[20,20],[10,20]],\"head\":\"round\",\"bolt\":[-20,20,4,50,10,3,8,4],\"holes\":[[20,10,6,8],[60,10,6,8],[100,10,6,8],[140,10,6,8]]}"}},
};
const X14_DECK_VARIANTS: Readonly<Partial<Record<string, string>>> = {"deck-25x650-黒":"山高25・働き幅650","deck-25x650-カラー":"山高25・働き幅650","deck-25x650-メッキ":"山高25・働き幅650","deck-50x614-カラー":"山高50・働き幅614","deck-50x614-メッキ":"山高50・働き幅614","deck-50x600-カラー":"山高50・働き幅600","deck-50x600-メッキ":"山高50・働き幅600"};

const RETAINING_SHAFT_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'shaft-ring-groove-001': { shoulderDiameter: '25', seatLength: '20+10', shoulderLength: '25', endDistance: '3' },
};

function profileValues(id: string, key: string): SpecimenOptions {
  if (id === CATALOG_FAMILY_ID.retainingGrooveShaft) {
    const specimen = RETAINING_SHAFT_VALUES[key];
    if (specimen === undefined) throw new Error(`Unknown retaining-groove row: ${key}`);
    return specimen;
  }
  if (id === 'x14-channel-designs') return { profileSelection: "JIS G 3192 t₂=16.5 mm (r₁=18, r₂=9)" };
  if (id === 'x14-deck-sections') {
    const variant = X14_DECK_VARIANTS[key];
    if (variant === undefined) throw new Error(`Unknown reference deck row: ${key}`);
    return { profileSelection: variant };
  }
  return EXPLICIT_VALUES[id] ?? {};
}

const FAMILY_IDS = PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id);

function assemblyOf(name: string, sources: readonly StandardPartSource[], partNames: readonly string[] = []): AssemblyDocument {
  let document = createAssemblyDocument(name);
  for (const [index, source] of sources.entries()) {
    const partName = partNames[index];
    document = addComponent(document, createComponentFor(document, source, partName === undefined ? {} : { partName }));
  }
  return document;
}

describe('登録の表の全部の族の部品の保存と開き直し', () => {
  it('穴加工の式、旧形式の板、組にした固定部材を開き直し、穴と部品表を再構成する', async () => {
    const id = 'panel-board-order';
    const fittingId = 'panel-part-box';
    await PRODUCT_CATALOG_REGISTRY.ensure([id, fittingId]);
    const row = PRODUCT_CATALOG_REGISTRY.loaded(id)?.rows.find((item) => item.key === 'resin-pc-t3');
    const holder = PRODUCT_CATALOG_REGISTRY.loaded(fittingId)?.rows.find((item) => item.key === 'board-holder-23.8x20x30.5');
    if (row === undefined || holder === undefined) throw new Error('missing panel rows');
    const stock = { family: id, item: row.key, width: '100', height: '50' };
    const original = createStandardPartSource('catalogItem', row.size, stock);
    expect(original.options).toEqual(stock);
    const machinedOptions = { ...stock, holeDiameter: '4*2', holeX: '15+5', holeY: '25' };
    const machined = createStandardPartSource('catalogItem', row.size, machinedOptions);
    const invalid = createStandardPartSource('catalogItem', row.size, { ...machinedOptions, holeX: '4' });
    expect(buildStandardPartFromSource(invalid)).toBeNull();
    const fitting = createStandardPartSource('catalogItem', holder.size, { family: fittingId, item: holder.key });
    const base = assemblyOf('穴加工した枠の板', [original, machined, fitting]);
    const document = joinRigidGroup(base, base.components.slice(1).map((component) => component.id));
    const json = readAssemblyDocument(writeAssemblyDocument(document, SAVE_OPTIONS));
    const zip = await readPcadaFile(await writePcadaFile(document, SAVE_OPTIONS));
    if (!json.ok || !zip.ok) throw new Error('reopen failed');
    for (const reopened of [json.document, zip.document]) {
      expect(reopened).toEqual(document);
      expect(reopened.components[1]?.source).toEqual(machined);
      expect(reopened.components[1]?.rigidGroupId).toBeDefined();
      const resolved = resolveAssembly(reopened, { standardPart: buildStandardPartFromSource });
      expect(resolved.errors).toEqual([]);
      expect(buildStandardPartFromSource(original)?.solids.map((solid) => solid.kind)).toEqual(['extrude']);
      expect(buildStandardPartFromSource(machined)?.solids.at(-1)).toMatchObject({
        kind: 'hole', depth: { kind: 'through' }, diameter: { value: 8 },
      });
      const rows = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
      expect(rows).toHaveLength(3);
      const removed = Math.PI * 4 ** 2;
      expect(rows[0]?.massEach).toBeCloseTo(18, 9);
      expect(rows[1]?.massEach).toBeCloseTo((5000 - removed) * 0.0036, 9);
      expect(rows[1]?.catalogMaterialLabel).toBe(row.materialLabel);
    }
  });
  it('値を渡す族は登録の表にあり、登録の表の族の id は重ならない', () => {
    const ids = PRODUCT_CATALOG_REGISTRY.entries.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(EXPLICIT_VALUES).filter((id) => !ids.includes(id))).toEqual([]);
    expect(FAMILY_IDS.length).toBeGreaterThan(0);
    expect(Object.keys(X14_MEASUREMENT_ROWS).filter((id) => !ids.includes(id))).toEqual([]);
    expect(Object.keys(X14_SPECIMENS).sort()).toEqual(Object.keys(X14_MEASUREMENT_ROWS).sort());
  });

  it.each(FAMILY_IDS)('%s の全部の行を置いた文書は、JSON と ZIP で開き直しても同じで、書き直した文字とバイトが一致し、全部組める', async (id) => {
    await PRODUCT_CATALOG_REGISTRY.ensure([id]);
    const family = PRODUCT_CATALOG_REGISTRY.loaded(id);
    if (family === undefined) throw new Error(`family not loaded: ${id}`);
    expect(family.rows.length).toBeGreaterThan(0);
    const dimensions = P14_DIMENSIONS[id] ?? MEASURED_SPRINGS[id];
    if (dimensions !== undefined) {
      expect(family.rows.map((row) => row.key)).toEqual(['specified']);
      for (const row of family.rows) {
        const blank = createStandardPartSource('catalogItem', row.size, { family: id, item: row.key });
        expect(catalogItemRejection(blank)).toMatchObject({
          code: 'invalid-option-value', fields: Object.keys(dimensions).sort(),
        });
        expect(buildStandardPartFromSource(blank)).toBeNull();
      }
    }
    const measuredCount = X14_MEASUREMENT_ROWS[id];
    const specimens = X14_SPECIMENS[id];
    if (measuredCount !== undefined) {
      expect(family.rows).toHaveLength(measuredCount);
      for (const row of family.rows) {
        expect(row.steelStock?.geometry, row.key).toBe('measured');
        const blank = createStandardPartSource('catalogItem', row.size, { family: id, item: row.key });
        expect(catalogItemRejection(blank)?.code, row.key).toBe('invalid-option-value');
        expect(buildStandardPartFromSource(blank), row.key).toBeNull();
      }
    }
    const sources = family.rows.flatMap((row) => {
      const values = specimens === undefined ? profileValues(id, row.key) : specimens[row.key];
      if (values === undefined) return [];
      const source = createStandardPartSource('catalogItem', row.size, { family: id, item: row.key, ...values });
      for (const [key, value] of Object.entries(values)) expect(source.options[key], row.key + ':' + key).toBe(value);
      return [source];
    });
    expect(sources).toHaveLength(specimens === undefined ? family.rows.length : Object.keys(specimens).length);
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((source) => source.catalogRevision !== '' && source.generatorRevision !== '')).toBe(true);
    const pulley = PULLEY_DIMENSIONS[id];
    const discSpring = id === CATALOG_FAMILY_ID.discSpring;
    const retainingShaft = id === CATALOG_FAMILY_ID.retainingGrooveShaft;
    const measuredCoupling = COUPLING_DIMENSIONS[id] !== undefined;
    const sprocket = id === CATALOG_FAMILY_ID.measuredSprocket;
    const measuredSpring = MEASURED_SPRINGS[id];
    const names = pulley !== undefined || discSpring || retainingShaft || measuredCoupling || measuredSpring !== undefined || sprocket
      ? family.rows.map((row) => family.partName(row, pulley ?? profileValues(id, row.key))) : [];
    if (pulley !== undefined) expect(sources).toHaveLength(id === CATALOG_FAMILY_ID.classicalVPulley ? 13 : 1);
    const document = assemblyOf(`${id} の保存`, sources, names);
    const text = writeAssemblyDocument(document, SAVE_OPTIONS);
    const bytes = await writePcadaFile(document, SAVE_OPTIONS);
    const json = readAssemblyDocument(text);
    const zip = await readPcadaFile(bytes);
    if (!json.ok || !zip.ok) throw new Error('reopen failed');
    for (const reopened of [json.document, zip.document]) {
      expect(reopened).toEqual(document);
      expect(writeAssemblyDocument(reopened, SAVE_OPTIONS)).toBe(text);
      expect(await writePcadaFile(reopened, SAVE_OPTIONS)).toEqual(bytes);
      const resolved = resolveAssembly(reopened, { standardPart: buildStandardPartFromSource });
      expect(resolved.errors).toEqual([]);
      expect(resolved.parts.size).toBe(sources.length);
      if (measuredSpring !== undefined) {
        const source = sources[0];
        const part = source === undefined ? null : buildStandardPartFromSource(source);
        expect(part?.solids[0]).toMatchObject({ kind: 'spring', handedness: measuredSpring.handedness,
          catalogEnds: { first: { kind: measuredSpring.firstArmLength === undefined ? 'bend' : 'straight' },
            second: { kind: measuredSpring.secondArmLength === undefined ? 'bend' : 'straight' } } });
        expect(buildBom(reopened, { partKeys: new Map(), bodies: new Map() })).toMatchObject([
          { name: names[0], quantity: 1, massEach: null },
        ]);
      }
      if (pulley !== undefined) {
        const bom = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
        const expected = family.rows.map((row) => ({
          name: id === CATALOG_FAMILY_ID.classicalVPulley ? `Vプーリー ${row.size} 呼び径260 穴径20`
            : 'Vリブドプーリー 6溝 ピッチ4 外径80 穴径20',
          quantity: 1, massEach: null,
        }));
        expect(bom.map(({ name, quantity, massEach }) => ({ name, quantity, massEach }))).toEqual(expected);
      }
      if (sprocket) {
        expect(sources).toHaveLength(1);
        expect(reopened.components[0]?.source).toMatchObject({ options: { pitch: '6.35*2', boreDiameter: '16' } });
        const bom = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
        expect(bom).toHaveLength(1);
        expect(bom[0]).toMatchObject({ name: '単列スプロケット 15歯 ピッチ12.7 歯幅8 穴径16', quantity: 1, massEach: null });
      }
      if (measuredCoupling) {
        expect(sources).toHaveLength(2);
        const bom = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
        expect(bom.map(({ name, quantity }) => ({ name, quantity }))).toEqual(names.map((name) => ({ name, quantity: 1 })));
        for (const source of sources) expect(source.options.dimensions).toBe(COUPLING_DIMENSIONS[id]?.dimensions);
        expect(names.some((name) => name.includes('軸穴未加工'))).toBe(true);
        expect(names.some((name) => name.includes('完成軸穴 φ20'))).toBe(true);
      }
      if (retainingShaft) {
        expect(sources).toHaveLength(1);
        const bom = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
        expect(bom.map(({ name, quantity }) => ({ name, quantity }))).toEqual(names.map((name) => ({ name, quantity: 1 })));
      }
      if (discSpring) {
        expect(sources).toHaveLength(83);
        const bom = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
        expect(bom.map(({ name, quantity, massEach }) => ({ name, quantity, massEach }))).toEqual(family.rows.map((row) => ({
          name: `皿ばね ${row.size}`, quantity: 1, massEach: null,
        })));
      }
      if (dimensions !== undefined) {
        const bom = buildBom(reopened, { partKeys: new Map(), bodies: new Map() });
        expect(bom).toHaveLength(1);
        expect(bom[0]).toMatchObject({ quantity: 1, standardDetails: { number: '', confirmation: 'unverified' } });
        expect(bom[0]?.componentIds).toEqual(reopened.components.map((component) => component.id));
      }
    }
  });

  it('選ぶ窓に出さない行と、前の呼びで保存した部品は、JSON と ZIP で開き直しても同じで、保存の欄の食い違いにならずに組め、今の呼びの部品も今どおり', async () => {
    await PRODUCT_CATALOG_REGISTRY.ensure(FAMILY_IDS);
    const sources: StandardPartSource[] = [];
    const counts = { unlisted: 0, former: 0 };
    for (const id of FAMILY_IDS) {
      for (const row of PRODUCT_CATALOG_REGISTRY.loaded(id)?.rows.filter((item) => item.listed === false || item.formerSizes !== undefined) ?? []) {
        const options = { family: id, item: row.key, ...(EXPLICIT_VALUES[id] ?? {}) };
        const current = createStandardPartSource('catalogItem', row.size, options);
        // 前の版で保存した形: 鍵・欄・版は今と同じで、呼びだけが前の呼び。前の呼びから作り直すと今の呼びの形になる。
        const former = (row.formerSizes ?? []).map((size) => ({ ...current, size }));
        for (const saved of former) expect(createStandardPartSource('catalogItem', saved.size, options), row.key).toEqual(current);
        sources.push(current, ...former);
        counts.former += former.length;
        if (row.listed === false) counts.unlisted += 1;
      }
    }
    expect(counts.unlisted > 0 && counts.former > 0, JSON.stringify(counts)).toBe(true);
    const document = assemblyOf('選ぶ窓に出さない行と前の呼びの保存', sources);
    const text = writeAssemblyDocument(document, SAVE_OPTIONS);
    const bytes = await writePcadaFile(document, SAVE_OPTIONS);
    const json = readAssemblyDocument(text);
    const zip = await readPcadaFile(bytes);
    if (!json.ok || !zip.ok) throw new Error('reopen failed');
    for (const reopened of [json.document, zip.document]) {
      expect(reopened).toEqual(document);
      expect(writeAssemblyDocument(reopened, SAVE_OPTIONS)).toBe(text);
      expect(await writePcadaFile(reopened, SAVE_OPTIONS)).toEqual(bytes);
      const resolved = resolveAssembly(reopened, { standardPart: buildStandardPartFromSource });
      expect(resolved.errors).toEqual([]);
      expect(resolved.parts.size).toBe(sources.length);
    }
  });
});
