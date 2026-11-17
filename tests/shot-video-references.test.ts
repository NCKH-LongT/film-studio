import { describe, expect, it } from 'vitest';
import { resolveShotVideoReferences } from '../apps/api/src/shot-video-references';

const pinned = {
  role: 'character', assetId: 'asset-c01', assetVersionId: 'version-c01',
  asset: { logicalId: 'C01', name: 'Liêm' },
  assetVersion: { storageKey: 'approved/c01.png', metadata: { fileName: 'C01.png' }, markdown: null },
};

describe('shot video references', () => {
  it('keeps a pinned MCP image when the shot has an empty filename list and no production map', () => {
    const result = resolveShotVideoReferences([pinned], [], [], []);
    expect(result.attachments).toMatchObject([{ code: 'C01', assetVersionId: 'version-c01', fileName: 'C01.png' }]);
    expect(result.missingReferences).toEqual([]);
  });

  it('keeps the pinned version even when an old filename hint no longer matches', () => {
    const result = resolveShotVideoReferences([pinned], [], [], ['C01-old.png']);
    expect(result.attachments.some(item => item.assetVersionId === 'version-c01')).toBe(true);
    expect(result.missingReferences).toEqual(['C01-old.png']);
  });

  it('uses scene images when the shot has no direct links', () => {
    const result = resolveShotVideoReferences([], [pinned], [], []);
    expect(result.attachments[0].assetVersionId).toBe('version-c01');
  });

  it('does not hide production-map references when the MCP filename list is empty', () => {
    const result = resolveShotVideoReferences([pinned], [], [{
      role: 'character', fileName: 'C01.png', variant: 'default',
      design: { code: 'C01', name: 'Liêm', prompt: 'Samurai portrait' },
    }], []);
    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0].assetVersionId).toBe('version-c01');
  });
});
