import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseImagePromptCatalog } from '../packages/schemas/src/image-prompts';
import { planAssetAlbum } from '../apps/api/src/asset-album-plan';

const catalog = parseImagePromptCatalog(readFileSync('apps/web/public/templates/image-prompt-catalog-sample.txt', 'utf8'));
const brief = { visualStyle: 'Warm painterly frames', aspectRatio: '9:16' };

describe('asset album regeneration plan', () => {
  it('chooses the newest approved version for each filename and keeps stable replacement IDs', () => {
    const album = { id: 'asset-1', logicalId: 'C01', name: 'Mira Vale', type: 'CHARACTER', description: '', versions: [
      { id: 'old', versionNo: 1, storageKey: 'images/old', markdown: null, metadata: { fileName: 'Mira Vale.png', catalogCode: 'C01', variant: 'default' } },
      { id: 'variant', versionNo: 2, storageKey: 'images/variant', markdown: null, metadata: { fileName: 'Mira Vale__B.png', catalogCode: 'C01', variant: 'B' } },
      { id: 'current', versionNo: 3, storageKey: 'images/current', markdown: null, metadata: { fileName: 'Mira Vale.png', catalogCode: 'C01', variant: 'default' } },
      { id: 'draft', versionNo: 4, storageKey: null, markdown: null, metadata: { fileName: 'Mira Vale__C.png' } }
    ] };
    const plan = planAssetAlbum(album, brief, catalog);
    expect(plan.map(image => [image.fileName, image.sourceVersionId])).toEqual([['Mira Vale__B.png', 'variant'], ['Mira Vale.png', 'current']]);
    expect(plan[0]?.prompt).toContain('Warm painterly frames');
    expect(plan[0]?.prompt).toContain('Mira Vale__B.png');
  });

  it('keeps uncatalogued prop photos as separate slots with bounded prompts', () => {
    const album = { id: 'asset-2', logicalId: 'PROP_CASE', name: 'Case', type: 'PROP', description: 'Bronze box', versions: [
      { id: 'a', versionNo: 1, storageKey: 'images/a', markdown: null, metadata: {} },
      { id: 'b', versionNo: 2, storageKey: 'images/b', markdown: null, metadata: { description: 'Open case' } }
    ] };
    const plan = planAssetAlbum(album, brief, null);
    expect(plan.map(image => image.fileName)).toEqual(['PROP_CASE-1.png', 'PROP_CASE-2.png']);
    expect(plan.every(image => image.prompt.length <= 2000)).toBe(true);
  });
});
