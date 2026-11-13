type Version = { id: string; versionNo: number; storageKey: string | null; metadata: unknown };
export type MappingAsset = { id: string; logicalId: string; name: string; type: string; masterVersionId: string | null; versions: Version[] };
export type MappedLink = { logicalId: string; versionId: string; role: string };
export type MappingIssue = { kind: 'file' | 'asset' | 'character' | 'background'; value: string; reason: 'missing' | 'ambiguous' };

const normalized = (value: string) => value.normalize('NFC').trim().toLocaleLowerCase('vi');
const roleFor = (type: string) => type === 'CHARACTER' ? 'character' : type === 'PROP' ? 'prop' : type === 'LOCATION' ? 'background' : 'effect';
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()) : [];

/** Match only approved image versions in this project. Ambiguous names are reported, never guessed. */
export function scriptAssetMatcher(assets: MappingAsset[]) {
  const byFile = new Map<string, MappedLink[]>();
  const byId = new Map<string, MappedLink[]>();
  const byName = new Map<string, MappedLink[]>();
  const add = (index: Map<string, MappedLink[]>, key: string, link: MappedLink) => {
    const items = index.get(key) || [];
    if (!items.some(item => item.versionId === link.versionId && item.role === link.role)) items.push(link);
    index.set(key, items);
  };
  for (const asset of assets) {
    const versions = asset.versions.filter(version => !!version.storageKey).sort((a, b) => b.versionNo - a.versionNo);
    if (!versions.length) continue;
    const primary = versions.find(version => version.id === asset.masterVersionId) || versions[0]!;
    const link = (versionId: string): MappedLink => ({ logicalId: asset.logicalId, versionId, role: roleFor(asset.type) });
    add(byId, normalized(asset.logicalId), link(primary.id));
    add(byName, normalized(asset.name), link(primary.id));
    const seenFiles = new Set<string>();
    for (const version of versions) {
      const metadata = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
      for (const field of ['fileName', 'imageName']) {
        const file = metadata[field];
        if (typeof file !== 'string' || !file.trim()) continue;
        const key = normalized(file);
        if (seenFiles.has(key)) continue; // keep the latest approved version of this image slot
        seenFiles.add(key);
        add(byFile, key, link(version.id));
      }
    }
  }
  return (content: Record<string, unknown>, scene = false) => {
    const links: MappedLink[] = [];
    const issues: MappingIssue[] = [];
    const hints: { kind: MappingIssue['kind']; value: string; index: Map<string, MappedLink[]> }[] = [
      ...strings(content.referenceFileNames).map(value => ({ kind: 'file' as const, value, index: byFile })),
      ...strings(content.assetIds).map(value => ({ kind: 'asset' as const, value, index: byId })),
      ...strings(content.characters).map(value => ({ kind: 'character' as const, value, index: byName })),
    ];
    if (scene) for (const value of [content.background, content.location]) if (typeof value === 'string' && value.trim()) hints.push({ kind: 'background', value, index: byName });
    for (const hint of hints) {
      const matches = hint.index.get(normalized(hint.value)) || [];
      const uniqueAssets = new Set(matches.map(item => item.logicalId));
      if (!matches.length || uniqueAssets.size > 1) { issues.push({ kind: hint.kind, value: hint.value, reason: matches.length ? 'ambiguous' : 'missing' }); continue; }
      for (const match of matches) if (!links.some(link => link.versionId === match.versionId && link.role === match.role)) links.push(match);
    }
    return { links, issues, hasHints: hints.length > 0 };
  };
}
