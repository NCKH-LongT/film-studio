import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseImagePromptCatalog } from '../packages/schemas/src/image-prompts';
import { composeSeedancePortraitWorkflow } from '../apps/api/src/seedance-portrait-prompt';
import { originalSeedreamUrl } from '../apps/media-worker/src/trusted-seedream';
import { seedreamImageSource } from '../packages/schemas/src/seedream-source';
import { videoImageProvenance } from '../apps/api/src/video-image-provenance';
import { vi } from 'vitest';

const catalog = parseImagePromptCatalog(readFileSync('apps/web/public/templates/image-prompt-catalog-sample.txt', 'utf8'));

describe('Seedance portrait workflow', () => {
  it('uses the approved code, exact filename and real MCP file transfer without claiming trust', () => {
    const result = composeSeedancePortraitWorkflow(catalog, 'project-123', 'C01', 'B');
    expect(result.fileName).toBe('Mira Vale__B.png');
    expect(result.imagePrompt).toContain('original fictional character');
    expect(result.workInstruction).toContain('film_upload_generated_image');
    expect(result.workInstruction).toContain('projectId=project-123');
    expect(result.workInstruction).toContain('does not become a trusted ModelArk');
    expect(result.modelArkGuidance).toContain('same BytePlus account');
  });
  it('uses the original Seedream URL only for the matching stored binary while fresh', () => {
    const now = Date.parse('2026-11-12T12:00:00Z');
    const job = { model: 'dola-seedream-5-0-flash-260915', result: { originalUrl: 'https://example.com/portrait.png', originalCreatedAt: '2026-11-12T11:00:00Z', trustedTextToImage: true, sha256: 'binary-sha' } };
    expect(originalSeedreamUrl({ storageKey: 'imports/project/item/binary-sha' }, job, now)).toBe('https://example.com/portrait.png');
    expect(originalSeedreamUrl({ storageKey: 'imports/project/item/different-sha' }, job, now)).toBeNull();
    expect(originalSeedreamUrl({ storageKey: 'imports/project/item/binary-sha' }, { ...job, result: { ...job.result, trustedTextToImage: false } }, now)).toBeNull();
    expect(originalSeedreamUrl({ storageKey: 'imports/project/item/binary-sha' }, job, now + 24 * 3600 * 1000)).toBeNull();
    expect(seedreamImageSource({ storageKey: 'imports/project/item/binary-sha' }, job, now)).toMatchObject({ source: 'seedream_text_to_image', transfer: 'original_url', reason: 'available' });
    expect(seedreamImageSource({ storageKey: 'imports/project/item/binary-sha' }, job, now + 24 * 3600 * 1000)).toMatchObject({ source: 'seedream_text_to_image', transfer: 'base64', reason: 'url_expired' });
    expect(seedreamImageSource({ storageKey: 'imports/project/item/binary-sha' }, { ...job, result: { ...job.result, trustedTextToImage: false } }, now)).toMatchObject({ source: 'seedream_image_to_image', transfer: 'base64' });
  });
  it('reports an older pinned image and its actual Seedream origin without exposing the URL', async () => {
    const old = { id: 'old', assetId: 'character', versionNo: 1, storageKey: 'imports/p/old/old-sha', metadata: { fileName: 'Martin.png' }, sourceKind: 'drive', asset: { name: 'Martin' } };
    const current = { id: 'current', assetId: 'character', versionNo: 2, storageKey: 'imports/p/current/new-sha', metadata: { fileName: 'Martin.png', generationJobId: 'seedream-job' }, sourceKind: 'ai', asset: { name: 'Martin' } };
    const db = {
      assetVersion: { findMany: vi.fn().mockResolvedValueOnce([old, current]).mockResolvedValueOnce([current, old]) },
      generationJob: { findMany: vi.fn().mockResolvedValue([{ id: 'seedream-job', model: 'dola-seedream-5-0-flash-260915', result: { originalUrl: 'https://example.com/new.png', originalCreatedAt: new Date().toISOString(), trustedTextToImage: true, sha256: 'new-sha' } }]) }
    };
    const result = await videoImageProvenance(db as never, 'project', ['old', 'current']);
    expect(result[0]).toMatchObject({ assetVersionId: 'old', sourceKind: 'drive', transfer: 'base64', latestVersionId: 'current', isCurrent: false });
    expect(result[1]).toMatchObject({ assetVersionId: 'current', source: 'seedream_text_to_image', transfer: 'original_url', isCurrent: true });
    expect(JSON.stringify(result)).not.toContain('https://example.com');
  });
});
