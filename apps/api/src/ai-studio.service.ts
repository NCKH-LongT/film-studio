import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { filmPlanSchema, mapByteplusReferences, parseByteplusScript, parseImagePromptCatalog, sha256 } from '@film/schemas';
import { Queue } from 'bullmq';
import { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { Db } from './db';
import { StudioService } from './studio.service';
import { ProductionImportService } from './production-import.service';
import { ImagePromptCatalogService } from './image-prompt-catalog.service';
import { jobTelemetry } from '@film/job-telemetry';

const planRequest = z.object({
  provider: z.literal('mock'), model: z.literal('mock-plan'),
  instruction: z.string().trim().min(1).max(2000), idempotencyKey: z.string().min(8)
});
const imageRequest = z.object({
  provider: z.enum(['mock', 'byteplus']), model: z.string(),
  prompt: z.string().trim().min(1).max(2000), logicalId: z.string().regex(/^[A-Za-z0-9_-]{2,80}$/),
  name: z.string().trim().min(1).max(120), type: z.enum(['CHARACTER','PROP','LOCATION','COSTUME','IMAGE']),
  sourceVersionId: z.string().optional(), replaceVersionId: z.string().optional(), confirmPaid: z.boolean().optional(), idempotencyKey: z.string().min(8)
});

@Injectable()
export class AiStudioService {
  private queue: Queue;
  private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ProductionImportService) private productionImport: ProductionImportService, @Inject(ImagePromptCatalogService) private imagePromptCatalog: ImagePromptCatalogService) {
    const url = new URL(process.env.REDIS_URL || 'redis://localhost:43183');
    this.queue = new Queue('film-generations', { connection: { host: url.hostname, port: Number(url.port || 6379) } });
  }
  private async enqueue(jobId: string, provider: string) {
    const job = await this.db.generationJob.findUnique({ where: { id: jobId }, select: { projectId: true, status: true } });
    if (job?.status === 'QUEUED') await jobTelemetry.append(job.projectId, 'generation', jobId, 'QUEUED', 'Đã xếp hàng tạo nội dung', 0);
    await this.queue.add('generate', { jobId }, { jobId, attempts: provider === 'mock' ? 3 : 1, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 100, removeOnFail: 100 });
  }
  async submitMcpPlan(userId: string, projectId: string, raw: unknown) {
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const body = z.object({ plan: filmPlanSchema, idempotencyKey: z.string().min(8).max(160) }).parse(raw);
    const job = await this.db.generationJob.upsert({
      where: { projectId_idempotencyKey: { projectId, idempotencyKey: body.idempotencyKey } },
      update: {},
      create: {
        projectId, targetType: 'project', targetId: projectId, provider: 'mcp', model: 'chatgpt-work', workflow: 'film_plan',
        input: { baseUpdatedAt: project.updatedAt.toISOString(), source: 'mcp' } as Prisma.InputJsonValue,
        result: body.plan as Prisma.InputJsonValue, status: 'READY', estimatedCost: 0,
        idempotencyKey: body.idempotencyKey
      }
    });
    if (job.workflow !== 'film_plan' || job.provider !== 'mcp' || !isDeepStrictEqual(job.result, body.plan))
      throw new ConflictException('Idempotency key belongs to another plan');
    return job;
  }
  async submitByteplusScript(userId: string, projectId: string, raw: unknown) {
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const body = z.object({ text: z.string().min(1).max(100000), idempotencyKey: z.string().min(8).max(160) }).safeParse(raw);
    if (!body.success) throw new BadRequestException('A BytePlus script and idempotencyKey are required');
    let plan: ReturnType<typeof parseByteplusScript>;
    try { plan = parseByteplusScript(body.data.text); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Invalid BytePlus script'); }
    const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
    const storedCatalog = bible.imagePromptCatalog && typeof bible.imagePromptCatalog === 'object' && !Array.isArray(bible.imagePromptCatalog) ? bible.imagePromptCatalog as Record<string, unknown> : {};
    if (typeof storedCatalog.sourceText === 'string') {
      try { mapByteplusReferences(plan, parseImagePromptCatalog(storedCatalog.sourceText)); }
      catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Kịch bản và bộ prompt ảnh không khớp'); }
    }
    const job = await this.db.generationJob.upsert({
      where: { projectId_idempotencyKey: { projectId, idempotencyKey: body.data.idempotencyKey } }, update: {},
      create: {
        projectId, targetType: 'project', targetId: projectId, provider: 'manual', model: 'byteplus-script', workflow: 'film_plan',
        input: { baseUpdatedAt: project.updatedAt.toISOString(), source: 'byteplus-text' } as Prisma.InputJsonValue,
        result: plan as Prisma.InputJsonValue, status: 'READY', estimatedCost: 0,
        idempotencyKey: body.data.idempotencyKey
      }
    });
    if (job.workflow !== 'film_plan' || job.provider !== 'manual' || !isDeepStrictEqual(job.result, plan))
      throw new ConflictException('Idempotency key belongs to another script');
    return job;
  }
  async createPlan(userId: string, projectId: string, raw: unknown) {
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const b = planRequest.parse(raw);
    const job = await this.db.generationJob.upsert({ where: { projectId_idempotencyKey: { projectId, idempotencyKey: b.idempotencyKey } }, update: {}, create: {
      projectId, targetType: 'project', targetId: projectId, provider: b.provider, model: b.model, workflow: 'film_plan',
      input: { project: { name: project.name, synopsis: project.synopsis, genre: project.genre, targetDurationMin: project.targetDurationMin, audience: project.audience, visualStyle: project.visualStyle, language: project.language, aspectRatio: project.aspectRatio }, instruction: b.instruction, baseUpdatedAt: project.updatedAt.toISOString() } as Prisma.InputJsonValue,
      idempotencyKey: b.idempotencyKey, ...(b.provider === 'mock' ? { estimatedCost: 0 } : {})
    } });
    if (job.workflow !== 'film_plan') throw new ConflictException('Idempotency key belongs to another workflow');
    await this.enqueue(job.id, b.provider); return job;
  }
  async createImage(userId: string, projectId: string, raw: unknown) {
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const b = imageRequest.parse(raw);
    if (b.provider === 'mock' && (b.model !== 'mock-image' || b.sourceVersionId) || b.provider === 'byteplus' && b.model !== 'dola-seedream-5-0-flash-260915') throw new BadRequestException('Model tạo ảnh không được hỗ trợ');
    if (b.provider === 'byteplus' && (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !process.env.BYTEPLUS_API_KEY || b.confirmPaid !== true)) throw new BadRequestException('Cần bật provider có phí, cấu hình BYTEPLUS_API_KEY và xác nhận phí');
    if (b.sourceVersionId) {
      const version = await this.db.assetVersion.findUnique({ where: { id: b.sourceVersionId }, include: { asset: true } });
      if (!version || version.asset.projectId !== projectId || version.asset.logicalId !== b.logicalId || version.asset.type !== b.type || !version.storageKey) throw new BadRequestException('Ảnh gốc phải thuộc đúng nhân vật và dự án');
    }
    if (b.replaceVersionId) {
      const version = await this.db.assetVersion.findUnique({ where: { id: b.replaceVersionId }, include: { asset: true } });
      if (!version || version.asset.projectId !== projectId || version.asset.logicalId !== b.logicalId || version.asset.type !== b.type || !version.storageKey) throw new BadRequestException('Phiên bản cần thay phải thuộc đúng asset và dự án');
    }
    const job = await this.db.generationJob.upsert({ where: { projectId_idempotencyKey: { projectId, idempotencyKey: b.idempotencyKey } }, update: {}, create: {
      projectId, targetType: 'image', targetId: projectId, provider: b.provider, model: b.model, workflow: 'asset_image',
      input: { prompt: b.prompt, logicalId: b.logicalId, name: b.name, type: b.type, ...(b.sourceVersionId ? { sourceVersionId: b.sourceVersionId } : {}), ...(b.replaceVersionId || b.sourceVersionId ? { replaceVersionId: b.replaceVersionId || b.sourceVersionId } : {}), project: { name: project.name, genre: project.genre, visualStyle: project.visualStyle, aspectRatio: project.aspectRatio } } as Prisma.InputJsonValue,
      idempotencyKey: b.idempotencyKey, estimatedCost: b.provider === 'mock' ? 0 : 0.018
    } });
    if (job.workflow !== 'asset_image' || job.provider !== b.provider || job.model !== b.model || (job.input as { logicalId?: string }).logicalId !== b.logicalId) throw new ConflictException('Idempotency key belongs to another workflow');
    await this.enqueue(job.id, b.provider); return job;
  }
  async imageObject(userId: string, id: string) {
    const job = await this.db.generationJob.findUnique({ where: { id } });
    if (!job || job.workflow !== 'asset_image') throw new NotFoundException();
    await this.studio.project(userId, job.projectId);
    const key = (job.result as { storageKey?: string } | null)?.storageKey;
    if (!key) throw new NotFoundException('Image not ready');
    return this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
  }
  async review(userId: string, id: string, action: 'approve'|'reject') {
    if (action !== 'approve' && action !== 'reject') throw new BadRequestException('Invalid review action');
    const job = await this.db.generationJob.findUnique({ where: { id } });
    if (!job || !['film_plan','asset_image','image_prompt_catalog'].includes(job.workflow)) throw new NotFoundException();
    await this.studio.project(userId, job.projectId, 'REVIEWER');
    if (job.status !== 'READY') throw new ConflictException('Job not ready for review');
    if (action === 'reject') return this.db.generationJob.update({ where: { id }, data: { status: 'REJECTED' } });
    if (job.workflow === 'film_plan') return this.approvePlan(userId, job);
    if (job.workflow === 'image_prompt_catalog') return this.imagePromptCatalog.approveDraft(userId, job.id);
    return this.sendImageToInbox(userId, job);
  }
  private async approvePlan(userId: string, job: { id: string; projectId: string; input: Prisma.JsonValue; result: Prisma.JsonValue | null }) {
    const plan = filmPlanSchema.safeParse(job.result);
    if (!plan.success) throw new BadRequestException('Generated plan is invalid');
    const input = job.input as { baseUpdatedAt: string; source?: string };
    const approved = await this.db.$transaction(async tx => {
      const project = await tx.project.findUnique({ where: { id: job.projectId } });
      if (!project || input.source !== 'byteplus-text' && project.updatedAt.toISOString() !== input.baseUpdatedAt) throw new ConflictException('PROJECT_CHANGED_REGENERATE_PLAN');
      const claimed = await tx.generationJob.updateMany({ where: { id: job.id, status: 'READY' }, data: { status: 'APPROVED' } });
      if (!claimed.count) throw new ConflictException('Job already reviewed');
      const latest = await tx.episode.findFirst({ where: { projectId: job.projectId }, orderBy: { number: 'desc' } });
      let number = latest?.number || 0;
      for (const outline of plan.data.episodes) {
        number += 1;
        const ep = await tx.episode.create({ data: { projectId: job.projectId, number, title: outline.title } });
        for (const [index, scene] of outline.scenes.entries()) {
          const stored = await tx.scene.create({ data: { episodeId: ep.id, stableId: `EP${String(number).padStart(2, '0')}-SC${String(index + 1).padStart(2, '0')}`, order: index + 1, title: scene.title, content: { action: scene.action, dialogue: scene.dialogue, ...(plan.data.sourceFormat ? { sourceFormat: plan.data.sourceFormat } : {}), ...(scene.sourceSceneNumber ? { sourceSceneNumber: scene.sourceSceneNumber } : {}), ...(scene.heading ? { heading: scene.heading } : {}), ...(scene.characters ? { characters: scene.characters } : {}) } } });
          if (plan.data.sourceFormat === 'byteplus') {
            const beats = scene.action.split('\n').map(line => line.trim()).filter(line => line.startsWith('△'));
            const shots = scene.shots?.length ? scene.shots.map(shot => ({ description: shot.motionPrompt, durationSec: shot.endSec - shot.startSec, ...shot, draft: false })) : (beats.length ? beats : [scene.action.slice(0, 1000)]).map(description => ({ description, durationSec: 5, draft: true }));
            for (const [shotIndex, content] of shots.entries()) await tx.shot.create({ data: { sceneId: stored.id, stableId: `${stored.stableId}-SH${String(shotIndex + 1).padStart(2, '0')}`, order: shotIndex + 1, content } });
          }
        }
      }
      const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
      await tx.project.update({ where: { id: job.projectId }, data: { bible: { ...bible, logline: plan.data.logline, ...(plan.data.characterBios ? { characterBios: plan.data.characterBios } : {}), generatedPlan: plan.data } as Prisma.InputJsonValue } });
      return { status: 'APPROVED', episodesCreated: plan.data.episodes.length };
    }, { timeout: 30000 });
    if (plan.data.sourceFormat === 'byteplus') {
      try { const mapped = await this.productionImport.syncByteplus(userId, job.projectId); const mapping = await this.productionImport.resolve(userId, job.projectId); return { ...approved, mapped, mapping }; }
      catch (error) { return { ...approved, mappingError: error instanceof Error ? error.message : 'Không thể tạo bản đồ ảnh' }; }
    }
    return approved;
  }
  private async sendImageToInbox(userId: string, job: { id: string; projectId: string; provider: string; input: Prisma.JsonValue; result: Prisma.JsonValue | null }) {
    const result = job.result as { storageKey?: string; sha256?: string } | null;
    const input = job.input as { logicalId: string; name: string; type: string; prompt: string; replaceVersionId?: string };
    if (!result?.storageKey || !result.sha256) throw new BadRequestException('Image missing');
    const object = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: result.storageKey }));
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of object.Body as Readable) { const part = Buffer.from(chunk); size += part.length; if (size > 50 * 1048576) throw new BadRequestException('Image too large'); chunks.push(part); }
    const bytes = Buffer.concat(chunks);
    if (sha256(bytes) !== result.sha256) throw new ConflictException('Image checksum mismatch');
    const batch = await this.studio.createBatch(userId, job.projectId, 'ai', `ai-${job.id}`);
    const replaced = input.replaceVersionId ? await this.db.assetVersion.findUnique({ where: { id: input.replaceVersionId }, include: { asset: true } }) : null;
    if (input.replaceVersionId && (!replaced || replaced.asset.projectId !== job.projectId || replaced.asset.logicalId !== input.logicalId)) throw new ConflictException('Ảnh gốc đã thay đổi hoặc không còn thuộc dự án');
    const oldMetadata = replaced?.metadata && typeof replaced.metadata === 'object' && !Array.isArray(replaced.metadata) ? replaced.metadata as Record<string, unknown> : {};
    const item = await this.studio.addItem(userId, batch.id, { logicalId: input.logicalId, type: input.type, name: input.name, markdown: input.prompt, metadata: { ...oldMetadata, provider: job.provider, generationJobId: job.id, ...(replaced ? { replaceVersionId: replaced.id, originalFileName: `${input.logicalId}.png` } : {}) }, requiresBinary: true });
    await this.studio.uploadItem(userId, item.id, { buffer: bytes, size: bytes.length, originalname: `${input.logicalId}.png` } as Express.Multer.File);
    await this.db.generationJob.updateMany({ where: { id: job.id, status: 'READY' }, data: { status: 'REVIEW' } });
    return { status: 'REVIEW', importItemId: item.id };
  }
}
