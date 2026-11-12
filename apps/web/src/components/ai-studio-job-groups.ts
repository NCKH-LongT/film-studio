export type GroupableAiJob = {
  id: string;
  workflow: string;
  status: string;
  input: {
    type?: string;
    logicalId?: string;
    name?: string;
    images?: { type?: string; logicalId?: string; name?: string }[];
  };
};

const sections = [
  { key: 'CHARACTER', label: 'Nhân vật' },
  { key: 'PROP', label: 'Props' },
  { key: 'LOCATION', label: 'Bối cảnh' },
  { key: 'OTHER', label: 'Ảnh khác' },
  { key: 'DOCUMENT', label: 'Kịch bản & bộ prompt' },
] as const;

export function visibleAiStudioJobs<T extends GroupableAiJob>(jobs: T[]): T[] {
  return jobs.filter(job => ['film_plan', 'asset_image', 'image_prompt_catalog', 'asset_album'].includes(job.workflow)
    && !(job.status === 'REVIEW' && (job.workflow === 'asset_image' || job.workflow === 'asset_album')));
}

export function groupAiStudioJobs<T extends GroupableAiJob>(jobs: T[]) {
  const buckets = new Map<string, Map<string, { key: string; name: string; jobs: T[] }>>();
  for (const job of jobs) {
    const image = job.workflow === 'asset_image' || job.workflow === 'asset_album';
    const identity = job.workflow === 'asset_album' ? job.input.images?.[0] : job.input;
    const logicalId = identity?.logicalId?.trim() || job.id;
    const prefix = logicalId.charAt(0).toUpperCase();
    const type = identity?.type?.toUpperCase() || ({ C: 'CHARACTER', P: 'PROP', B: 'LOCATION' } as Record<string, string>)[prefix];
    const section = image && ['CHARACTER', 'PROP', 'LOCATION'].includes(type || '') ? type! : image ? 'OTHER' : 'DOCUMENT';
    const key = image ? `${section}:${logicalId}` : `${section}:${job.workflow}`;
    const name = image ? identity?.name?.trim() || logicalId : job.workflow === 'film_plan' ? 'Kịch bản' : 'Bộ prompt ảnh';
    if (!buckets.has(section)) buckets.set(section, new Map());
    const groups = buckets.get(section)!;
    if (!groups.has(key)) groups.set(key, { key, name, jobs: [] });
    groups.get(key)!.jobs.push(job);
  }
  return sections.map(section => ({
    ...section,
    groups: [...(buckets.get(section.key)?.values() || [])].sort((a, b) => a.name.localeCompare(b.name, 'vi')),
  })).filter(section => section.groups.length);
}
