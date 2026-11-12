import { describe, expect, it } from 'vitest';
import { groupAiStudioJobs, visibleAiStudioJobs } from '../apps/web/src/components/ai-studio-job-groups';

describe('AI Studio draft groups', () => {
  it('keeps image jobs and their album together by asset, with documents separate', () => {
    const jobs = [
      { id: 'album', workflow: 'asset_album', status: 'PROCESSING', input: { images: [{ logicalId: 'C01', name: 'Martin', type: 'CHARACTER' }] } },
      { id: 'image-1', workflow: 'asset_image', status: 'READY', input: { logicalId: 'C01', name: 'Martin', type: 'CHARACTER', albumJobId: 'album' } },
      { id: 'image-2', workflow: 'asset_image', status: 'READY', input: { logicalId: 'P01', name: 'Cuốn sổ', type: 'PROP' } },
      { id: 'image-3', workflow: 'asset_image', status: 'REVIEW', input: { logicalId: 'B01', name: 'Phòng ăn', type: 'LOCATION' } },
      { id: 'plan', workflow: 'film_plan', status: 'READY', input: {} },
    ];
    const sections = groupAiStudioJobs(jobs);
    expect(sections.map(section => section.key)).toEqual(['CHARACTER', 'PROP', 'LOCATION', 'DOCUMENT']);
    expect(sections[0].groups[0].jobs.map(job => job.id)).toEqual(['album', 'image-1']);
    expect(sections[1].groups[0].jobs.map(job => job.id)).toEqual(['image-2']);
    expect(sections[2].groups[0].jobs.map(job => job.id)).toEqual(['image-3']);
    expect(sections[3].groups[0].jobs.map(job => job.id)).toEqual(['plan']);
  });

  it('groups by logical ID, even when two assets share a display name', () => {
    const sections = groupAiStudioJobs([
      { id: 'a', workflow: 'asset_image', status: 'READY', input: { logicalId: 'C01', name: 'Martin', type: 'CHARACTER' } },
      { id: 'b', workflow: 'asset_image', status: 'READY', input: { logicalId: 'C02', name: 'Martin', type: 'CHARACTER' } },
    ]);
    expect(sections[0].groups).toHaveLength(2);
  });

  it('removes images and albums transferred to Review Inbox while retaining active drafts', () => {
    const jobs = [
      { id: 'moved-image', workflow: 'asset_image', status: 'REVIEW', input: {} },
      { id: 'moved-album', workflow: 'asset_album', status: 'REVIEW', input: {} },
      { id: 'ready', workflow: 'asset_image', status: 'READY', input: {} },
      { id: 'failed', workflow: 'asset_album', status: 'FAILED', input: {} },
      { id: 'plan', workflow: 'film_plan', status: 'READY', input: {} },
    ];
    expect(visibleAiStudioJobs(jobs).map(job => job.id)).toEqual(['ready', 'failed', 'plan']);
  });
});
