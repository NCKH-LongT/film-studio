import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { Db } from './db';
import { StudioService } from './studio.service';
import { ProductionService } from './production.service';
import { jobTelemetry } from '@film/job-telemetry';

@Injectable()
export class GenerationService {
  private queue: Queue;
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ProductionService) private production: ProductionService) {
    const url = new URL(process.env.REDIS_URL || 'redis://localhost:43183');
    this.queue = new Queue('film-generations', { connection: { host: url.hostname, port: Number(url.port || 6379) } });
  }
  async createSceneSuggestion(userId: string, projectId: string, sceneId: string, b: { provider: string; model: string; instruction: string; idempotencyKey: string; confirmPaid?: boolean }) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const packet = await this.production.workPacket(userId, projectId, sceneId);
    if (!['mock','gemini','claude','grok'].includes(b.provider) || !b.model?.trim() || !b.instruction?.trim() || b.instruction.length > 2000 || !b.idempotencyKey || b.idempotencyKey.length < 8) throw new BadRequestException('Invalid generation request');
    if (b.provider !== 'mock' && (process.env.ENABLE_PAID_PROVIDERS !== 'true' || b.confirmPaid !== true)) throw new BadRequestException('Paid provider disabled or not confirmed');
    const job = await this.db.generationJob.upsert({ where: { projectId_idempotencyKey: { projectId, idempotencyKey: b.idempotencyKey } }, update: {}, create: { projectId, targetType: 'script', targetId: sceneId, provider: b.provider, model: b.model, workflow: 'scene_suggestion', input: { packet, instruction: b.instruction } as Prisma.InputJsonValue, idempotencyKey: b.idempotencyKey, actorUserId: userId } });
    if (job.status === 'QUEUED') await jobTelemetry.append(projectId, 'generation', job.id, 'QUEUED', 'Đã xếp hàng tạo gợi ý cảnh', 0);
    await this.queue.add('generate', { jobId: job.id }, { jobId: job.id, attempts: b.provider === 'mock' ? 3 : 1, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 100, removeOnFail: 100 });
    return job;
  }
  async listJobs(userId: string, projectId: string) { await this.studio.project(userId, projectId); return this.db.generationJob.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 50 }); }
  async reviewJob(userId: string, id: string, action: 'approve'|'reject') {
    if (action !== 'approve' && action !== 'reject') throw new BadRequestException('Invalid review action');
    const job = await this.db.generationJob.findUnique({ where: { id } }); if (!job) throw new NotFoundException();
    await this.studio.project(userId, job.projectId, 'REVIEWER');
    if (job.status !== 'READY' || job.targetType !== 'script') throw new ConflictException('Job not ready for script review');
    if (action === 'reject') return this.db.generationJob.update({ where: { id }, data: { status: 'REJECTED' } });
    const packet = (job.input as any).packet; const current = await this.production.workPacket(userId, job.projectId, job.targetId);
    if (current.revisionId !== packet.revisionId) throw new ConflictException('REVISION_CONFLICT');
    const scene = await this.db.scene.findUnique({ where: { id: job.targetId } }); if (!scene) throw new NotFoundException();
    const result = job.result as { text?: string } | null; if (!result?.text) throw new BadRequestException('No generated text');
    await this.production.updateScene(userId, scene.id, { expectedRevision: scene.revision, content: { ...(scene.content as Record<string, unknown>), action: result.text } });
    await this.db.generationJob.update({ where: { id }, data: { status: 'APPROVED' } });
    return this.production.approveEpisode(userId, scene.episodeId);
  }
}
