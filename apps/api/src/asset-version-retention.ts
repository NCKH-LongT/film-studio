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
