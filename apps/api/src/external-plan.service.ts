import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Db } from './db';
import { StudioService } from './studio.service';
import jwt from 'jsonwebtoken';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

const key = z.string().min(8).max(160);
const planId = z.string().min(1).max(160);
const createInput = z.object({ name: z.string().trim().min(1).max(180), brief: z.string().max(12000), sourcePlanId: planId, idempotencyKey: key });
const updateInput = createInput.extend({ projectId: z.string().min(1), sourceRevision: z.number().int().nonnegative(), scope: z.object({ episode: z.unknown(), shot_group: z.unknown(), shot: z.unknown() }) });
const artifactInput = z.object({ projectId: z.string().min(1), sourcePlanId: planId, sourceJobId: z.string().min(1).max(160), sourceRunId: z.string().min(1).max(160), inputRevision: z.number().int().nonnegative(), kind: z.enum(['brief','story','script','shots','characters','environment','package','takes','edit','music','master']), content: z.string().max(1000000), internalReview: z.enum(['approved','auto_passed']), idempotencyKey: key });
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

@Injectable()
export class ExternalPlanService {
  private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) {}

  async create(userId: string, raw: unknown) {
    const b = createInput.parse(raw);
    const memberships = await this.db.workspaceMember.findMany({ where: { userId, role: { in: ['OWNER','EDITOR'] } }, orderBy: { workspaceId: 'asc' }, select: { workspaceId: true } });
    if (!memberships.length) throw new BadRequestException('Tài khoản chưa có workspace với quyền tạo dự án');
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId + ':plan:' + b.sourcePlanId}))`;
      const previous = await tx.externalPlanLink.findUnique({ where: { ownerUserId_sourcePlanId: { ownerUserId: userId, sourcePlanId: b.sourcePlanId } }, include: { project: true } });
      if (previous) {
        return { projectId: previous.projectId, name: previous.project.name };
      }
      const quota = await tx.userQuota.findUnique({ where: { userId } });
      if (quota?.maxProjects != null && await tx.project.count({ where: { createdByUserId: userId } }) >= quota.maxProjects) throw new ConflictException('Đã đạt giới hạn tạo dự án');
      const project = await tx.project.create({ data: { workspaceId: memberships[0]!.workspaceId, createdByUserId: userId, name: b.name, synopsis: b.brief } });
      await tx.externalPlanLink.create({ data: { projectId: project.id, ownerUserId: userId, sourcePlanId: b.sourcePlanId } });
      return { projectId: project.id, name: project.name };
    });
  }

  private async linked(userId: string, projectId: string, sourcePlanId: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const link = await this.db.externalPlanLink.findUnique({ where: { projectId } });
    if (!link || link.ownerUserId !== userId || link.sourcePlanId !== sourcePlanId) throw new NotFoundException('Kế hoạch không thuộc dự án Film Studio này');
  }

  async link(userId: string, projectId: string, sourcePlanId: string) {
    await this.linked(userId, projectId, sourcePlanId);
    return { projectId, sourcePlanId };
  }

  async update(userId: string, raw: unknown) {
    const b = updateInput.parse(raw);
    await this.linked(userId, b.projectId, b.sourcePlanId);
    const requestHash = hash(b);
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${b.projectId + ':plan-write'}))`;
      const old = await tx.externalPlanReceipt.findUnique({ where: { projectId_idempotencyKey: { projectId: b.projectId, idempotencyKey: b.idempotencyKey } } });
      if (old) {
        if (old.operation !== 'update' || old.requestHash !== requestHash) throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
        return old.response;
      }
      const latest = await tx.externalPlanReceipt.findFirst({ where: { projectId: b.projectId, operation: 'update' }, orderBy: { sourceRevision: 'desc' } });
      if (latest?.sourceRevision != null && b.sourceRevision <= latest.sourceRevision) throw new ConflictException('Phiên bản kế hoạch đã cũ hoặc đã được cập nhật');
      const project = await tx.project.update({ where: { id: b.projectId }, data: { name: b.name, synopsis: b.brief } });
      const receipt = await tx.externalPlanReceipt.create({ data: { projectId: b.projectId, idempotencyKey: b.idempotencyKey, operation: 'update', requestHash, sourceRevision: b.sourceRevision, response: { projectId: b.projectId } } });
      const response = { projectId: project.id, receiptId: receipt.id };
      await tx.externalPlanReceipt.update({ where: { id: receipt.id }, data: { response } });
      return response;
    });
  }

  async artifact(userId: string, raw: unknown) {
    const b = artifactInput.parse(raw);
    await this.linked(userId, b.projectId, b.sourcePlanId);
    const requestHash = hash(b);
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${b.projectId + ':plan-write'}))`;
      const old = await tx.externalPlanReceipt.findUnique({ where: { projectId_idempotencyKey: { projectId: b.projectId, idempotencyKey: b.idempotencyKey } } });
      if (old) {
        if (old.operation !== 'artifact' || old.requestHash !== requestHash) throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
        return old.response;
      }
      const receipt = await tx.externalPlanReceipt.create({ data: { projectId: b.projectId, idempotencyKey: b.idempotencyKey, operation: 'artifact', requestHash, sourceRevision: b.inputRevision, content: b.content, response: { projectId: b.projectId, status: 'draft' }, } });
      const response = { projectId: b.projectId, receiptId: receipt.id, status: 'draft' as const };
      await tx.externalPlanReceipt.update({ where: { id: receipt.id }, data: { response } });
      return response;
    });
  }

  async importItemMediaUrl(userId: string, projectId: string, itemId: string) {
    await this.studio.project(userId, projectId);
    const item = await this.db.importItem.findUnique({ where: { id: itemId }, include: { batch: true } });
    if (!item?.storageKey || item.batch.projectId !== projectId || ['REJECTED','INVALID'].includes(item.reviewStatus)) throw new NotFoundException('Ảnh nháp không thuộc dự án');
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must have at least 32 characters');
    const token = jwt.sign({ sub: userId, projectId, itemId, kind: 'import-item' }, secret, { audience: 'external-plan-media', expiresIn: '7d' });
    const origin = process.env.FRONTEND_URL || 'http://localhost:43180';
    return { projectId, itemId, url: new URL(`/media/external-plan/import-items/${encodeURIComponent(itemId)}/media?token=${encodeURIComponent(token)}`, origin).toString() };
  }

  async importItemMedia(itemId: string, token: string) {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new NotFoundException();
    let claims: unknown;
    try { claims = jwt.verify(token, secret, { audience: 'external-plan-media' }); }
    catch { throw new NotFoundException('Liên kết ảnh hết hạn hoặc không hợp lệ'); }
    const data = claims as { sub?: string; itemId?: string; projectId?: string; kind?: string };
    if (data.kind !== 'import-item' || data.itemId !== itemId || !data.sub || !data.projectId) throw new NotFoundException();
    const item = await this.db.importItem.findUnique({ where: { id: itemId }, include: { batch: true } });
    if (!item || item.batch.projectId !== data.projectId || ['REJECTED','INVALID'].includes(item.reviewStatus)) throw new NotFoundException();
    return this.studio.importObject(data.sub, itemId);
  }

  private mediaLink(userId: string, projectId: string, kind: 'generation' | 'take' | 'render', id: string) {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must have at least 32 characters');
    const token = jwt.sign({ sub: userId, projectId, id, kind }, secret, { audience: 'external-plan-media', expiresIn: '7d' });
    const origin = process.env.FRONTEND_URL || 'http://localhost:43180';
    return new URL(`/media/external-plan/media/${kind}/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`, origin).toString();
  }

  async job(userId: string, projectId: string, jobId: string) {
    await this.studio.project(userId, projectId);
    const generation = await this.db.generationJob.findFirst({ where: { id: jobId, projectId } });
    if (generation) {
      const basic = { projectId, jobId, ...(generation.actualCost != null ? { actualCostUsd: Number(generation.actualCost) } : {}) };
      if (generation.status === 'FAILED') return { ...basic, status: 'failed', error: generation.error || 'Tác vụ thất bại' };
      if (generation.status === 'QUEUED' || generation.status === 'PROCESSING') return { ...basic, status: generation.status === 'QUEUED' ? 'queued' : 'running' };
      if (!['READY','REVIEW','APPROVED'].includes(generation.status)) return { ...basic, status: 'waiting_review' };
      const outcome = generation.result && typeof generation.result === 'object' && !Array.isArray(generation.result) ? generation.result as Record<string, unknown> : {};
      if (generation.targetType === 'image' && typeof outcome.storageKey === 'string' && outcome.storageKey.startsWith(`ai-candidates/${projectId}/${jobId}/`)) return { ...basic, status: 'succeeded', provider: generation.provider === 'byteplus' ? 'seedream' : generation.provider, files: [{ url: this.mediaLink(userId, projectId, 'generation', jobId), kind: 'png', asset_id: jobId, version: 'candidate' }] };
      if (generation.targetType === 'video' && typeof outcome.takeId === 'string' && typeof outcome.durationSec === 'number' && Number.isFinite(outcome.durationSec) && outcome.durationSec > 0) {
        const take = await this.db.videoTake.findFirst({ where: { id: outcome.takeId, shotId: generation.targetId, status: { in: ['PENDING','APPROVED'] } } });
        if (take && (take.storageKey.startsWith(`pending-takes/${projectId}/${jobId}/`) || take.status === 'APPROVED' && take.storageKey === `takes/${projectId}/${take.shotId}/${take.id}.mp4`)) return { ...basic, status: 'succeeded', actual_duration: take.durationSec, files: [{ url: this.mediaLink(userId, projectId, 'take', take.id), kind: 'mp4', asset_id: take.id, version: take.status === 'APPROVED' ? 'approved' : 'pending' }] };
      }
      return { ...basic, status: 'waiting_review', error: 'Job chưa có file media xác minh' };
    }
    const render = await this.db.renderJob.findFirst({ where: { id: jobId, projectId } });
    if (!render) throw new NotFoundException('Không tìm thấy job media trong dự án');
    const basic = { projectId, jobId };
    if (render.status === 'FAILED') return { ...basic, status: 'failed', error: render.error || 'Render thất bại' };
    if (render.status === 'QUEUED' || render.status === 'PROCESSING') return { ...basic, status: render.status === 'QUEUED' ? 'queued' : 'running' };
    if (render.status === 'READY' && render.storageKey?.startsWith(`renders/${projectId}/${jobId}/`) && render.durationSec && render.durationSec > 0) return { ...basic, status: 'succeeded', actual_duration: render.durationSec, files: [{ url: this.mediaLink(userId, projectId, 'render', jobId), kind: 'mp4', asset_id: jobId, version: render.timelineVersionId }] };
    return { ...basic, status: 'waiting_review', error: 'Render chưa có file MP4 xác minh' };
  }

  async media(kind: string, id: string, token: string, range?: string) {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new NotFoundException();
    let claims: unknown;
    try { claims = jwt.verify(token, secret, { audience: 'external-plan-media' }); }
    catch { throw new NotFoundException('Liên kết media hết hạn hoặc không hợp lệ'); }
    const data = claims as { sub?: string; projectId?: string; id?: string; kind?: string };
    if (!data.sub || !data.projectId || data.id !== id || data.kind !== kind) throw new NotFoundException();
    await this.studio.project(data.sub, data.projectId);
    let storageKey: string | null = null;
    if (kind === 'generation') {
      const job = await this.db.generationJob.findFirst({ where: { id, projectId: data.projectId, status: { in: ['READY','REVIEW','APPROVED'] }, targetType: 'image' } });
      const result = job?.result && typeof job.result === 'object' && !Array.isArray(job.result) ? job.result as Record<string, unknown> : {};
      storageKey = typeof result.storageKey === 'string' && result.storageKey.startsWith(`ai-candidates/${data.projectId}/${id}/`) ? result.storageKey : null;
    } else if (kind === 'take') {
      const take = await this.db.videoTake.findFirst({ where: { id, shot: { scene: { episode: { projectId: data.projectId } } }, status: { in: ['PENDING','APPROVED'] } } });
      storageKey = take && (take.storageKey.startsWith(`pending-takes/${data.projectId}/`) && take.status === 'PENDING' && Date.now() - take.createdAt.getTime() <= 24 * 60 * 60 * 1000 || take.status === 'APPROVED' && take.storageKey === `takes/${data.projectId}/${take.shotId}/${take.id}.mp4`) ? take.storageKey : null;
    } else if (kind === 'render') {
      const render = await this.db.renderJob.findFirst({ where: { id, projectId: data.projectId, status: 'READY' } });
      storageKey = render?.storageKey?.startsWith(`renders/${data.projectId}/${id}/`) ? render.storageKey : null;
    }
    if (!storageKey) throw new NotFoundException('Media không còn sẵn có');
    return this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: storageKey, ...(range && /^bytes=(?:\d+-\d*|-\d+)$/.test(range) ? { Range: range } : {}) }));
  }
}
