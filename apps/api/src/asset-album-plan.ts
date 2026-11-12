import type { ImagePromptCatalog } from '@film/schemas';

type Version = { id: string; versionNo: number; storageKey: string | null; markdown: string | null; metadata: unknown };
type Album = { id: string; logicalId: string; name: string; type: string; description: string; versions: Version[] };
type Brief = { visualStyle: string; aspectRatio: string };

function fields(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function string(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }

export function planAssetAlbum(asset: Album, brief: Brief, catalog: ImagePromptCatalog | null) {
  const latest = new Map<string, Version>();
  for (const version of [...asset.versions].sort((a, b) => b.versionNo - a.versionNo)) {
    if (!version.storageKey) continue;
    const metadata = fields(version.metadata);
    const slot = string(metadata.fileName) || string(metadata.imageName) || `${asset.logicalId}-${version.versionNo}.png`;
    if (!latest.has(slot)) latest.set(slot, version);
  }
  return [...latest.values()].sort((a, b) => a.versionNo - b.versionNo).map(version => {
    const metadata = fields(version.metadata);
    const code = string(metadata.catalogCode);
    const variant = string(metadata.variant) || 'default';
    const entry = catalog && /^[CPBF]\d{2}$/i.test(code) ? catalog.entries.find(item => item.code === code.toUpperCase()) : null;
    const catalogPrompt = entry ? `Shared style: ${catalog!.style}\nAsset design: ${entry.body}\nProduction notes: ${catalog!.productionNotes}` : '';
    const fileName = string(metadata.fileName) || `${asset.logicalId}-${version.versionNo}.png`;
    const source = catalogPrompt || string(metadata.prompt) || string(metadata.description) || version.markdown?.trim() || asset.description || asset.name;
    const prefix = [
      `Create one new reference image of ${asset.type.toLowerCase()} ${asset.name}.`,
      `Project visual style: ${brief.visualStyle || 'cinematic continuity'}. Aspect ratio: ${brief.aspectRatio}.`,
      `Match the identity and design of the approved ${asset.name} asset set. This slot is ${fileName}${variant !== 'default' ? `, variant ${variant}` : ''}.`
    ].join('\n\n');
    const suffix = 'Use an original fictional design. Do not imitate a recognizable real person or add logos, watermarks, or embedded text.';
    const prompt = `${prefix}\n\n${source.slice(0, Math.max(0, 2000 - prefix.length - suffix.length - 4))}\n\n${suffix}`;
    return { assetId: asset.id, sourceVersionId: version.id, logicalId: asset.logicalId, name: asset.name, type: asset.type, fileName, catalogCode: code || null, variant, prompt };
  });
}
