import { describe, expect, it } from 'vitest';
import { isVerifiedSeedreamImage, oldImageVersions } from '../apps/api/src/asset-version-retention';

describe('old image version selection', () => {
  it('retains every distinct view and only removes older copies of the same image', () => {
    const versions = [
      { id: 'martin-front-v1', assetId: 'martin', versionNo: 1, storageKey: 'one', metadata: { fileName: 'Martin front.png' } },
      { id: 'martin-side', assetId: 'martin', versionNo: 2, storageKey: 'two', metadata: { fileName: 'Martin side.png' } },
      { id: 'martin-front-v2', assetId: 'martin', versionNo: 3, storageKey: 'three', metadata: { fileName: 'Martin front.png' } },
      { id: 'helena-front', assetId: 'helena', versionNo: 1, storageKey: 'four', metadata: { fileName: 'Martin front.png' } },
    ];
    const plan = oldImageVersions(versions);
    expect(plan.current.map(item => item.id)).toEqual(['martin-front-v2', 'martin-side', 'helena-front']);
    expect(plan.old.map(item => [item.version.id, item.replacement.id])).toEqual([['martin-front-v1', 'martin-front-v2']]);
  });
});

describe('character image source verification', () => {
  const seedreamJob = { provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', workflow: 'asset_image', result: { sha256: 'matching-hash' } };
  it('keeps only an image reviewed from its own Seedream generation job', () => {
    const seedreamVersion = { sourceKind: 'ai', storageKey: 'imports/project/item/matching-hash', metadata: { provider: 'byteplus', generationJobId: 'seedream-job' } };
    expect(isVerifiedSeedreamImage(seedreamVersion, seedreamJob)).toBe(true);
    expect(isVerifiedSeedreamImage({ ...seedreamVersion, storageKey: 'imports/project/item/other-hash' }, seedreamJob)).toBe(false);
    expect(isVerifiedSeedreamImage({ ...seedreamVersion, sourceKind: 'mcp', metadata: { ...seedreamVersion.metadata, source: 'chatgpt-work-replacement' } }, seedreamJob)).toBe(false);
    expect(isVerifiedSeedreamImage({ sourceKind: 'drive', storageKey: 'drive/key', metadata: { source: 'drive-download' } }, undefined)).toBe(false);
    expect(isVerifiedSeedreamImage(seedreamVersion, undefined)).toBe(false);
  });
});
