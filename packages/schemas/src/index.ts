import { createHash } from 'node:crypto';
import matter from 'gray-matter';
import { z } from 'zod';

export const assetTypes = ['CHARACTER', 'PROP', 'LOCATION', 'COSTUME', 'IMAGE', 'AUDIO', 'VIDEO'] as const;
export const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  synopsis: z.string().trim().max(5000).default(''),
  genre: z.string().trim().max(120).default(''),
  targetDurationMin: z.number().int().min(1).max(600).default(60),
  audience: z.string().trim().max(120).default(''),
  visualStyle: z.string().trim().max(500).default(''),
  language: z.string().trim().min(2).max(10).default('vi'),
  aspectRatio: z.enum(['16:9', '9:16']).default('16:9')
});
export const projectUpdateInput = projectInput.partial().refine(x => Object.keys(x).length > 0, 'At least one project field is required');
export const filmPlanSchema = z.object({
  title: z.string().trim().min(1).max(120),
  logline: z.string().trim().min(1).max(500),
  synopsis: z.string().trim().min(1).max(5000),
  episodes: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    scenes: z.array(z.object({
      title: z.string().trim().min(1).max(120),
      action: z.string().trim().min(1).max(3000),
      dialogue: z.string().max(2000)
    })).min(1).max(12)
  })).min(1).max(3)
});
export const assetInput = z.object({ logicalId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), type: z.enum(assetTypes), name: z.string().trim().min(1), description: z.string().default(''), metadata: z.record(z.string(), z.unknown()).default({}) });
export const manifestItem = z.object({ logicalId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), type: z.string().min(1), path: z.string().min(1), mime: z.string().optional(), sha256: z.string().optional() });
export const exportManifest = z.object({ schemaVersion: z.literal('1.0'), projectKey: z.string(), exportId: z.string(), source: z.string(), items: z.array(manifestItem).max(500) });
export const sceneInput = z.object({ stableId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), order: z.number().int().nonnegative(), title: z.string().min(1), content: z.record(z.string(), z.unknown()).default({}) });
export const shotInput = z.object({ stableId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/), order: z.number().int().nonnegative(), content: z.record(z.string(), z.unknown()).default({}) });
export const jobInput = z.object({ projectId: z.string(), targetType: z.enum(['script','image','video']), targetId: z.string(), provider: z.string(), model: z.string(), workflow: z.string(), input: z.record(z.string(), z.unknown()), idempotencyKey: z.string().min(8) });
export const scriptPatch = z.object({ baseRevision: z.string(), summary: z.string().min(1), idempotencyKey: z.string().min(8), patch: z.array(z.object({ op: z.enum(['add','remove','replace']), path: z.string().regex(/^\/(markdown|scenes)(\/|$)/), value: z.unknown().optional() })).min(1).max(100) });

export function sha256(input: string | Uint8Array) { return createHash('sha256').update(input).digest('hex'); }
export function safeRelativePath(path: string) {
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some(part => !part || part === '..' || part === '.' || part.startsWith('.'))) throw new Error('Unsafe relative path');
  return path;
}
export function parseAssetMarkdown(text: string) {
  const { data, content } = matter(text);
  const parsed = assetDocumentSchema.parse(data);
  return { ...parsed, markdown: content.trim(), data };
}
const assetDocumentSchema = z.object({ schema_version: z.literal('1.0'), id: z.string().min(2), type: z.string().min(1), name: z.string().min(1), images: z.record(z.string(), z.unknown()).optional() });
export function parseAssetDocument(path: string, text: string) {
  if (/\.md$/i.test(path)) return parseAssetMarkdown(text);
  let data: unknown;
  if (/\.json$/i.test(path)) data = JSON.parse(text);
  else if (/\.ya?ml$/i.test(path)) data = matter(`---\n${text.trim()}\n---\n`).data;
  else throw new Error('Unsupported asset document');
  const parsed = assetDocumentSchema.parse(data);
  return { ...parsed, markdown: '', data: data as Record<string, unknown> };
}
