import { redirect } from 'next/navigation';

const tabs = new Set(['overview', 'imports', 'assets', 'script', 'ai', 'jobs']);

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const query = new URLSearchParams({ project: id });
  if (typeof tab === 'string' && tabs.has(tab)) query.set('tab', tab);
  redirect(`/?${query}`);
}
