import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { Db } from './db';
import { StudioService } from './studio.service';

const item = z.object({
  stableId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/),
  order: z.number().int().nonnegative(),
  content: z.record(z.string(), z.unknown()),
  assets: z.array(z.object({ versionId: z.string().min(1), role: z.string().trim().min(1).max(40) })).max(30).default([]),
});
const request = z.object({ expectedRevision: z.number().int().positive(), mode: z.enum(['append', 'sync']), shots: z.array(item).max(100) }).refine(value => value.mode === 'sync' || value.shots.length > 0);

@Injectable()
export class ShotWorkService {
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}

  async episode(userId: string, projectId: string, episodeId: string) {
    await this.studio.project(userId, projectId);
    const episode = await this.db.episode.findFirst({ where: { id: episodeId, projectId }, include: { scenes: { orderBy: { order: 'asc' }, include: { shots: { orderBy: { order: 'asc' }, include: { links: { include: { asset: true, assetVersion: true } } } }, links: { include: { asset: true, assetVersion: true } } } } } });
    if (!episode) throw new NotFoundException('Không tìm thấy tập');
    return episode;
  }

  async shot(userId: string, shotId: string) {
    const shot = await this.db.shot.findUnique({ where: { id: shotId }, include: { scene: { include: { episode: true, links: { include: { asset: true, assetVersion: true } } } }, links: { include: { asset: true, assetVersion: true } }, takes: { orderBy: { createdAt: 'desc' } } } });
    if (!shot) throw new NotFoundException('Không tìm thấy shot');
    await this.studio.project(userId, shot.scene.episode.projectId);
    return { ...shot, effectiveAssets: [...shot.scene.links, ...shot.links] };
  }

  async sync(userId: string, sceneId: string, raw: unknown) {
    const parsed = request.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Danh sách shot hoặc expectedRevision không hợp lệ');
    const input = parsed.data;
    const scene = await this.db.scene.findUnique({ where: { id: sceneId }, include: { episode: true } });
    if (!scene) throw new NotFoundException('Không tìm thấy cảnh');
    await this.studio.project(userId, scene.episode.projectId, 'EDITOR');
    if (new Set(input.shots.map(s => s.stableId)).size !== input.shots.length || new Set(input.shots.map(s => s.order)).size !== input.shots.length) throw new BadRequestException('Mã hoặc thứ tự shot bị trùng');
    const assetIds = [...new Set(input.shots.flatMap(s => s.assets.map(a => a.versionId)))];
    const versions = await this.db.assetVersion.findMany({ where: { id: { in: assetIds }, asset: { projectId: scene.episode.projectId }, storageKey: { not: null } }, select: { id: true, assetId: true } });
    if (versions.length !== assetIds.length) throw new BadRequestException('Asset phải là ảnh đã duyệt và thuộc dự án');
    const byVersion = new Map(versions.map(v => [v.id, v]));
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${sceneId + ':shots'}))`;
      const currentScene = await tx.scene.findUnique({ where: { id: sceneId } });
      if (currentScene?.revision !== input.expectedRevision) throw new ConflictException('REVISION_CONFLICT: tải lại cảnh trước khi cập nhật shot');
      const existing = await tx.shot.findMany({ where: { sceneId } });
      const existingByCode = new Map(existing.map(s => [s.stableId, s]));
      const submitted = new Set(input.shots.map(s => s.stableId));
      const removed = input.mode === 'sync' ? existing.filter(s => !submitted.has(s.stableId)) : [];
      if (removed.length) {
        const ids = removed.map(s => s.id);
        const [takes, jobs] = await Promise.all([tx.videoTake.count({ where: { shotId: { in: ids } } }), tx.generationJob.count({ where: { targetId: { in: ids }, projectId: scene.episode.projectId } })]);
        if (takes || jobs) throw new ConflictException('Không thể xóa shot đã có video/job; hãy bỏ shot đó khỏi yêu cầu sync hoặc xử lý phiên bản video trước');
        await tx.frameDependency.deleteMany({ where: { OR: [{ fromShotId: { in: ids } }, { toShotId: { in: ids } }] } });
        await tx.shotFrame.deleteMany({ where: { shotId: { in: ids } } });
        await tx.storyAssetLink.deleteMany({ where: { shotId: { in: ids } } });
        await tx.shot.deleteMany({ where: { id: { in: ids } } });
      }
      const changed: string[] = [];
      for (const entry of input.shots) {
        const prior = existingByCode.get(entry.stableId);
        if (input.mode === 'append' && prior) throw new ConflictException(`Shot ${entry.stableId} đã tồn tại`);
        const shot = prior ? await tx.shot.update({ where: { id: prior.id }, data: { order: entry.order, content: entry.content as Prisma.InputJsonValue, status: 'STALE' } }) : await tx.shot.create({ data: { sceneId, stableId: entry.stableId, order: entry.order, content: entry.content as Prisma.InputJsonValue } });
        await tx.storyAssetLink.deleteMany({ where: { shotId: shot.id } });
        if (entry.assets.length) await tx.storyAssetLink.createMany({ data: entry.assets.map(a => ({ shotId: shot.id, assetVersionId: a.versionId, assetId: byVersion.get(a.versionId)!.assetId, role: a.role })) });
        changed.push(shot.id);
      }
      const updatedScene = await tx.scene.update({ where: { id: sceneId }, data: { revision: { increment: 1 } } });
      return { sceneId, revision: updatedScene.revision, shotIds: changed, deleted: removed.length, reviewRequired: true };
    }, { timeout: 30000 });
  }
}
