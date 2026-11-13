import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DeleteObjectsCommand, S3Client } from '@aws-sdk/client-s3';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Db } from './db';
import { StudioService } from './studio.service';
import { ScriptTransferService } from './script-transfer.service';

const selection = z.object({ episodeIds: z.array(z.string().min(1)).min(1).max(100).optional() }).strict();
const confirmation = selection.extend({ projectName: z.string(), revision: z.string().regex(/^[a-f0-9]{64}$/) });

@Injectable()
export class EpisodeResetService {
  private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ScriptTransferService) private transfer: ScriptTransferService) {}

  private async affected(db: Db | Prisma.TransactionClient, projectId: string, raw: { episodeIds?: string[] }) {
    const ids = raw.episodeIds ? [...new Set(raw.episodeIds)] : undefined;
    const episodes = await db.episode.findMany({ where: { projectId, ...(ids ? { id: { in: ids } } : {}) }, select: { id: true, number: true, title: true, scenes: { select: { id: true, shots: { select: { id: true, takes: { select: { id: true, storageKey: true } } } } } } } });
    if (ids && episodes.length !== ids.length) throw new NotFoundException('Có tập không thuộc dự án');
    const episodeIds = episodes.map(item => item.id);
    const sceneIds = episodes.flatMap(item => item.scenes.map(scene => scene.id));
    const shotIds = episodes.flatMap(item => item.scenes.flatMap(scene => scene.shots.map(shot => shot.id)));
    const takes = episodes.flatMap(item => item.scenes.flatMap(scene => scene.shots.flatMap(shot => shot.takes)));
    const takeIds = new Set(takes.map(take => take.id));
    const timelines = await db.timelineVersion.findMany({ where: { projectId }, select: { id: true, tracks: true } });
    const timelineIds = timelines.filter(timeline => {
      const tracks = timeline.tracks as { clips?: { takeId?: string }[] } | null;
      return Array.isArray(tracks?.clips) && tracks.clips.some(clip => !!clip.takeId && takeIds.has(clip.takeId));
    }).map(timeline => timeline.id);
    const [renders, jobs, sessions] = await Promise.all([
      db.renderJob.findMany({ where: { projectId, timelineVersionId: { in: timelineIds } }, select: { id: true, status: true, storageKey: true, subtitleKey: true } }),
      db.generationJob.findMany({ where: { projectId, targetId: { in: [...episodeIds, ...sceneIds, ...shotIds] } }, select: { id: true, status: true } }),
      db.workSession.findMany({ where: { projectId }, select: { id: true, scope: true } }),
    ]);
    const selectedScenes = new Set(sceneIds);
    const sessionIds = sessions.filter(session => selectedScenes.has((session.scope as { sceneId?: string } | null)?.sceneId || '')).map(session => session.id);
    return { episodes, episodeIds, sceneIds, shotIds, takes, timelineIds, renders, jobs, sessionIds };
  }
  async preview(userId: string, projectId: string, raw: unknown) {
    await this.studio.project(userId, projectId, 'OWNER');
    const input = selection.parse(raw);
    const state = await this.affected(this.db, projectId, input);
    return { revision: await this.transfer.revision(projectId), episodes: state.episodes.map(({ id, number, title }) => ({ id, number, title })), counts: { episodes: state.episodeIds.length, scenes: state.sceneIds.length, shots: state.shotIds.length, takes: state.takes.length, generationJobs: state.jobs.length, timelines: state.timelineIds.length, renders: state.renders.length }, assetsPreserved: true, activeJobs: state.jobs.filter(job => ['QUEUED', 'PROCESSING'].includes(job.status)).length + state.renders.filter(render => ['QUEUED', 'PROCESSING'].includes(render.status)).length };
  }
  async reset(userId: string, projectId: string, raw: unknown) {
    const project = await this.studio.project(userId, projectId, 'OWNER');
    const input = confirmation.parse(raw);
    if (input.projectName !== project.name) throw new BadRequestException('Nhập đúng tên phim để xác nhận');
    const output = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':script-transfer'}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':production-import'}))`;
      if (await this.transfer.revision(projectId, tx) !== input.revision) throw new ConflictException('Kịch bản đã thay đổi; xem trước lại trước khi xóa');
      const state = await this.affected(tx, projectId, input);
      if (!state.episodeIds.length) throw new BadRequestException('Không có tập để xóa');
      if (state.jobs.some(job => ['QUEUED', 'PROCESSING'].includes(job.status)) || state.renders.some(render => ['QUEUED', 'PROCESSING'].includes(render.status))) throw new ConflictException('Có job video/render đang chạy; chờ hoàn tất rồi thử lại');
      const outside = await tx.frameDependency.findMany({ where: { fromShotId: { in: state.shotIds }, toShotId: { notIn: state.shotIds } }, select: { toShotId: true } });
      if (outside.length) await tx.shot.updateMany({ where: { id: { in: outside.map(item => item.toShotId) } }, data: { status: 'STALE', approvedVideoTakeId: null } });
      await tx.scriptChangeProposal.deleteMany({ where: { workSessionId: { in: state.sessionIds } } });
      await tx.workSession.deleteMany({ where: { id: { in: state.sessionIds } } });
      await tx.frameDependency.deleteMany({ where: { OR: [{ fromShotId: { in: state.shotIds } }, { toShotId: { in: state.shotIds } }] } });
      await tx.shotFrame.deleteMany({ where: { shotId: { in: state.shotIds } } });
      await tx.storyAssetLink.deleteMany({ where: { OR: [{ sceneId: { in: state.sceneIds } }, { shotId: { in: state.shotIds } }] } });
      await tx.renderJob.deleteMany({ where: { id: { in: state.renders.map(render => render.id) } } });
      await tx.timelineVersion.deleteMany({ where: { id: { in: state.timelineIds } } });
      await tx.videoTake.deleteMany({ where: { id: { in: state.takes.map(take => take.id) } } });
      await tx.generationJob.deleteMany({ where: { id: { in: state.jobs.map(job => job.id) } } });
      await tx.shot.deleteMany({ where: { id: { in: state.shotIds } } });
      await tx.sceneReference.deleteMany({ where: { sceneId: { in: state.sceneIds } } });
      await tx.scene.deleteMany({ where: { id: { in: state.sceneIds } } });
      await tx.scriptVersion.deleteMany({ where: { episodeId: { in: state.episodeIds } } });
      await tx.episode.deleteMany({ where: { id: { in: state.episodeIds } } });
      if (!await tx.episode.count({ where: { projectId } })) {
        await tx.referenceDesign.deleteMany({ where: { projectId } });
        await tx.productionSource.deleteMany({ where: { projectId } });
        const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
        const { productionSourceId: _source, ...retainedBible } = bible;
        await tx.project.update({ where: { id: projectId }, data: { bible: retainedBible as Prisma.InputJsonValue } });
      }
      await tx.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } });
      return { deletedEpisodes: state.episodeIds.length, deletedScenes: state.sceneIds.length, deletedShots: state.shotIds.length, deletedTakes: state.takes.length, deletedTimelines: state.timelineIds.length, deletedRenders: state.renders.length,
        mediaKeys: [...new Set([...state.takes.map(take => take.storageKey), ...state.renders.flatMap(render => [render.storageKey, render.subtitleKey])].filter((key): key is string => !!key && ['takes', 'pending-takes', 'renders'].some(prefix => key.startsWith(`${prefix}/${projectId}/`))))] };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120000 });
    let mediaDeleted = 0, mediaCleanupFailed = 0;
    for (let index = 0; index < output.mediaKeys.length; index += 1000) {
      const keys = output.mediaKeys.slice(index, index + 1000);
      try { const result = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys.map(Key => ({ Key })), Quiet: true } })); mediaDeleted += keys.length - (result.Errors?.length || 0); mediaCleanupFailed += result.Errors?.length || 0; }
      catch { mediaCleanupFailed += keys.length; }
    }
    const { mediaKeys: _keys, ...counts } = output;
    return { ...counts, mediaDeleted, mediaCleanupFailed, assetsPreserved: true };
  }
}
