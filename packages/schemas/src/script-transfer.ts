import { createHash } from 'node:crypto';
import { z } from 'zod';

const content = z.record(z.string(), z.unknown());
const stableId = z.string().regex(/^[A-Za-z0-9_-]{2,80}$/);
const assetLink = z.object({ logicalId: z.string().min(1), versionId: z.string().min(1), role: z.string().trim().min(1).max(80) }).strict();
const shot = z.object({ stableId, order: z.number().int().nonnegative(), content, assets: z.array(assetLink).max(100).optional() }).strict();
const scene = z.object({ stableId, order: z.number().int().nonnegative(), title: z.string().trim().min(1), content, assets: z.array(assetLink).max(100).optional(), shots: z.array(shot).max(500) }).strict();
const episode = z.object({ number: z.number().int().positive(), title: z.string().trim().min(1), scenes: z.array(scene).max(300) }).strict();

export const scriptTransferDocument = z.object({
  schemaVersion: z.literal('1.0'),
  projectId: z.string().min(1),
  projectName: z.string(),
  exportedAt: z.string(),
  baseRevision: z.string().regex(/^[a-f0-9]{64}$/),
  episodes: z.array(episode).max(100),
}).strict();
export const scriptTransferRequest = z.object({ document: scriptTransferDocument, mode: z.enum(['merge', 'override']), autoMapAssets: z.boolean().optional(), approve: z.boolean().optional() }).strict();
export type ScriptTransferDocument = z.infer<typeof scriptTransferDocument>;
export type ScriptTransferEpisode = ScriptTransferDocument['episodes'][number];

export function scriptRevision(episodes: ScriptTransferDocument['episodes']) {
  return createHash('sha256').update(JSON.stringify(episodes)).digest('hex');
}

export function validateScriptTransfer(document: ScriptTransferDocument) {
  const episodeNumbers = new Set<number>();
  for (const episode of document.episodes) {
    if (episodeNumbers.has(episode.number)) throw new Error(`Trùng số tập ${episode.number}`);
    episodeNumbers.add(episode.number);
    const sceneIds = new Set<string>();
    const sceneOrders = new Set<number>();
    for (const scene of episode.scenes) {
      if (sceneIds.has(scene.stableId) || sceneOrders.has(scene.order)) throw new Error(`Tập ${episode.number}: mã hoặc thứ tự cảnh bị trùng`);
      sceneIds.add(scene.stableId); sceneOrders.add(scene.order);
      const sceneLinks = scene.assets || [];
      if (new Set(sceneLinks.map(link => `${link.versionId}:${link.role}`)).size !== sceneLinks.length) throw new Error(`Cảnh ${scene.stableId}: asset bị trùng`);
      const shotIds = new Set<string>();
      const shotOrders = new Set<number>();
      for (const shot of scene.shots) {
        if (shotIds.has(shot.stableId) || shotOrders.has(shot.order)) throw new Error(`Cảnh ${scene.stableId}: mã hoặc thứ tự shot bị trùng`);
        shotIds.add(shot.stableId); shotOrders.add(shot.order);
        const shotLinks = shot.assets || [];
        if (new Set(shotLinks.map(link => `${link.versionId}:${link.role}`)).size !== shotLinks.length) throw new Error(`Shot ${shot.stableId}: asset bị trùng`);
      }
    }
  }
}
