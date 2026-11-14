type ImageVersion = { id: string; assetId: string; versionNo: number; storageKey: string | null; metadata: unknown };

export function imageSlot(version: ImageVersion) {
  const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
  return typeof metadata.fileName === 'string' && metadata.fileName || typeof metadata.imageName === 'string' && metadata.imageName || version.id;
}

export function oldImageVersions<T extends ImageVersion>(versions: T[]) {
  const latest = new Map<string, T>();
  const old: { version: T; replacement: T }[] = [];
  for (const version of [...versions].filter(item => item.storageKey).sort((a, b) => b.versionNo - a.versionNo)) {
    const key = `${version.assetId}:${imageSlot(version)}`;
    const replacement = latest.get(key);
    if (replacement) old.push({ version, replacement });
    else latest.set(key, version);
  }
  return { current: [...latest.values()], old };
}

type ImageOrigin = { sourceKind: string; metadata: unknown; storageKey: string | null };
type SourceJob = { provider: string; model: string; workflow: string; result: unknown } | null | undefined;

/** Only a reviewed BytePlus image job proves that a stored image came from Seedream. */
export function isVerifiedSeedreamImage(version: ImageOrigin, job: SourceJob) {
  const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
  const result = job?.result && typeof job.result === 'object' && !Array.isArray(job.result) ? job.result as Record<string, unknown> : {};
  return version.sourceKind === 'ai' && metadata.provider === 'byteplus' && typeof metadata.generationJobId === 'string'
    && job?.provider === 'byteplus' && job.workflow === 'asset_image' && /^dola-seedream-/i.test(job.model)
    && typeof result.sha256 === 'string' && result.sha256 === version.storageKey?.split('/').at(-1);
}
