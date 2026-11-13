import { describe, expect, it } from 'vitest';
import { scriptAssetMatcher, type MappingAsset } from '../apps/api/src/script-asset-mapping';

const image = (id: string, fileName: string, versionNo = 1) => ({ id, versionNo, storageKey: `images/${id}.png`, metadata: { fileName } });
const assets: MappingAsset[] = [
  { id: 'a1', logicalId: 'C01', name: 'Martin Vale', type: 'CHARACTER', masterVersionId: 'c2', versions: [image('c2', 'Martin__front.png', 2), image('c1', 'Martin__front.png')] },
  { id: 'a2', logicalId: 'P01', name: 'Bộ cốc', type: 'PROP', masterVersionId: 'p1', versions: [image('p1', 'Bộ cốc.png')] },
  { id: 'a3', logicalId: 'B01', name: 'Phòng ăn', type: 'LOCATION', masterVersionId: 'b1', versions: [image('b1', 'Phòng ăn.png')] },
];

describe('automatic script asset matching', () => {
  it('pins the latest approved version of an exact image filename', () => {
    expect(scriptAssetMatcher(assets)({ referenceFileNames: ['Martin__front.png', 'Bộ cốc.png'] })).toMatchObject({
      links: [{ logicalId: 'C01', versionId: 'c2', role: 'character' }, { logicalId: 'P01', versionId: 'p1', role: 'prop' }], issues: [], hasHints: true,
    });
  });
  it('matches exact logical IDs, character names, and location names', () => {
    expect(scriptAssetMatcher(assets)({ assetIds: ['P01'], characters: ['Martin Vale'], location: 'Phòng ăn' }, true).links.map(link => link.versionId)).toEqual(['p1', 'c2', 'b1']);
  });
  it('does not guess an ambiguous filename or use a metadata-only asset', () => {
    const duplicate: MappingAsset = { id: 'a4', logicalId: 'C02', name: 'Helena', type: 'CHARACTER', masterVersionId: 'h1', versions: [image('h1', 'Martin__front.png')] };
    const pending: MappingAsset = { id: 'a5', logicalId: 'C03', name: 'Elias', type: 'CHARACTER', masterVersionId: null, versions: [{ id: 'e1', versionNo: 1, storageKey: null, metadata: { fileName: 'Elias.png' } }] };
    expect(scriptAssetMatcher([...assets, duplicate, pending])({ referenceFileNames: ['Martin__front.png', 'Elias.png'] })).toMatchObject({
      links: [], issues: [{ kind: 'file', value: 'Martin__front.png', reason: 'ambiguous' }, { kind: 'file', value: 'Elias.png', reason: 'missing' }],
    });
  });
});
