import { z } from 'zod';

const aspectRatio = z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);

/** Film Studio's editable prompt cap; provider adapters may impose a smaller cap. */
export function videoPromptCharacterLimit(provider: string): number {
  return provider === 'seedance' || provider === 'wan' ? 5000 : 2500;
}

/** Wan image-to-video models supported by the Film Studio take workflow. */
export const wanVideoModels = [
  { id: 'wan2.7-i2v', label: 'Wan 2.7 I2V', protocol: 'current', resolutions: ['720p', '1080p'], durations: [2, 15], maxPromptChars: 5000, audio: 'automatic', maxImageMb: 20, lastFrame: true },
  { id: 'wan2.7-i2v-2026-04-25', label: 'Wan 2.7 I2V · 2026-04-25', protocol: 'current', resolutions: ['720p', '1080p'], durations: [2, 15], maxPromptChars: 5000, audio: 'automatic', maxImageMb: 20, lastFrame: true },
  { id: 'wan2.6-i2v', label: 'Wan 2.6 I2V', protocol: 'legacy', resolutions: ['720p', '1080p'], durations: [2, 15], maxPromptChars: 1500, audio: 'automatic', maxImageMb: 20, lastFrame: false },
  { id: 'wan2.6-i2v-flash', label: 'Wan 2.6 I2V Flash', protocol: 'legacy', resolutions: ['720p', '1080p'], durations: [2, 15], maxPromptChars: 1500, audio: 'toggle', maxImageMb: 20, lastFrame: false },
  { id: 'wan2.5-i2v-preview', label: 'Wan 2.5 I2V Preview', protocol: 'legacy', resolutions: ['480p', '720p', '1080p'], durations: [5, 10], maxPromptChars: 1500, audio: 'automatic', maxImageMb: 20, lastFrame: false },
  { id: 'wan2.2-i2v-flash', label: 'Wan 2.2 I2V Flash', protocol: 'legacy', resolutions: ['480p', '720p'], durations: [5], maxPromptChars: 800, audio: 'silent', maxImageMb: 10, lastFrame: false },
  { id: 'wan2.2-i2v-plus', label: 'Wan 2.2 I2V Plus', protocol: 'legacy', resolutions: ['480p', '1080p'], durations: [5], maxPromptChars: 800, audio: 'silent', maxImageMb: 10, lastFrame: false },
  { id: 'wan2.1-i2v-turbo', label: 'Wan 2.1 I2V Turbo', protocol: 'legacy', resolutions: ['480p', '720p'], durations: [3, 5], maxPromptChars: 800, audio: 'silent', maxImageMb: 10, lastFrame: false },
  { id: 'wan2.1-i2v-plus', label: 'Wan 2.1 I2V Plus', protocol: 'legacy', resolutions: ['720p'], durations: [5], maxPromptChars: 800, audio: 'silent', maxImageMb: 10, lastFrame: false },
] as const;

export function wanVideoCapabilities(model: string) {
  const listed = wanVideoModels.find(item => item.id === model);
  if (listed) return listed;
  // Dated image-to-video snapshots share their base model's request protocol.
  const snapshot = /^(wan2\.[167]-i2v(?:-flash|-plus|-turbo)?)-(\d{4}-\d{2}-\d{2})$/.exec(model);
  if (!snapshot) return null;
  const base = wanVideoModels.find(item => item.id === snapshot[1]);
  return base ? { ...base, id: model, label: model } : null;
}
export function wanVideoDurationSupported(model: string, seconds: number) {
  const cap = wanVideoCapabilities(model);
  if (!cap || !Number.isInteger(seconds)) return false;
  if (model === 'wan2.5-i2v-preview') return seconds === 5 || seconds === 10;
  if (cap.durations.length === 1) return seconds === cap.durations[0];
  return seconds >= cap.durations[0] && seconds <= cap.durations[1];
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
  z.object({
    provider: z.literal('wan'),
    durationSec: z.number().int().min(2).max(15),
    resolution: z.enum(['480p', '720p', '1080p']),
    watermark: z.boolean(),
    generateAudio: z.boolean(),
    promptExtend: z.boolean(),
  }).strict(),
]);

export type PaidVideoOptions = z.infer<typeof paidVideoOptionsSchema>;
