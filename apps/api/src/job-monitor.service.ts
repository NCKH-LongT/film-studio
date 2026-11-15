import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { JobKind, jobTelemetry } from '@film/job-telemetry';
import { Db } from './db';
import { StudioService } from './studio.service';
import { videoImageProvenance } from './video-image-provenance';

type MonitoredJob = { id: string; kind: JobKind; status: string; title: string; detail: string; createdAt: Date; updatedAt?: Date; error?: string | null; progress?: number; stage?: string };
const safeError = (value?: string | null) => value?.replace(/https?:\/\/\S+/gi, '[URL]').replace(/(key|token|password|secret)\s*[:=]\s*\S+/gi, '$1=[REDACTED]').slice(0, 300) || null;

@Injectable()
export class JobMonitorService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}

  private async jobs(projectId: string) {
    const [imports, generations, albums, renders, takes] = await Promise.all([
      this.db.importBatch.findMany({ where: { projectId, sourceType: 'drive' }, orderBy: { createdAt: 'desc' }, take: 40, include: { _count: { select: { items: true } } } }),
      this.db.generationJob.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, status: true, workflow: true, provider: true, model: true, targetType: true, targetId: true, createdAt: true, updatedAt: true, error: true } }),
      this.db.generationJob.findMany({ where: { projectId, workflow: 'asset_album' }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, status: true, workflow: true, provider: true, model: true, targetType: true, targetId: true, createdAt: true, updatedAt: true, error: true } }),
      this.db.renderJob.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 30, include: { timelineVersion: { select: { versionNo: true } } } }),
      this.db.videoTake.findMany({ where: { status: 'APPROVED', shot: { scene: { episode: { projectId } } } }, orderBy: { createdAt: 'desc' }, take: 30, include: { shot: { select: { stableId: true, frames: { where: { role: 'actual_last' }, select: { status: true } } } } } })
    ]);
    const videoShotIds = [...new Set([...generations, ...albums].filter(job => job.targetType === 'video').map(job => job.targetId))];
    const videoShots = videoShotIds.length ? await this.db.shot.findMany({ where: { id: { in: videoShotIds } }, select: { id: true, stableId: true, scene: { select: { title: true, episode: { select: { number: true, title: true, project: { select: { name: true } } } } } } } }) : [];
    const videoShotById = new Map(videoShots.map(shot => [shot.id, shot]));
    const regular: MonitoredJob[] = [
      ...imports.map(b => ({ id: b.id, kind: 'drive' as const, status: b.status, title: 'Nhập ảnh Google Drive', detail: `${b._count.items} ảnh trong batch`, createdAt: b.createdAt, error: safeError(b.error) })),
      ...[...new Map([...generations, ...albums].map(g => [g.id, g])).values()].map(g => ({ id: g.id, kind: 'generation' as const, status: g.status, title: ({ film_plan: 'Tạo kịch bản', asset_image: 'Tạo ảnh', asset_album: 'Tạo lại bộ ảnh', scene_suggestion: 'Gợi ý cảnh', first_last_frame: 'Tạo video shot', provider_image_to_video: 'Tạo video shot', image_prompt_catalog: 'Bộ prompt ảnh', video_prompt_preflight: 'Kiểm tra prompt video', timeline_transcription: 'Nhận dạng phụ đề từ âm thanh' } as Record<string, string>)[g.workflow] || g.workflow, detail: `${g.provider} · ${g.model} · ${videoShotById.get(g.targetId)?.stableId || g.targetType}`, createdAt: g.createdAt, updatedAt: g.updatedAt, error: safeError(g.error) })),
      ...renders.map(r => ({ id: r.id, kind: 'render' as const, status: r.status, title: `Render phim v${r.timelineVersion.versionNo}`, detail: r.durationSec ? `${r.durationSec.toFixed(1)} giây` : 'Timeline đã duyệt', createdAt: r.createdAt, updatedAt: r.updatedAt, error: safeError(r.error) }))
    ];
    const extracts = await Promise.all(takes.map(async t => {
      const latest = await jobTelemetry.latest(projectId, 'extract', t.id);
      if (!latest && !t.shot.frames.length) return null;
      const status = latest?.stage === 'READY' ? 'READY' : latest?.stage === 'FAILED' ? 'FAILED' : ['QUEUED', 'RETRY'].includes(latest?.stage || '') ? 'QUEUED' : latest ? 'PROCESSING' : t.shot.frames.some(f => f.status === 'READY') ? 'READY' : 'FAILED';
      return { id: t.id, kind: 'extract' as const, status, title: 'Trích frame cuối', detail: `Shot ${t.shot.stableId}`, createdAt: t.createdAt, stage: latest?.stage, progress: latest?.progress };
    }));
    const jobs = [...regular, ...extracts.filter((x): x is NonNullable<typeof x> => x !== null)] as MonitoredJob[];
    jobs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const recent = jobs.slice(0, 100);
    const extraAlbums = albums.filter(album => !recent.some(job => job.id === album.id)).slice(0, 10);
    return [...recent.slice(0, 100 - extraAlbums.length), ...regular.filter(job => extraAlbums.some(album => album.id === job.id))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async list(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    const jobs = await this.jobs(projectId);
    return Promise.all(jobs.map(async job => {
      const latest = await jobTelemetry.latest(projectId, job.kind, job.id);
      return { ...job, stage: latest?.stage || job.stage || null, progress: latest?.progress ?? job.progress ?? (job.status === 'READY' ? 100 : 0) };
    }));
  }
  async detail(userId: string, projectId: string, kind: JobKind, jobId: string) {
    await this.studio.project(userId, projectId);
    if (!['drive', 'generation', 'render', 'extract'].includes(kind)) throw new NotFoundException();
    const job = (await this.jobs(projectId)).find(item => item.kind === kind && item.id === jobId);
    if (!job) throw new NotFoundException('Không tìm thấy job trong dự án');
    const trace = await jobTelemetry.read(projectId, kind, jobId);
    let work: Record<string, unknown> = {};
    if (kind === 'drive') {
      const [total, downloaded, failed] = await Promise.all([
        this.db.importItem.count({ where: { batchId: jobId } }),
        this.db.importItem.count({ where: { batchId: jobId, storageKey: { not: null } } }),
        this.db.importItem.count({ where: { batchId: jobId, error: { not: null } } })
      ]);
      work = { total, downloaded, failed };
    } else if (kind === 'render') {
      const render = await this.db.renderJob.findUnique({ where: { id: jobId }, include: { timelineVersion: true } });
      const tracks = render?.timelineVersion.tracks as { clips?: unknown[] } | undefined;
      work = { clips: tracks?.clips?.length || 0, aspectRatio: render?.timelineVersion.aspectRatio, fps: render?.timelineVersion.fps, durationSec: render?.durationSec };
    } else if (kind === 'generation') {
      const generation = await this.db.generationJob.findUnique({ where: { id: jobId }, select: { workflow: true, provider: true, model: true, targetType: true, targetId: true, providerJobId: true, estimatedCost: true, actualCost: true, billedTokens: true, meteredTokens: true, providerUsage: true, input: true, result: true } });
      const input = generation?.input && typeof generation.input === 'object' && !Array.isArray(generation.input) ? generation.input as Record<string, unknown> : {};
      const selected = input.options;
      const options = selected && typeof selected === 'object' && !Array.isArray(selected) ? selected as Record<string, unknown> : {};
      const imageIds = generation?.targetType === 'video' && Array.isArray(input.imageVersionIds) ? input.imageVersionIds.filter((value): value is string => typeof value === 'string') : [];
      const sentSources = Array.isArray(input.imageSources) ? input.imageSources.filter((value): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)) : [];
      const sentById = new Map(sentSources.filter(value => typeof value.assetVersionId === 'string').map(value => [value.assetVersionId as string, value]));
      const referenceImages = (await videoImageProvenance(this.db, projectId, imageIds)).map((image, index) => {
        const sent = sentById.get(image.assetVersionId);
        return { contentIndex: index + 1, ...image, transferRecorded: !!sent, ...(sent && typeof sent.source === 'string' && typeof sent.transfer === 'string' && typeof sent.reason === 'string' ? { source: sent.source, transfer: sent.transfer, reason: sent.reason } : {}) };
      });
      const outcome = generation?.result && typeof generation.result === 'object' && !Array.isArray(generation.result) ? generation.result as Record<string, unknown> : {};
      const videoShot = generation?.targetType === 'video' ? await this.db.shot.findUnique({ where: { id: generation.targetId }, select: { stableId: true, scene: { select: { stableId: true, title: true, episode: { select: { number: true, title: true, project: { select: { name: true } } } } } } } }) : null;
      work = { workflow: generation?.workflow, provider: generation?.provider, model: generation?.model, targetType: generation?.targetType, targetId: generation?.targetId, ...(videoShot ? { film: videoShot.scene.episode.project.name, episode: `EP${String(videoShot.scene.episode.number).padStart(2, '0')} · ${videoShot.scene.episode.title}`, scene: `${videoShot.scene.stableId} · ${videoShot.scene.title}`, shot: videoShot.stableId } : {}), ...(generation?.workflow === 'video_prompt_preflight' ? { shot: input.shotStableId, shotId: input.shotId, maxPromptChars: input.maxPromptChars } : {}), ...(generation?.workflow === 'timeline_transcription' ? { clips: Array.isArray(input.clips) ? input.clips.length : 0, subtitles: Array.isArray(outcome.subtitles) ? outcome.subtitles.length : 0, silentClips: outcome.silentClips } : {}), ...options, referenceImages, ...(generation?.workflow === 'asset_album' ? { totalImages: outcome.total, completedImages: outcome.completed, lastFileName: outcome.lastFileName } : {}), ...(typeof input.albumJobId === 'string' ? { albumJobId: input.albumJobId } : {}), billedTokens: generation?.billedTokens, meteredTokens: generation?.meteredTokens, providerUsage: generation?.providerUsage, canResume: job.status === 'FAILED' && !!generation?.providerJobId, estimatedCost: generation?.estimatedCost, actualCost: generation?.actualCost };
    }
    return { ...job, stage: trace.events.at(-1)?.stage || job.stage || null, progress: trace.events.at(-1)?.progress ?? job.progress ?? (job.status === 'READY' ? 100 : 0), work, ...trace };
  }
}
