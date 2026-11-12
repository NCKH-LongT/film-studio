type StoredVersion = { storageKey: string | null } | null | undefined;
type SourceJob = { model: string; result: unknown } | null | undefined;

export type SeedreamImageSource = {
  source: 'seedream_text_to_image' | 'seedream_image_to_image' | 'other';
  transfer: 'original_url' | 'base64';
  reason: 'available' | 'url_expired' | 'binary_mismatch' | 'image_to_image' | 'other';
  originalUrl: string | null;
};

/** ModelArk image URL eligibility is separate from whether the video model accepts a face. */
export function seedreamImageSource(version: StoredVersion, sourceJob: SourceJob, now = Date.now()): SeedreamImageSource {
  const result = sourceJob?.result as { originalUrl?: string; originalCreatedAt?: string; trustedTextToImage?: boolean; sha256?: string } | null | undefined;
  if (sourceJob?.model !== 'dola-seedream-5-0-flash-260915' || !result) return { source: 'other', transfer: 'base64', reason: 'other', originalUrl: null };
  if (result.trustedTextToImage !== true) return { source: 'seedream_image_to_image', transfer: 'base64', reason: 'image_to_image', originalUrl: null };
  const binarySha = version?.storageKey?.split('/').at(-1);
  if (!binarySha || result.sha256 !== binarySha) return { source: 'seedream_text_to_image', transfer: 'base64', reason: 'binary_mismatch', originalUrl: null };
  const age = typeof result.originalCreatedAt === 'string' ? now - Date.parse(result.originalCreatedAt) : Infinity;
  if (typeof result.originalUrl !== 'string' || !result.originalUrl.startsWith('https://') || !Number.isFinite(age) || age < 0 || age >= 23 * 3600 * 1000) return { source: 'seedream_text_to_image', transfer: 'base64', reason: 'url_expired', originalUrl: null };
  return { source: 'seedream_text_to_image', transfer: 'original_url', reason: 'available', originalUrl: result.originalUrl };
}

export function originalSeedreamUrl(version: StoredVersion, sourceJob: SourceJob, now = Date.now()) {
  return seedreamImageSource(version, sourceJob, now).originalUrl;
}
