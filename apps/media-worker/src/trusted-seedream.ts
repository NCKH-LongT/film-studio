export function originalSeedreamUrl(
  version: { storageKey: string | null } | null | undefined,
  sourceJob: { model: string; result: unknown } | null | undefined,
  now = Date.now()
) {
  const result = sourceJob?.result as { originalUrl?: string; originalCreatedAt?: string; trustedTextToImage?: boolean; sha256?: string } | null | undefined;
  const binarySha = version?.storageKey?.split('/').at(-1);
  const age = result?.originalCreatedAt ? now - Date.parse(result.originalCreatedAt) : Infinity;
  return sourceJob?.model === 'dola-seedream-5-0-flash-260915'
    && result?.trustedTextToImage === true
    && !!binarySha && result.sha256 === binarySha
    && result.originalUrl?.startsWith('https://')
    && age >= 0 && age < 23 * 3600 * 1000 ? result.originalUrl : null;
}
