import { describe, expect, it } from 'vitest';
import { groupTakesByStoryOrder } from '../apps/web/src/components/timeline-take-order';

const take = (episode: number, scene: number, shot: number, id: string, createdAt = '2026-11-14T00:00:00Z') => ({
  id, createdAt,
  shot: { stableId: `SHOT-${shot}`, order: shot, scene: { stableId: `SC-${scene}`, order: scene, episode: { number: episode } } },
});

describe('approved take order in timeline', () => {
  it('lists episodes, scenes and shots in story order instead of creation order', () => {
    const groups = groupTakesByStoryOrder([
      take(2, 1, 1, 'ep2'), take(1, 2, 1, 'scene2'), take(1, 1, 10, 'shot10'),
      take(1, 1, 2, 'shot2'), take(1, 1, 1, 'shot1'),
    ]);
    expect(groups.map(([episode]) => episode)).toEqual([1, 2]);
    expect(groups[0]![1].map(item => item.id)).toEqual(['shot1', 'shot2', 'shot10', 'scene2']);
  });

  it('keeps newer approved versions of the same shot first', () => {
    const groups = groupTakesByStoryOrder([
      take(1, 1, 1, 'old', '2026-11-13T00:00:00Z'),
      take(1, 1, 1, 'new', '2026-11-14T00:00:00Z'),
    ]);
    expect(groups[0]![1].map(item => item.id)).toEqual(['new', 'old']);
  });
});
