import { CreateBucketCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GenerationJob } from '@prisma/client';
import { filmPlanSchema, sha256 } from '@film/schemas';
import { mockImage } from './mock-image';

const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
const bucket = process.env.S3_BUCKET || 'film-studio';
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
async function makeImage(job: GenerationJob) {
  const { prompt, project } = job.input as any;
  if (job.provider !== 'mock') throw new Error('Unsupported image provider');
  const bytes = mockImage(`${prompt}\n${project.name}`);
  if (bytes.length > 50 * 1048576 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Generated image must be PNG and at most 50 MB');
  const checksum = sha256(bytes), storageKey = `ai-candidates/${job.projectId}/${job.id}/${checksum}.png`;
  try { await s3.send(new HeadBucketCommand({ Bucket: bucket })); } catch { await s3.send(new CreateBucketCommand({ Bucket: bucket })); }
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: storageKey, Body: bytes, ContentType: 'image/png', Metadata: { sha256: checksum } }));
  return { storageKey, sha256: checksum, mime: 'image/png' };
}
export async function processAiStudioJob(job: GenerationJob) {
  if (job.workflow === 'film_plan') return makePlan(job);
  if (job.workflow === 'asset_image') return makeImage(job);
  throw new Error('Unknown AI Studio workflow');
}
