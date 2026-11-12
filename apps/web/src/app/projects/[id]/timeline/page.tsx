import Link from 'next/link';
import { TimelineStudio } from '../../../../components/TimelineStudio';

export default async function TimelinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <main className="timeline-page"><header><Link href={`/?project=${encodeURIComponent(id)}`}>← Về dự án</Link><span>FILM STUDIO · HẬU KỲ</span></header><TimelineStudio projectId={id} /></main>;
}
