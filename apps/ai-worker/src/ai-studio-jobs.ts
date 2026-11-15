import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GenerationJob, PrismaClient } from '@prisma/client';
import { filmPlanSchema, sha256, decryptProviderCredential } from '@film/schemas';
import { mockImage } from './mock-image';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { lookup } from 'node:dns/promises';
import { Readable } from 'node:stream';
import { releaseProjectBytes, reserveProjectBytes } from '@film/storage-quota';

const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
const bucket = process.env.S3_BUCKET || 'film-studio';
async function generatedBucket(job: GenerationJob, db: PrismaClient) {
  const project = await db.project.findUnique({ where: { id: job.projectId }, select: { createdByUserId: true, firebaseBucket: true, firebaseKeyOwnerUserId: true } });
  if (!project) return null;
  const globalName = process.env.FIREBASE_STORAGE_BUCKET;
  const global = globalName ? (() => {
    const name = 'film-studio-worker';
    if (!getApps().some(app => app.name === name)) {
      const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64;
      initializeApp({ ...(encoded ? { credential: cert(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))) } : {}), storageBucket: globalName }, name);
    }
    return getStorage(getApps().find(app => app.name === name)!).bucket(globalName);
  })() : null;
  const ownerId = project.firebaseKeyOwnerUserId || project.createdByUserId || job.actorUserId;
  const row = ownerId ? await db.userProviderKey.findUnique({ where: { userId_provider: { userId: ownerId, provider: 'firebase' } } }) : null;
  const personal = row ? (() => {
    const config = JSON.parse(decryptProviderCredential(row.encryptedValue)) as { project_id: string; client_email: string; private_key: string; storageBucket?: string; firebaseStorageBucket?: string };
    const bucketName = config.storageBucket || config.firebaseStorageBucket || `${config.project_id}.firebasestorage.app`;
    const name = `film-studio-worker-user-${ownerId}-${row.updatedAt.getTime()}`;
    if (!getApps().some(app => app.name === name)) initializeApp({ credential: cert({ projectId: config.project_id, clientEmail: config.client_email, privateKey: config.private_key }), storageBucket: bucketName }, name);
    return getStorage(getApps().find(app => app.name === name)!).bucket(bucketName);
  })() : null;
  if (project.firebaseBucket) {
    const pinned = project.firebaseKeyOwnerUserId ? personal : global;
    if (!pinned || pinned.name !== project.firebaseBucket) throw new Error('Firebase bucket của dự án không còn credential hợp lệ');
    return pinned;
  }
  let selected = personal || global;
  if (global && personal) {
    const [legacy] = await global.getFiles({ prefix: `projects/${job.projectId}/`, maxResults: 1 });
    if (legacy.length) selected = global;
  }
  if (selected) await db.project.updateMany({ where: { id: job.projectId, firebaseBucket: null }, data: { firebaseBucket: selected.name, firebaseKeyOwnerUserId: selected === personal ? ownerId : null } });
  return selected;
}
async function mirrorGeneratedImage(job: GenerationJob, bytes: Buffer, checksum: string, target: Awaited<ReturnType<typeof generatedBucket>>) {
  if (!target) return null;
  const input = job.input as { logicalId?: string; type?: string; name?: string; prompt?: string };
  const folder = input.type === 'CHARACTER' ? 'Character' : input.type === 'PROP' ? 'Props' : 'BackgroundScene';
  const name = (input.name || input.logicalId || job.id).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 160);
  const path = `projects/${job.projectId}/${folder}/${input.logicalId || job.id}/${checksum.slice(0, 16)}/${name}.png`;
  const infoKey = `projects/${job.projectId}/asset-job-${job.id}.json`, promptKey = `projects/${job.projectId}/prompt-job-${job.id}.md`;
  try {
    await target.file(path).save(bytes, { resumable: false, contentType: 'image/png', metadata: { metadata: { sha256: checksum, jobId: job.id } } });
    await Promise.all([
      target.file(infoKey).save(JSON.stringify({ jobId: job.id, logicalId: input.logicalId, type: input.type, name: input.name, prompt: input.prompt, firebasePath: path, sha256: checksum }, null, 2), { resumable: false, contentType: 'application/json' }),
      target.file(promptKey).save(input.prompt || '', { resumable: false, contentType: 'text/markdown; charset=utf-8' })
    ]);
  } catch (error) {
    await Promise.all([path, infoKey, promptKey].map(key => target.file(key).delete({ ignoreNotFound: true }).catch(() => undefined)));
    throw error;
  }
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
    const keyRow = job.actorUserId ? await db.userProviderKey.findUnique({ where: { userId_provider: { userId: job.actorUserId, provider: 'byteplus' } } }) || await db.userProviderKey.findUnique({ where: { userId_provider: { userId: job.actorUserId, provider: 'bytedance' } } }) : null;
    const apiKey = keyRow ? decryptProviderCredential(keyRow.encryptedValue) : process.env.BYTEPLUS_API_KEY;
    if (process.env.ENABLE_PAID_PROVIDERS !== 'true' || !apiKey) throw new Error('BytePlus image provider chưa được bật hoặc thiếu API key');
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
    if (job.actorUserId) {
      const quota = await db.userQuota.findUnique({ where: { userId: job.actorUserId } });
      const actor = await db.user.findUnique({ where: { id: job.actorUserId }, select: { role: true } });
      if (actor?.role !== 'ADMIN' && quota?.maxTokenCalls !== null && quota?.maxTokenCalls !== undefined) {
        const claimed = await db.userQuota.updateMany({ where: { userId: job.actorUserId, usedTokenCalls: { lt: quota.maxTokenCalls } }, data: { usedTokenCalls: { increment: 1 } } });
        if (!claimed.count) throw new Error('Đã hết hạn mức gọi model');
      }
    }
    const response = await fetch('https://ark.ap-southeast.bytepluses.com/api/v3/images/generations', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: job.model, prompt, ...(image ? { image } : {}), size: '1.5K', output_format: 'png', response_format: 'url', watermark: false }), signal: AbortSignal.timeout(180000) });
    const data = await response.json().catch(() => ({})) as { error?: { message?: string }; data?: { url?: string }[]; usage?: Record<string, unknown> };
    if (!response.ok) throw new Error(`BytePlus HTTP ${response.status}: ${String(data.error?.message || 'image generation failed').slice(0, 250)}`);
    if (data.usage && typeof data.usage === 'object') await db.generationJob.update({ where: { id: job.id }, data: { providerUsage: data.usage as any } });
    originalUrl = data.data?.[0]?.url || null;
    if (!originalUrl) throw new Error('BytePlus không trả URL ảnh');
    bytes = await downloadImageUrl(originalUrl);
  } else throw new Error('Unsupported image provider');
  if (bytes.length > 50 * 1048576 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Generated image must be PNG and at most 50 MB');
  const checksum = sha256(bytes), storageKey = `ai-candidates/${job.projectId}/${job.id}/${checksum}.png`;
  try { await s3.send(new HeadBucketCommand({ Bucket: bucket })); } catch { await s3.send(new CreateBucketCommand({ Bucket: bucket })); }
  const target = await generatedBucket(job, db);
  const reserved = await reserveProjectBytes(db, job.projectId, bytes.length * (target ? 2 : 1));
  let firebasePath: string | null;
  try {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: storageKey, Body: bytes, ContentType: 'image/png', Metadata: { sha256: checksum } }));
    firebasePath = await mirrorGeneratedImage(job, bytes, checksum, target);
  } catch (error) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: storageKey })).catch(() => undefined);
    if (reserved) await releaseProjectBytes(db, job.projectId, bytes.length * (target ? 2 : 1));
    throw error;
  }
  return { storageKey, sha256: checksum, mime: 'image/png', firebasePath, ...(originalUrl ? { originalUrl, originalCreatedAt: new Date().toISOString(), trustedTextToImage: !sourceVersionId } : {}) };
}
export async function processAiStudioJob(job: GenerationJob, db: PrismaClient) {
  if (job.workflow === 'film_plan') return makePlan(job);
  if (job.workflow === 'asset_image') return makeImage(job, db);
  throw new Error('Unknown AI Studio workflow');
}
