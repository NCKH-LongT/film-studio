import { describe, expect, it } from 'vitest';
import { seedanceMiniModel, seedanceMiniRequest, type SeedanceMiniPack } from '../apps/mcp-server/src/seedance-mini';

const pack: SeedanceMiniPack = {
  projectId: 'film-one', shotId: 'shot-one', providerModel: seedanceMiniModel, scriptVersionId: 'script-one',
  prompt: 'Camera follows the character through the rain', durationSec: 5, aspectRatio: '16:9',
  submissionImageIds: ['approved-one', 'approved-two'], availableImageIds: ['approved-one', 'approved-two', 'approved-three'],
  maxReferenceImages: 9, missingPrerequisites: [], providerConfigured: true, paidEnabled: true,
};
const input = { projectId: 'film-one', shotId: 'shot-one', idempotencyKey: 'liem-shot-one-v1', confirmPaid: true as const };

describe('Liêm Studio Seedance 2.0 Mini handoff', () => {
  it('combines the composed prompt and approved images into the exact Mini request', () => {
    expect(seedanceMiniRequest(pack, input)).toEqual({
      provider: 'seedance', model: seedanceMiniModel, prompt: pack.prompt,
      imageVersionIds: ['approved-one', 'approved-two'],
      options: { provider: 'seedance', durationSec: 5, resolution: '720p', aspectRatio: '16:9', generateAudio: true, watermark: false },
      idempotencyKey: input.idempotencyKey, confirmPaid: true,
    });
    expect(seedanceMiniRequest(pack, { ...input, prompt: 'New motion', imageVersionIds: ['approved-three'], durationSec: 8, resolution: '480p', generateAudio: false }).options).toMatchObject({ durationSec: 8, resolution: '480p', generateAudio: false });
  });

  it('rejects a wrong project, missing approval or foreign image before a paid request', () => {
    expect(() => seedanceMiniRequest(pack, { ...input, projectId: 'film-two' })).toThrow('không thuộc project');
    expect(() => seedanceMiniRequest({ ...pack, missingPrerequisites: ['kịch bản đã duyệt'] }, input)).toThrow('chưa sẵn sàng');
    expect(() => seedanceMiniRequest(pack, { ...input, imageVersionIds: ['foreign-image'] })).toThrow('ảnh đã duyệt');
    expect(() => seedanceMiniRequest(pack, { ...input, expectedScriptVersionId: 'script-two' })).toThrow('Kịch bản shot đã đổi');
    expect(() => seedanceMiniRequest({ ...pack, providerConfigured: false }, input)).toThrow('API key');
    expect(() => seedanceMiniRequest({ ...pack, paidEnabled: false }, input)).toThrow('chưa được bật');
  });
});
