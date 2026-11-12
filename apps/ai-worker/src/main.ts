import { Worker } from 'bullmq';
import { PrismaClient, Prisma } from '@prisma/client';
import { generateText } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createXai } from '@ai-sdk/xai';
import { processAiStudioJob } from './ai-studio-jobs';
import { jobTelemetry } from '@film/job-telemetry';

const db = new PrismaClient();
const url = new URL(process.env.REDIS_URL || 'redis://localhost:43183');
const connection = { host: url.hostname, port: Number(url.port || 6379) };
async function run(jobId: string) {
  const job = await db.generationJob.findUnique({ where: { id: jobId } }); if (!job) throw new Error('Generation job not found');
  if (['APPROVED', 'READY', 'REVIEW', 'REJECTED'].includes(job.status)) return;
  await db.generationJob.update({ where: { id: jobId }, data: { status: 'PROCESSING' } });
  const log = (stage: string, message: string, progress?: number, level: 'info' | 'error' = 'info') => jobTelemetry.append(job.projectId, 'generation', job.id, stage, message, progress, level);
  await log('PROCESSING', `Bắt đầu ${job.workflow} bằng ${job.provider}`, 5);
  try {
    if (job.workflow === 'film_plan' || job.workflow === 'asset_image') {
      await log('GENERATING', job.workflow === 'film_plan' ? 'Đang tạo bản nháp kịch bản' : 'Đang tạo ảnh ứng viên', 20);
      const result = await processAiStudioJob(job, db);
      await db.generationJob.update({ where: { id: jobId }, data: { status: 'READY', result: result as Prisma.InputJsonValue } });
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
