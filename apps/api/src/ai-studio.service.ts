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
import { planAssetAlbum } from './asset-album-plan';
import { randomBytes } from 'node:crypto';
import { TokenBillingService } from './token-billing.service';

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
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ProductionImportService) private productionImport: ProductionImportService, @Inject(ImagePromptCatalogService) private imagePromptCatalog: ImagePromptCatalogService, @Inject(TokenBillingService) private billing: TokenBillingService) {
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
    const ownKey = await this.db.userProviderKey.findFirst({ where: { userId, provider: { in: ['byteplus', 'bytedance'] } }, select: { userId: true } });
    if (b.provider === 'byteplus' && (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !(ownKey || process.env.BYTEPLUS_API_KEY) || b.confirmPaid !== true)) throw new BadRequestException('Cần bật provider có phí, cấu hình key BytePlus và xác nhận phí');
    if (b.sourceVersionId) {
      const version = await this.db.assetVersion.findUnique({ where: { id: b.sourceVersionId }, include: { asset: true } });
      if (!version || version.asset.projectId !== projectId || version.asset.logicalId !== b.logicalId || version.asset.type !== b.type || !version.storageKey) throw new BadRequestException('Ảnh gốc phải thuộc đúng nhân vật và dự án');
    }
    if (b.replaceVersionId) {
      const version = await this.db.assetVersion.findUnique({ where: { id: b.replaceVersionId }, include: { asset: true } });
      if (!version || version.asset.projectId !== projectId || version.asset.logicalId !== b.logicalId || version.asset.type !== b.type || !version.storageKey) throw new BadRequestException('Phiên bản cần thay phải thuộc đúng asset và dự án');
    }
    const tokenCost = b.provider === 'byteplus' ? await this.billing.quote('byteplus') : 0;
    const job = await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':' + b.idempotencyKey}))`;
      const existing = await tx.generationJob.findUnique({ where: { projectId_idempotencyKey: { projectId, idempotencyKey: b.idempotencyKey } } });
      if (existing) return existing;
      const created = await tx.generationJob.create({ data: {
      projectId, targetType: 'image', targetId: projectId, provider: b.provider, model: b.model, workflow: 'asset_image',
      input: { prompt: b.prompt, logicalId: b.logicalId, name: b.name, type: b.type, ...(b.sourceVersionId ? { sourceVersionId: b.sourceVersionId } : {}), ...(b.replaceVersionId || b.sourceVersionId ? { replaceVersionId: b.replaceVersionId || b.sourceVersionId } : {}), project: { name: project.name, genre: project.genre, visualStyle: project.visualStyle, aspectRatio: project.aspectRatio } } as Prisma.InputJsonValue,
      idempotencyKey: b.idempotencyKey, actorUserId: userId, meteredTokens: tokenCost, estimatedCost: b.provider === 'mock' ? 0 : 0.018
      } });
      const billedTokens = await this.billing.reserve(tx, userId, created.id, tokenCost);
      return billedTokens ? tx.generationJob.update({ where: { id: created.id }, data: { billedTokens } }) : created;
    });
    if (job.workflow !== 'asset_image' || job.provider !== b.provider || job.model !== b.model || (job.input as { logicalId?: string }).logicalId !== b.logicalId) throw new ConflictException('Idempotency key belongs to another workflow');
    if (job.status === 'FAILED') throw new ConflictException('Job ảnh đã lỗi; dùng idempotency key mới để tạo lại và tính token đúng');
    await this.enqueue(job.id, b.provider); return job;
  }
  async albumPlan(userId: string, projectId: string, assetId: string) {
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const asset = await this.db.asset.findUnique({ where: { id: assetId }, include: { versions: true } });
    if (!asset || asset.projectId !== projectId || !['CHARACTER', 'PROP', 'LOCATION'].includes(asset.type)) throw new NotFoundException('Không tìm thấy bộ ảnh trong dự án');
    const bible = project.bible && typeof project.bible === 'object' && !Array.isArray(project.bible) ? project.bible as Record<string, unknown> : {};
    const stored = bible.imagePromptCatalog && typeof bible.imagePromptCatalog === 'object' && !Array.isArray(bible.imagePromptCatalog) ? bible.imagePromptCatalog as Record<string, unknown> : {};
    const catalog = typeof stored.sourceText === 'string' ? parseImagePromptCatalog(stored.sourceText) : null;
    const images = planAssetAlbum(asset, project, catalog);
    if (!images.length) throw new BadRequestException('Bộ asset chưa có ảnh đã duyệt');
    if (images.length > 150) throw new BadRequestException('Một bộ ảnh tối đa 150 ảnh cho mỗi lần tạo lại');
    const workInstruction = [
      `Film Studio projectId=${projectId}, assetId=${asset.id}. Create a replacement PNG for each of the ${images.length} current image slots below, in order.`,
      'Use the built-in ChatGPT image creator only if available. Generate one image at a time. If an approved source image is needed for visual continuity but not available in this chat, ask me to attach it; do not pretend to have seen it.',
      ...images.map((image, index) => `${index + 1}. ${image.fileName}\nsourceVersionId=${image.sourceVersionId}\n${image.prompt}`),
      'After creating each real PNG, call film_upload_asset_replacement with projectId, assetId, replaceVersionId=the corresponding sourceVersionId, prompt, and the actual PNG file attachment. Report batchId/itemId for each successful upload. The images remain pending until I approve them in Film Studio Web → Review Inbox.',
      'If ChatGPT cannot pass a generated PNG to MCP, give me the downloadable file and explicitly mark it NOT_UPLOADED. Do not claim the set is replaced until every image is uploaded and approved.',
      'Images generated in ChatGPT Work are cross-platform assets and are not trusted original ModelArk portrait outputs for Seedance.'
    ].join('\n\n');
    return { assetId: asset.id, assetName: asset.name, assetType: asset.type, images, workInstruction, estimatedCostUsd: Number((images.length * 0.018).toFixed(2)) };
  }
  async createAlbum(userId: string, projectId: string, assetId: string, raw: unknown) {
    const body = z.object({ confirmPaid: z.literal(true), useReferenceImage: z.boolean().default(false), idempotencyKey: z.string().min(8).max(160) }).strict().parse(raw);
    const plan = await this.albumPlan(userId, projectId, assetId);
    if (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !process.env.BYTEPLUS_API_KEY && !await this.db.userProviderKey.findFirst({ where: { userId, provider: { in: ['byteplus', 'bytedance'] } }, select: { userId: true } })) throw new BadRequestException('Cần bật provider có phí và cấu hình key BytePlus');
    const active = await this.db.generationJob.findFirst({ where: { projectId, targetId: assetId, workflow: 'asset_album', status: { in: ['QUEUED', 'PROCESSING'] } } });
    if (active && active.idempotencyKey !== body.idempotencyKey) throw new ConflictException('Bộ ảnh này đang được tạo; xem tiến độ trong AI Studio');
    const project = await this.studio.project(userId, projectId, 'EDITOR');
    const job = await this.db.generationJob.upsert({
      where: { projectId_idempotencyKey: { projectId, idempotencyKey: body.idempotencyKey } }, update: {},
      create: { projectId, targetType: 'asset', targetId: assetId, provider: 'byteplus', model: 'dola-seedream-5-0-flash-260915', workflow: 'asset_album',
        input: { images: plan.images, useReferenceImage: body.useReferenceImage, project: { name: project.name, genre: project.genre, visualStyle: project.visualStyle, aspectRatio: project.aspectRatio } } as Prisma.InputJsonValue,
        result: { total: plan.images.length, completed: 0 }, estimatedCost: 0, idempotencyKey: body.idempotencyKey, actorUserId: userId }
    });
    if (job.workflow !== 'asset_album' || job.targetId !== assetId) throw new ConflictException('Idempotency key thuộc job khác');
    if (job.status === 'FAILED') throw new ConflictException('Job album đã lỗi; dùng nút thử lại để chỉ tạo tiếp ảnh còn thiếu');
    await this.enqueue(job.id, 'byteplus');
    return { id: job.id, status: job.status, total: (job.input as { images: unknown[] }).images.length, estimatedCostUsd: plan.estimatedCostUsd };
  }
  async listAlbums(userId: string, projectId: string) {
    await this.studio.project(userId, projectId);
    return this.db.generationJob.findMany({ where: { projectId, workflow: 'asset_album' }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
  async retryAlbum(userId: string, albumId: string, raw: unknown) {
    z.object({ confirmPaid: z.literal(true) }).strict().parse(raw);
    const album = await this.db.generationJob.findUnique({ where: { id: albumId } });
    if (!album || album.workflow !== 'asset_album') throw new NotFoundException();
    await this.studio.project(userId, album.projectId, 'EDITOR');
    if (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !process.env.BYTEPLUS_API_KEY) throw new BadRequestException('Provider có phí chưa được bật');
    const changed = await this.db.generationJob.updateMany({ where: { id: albumId, status: 'FAILED' }, data: { status: 'QUEUED', error: null } });
    if (!changed.count) throw new ConflictException('Chỉ thử lại album đã lỗi');
    try {
      await this.queue.add('generate', { jobId: albumId }, { jobId: `${albumId}-retry-${randomBytes(6).toString('hex')}`, attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
      await jobTelemetry.append(album.projectId, 'generation', albumId, 'RETRY', 'Tiếp tục từ ảnh chưa tạo xong; ảnh READY không gọi lại provider', Number((album.result as { completed?: number } | null)?.completed || 0) / Number((album.result as { total?: number } | null)?.total || 1) * 100);
      return { id: albumId, status: 'QUEUED' };
    } catch (error) {
      await this.db.generationJob.updateMany({ where: { id: albumId, status: 'QUEUED' }, data: { status: 'FAILED', error: 'Không xếp lại hàng đợi được' } });
      throw error;
    }
  }
  async sendAlbumToInbox(userId: string, albumId: string) {
    const album = await this.db.generationJob.findUnique({ where: { id: albumId } });
    if (!album || album.workflow !== 'asset_album') throw new NotFoundException();
    await this.studio.project(userId, album.projectId, 'REVIEWER');
    const ready = await this.db.generationJob.findMany({ where: { projectId: album.projectId, workflow: 'asset_image', provider: 'byteplus', status: 'READY', input: { path: ['albumJobId'], equals: albumId } }, orderBy: { createdAt: 'asc' } });
    const results = [];
    for (const child of ready) results.push(await this.sendImageToInbox(userId, child));
    const remaining = await this.db.generationJob.count({ where: { projectId: album.projectId, workflow: 'asset_image', provider: 'byteplus', status: 'READY', input: { path: ['albumJobId'], equals: albumId } } });
    if (!remaining && album.status === 'READY' && (results.length || Number((album.result as { completed?: number } | null)?.completed || 0) > 0)) await this.db.generationJob.updateMany({ where: { id: albumId, status: 'READY' }, data: { status: 'REVIEW' } });
    return { albumId, moved: results.length, importItemIds: results.map(item => item.importItemId) };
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
  async reviewContext(userId: string, id: string) {
    const job = await this.db.generationJob.findUnique({ where: { id }, select: { id: true, projectId: true, workflow: true, status: true, input: true, result: true } });
    if (!job || !['film_plan', 'asset_image', 'image_prompt_catalog'].includes(job.workflow)) throw new NotFoundException();
    await this.studio.project(userId, job.projectId);
    return { id: job.id, projectId: job.projectId, workflow: job.workflow, status: job.status, input: job.input,
      result: job.workflow === 'asset_image' ? null : job.result };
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
    const input = job.input as { logicalId: string; name: string; type: string; prompt: string; replaceVersionId?: string; albumJobId?: string };
    if (!result?.storageKey || !result.sha256) throw new BadRequestException('Image missing');
    const object = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: result.storageKey }));
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of object.Body as Readable) { const part = Buffer.from(chunk); size += part.length; if (size > 50 * 1048576) throw new BadRequestException('Image too large'); chunks.push(part); }
    const bytes = Buffer.concat(chunks);
    if (sha256(bytes) !== result.sha256) throw new ConflictException('Image checksum mismatch');
    const batch = await this.studio.createBatch(userId, job.projectId, 'ai', input.albumJobId ? `ai-album-${input.albumJobId}` : `ai-${job.id}`);
    const replaced = input.replaceVersionId ? await this.db.assetVersion.findUnique({ where: { id: input.replaceVersionId }, include: { asset: true } }) : null;
    if (input.replaceVersionId && (!replaced || replaced.asset.projectId !== job.projectId || replaced.asset.logicalId !== input.logicalId)) throw new ConflictException('Ảnh gốc đã thay đổi hoặc không còn thuộc dự án');
    const oldMetadata = replaced?.metadata && typeof replaced.metadata === 'object' && !Array.isArray(replaced.metadata) ? replaced.metadata as Record<string, unknown> : {};
    const item = await this.studio.addItem(userId, batch.id, { logicalId: input.albumJobId ? `AIMG_${sha256(job.id).slice(0, 32)}` : input.logicalId, type: input.type, name: input.name, markdown: input.prompt, metadata: { ...oldMetadata, provider: job.provider, generationJobId: job.id, ...(replaced ? { replaceVersionId: replaced.id, targetAssetId: replaced.assetId, groupLogicalId: input.logicalId, originalFileName: `${input.logicalId}.png` } : {}), ...(input.albumJobId ? { albumJobId: input.albumJobId, source: 'seedream-album-replacement' } : {}) }, requiresBinary: true });
    await this.studio.uploadItem(userId, item.id, { buffer: bytes, size: bytes.length, originalname: `${input.logicalId}.png` } as Express.Multer.File);
    await this.db.generationJob.updateMany({ where: { id: job.id, status: 'READY' }, data: { status: 'REVIEW' } });
    return { status: 'REVIEW', importItemId: item.id };
  }
}
