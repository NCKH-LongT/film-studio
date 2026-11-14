type StoryTake = {
  id: string;
  createdAt?: string;
  shot: {
    stableId: string;
    order?: number;
    scene?: { stableId: string; order?: number; episode: { number: number } };
  };
};

const natural = (left: string, right: string) => left.localeCompare(right, 'vi', { numeric: true });

export function groupTakesByStoryOrder<T extends StoryTake>(takes: readonly T[]): [number, T[]][] {
  const groups = new Map<number, T[]>();
  for (const take of takes) {
    const episode = take.shot.scene?.episode.number ?? 0;
    if (!groups.has(episode)) groups.set(episode, []);
    groups.get(episode)!.push(take);
  }
  for (const items of groups.values()) items.sort((a, b) =>
    (a.shot.scene?.order ?? Number.MAX_SAFE_INTEGER) - (b.shot.scene?.order ?? Number.MAX_SAFE_INTEGER)
    || natural(a.shot.scene?.stableId || '', b.shot.scene?.stableId || '')
    || (a.shot.order ?? Number.MAX_SAFE_INTEGER) - (b.shot.order ?? Number.MAX_SAFE_INTEGER)
    || natural(a.shot.stableId, b.shot.stableId)
    || (b.createdAt || '').localeCompare(a.createdAt || '')
    || natural(a.id, b.id));
  return [...groups.entries()].sort(([a], [b]) => a - b);
}
