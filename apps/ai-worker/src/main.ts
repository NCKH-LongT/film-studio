import { Worker } from 'bullmq';
import { PrismaClient, Prisma } from '@prisma/client';
import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createXai } from '@ai-sdk/xai';
import { processAiStudioJob } from './ai-studio-jobs';
import { jobTelemetry } from '@film/job-telemetry';
import { reserveImageTokens, refundImageTokens } from './token-wallet';

const db = new PrismaClient();
const url = new URL(process.env.REDIS_URL || 'redis://localhost:43183');
const connection = { host: url.hostname, port: Number(url.port || 6379) };
async function runAlbum(job: { id: string; projectId: string; targetId: string; model: string; input: Prisma.JsonValue }) {
  const input = job.input as { images: { sourceVersionId: string; logicalId: string; name: string; type: string; prompt: string; fileName: string }[]; useReferenceImage: boolean; project: Record<string, unknown> };
  let completed = 0;
  for (const [index, image] of input.images.entries()) {
    const version = await db.assetVersion.findUnique({ where: { id: image.sourceVersionId }, include: { asset: true } });
    if (!version?.storageKey || version.asset.projectId !== job.projectId || version.asset.id !== job.targetId || version.asset.logicalId !== image.logicalId) throw new Error(`Ảnh nguồn ${image.fileName} không còn thuộc bộ asset`);
    const child = await db.generationJob.upsert({
      where: { projectId_idempotencyKey: { projectId: job.projectId, idempotencyKey: `album-${job.id}-${image.sourceVersionId}` } }, update: {},
      create: { projectId: job.projectId, targetType: 'image', targetId: image.sourceVersionId, provider: 'byteplus', model: job.model, workflow: 'asset_image', actorUserId: (job as { actorUserId?: string | null }).actorUserId,
        input: { prompt: image.prompt, logicalId: image.logicalId, name: image.name, type: image.type, replaceVersionId: image.sourceVersionId, ...(input.useReferenceImage ? { sourceVersionId: image.sourceVersionId } : {}), albumJobId: job.id, project: input.project } as Prisma.InputJsonValue,
        estimatedCost: 0.018, idempotencyKey: `album-${job.id}-${image.sourceVersionId}` }
    });
    if (child.workflow !== 'asset_image' || (child.input as { albumJobId?: string }).albumJobId !== job.id) throw new Error('Idempotency key của ảnh thuộc job khác');
    if (!['READY', 'REVIEW', 'APPROVED'].includes(child.status)) {
      await db.generationJob.update({ where: { id: child.id }, data: { status: 'PROCESSING', error: null } });
      await jobTelemetry.append(job.projectId, 'generation', child.id, 'GENERATING', `Đang tạo ảnh ${index + 1}/${input.images.length}: ${image.fileName}`, 20).catch(() => undefined);
      try {
        await reserveImageTokens(db, (job as { actorUserId?: string | null }).actorUserId || null, child.id);
        const result = await processAiStudioJob({ ...child, status: 'PROCESSING' }, db);
        await db.generationJob.update({ where: { id: child.id }, data: { status: 'READY', result: result as Prisma.InputJsonValue } });
        await db.projectStatsSnapshot.updateMany({ where: { projectId: job.projectId }, data: { updatedAt: new Date(0) } });
        await jobTelemetry.append(job.projectId, 'generation', child.id, 'READY', 'Ảnh ứng viên đã sẵn sàng để duyệt', 100).catch(() => undefined);
      } catch (error) {
        await refundImageTokens(db, (job as { actorUserId?: string | null }).actorUserId || null, child.id).catch(console.error);
        await db.generationJob.update({ where: { id: child.id }, data: { status: 'FAILED', error: error instanceof Error ? error.message : String(error) } });
        await jobTelemetry.append(job.projectId, 'generation', child.id, 'FAILED', 'Tạo ảnh thất bại; xem lỗi trong chi tiết job', undefined, 'error').catch(() => undefined);
        throw error;
      }
    }
    completed++;
    await db.generationJob.update({ where: { id: job.id }, data: { result: { total: input.images.length, completed, lastFileName: image.fileName } as Prisma.InputJsonValue } });
    await jobTelemetry.append(job.projectId, 'generation', job.id, 'GENERATING', `Đã tạo ${completed}/${input.images.length}: ${image.fileName}`, Math.round(100 * completed / input.images.length)).catch(() => undefined);
  }
  return { total: input.images.length, completed, childStatus: 'READY' };
}
async function run(jobId: string) {
  const job = await db.generationJob.findUnique({ where: { id: jobId } }); if (!job) throw new Error('Generation job not found');
  if (['APPROVED', 'READY', 'REVIEW', 'REJECTED'].includes(job.status)) return;
  await db.generationJob.update({ where: { id: jobId }, data: { status: 'PROCESSING' } });
  const log = (stage: string, message: string, progress?: number, level: 'info' | 'error' = 'info') => jobTelemetry.append(job.projectId, 'generation', job.id, stage, message, progress, level);
  await log('PROCESSING', `Bắt đầu ${job.workflow} bằng ${job.provider}`, 5);
  try {
    if (job.workflow === 'asset_album') {
      const result = await runAlbum(job);
      await db.generationJob.update({ where: { id: jobId }, data: { status: 'READY', result: result as Prisma.InputJsonValue } });
      await log('READY', 'Bộ ảnh đã tạo xong; chọn đưa vào Review Inbox', 100);
      return;
    }
    if (job.workflow === 'film_plan' || job.workflow === 'asset_image') {
      await log('GENERATING', job.workflow === 'film_plan' ? 'Đang tạo bản nháp kịch bản' : 'Đang tạo ảnh ứng viên', 20);
      const result = await processAiStudioJob(job, db);
      await db.generationJob.update({ where: { id: jobId }, data: { status: 'READY', result: result as Prisma.InputJsonValue } });
      if (job.workflow === 'asset_image') await db.projectStatsSnapshot.updateMany({ where: { projectId: job.projectId }, data: { updatedAt: new Date(0) } });
      await log('READY', 'Đã tạo xong; chờ người dùng duyệt kết quả', 100);
      return;
    }
    const { packet, instruction } = job.input as any;
    const prompt = `Scene title: ${packet.title}\nCurrent action: ${String(packet.content?.action || '')}\nDialogue: ${String(packet.content?.dialogue || '')}\nRelevant assets: ${packet.relevantAssetCards.map((a: any) => `${a.name} (${a.assetId}, version ${a.versionId})`).join(', ')}\nUser instruction: ${instruction}\nReturn only a revised scene action paragraph. Preserve character and asset identities.`;
    let text: string; let usage: unknown = null;
    await log('GENERATING', 'Đang tạo gợi ý chỉnh sửa cảnh', 20);
    if (job.provider === 'mock') text = `${String(packet.content?.action || '')}\n\n[Mock suggestion: ${instruction}]`;
    else {
      if (process.env.ENABLE_PAID_PROVIDERS !== 'true') throw new Error('Paid providers disabled');
      if (job.actorUserId) {
        const quota = await db.userQuota.findUnique({ where: { userId: job.actorUserId } });
        const actor = await db.user.findUnique({ where: { id: job.actorUserId }, select: { role: true } });
        if (actor?.role !== 'ADMIN' && quota?.maxTokenCalls !== null && quota?.maxTokenCalls !== undefined) {
          const claimed = await db.userQuota.updateMany({ where: { userId: job.actorUserId, usedTokenCalls: { lt: quota.maxTokenCalls } }, data: { usedTokenCalls: { increment: 1 } } });
          if (!claimed.count) throw new Error('Đã hết hạn mức gọi model');
        }
      }
      let model;
      if (job.provider === 'gemini') { if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY missing'); model = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY })(job.model); }
      else if (job.provider === 'claude') { if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY missing'); model = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY })(job.model); }
      else if (job.provider === 'grok') { if (!process.env.XAI_API_KEY) throw new Error('XAI_API_KEY missing'); model = createXai({ apiKey: process.env.XAI_API_KEY })(job.model); }
      else throw new Error('Unsupported provider');
      const response = await generateText({ model, prompt, maxOutputTokens: 1200 }); text = response.text; usage = response.usage;
    }
    await db.generationJob.update({ where: { id: jobId }, data: { status: 'READY', result: { text, usage, baseRevision: packet.revisionId } as Prisma.InputJsonValue } });
    await log('READY', 'Đã tạo gợi ý; chờ duyệt', 100);
  } catch (error) {
    if (job.workflow === 'asset_image') await refundImageTokens(db, job.actorUserId, job.id).catch(console.error);
    await db.generationJob.update({ where: { id: jobId }, data: { status: 'FAILED', error: error instanceof Error ? error.message : String(error) } });
    await log('FAILED', 'Tạo nội dung thất bại; xem lỗi trong chi tiết job', undefined, 'error');
    throw error;
  }
}
const worker = new Worker('film-generations', async job => run(job.data.jobId), { connection, concurrency: Number(process.env.WORKER_CONCURRENCY || 2) });
worker.on('failed', (job, error) => {
  console.error(`Generation ${job?.id} failed: ${error.message}`);
  if (job && job.attemptsMade < (job.opts.attempts || 1)) void (async () => {
    const row = await db.generationJob.findUnique({ where: { id: job.data.jobId }, select: { projectId: true } });
    if (!row) return;
    await db.generationJob.updateMany({ where: { id: job.data.jobId, status: 'FAILED' }, data: { status: 'QUEUED' } });
    await jobTelemetry.append(row.projectId, 'generation', job.data.jobId, 'RETRY', `Thử lại lần ${job.attemptsMade + 1}/${job.opts.attempts}`, 0, 'warn');
  })().catch(console.error);
});
console.log('AI worker ready');
process.on('SIGINT', async () => { await worker.close(); await db.$disconnect(); process.exit(0); });
