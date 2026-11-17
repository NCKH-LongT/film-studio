type Link = {
  role: string;
  assetId: string;
  assetVersionId: string;
  asset: { logicalId: string; name: string };
  assetVersion: { storageKey: string | null; metadata: unknown; markdown: string | null };
};

type Reference = {
  role: string;
  fileName: string;
  variant: string;
  design: { code: string; name: string; prompt: string };
};

export type VideoAttachment = {
  code: string;
  name: string;
  role: string;
  fileName: string;
  variant: string;
  designPrompt: string;
  assetVersionId: string | null;
  mediaPath: string | null;
};

function metadataOf(link: Link): Record<string, unknown> {
  const value = link.assetVersion.metadata;
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function fileNameOf(link: Link): string {
  const metadata = metadataOf(link);
  return String(metadata.fileName || metadata.imageName || link.asset.name);
}

export function resolveShotVideoReferences(shotLinks: Link[], sceneLinks: Link[], references: Reference[], referenceFileNames: unknown) {
  const names = Array.isArray(referenceFileNames) ? referenceFileNames.filter((value): value is string => typeof value === 'string' && !!value.trim()) : [];
  const shotFiles = names.length ? names : null;
  const effectiveLinks = [...shotLinks, ...sceneLinks.filter(sceneLink => !shotLinks.some(shotLink => shotLink.role === sceneLink.role && (shotLink.assetId === sceneLink.assetId || fileNameOf(shotLink) === fileNameOf(sceneLink))))];
  const attachments: VideoAttachment[] = references.filter(reference => reference.role !== 'voice' && (!shotFiles || shotFiles.includes(reference.fileName))).sort((a, b) => a.design.code.localeCompare(b.design.code) || a.fileName.localeCompare(b.fileName)).map(reference => {
    const pinned = effectiveLinks.find(link => link.role === reference.role && link.asset.logicalId === reference.design.code && link.assetVersion.storageKey && fileNameOf(link) === reference.fileName);
    return { code: reference.design.code, name: reference.design.name, role: reference.role, fileName: reference.fileName, variant: reference.variant, designPrompt: reference.design.prompt, assetVersionId: pinned?.assetVersionId || null, mediaPath: pinned ? `/api/studio/assets/versions/${pinned.assetVersionId}/media` : null };
  });
  // Pinned versions are authoritative. Filename hints may be absent or stale after an MCP import.
  for (const link of effectiveLinks) {
    if (!link.assetVersion.storageKey) continue;
    if (attachments.some(item => item.assetVersionId === link.assetVersionId && item.role === link.role)) continue;
    const metadata = metadataOf(link);
    attachments.push({ code: link.asset.logicalId, name: link.asset.name, role: link.role, fileName: fileNameOf(link), variant: String(metadata.variant || 'default'), designPrompt: link.assetVersion.markdown || '', assetVersionId: link.assetVersionId, mediaPath: `/api/studio/assets/versions/${link.assetVersionId}/media` });
  }
  const missingReferences = shotFiles ? shotFiles.filter(fileName => !attachments.some(item => item.fileName === fileName && item.assetVersionId)) : attachments.filter(item => !item.assetVersionId).map(item => item.fileName);
  return { attachments, missingReferences, effectiveLinks };
}
