import { z } from 'zod';

const aspectRatio = z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);

export const paidVideoOptionsSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('viggle'),
    durationSec: z.number().int().min(5).max(15),
    resolution: z.enum(['480p', '768p', '1080p', '2k', '4k']),
    aspectRatio,
    quality: z.enum(['low', 'high']),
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
    resolution: z.enum(['480p', '720p']),
    aspectRatio,
    generateAudio: z.boolean(),
    watermark: z.boolean(),
    seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  }).strict(),
]);

export type PaidVideoOptions = z.infer<typeof paidVideoOptionsSchema>;
