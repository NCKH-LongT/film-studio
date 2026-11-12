export type ReviewItem = { id: string; logicalId: string; name: string; type: string; normalizedData?: Record<string, unknown>; mediaState: string; reviewStatus: string; storageKey?: string; error?: string | null };
export type ReviewBatch = { id: string; sourceType: string; status: string; createdAt: string; items: ReviewItem[] };
export type ReviewEntry<T extends ReviewItem = ReviewItem> = { item: T; batch: ReviewBatch };

export const reviewSections = [
  { key: 'CHARACTER', label: 'Nhân vật' },
  { key: 'LOCATION', label: 'Bối cảnh' },
  { key: 'PROP', label: 'Props' },
  { key: 'OTHER', label: 'Khác' },
] as const;

export function hasImportProblem(item: ReviewItem) {
  return item.reviewStatus !== 'APPROVED' && (!!item.error || item.mediaState === 'PENDING_BINARY' || item.mediaState === 'FAILED' || (item.type === 'IMAGE' && !item.storageKey));
}

export function isReviewReady(item: ReviewItem) {
  return item.reviewStatus === 'PENDING' && !item.error && item.mediaState !== 'PENDING_BINARY' && item.mediaState !== 'FAILED' && (item.type !== 'IMAGE' || !!item.storageKey);
}

function sectionFor(item: ReviewItem): string {
  if (['CHARACTER', 'LOCATION', 'PROP'].includes(item.type)) return item.type;
  const code = item.normalizedData?.catalogCode;
  return typeof code === 'string' ? ({ C: 'CHARACTER', B: 'LOCATION', P: 'PROP' } as Record<string, string>)[code.charAt(0).toUpperCase()] || 'OTHER' : 'OTHER';
}

export function groupReviewEntries<T extends ReviewItem>(entries: ReviewEntry<T>[]) {
  return reviewSections.map(section => {
    const groups = new Map<string, { key: string; name: string; code: string; entries: ReviewEntry<T>[] }>();
    for (const entry of entries) {
      const item = entry.item;
      if (sectionFor(item) !== section.key) continue;
      const data = item.normalizedData || {};
      const code = typeof data.catalogCode === 'string' ? data.catalogCode : '';
      const logicalId = typeof data.groupLogicalId === 'string' && data.groupLogicalId ? data.groupLogicalId : item.logicalId;
      const key = `${section.key}:${logicalId}`;
      if (!groups.has(key)) groups.set(key, { key, name: typeof data.groupName === 'string' && data.groupName ? data.groupName : item.name, code: code || logicalId, entries: [] });
      groups.get(key)!.entries.push(entry);
    }
    return { ...section, groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi')) };
  }).filter(section => section.groups.length);
}
