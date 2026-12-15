import { replaceAttachment } from './analysisAttachment.testSupport.js';
import { createCatalogItemSource, partKeyOf, PRODUCT_CATALOG_REGISTRY, standardMembersToBeamAnalysis } from '@pointercad/model';
import { describe, expect, it } from 'vitest';
import { readBeamAnalysisInputs, withBeamAnalysisInputs, type BeamAnalysisDocument, type BeamAnalysisInputs } from '@pointercad/model/beam-analysis';
import { beamCadFixture } from '@pointercad/model/testing/analysis-fixtures';
import { readAssemblyDocument, writeAssemblyDocument } from './assemblyJson.js';

const WRITE_OPTIONS = { savedAt: '2026-10-10T00:00:00.000Z' };

function manualInputs(ownerId: string): BeamAnalysisInputs {
  const fixture = beamCadFixture();
  const document: BeamAnalysisDocument = {
    schema: 'pointercad-beam/1', id: 'manual-input', revision: 1,
    source: { ...fixture.stamp, documentId: ownerId }, units: 'N-mm',
    nodes: [{ id: 'base', position: [0, 0, 0] }, { id: 'tip', position: [0, 0, 2000] }],
    members: [{
      id: 'manual-beam', componentId: 'explicit', occurrencePath: ['explicit'],
      startNodeId: 'base', endNodeId: 'tip', materialId: 'elastic', sectionId: 'rectangle', localYHint: [1, 0, 0],
    }],
    materials: fixture.definition.materials, sections: fixture.definition.sections,
    constraints: fixture.definition.constraints, loads: fixture.definition.loads,
  };
  return { schema: 'pointercad-beam-inputs/1', analyses: [{ kind: 'manual', document }] };
}


describe('legacy beam catalogue references', () => {
  it('round-trips the published references in mixed beam input attachments', () => {
    const fixture = beamCadFixture();
    const inputs: BeamAnalysisInputs = {
      schema: 'pointercad-beam-inputs/1', analyses: [
        ...manualInputs(fixture.document.id).analyses,
        { kind: 'standard-members', definition: fixture.definition },
      ],
    };
    const edited = withBeamAnalysisInputs(fixture.document, inputs);
    const serialized = writeAssemblyDocument(edited, WRITE_OPTIONS);
    const locator = 'PDF 43 頁 断面の図(外形・溝・穴・角の丸み)／PDF 384 頁 断面性能の表(断面積・Ix・Iy・Zx・Zy・単位質量)';
    const manual = inputs.analyses.find(input => input.kind === 'manual');
    if (!manual) throw new Error('Expected manual fixture');
    const legacy = { ...inputs, analyses: [
      { ...manual, document: { ...manual.document, sections: manual.document.sections.map(section => ({
        ...section, source: { ...section.source, kind: 'published', reference: '販売店の公開の頁の数値(製造元の寸法に合わせた物)' },
      })) } },
      { kind: 'standard-members', definition: { ...fixture.definition, members: fixture.definition.members.map(member => ({
        ...member, sectionFrame: { ...member.sectionFrame, source: { ...member.sectionFrame.source, kind: 'published',
          reference: '資料 1 アルミ構造材の総合カタログ(製造元の寸法に合わせた物) ' + locator } },
      })) } },
    ] };
    const stored = readAssemblyDocument(replaceAttachment(serialized, legacy));
    if (!stored.ok) throw new Error(stored.error.message);
    expect(stored.document.beamAnalysisInputs).toEqual(legacy);
    const reopened = readAssemblyDocument(writeAssemblyDocument(stored.document, WRITE_OPTIONS));
    if (!reopened.ok) throw new Error(reopened.error.message);
    expect(reopened.document.beamAnalysisInputs).toEqual(legacy);
  });

  it('keeps an empty condition on older published catalog sections and frames through the beam readers', async () => {
    const familyId = 't-slot-frame-s6';
    await PRODUCT_CATALOG_REGISTRY.ensure([familyId]);
    const family = PRODUCT_CATALOG_REGISTRY.loaded(familyId);
    const row = family?.rows.find(candidate => candidate.key === 's6-20x40');
    if (!family || !row) throw new Error('Missing catalog fixture');
    const fixture = beamCadFixture();
    const catalogSource = createCatalogItemSource(family, row);
    const component = { ...fixture.document.components[0], source: catalogSource };
    const assembly = { ...fixture.document, components: [component] };
    const source = { kind: 'published', condition: '',
      reference: '資料 1 アルミ構造材の総合カタログ(製造元の寸法に合わせた物) '
        + row.evidence.locator } as const;
    const definition = { ...fixture.definition,
      members: fixture.definition.members.map(member => ({ ...member, expectedPartKey: partKeyOf(catalogSource),
        sectionFrame: { ...member.sectionFrame, centroidMm: [0, 0, 0] as const, source } })),
      sections: fixture.definition.sections.map(section => ({ ...section, source })) };
    const inputs: BeamAnalysisInputs = { schema: 'pointercad-beam-inputs/1', analyses: [{ kind: 'standard-members', definition }] };
    const document = withBeamAnalysisInputs(assembly, inputs);
    const serialized = writeAssemblyDocument(document, WRITE_OPTIONS);
    const reopened = readAssemblyDocument(serialized);
    if (!reopened.ok) throw new Error(reopened.error.message);
    expect(reopened.document.beamAnalysisInputs).toEqual(inputs);
    expect(writeAssemblyDocument(reopened.document, WRITE_OPTIONS)).toBe(serialized);

    const prepared = standardMembersToBeamAnalysis(assembly, definition, {
      currentSource: fixture.stamp, bodies: new Map(), assemblyOptions: {},
    });
    if (!prepared.ok) throw new Error(prepared.issue.message);
    expect(prepared.document.sections[0]?.source).toEqual(source);
    expect(prepared.document.members[0]?.cadSource?.sectionFrameSource).toEqual(source);

    for (const invalidSource of [
      { ...source, kind: 'measured' }, { ...source, condition: ' ' },
      { ...source, reference: 'Other source' }, { ...source, reference: `${source.reference} Other text` },
    ]) {
      const invalid = { ...definition, sections: definition.sections.map(section => ({ ...section, source: invalidSource })) };
      expect(readBeamAnalysisInputs({ ...inputs, analyses: [{ kind: 'standard-members', definition: invalid }] },
        fixture.document.id)).toMatchObject({ ok: false, issue: { code: 'text' } });
    }
    const invalidMaterial = { ...definition, materials: definition.materials.map(material => ({ ...material, source })) };
    expect(readBeamAnalysisInputs({ ...inputs, analyses: [{ kind: 'standard-members', definition: invalidMaterial }] },
      fixture.document.id)).toMatchObject({ ok: false, issue: { code: 'text' } });
  });
});
