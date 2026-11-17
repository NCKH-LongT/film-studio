export const seedanceMiniModel = 'dreamina-seedance-2-0-mini-260615';

export type SeedanceMiniPack = {
  projectId: string;
  shotId: string;
  providerModel: string;
  scriptVersionId?: string | null;
  prompt: string;
  durationSec: number;
  aspectRatio: string;
  submissionImageIds: string[];
  availableImageIds: string[];
  maxReferenceImages: number;
  missingPrerequisites: string[];
  providerConfigured: boolean;
  paidEnabled: boolean;
};

export type SeedanceMiniInput = {
  projectId: string;
  shotId: string;
  idempotencyKey: string;
  confirmPaid: true;
  expectedScriptVersionId?: string;
  prompt?: string;
  imageVersionIds?: string[];
  durationSec?: number;
  resolution?: '480p' | '720p';
  generateAudio?: boolean;
  watermark?: boolean;
};

export function seedanceMiniRequest(pack: SeedanceMiniPack, input: SeedanceMiniInput) {
  if (pack.projectId !== input.projectId || pack.shotId !== input.shotId) throw new Error('Shot không thuộc project đã chọn');
  if (pack.providerModel !== seedanceMiniModel) throw new Error('Gói prompt không dùng Seedance 2.0 Mini');
  if (input.expectedScriptVersionId && pack.scriptVersionId !== input.expectedScriptVersionId) throw new Error('Kịch bản shot đã đổi sau khi chuẩn bị prompt; đọc lại gói shot trước khi tạo video');
  if (pack.missingPrerequisites.length) throw new Error(`Shot chưa sẵn sàng: ${pack.missingPrerequisites.join(', ')}`);
  if (!pack.providerConfigured) throw new Error('BytePlus API key hoặc model Seedance 2.0 Mini chưa được cấu hình');
  if (!pack.paidEnabled) throw new Error('Provider trả phí chưa được bật');
  const imageVersionIds = input.imageVersionIds ?? pack.submissionImageIds;
  if (!imageVersionIds.length || imageVersionIds.length > Math.min(pack.maxReferenceImages, 9) || new Set(imageVersionIds).size !== imageVersionIds.length || imageVersionIds.some(id => !pack.availableImageIds.includes(id))) throw new Error('Chọn 1–9 ảnh đã duyệt trong đúng project/shot');
  const durationSec = input.durationSec ?? pack.durationSec;
  if (!Number.isInteger(durationSec) || durationSec < 4 || durationSec > 15) throw new Error('Seedance 2.0 Mini hỗ trợ 4–15 giây');
  const prompt = input.prompt ?? pack.prompt;
  if (!prompt.trim() || prompt.length > 5000) throw new Error('Prompt video phải có 1–5000 ký tự');
  if (!['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(pack.aspectRatio)) throw new Error('Tỷ lệ khung hình của project không hợp lệ');
  return {
    provider: 'seedance' as const,
    model: seedanceMiniModel,
    prompt,
    imageVersionIds,
    options: {
      provider: 'seedance' as const,
      durationSec,
      resolution: input.resolution ?? '720p',
      aspectRatio: pack.aspectRatio,
      generateAudio: input.generateAudio ?? true,
      watermark: input.watermark ?? false,
    },
    idempotencyKey: input.idempotencyKey,
    confirmPaid: input.confirmPaid,
  };
}
