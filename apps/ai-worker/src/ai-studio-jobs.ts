import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GenerationJob, PrismaClient } from '@prisma/client';
import { filmPlanSchema, sha256 } from '@film/schemas';
import { mockImage } from './mock-image';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { lookup } from 'node:dns/promises';
import { Readable } from 'node:stream';

const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
const bucket = process.env.S3_BUCKET || 'film-studio';
async function mirrorGeneratedImage(job: GenerationJob, bytes: Buffer, checksum: string) {
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET;
  if (!bucketName) return null;
  if (!getApps().some(app => app.name === 'film-studio-worker')) {
    const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64;
    initializeApp({ ...(encoded ? { credential: cert(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))) } : {}), storageBucket: bucketName }, 'film-studio-worker');
  }
  const target = getStorage(getApps().find(app => app.name === 'film-studio-worker')!).bucket();
  const input = job.input as { logicalId?: string; type?: string; name?: string; prompt?: string };
  const folder = input.type === 'CHARACTER' ? 'Character' : input.type === 'PROP' ? 'Props' : 'BackgroundScene';
  const name = (input.name || input.logicalId || job.id).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 160);
  const path = `projects/${job.projectId}/${folder}/${input.logicalId || job.id}/${checksum.slice(0, 16)}/${name}.png`;
  await target.file(path).save(bytes, { resumable: false, contentType: 'image/png', metadata: { metadata: { sha256: checksum, jobId: job.id } } });
  await Promise.all([
    target.file(`projects/${job.projectId}/asset-job-${job.id}.json`).save(JSON.stringify({ jobId: job.id, logicalId: input.logicalId, type: input.type, name: input.name, prompt: input.prompt, firebasePath: path, sha256: checksum }, null, 2), { resumable: false, contentType: 'application/json' }),
    target.file(`projects/${job.projectId}/prompt-job-${job.id}.md`).save(input.prompt || '', { resumable: false, contentType: 'text/markdown; charset=utf-8' })
  ]);
  return path;
}
function mockPlan(project: any, instruction: string) {
  const premise = String(project.synopsis || instruction).slice(0, 1000);
  const title = String(project.name || 'Untitled film');
  return {
    title, logline: `${title}: ${premise.slice(0, 300)}`,
    synopsis: premise,
    episodes: [{ title: `${title} — bản nháp`, scenes: [
      { title: 'Mở đầu', action: `Thiết lập thế giới và nhân vật. ${premise}`, dialogue: '' },
      { title: 'Biến cố', action: `Xung đột phát triển theo gợi ý: ${instruction.slice(0, 800)}`, dialogue: '' },
      { title: 'Kết', action: `Nhân vật giải quyết xung đột trong câu chuyện ${title}.`, dialogue: '' }
    ] }]
  };
}
async function makePlan(job: GenerationJob) {
  const { project, instruction } = job.input as any;
  if (job.provider === 'mock') return filmPlanSchema.parse(mockPlan(project, instruction));
  throw new Error('Unsupported plan provider');
}
function privateAddress(address: string) {
  return /^(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|::1$|fc|fd|fe80|::ffff:(?:10\.|127\.|192\.168\.))/.test(address);
}
async function downloadImageUrl(raw: string) {
  let url = raw;
  for (let redirect = 0; redirect < 4; redirect++) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('URL ảnh provider không hợp lệ');
    const addresses = await lookup(parsed.hostname, { all: true });
    if (!addresses.length || addresses.some(item => privateAddress(item.address))) throw new Error('URL ảnh trỏ tới mạng nội bộ');
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(120000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const target = response.headers.get('location');
      if (!target) throw new Error('Chuyển hướng ảnh thiếu URL');
      url = new URL(target, url).toString();
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Không tải được ảnh provider: HTTP ${response.status}`);
    const chunks: Buffer[] = []; let total = 0;
    for await (const part of response.body) {
      const chunk = Buffer.from(part); total += chunk.length;
      if (total > 50 * 1048576) throw new Error('Ảnh provider vượt 50 MB');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  throw new Error('Ảnh provider chuyển hướng quá nhiều lần');
}
async function makeImage(job: GenerationJob, db: PrismaClient) {
  const { prompt, project, sourceVersionId } = job.input as { prompt: string; project: { name: string }; sourceVersionId?: string };
  let bytes: Buffer;
  let originalUrl: string | null = null;
  if (job.provider === 'mock') bytes = mockImage(`${prompt}\n${project.name}`);
  else if (job.provider === 'byteplus' && job.model === 'dola-seedream-5-0-flash-260915') {
    if (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !process.env.BYTEPLUS_API_KEY) throw new Error('BytePlus image provider chưa được bật hoặc thiếu API key');
    let image: string | undefined;
    if (sourceVersionId) {
      const version = await db.assetVersion.findUnique({ where: { id: sourceVersionId }, include: { asset: true } });
      if (!version?.storageKey || version.asset.projectId !== job.projectId || version.asset.logicalId !== (job.input as { logicalId: string }).logicalId) throw new Error('Ảnh tham chiếu không còn thuộc nhân vật này');
      const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: version.storageKey }));
      const chunks: Buffer[] = []; let sourceSize = 0;
      for await (const part of object.Body as Readable) {
        const chunk = Buffer.from(part); sourceSize += chunk.length;
        if (sourceSize > 30 * 1048576) throw new Error('Ảnh tham chiếu vượt 30 MB');
        chunks.push(chunk);
      }
      const source = Buffer.concat(chunks);
      const mime = source.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png' : source[0] === 255 && source[1] === 216 ? 'image/jpeg' : source.toString('ascii', 0, 4) === 'RIFF' && source.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
      if (!mime) throw new Error('Ảnh tham chiếu phải là PNG, JPEG hoặc WebP');
      image = `data:${mime};base64,${source.toString('base64')}`;
    }
    const response = await fetch('https://ark.ap-southeast.bytepluses.com/api/v3/images/generations', { method: 'POST', headers: { Authorization: `Bearer ${process.env.BYTEPLUS_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: job.model, prompt, ...(image ? { image } : {}), size: '1.5K', output_format: 'png', response_format: 'url', watermark: false }), signal: AbortSignal.timeout(180000) });
    const data = await response.json().catch(() => ({})) as { error?: { message?: string }; data?: { url?: string }[] };
    if (!response.ok) throw new Error(`BytePlus HTTP ${response.status}: ${String(data.error?.message || 'image generation failed').slice(0, 250)}`);
    originalUrl = data.data?.[0]?.url || null;
    if (!originalUrl) throw new Error('BytePlus không trả URL ảnh');
    bytes = await downloadImageUrl(originalUrl);
  } else throw new Error('Unsupported image provider');
  if (bytes.length > 50 * 1048576 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Generated image must be PNG and at most 50 MB');
  const checksum = sha256(bytes), storageKey = `ai-candidates/${job.projectId}/${job.id}/${checksum}.png`;
  try { await s3.send(new HeadBucketCommand({ Bucket: bucket })); } catch { await s3.send(new CreateBucketCommand({ Bucket: bucket })); }
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: storageKey, Body: bytes, ContentType: 'image/png', Metadata: { sha256: checksum } }));
  const firebasePath = await mirrorGeneratedImage(job, bytes, checksum);
  return { storageKey, sha256: checksum, mime: 'image/png', firebasePath, ...(originalUrl ? { originalUrl, originalCreatedAt: new Date().toISOString(), trustedTextToImage: !sourceVersionId } : {}) };
}
export async function processAiStudioJob(job: GenerationJob, db: PrismaClient) {
  if (job.workflow === 'film_plan') return makePlan(job);
  if (job.workflow === 'asset_image') return makeImage(job, db);
  throw new Error('Unknown AI Studio workflow');
}
