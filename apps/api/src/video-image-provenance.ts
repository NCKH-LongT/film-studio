import { seedreamImageSource } from '@film/schemas';
import { Db } from './db';

function fields(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function slot(version: { id: string; metadata: unknown }) {
  const metadata = fields(version.metadata);
  return typeof metadata.fileName === 'string' && metadata.fileName || typeof metadata.imageName === 'string' && metadata.imageName || version.id;
}

/** The same source check used by the media worker, with no signed URL exposed to the browser. */
export async function videoImageProvenance(db: Db, projectId: string, imageIds: string[]) {
  if (!imageIds.length) return [];
  const versions = await db.assetVersion.findMany({ where: { id: { in: imageIds }, asset: { projectId } }, select: { id: true, assetId: true, versionNo: true, storageKey: true, metadata: true, sourceKind: true, asset: { select: { name: true } } } });
  const assetIds = [...new Set(versions.map(version => version.assetId))];
  const allVersions = await db.assetVersion.findMany({ where: { assetId: { in: assetIds }, storageKey: { not: null } }, orderBy: { versionNo: 'desc' }, select: { id: true, assetId: true, metadata: true } });
  const latestBySlot = new Map<string, string>();
  for (const version of allVersions) {
    const key = `${version.assetId}:${slot(version)}`;
    if (!latestBySlot.has(key)) latestBySlot.set(key, version.id);
  }
  const jobIds = [...new Set(versions.map(version => fields(version.metadata).generationJobId).filter((id): id is string => typeof id === 'string'))];
  const jobs = jobIds.length ? await db.generationJob.findMany({ where: { id: { in: jobIds }, projectId, workflow: 'asset_image', provider: 'byteplus' }, select: { id: true, model: true, result: true } }) : [];
  const byId = new Map(versions.map(version => [version.id, version]));
  const byJobId = new Map(jobs.map(job => [job.id, job]));
  return imageIds.map(id => {
    const version = byId.get(id);
    if (!version) return { assetVersionId: id, fileName: 'Ảnh không còn trong dự án', sourceKind: 'unknown', source: 'other' as const, transfer: 'base64' as const, reason: 'other' as const, latestVersionId: null, isCurrent: false };
    const metadata = fields(version.metadata);
    const jobId = typeof metadata.generationJobId === 'string' ? metadata.generationJobId : '';
    const source = seedreamImageSource(version, byJobId.get(jobId));
    const latestVersionId = latestBySlot.get(`${version.assetId}:${slot(version)}`) || version.id;
    return { assetVersionId: id, fileName: slot(version) === version.id ? version.asset.name : slot(version), sourceKind: version.sourceKind, source: source.source, transfer: source.transfer, reason: source.reason, latestVersionId, isCurrent: latestVersionId === id };
  });
}
