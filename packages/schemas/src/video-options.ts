import { z } from 'zod';

const aspectRatio = z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);

/** Film Studio's editable prompt cap; provider adapters may impose a smaller cap. */
export function videoPromptCharacterLimit(provider: string): number {
  return provider === 'seedance' ? 5000 : 2500;
}

/** ModelArk video models with a verified image-to-video workflow in Film Studio. */
export const bytePlusVideoModels = [
  { id: 'dreamina-seedance-2-5-260628', label: 'Seedance 2.5' },
  { id: 'dreamina-seedance-2-0-260128', label: 'Seedance 2.0' },
  { id: 'dreamina-seedance-2-0-fast-260128', label: 'Seedance 2.0 Fast' },
  { id: 'dreamina-seedance-2-0-mini-260615', label: 'Seedance 2.0 Mini' },
  { id: 'seedance-1-0-pro-fast-251015', label: 'Seedance 1.0 Pro Fast · ảnh đầu' },
  { id: 'seedance-1-0-pro-250528', label: 'Seedance 1.0 Pro · ảnh đầu' },
] as const;

/** ModelArk places the text prompt at content[0], then images at content[1..n]. */
export function seedanceRejectedImageIndexes(error: string): number[] {
  if (!/real person/i.test(error)) return [];
  return [...new Set([...error.matchAll(/content\[(\d+)\]/g)].map(match => Number(match[1])).filter(index => Number.isSafeInteger(index) && index > 0))];
}

/** Capabilities of the BytePlus image-to-video workflow configured on the server. */
export function bytePlusVideoCapabilities(model: string) {
  const version25 = /^dreamina-seedance-2-5-/.test(model);
  const version20 = /^dreamina-seedance-2-0-/.test(model);
  const version10 = bytePlusVideoModels.some(item => item.id === model && item.id.startsWith('seedance-1-0-'));
  if (!version25 && !version20 && !version10) return null;
  const fastOrMini = /^dreamina-seedance-2-0-(?:fast|mini)-/.test(model);
  return {
    imageMode: version10 ? 'first_frame' as const : 'references' as const,
    maxImages: version10 ? 1 : version25 ? 30 : 9,
    maxDurationSec: version10 ? 12 : version25 ? 30 : 15,
    resolutions: fastOrMini ? ['480p', '720p'] as const : version20 ? ['480p', '720p', '1080p', '4k'] as const : ['480p', '720p', '1080p'] as const,
    supportsSeed: version25,
    supportsTaskType: version25,
    supportsAudio: !version10,
  };
}

export const paidVideoOptionsSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('viggle'),
    durationSec: z.number().int().min(5).max(15),
    resolution: z.enum(['480p', '768p', '1080p', '2k', '4k']),
    aspectRatio,
    quality: z.enum(['low', 'high', 'ultrafast']),
    imageMode: z.enum(['references', 'first_frame']).default('first_frame'),
    enhance: z.boolean(),
    watermark: z.boolean(),
    seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  }).strict(),
  z.object({
    provider: z.literal('kling'),
    durationSec: z.number().int().min(3).max(15),
    resolution: z.enum(['720p', '1080p', '4k']),
    audio: z.enum(['off', 'native']),
    multiShot: z.boolean(),
  }).strict(),
  z.object({
    provider: z.literal('seedance'),
    durationSec: z.number().int().min(4).max(30),
    resolution: z.enum(['480p', '720p', '1080p', '4k']),
    aspectRatio,
    generateAudio: z.boolean(),
    watermark: z.boolean(),
    seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  }).strict(),
]);

export type PaidVideoOptions = z.infer<typeof paidVideoOptionsSchema>;
