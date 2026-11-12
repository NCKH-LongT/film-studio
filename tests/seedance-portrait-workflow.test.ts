import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseImagePromptCatalog } from '../packages/schemas/src/image-prompts';
import { composeSeedancePortraitWorkflow } from '../apps/api/src/seedance-portrait-prompt';
import { originalSeedreamUrl } from '../apps/media-worker/src/trusted-seedream';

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
  });
});
