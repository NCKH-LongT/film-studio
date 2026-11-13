import type { Prisma } from '@prisma/client';

/** Pin a resolved scene reference to only the shots that request that file. */
export async function pinReferenceToShots(db: Pick<Prisma.TransactionClient, 'shot' | 'storyAssetLink'>, sceneId: string, fileName: string, role: string, assetId: string, assetVersionId: string) {
  const shots = await db.shot.findMany({ where: { sceneId }, select: { id: true, content: true, links: { where: { role }, select: { assetId: true, assetVersionId: true, assetVersion: { select: { metadata: true } } } } } });
  let linked = 0;
  for (const shot of shots) {
    const content = shot.content && typeof shot.content === 'object' && !Array.isArray(shot.content) ? shot.content as Record<string, unknown> : {};
    const requested = Array.isArray(content.referenceFileNames) ? content.referenceFileNames.filter((value): value is string => typeof value === 'string') : null;
    if (requested && !requested.includes(fileName)) continue;
    const existing = shot.links.find(link => link.assetId === assetId && (link.assetVersion.metadata as Record<string, unknown>)?.fileName === fileName);
    if (existing?.assetVersionId === assetVersionId) continue;
    if (existing) await db.storyAssetLink.updateMany({ where: { shotId: shot.id, assetId, assetVersionId: existing.assetVersionId, role }, data: { assetVersionId } });
    else await db.storyAssetLink.create({ data: { shotId: shot.id, assetId, assetVersionId, role } });
    linked++;
  }
  return linked;
}
