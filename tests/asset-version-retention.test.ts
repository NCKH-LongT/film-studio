import { describe, expect, it } from 'vitest';
import { oldImageVersions } from '../apps/api/src/asset-version-retention';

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
