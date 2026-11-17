import { Worker } from 'bullmq';
import { PrismaClient, Prisma } from '@prisma/client';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { jobTelemetry, safeJobErrorMessage } from '@film/job-telemetry';
import { downloadProviderVideo, generatePaidVideo, type PaidProvider } from './video-providers';
import type { PaidVideoOptions } from '@film/schemas';
import { seedreamImageSource, decryptProviderCredential } from '@film/schemas';
import { releaseProjectBytes, reserveProjectBytes } from '@film/storage-quota';
import { subtitlesFromWords, type SpeechWord } from './audio-subtitles';
const ffmpeg = require('ffmpeg-static') as string; const ffprobe = require('ffprobe-static').path as string;
const exec = promisify(execFile); const db = new PrismaClient();
const u = new URL(process.env.REDIS_URL || 'redis://localhost:43183');
const s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
const bucket = process.env.S3_BUCKET || 'film-studio';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
async function download(key: string) { const o=await s3.send(new GetObjectCommand({Bucket:bucket,Key:key}));const chunks:Buffer[]=[];for await(const chunk of o.Body as Readable)chunks.push(Buffer.from(chunk));return Buffer.concat(chunks); }
async function storeProjectObject(projectId: string, key: string, bytes: Buffer, contentType: string, checksum: string) {
  const existing = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })).catch(error => { if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null; throw error; });
  if (existing) return;
  const reserved = await reserveProjectBytes(db, projectId, bytes.length);
  try { await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, Metadata: { sha256: checksum } })); }
  catch (error) { if (reserved) await releaseProjectBytes(db, projectId, bytes.length); throw error; }
}
async function refundVideoTokens(jobId: string, userId: string | null, tokens: number) {
  if (!userId || !tokens) return;
  await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${jobId + ':token-refund'}))`;
    if (await tx.tokenLedger.findUnique({ where: { reference: `job:${jobId}:refund` } })) return;
    if (!await tx.tokenLedger.findUnique({ where: { reference: `job:${jobId}:spend` } })) return;
    await tx.tokenWallet.update({ where: { userId }, data: { balance: { increment: tokens }, spent: { decrement: tokens } } });
    await tx.tokenLedger.create({ data: { userId, reference: `job:${jobId}:refund`, kind: 'REFUND', delta: BigInt(tokens), note: `Hoàn token video ${jobId}` } });
    await tx.generationJob.update({ where: { id: jobId }, data: { billedTokens: 0 } });
  });
}
async function generate(jobId: string) {
  const job=await db.generationJob.findUnique({where:{id:jobId}});if(!job)throw new Error('Job missing');if(job.status==='READY'||job.status==='APPROVED')return;
  await db.generationJob.update({where:{id:jobId},data:{status:'PROCESSING'}});
  const log=(stage:string,message:string,progress?:number,level:'info'|'error'='info')=>jobTelemetry.append(job.projectId,'generation',jobId,stage,message,progress,level);
  await log('PROCESSING','Bắt đầu tạo video cho shot',5);
  const input=job.input as {durationSec:number;prompt:string;aspectRatio?:string;options?:PaidVideoOptions;imageVersionIds?:string[];firstFrameVersionId?:string;lastFrameVersionId?:string;wanRegion?:'intl'|'china';credentialSource?:'personal'|'system'};const dir=await mkdtemp(join(tmpdir(),'film-video-'));
  try {
    const output=join(dir,'take.mp4');
    await log('GENERATING',job.provider==='mock'?'Đang tạo clip giả lập':`Đang gửi ${(job.input as { imageVersionIds?: string[] }).imageVersionIds?.length || 0} ảnh cho ${job.provider}`,20);
    let actualCost: number | undefined;
    let providerUsage: Record<string, unknown> | undefined;
    if (job.provider === 'mock') {
      await exec(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=0x344b5c:s=640x360:r=24','-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=48000','-t',String(input.durationSec),'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest','-y',output],{timeout:120000});
    } else {
      const ids = input.imageVersionIds || [];
      const versions=await db.assetVersion.findMany({where:{id:{in:[...ids,...(input.lastFrameVersionId?[input.lastFrameVersionId]:[])]}},include:{asset:true}});
      const byId=new Map(versions.filter(version=>version.asset.projectId===job.projectId&&version.storageKey).map(version=>[version.id,version.storageKey!]));
      if(ids.some(id=>!byId.has(id)))throw new Error('Ảnh tham chiếu không còn trong dự án');
      const images=await Promise.all(ids.map(id=>download(byId.get(id)!)));
      const candidateJobs = await db.generationJob.findMany({where:{id:{in:versions.map(version=>(version.metadata as {generationJobId?:string})?.generationJobId).filter((id):id is string=>!!id)},projectId:job.projectId,workflow:'asset_image',provider:'byteplus'}});
      const candidateById = new Map(candidateJobs.map(candidate=>[candidate.id,candidate]));
      const imageSources=ids.map(id=>{
        const version=versions.find(item=>item.id===id);
        const sourceId=(version?.metadata as {generationJobId?:string}|null)?.generationJobId;
        const sourceJob=sourceId?candidateById.get(sourceId):undefined;
        const source=seedreamImageSource(version, sourceJob);
        return {assetVersionId:id,source:source.source,transfer:source.transfer,reason:source.reason,originalUrl:source.originalUrl};
      });
      const trustedImageUrls=imageSources.map(source=>source.originalUrl);
      if(job.provider==='seedance'&&!job.providerJobId) await db.generationJob.update({where:{id:jobId},data:{input:{...input,imageSources:imageSources.map(({assetVersionId,source,transfer,reason})=>({assetVersionId,source,transfer,reason}))} as Prisma.InputJsonValue}});
      const lastFrame=job.provider!=='seedance'&&input.lastFrameVersionId&&byId.has(input.lastFrameVersionId)?await download(byId.get(input.lastFrameVersionId)!):null;
      if(job.provider==='seedance'&&trustedImageUrls.some(Boolean)) await log('GENERATING',`Gửi ${trustedImageUrls.filter(Boolean).length} URL ảnh gốc Seedream tới ModelArk; các ảnh khác gửi Base64`,20);
      const keyRow = job.actorUserId ? await db.userProviderKey.findUnique({ where: { userId_provider: { userId: job.actorUserId, provider: job.provider === 'seedance' ? 'byteplus' : job.provider } } }) || (job.provider === 'seedance' ? await db.userProviderKey.findUnique({ where: { userId_provider: { userId: job.actorUserId, provider: 'bytedance' } } }) : null) : null;
      if (job.provider === 'wan' && input.credentialSource === 'system' && (!job.actorUserId || (await db.user.findUnique({ where: { id: job.actorUserId }, select: { role: true } }))?.role !== 'ADMIN')) throw new Error('Chỉ admin được dùng Wan API key hệ thống');
      const apiKey = keyRow ? decryptProviderCredential(keyRow.encryptedValue) : null;
      const result=await generatePaidVideo({provider:job.provider as PaidProvider,model:job.model,prompt:input.prompt,durationSec:input.durationSec,aspectRatio:input.aspectRatio||'16:9',options:input.options,jobId:job.id,apiKey,credentialSource:input.credentialSource,wanRegion:input.wanRegion,images,trustedImageUrls:job.provider==='seedance'?trustedImageUrls:undefined,lastFrame,existingTaskId:job.providerJobId,onSubmitted:async id=>{await db.generationJob.update({where:{id:jobId},data:{providerJobId:id}});await log('SUBMITTED',`Provider đã nhận job ${id}`,25);},onProgress:async(message,progress)=>log('PROCESSING',message,progress)});
      actualCost=result.actualCost;
      providerUsage=result.providerUsage;
      await log('DOWNLOADING','Đang tải video từ provider',75);
      await writeFile(output,await downloadProviderVideo(result.url));
    }
    const probe=await exec(ffprobe,['-v','error','-show_entries','format=duration','-of','json',output],{timeout:30000});const duration=Number(JSON.parse(probe.stdout).format.duration);if(!Number.isFinite(duration)||duration<0.8)throw new Error('Invalid output duration');
    const bytes=await readFile(output),checksum=sha(bytes),key=`pending-takes/${job.projectId}/${job.id}/${checksum}.mp4`;
    await log('UPLOADING','Đang lưu clip xem trước trong kho tạm',80);
    await storeProjectObject(job.projectId, key, bytes, 'video/mp4', checksum);
    let take=await db.videoTake.findFirst({where:{shotId:job.targetId,storageKey:key}});if(!take)take=await db.videoTake.create({data:{shotId:job.targetId,storageKey:key,sha256:checksum,durationSec:duration}});
    await db.generationJob.update({where:{id:jobId},data:{status:'READY',result:{takeId:take.id,durationSec:duration,sha256:checksum} as Prisma.InputJsonValue,...(actualCost!==undefined?{actualCost}:{}),...(providerUsage?{providerUsage:providerUsage as Prisma.InputJsonValue}:{})}});
    await db.projectStatsSnapshot.updateMany({ where: { projectId: job.projectId }, data: { updatedAt: new Date(0) } });
    await log('READY','Clip đã sẵn sàng để duyệt',100);
  } catch(error) { const changed=await db.generationJob.updateMany({where:{id:jobId,status:'PROCESSING'},data:{status:'FAILED',error:error instanceof Error?error.message:String(error)}});if(changed.count&&job.actorUserId&&job.provider!=='mock'&&(await db.user.findUnique({where:{id:job.actorUserId},select:{role:true}}))?.role!=='ADMIN')await db.userQuota.updateMany({where:{userId:job.actorUserId,usedVideoSeconds:{gte:input.durationSec}},data:{usedVideoSeconds:{decrement:input.durationSec}}});if(changed.count&&!(await db.generationJob.findUnique({where:{id:jobId},select:{providerJobId:true}}))?.providerJobId){await refundVideoTokens(jobId,job.actorUserId,job.billedTokens).catch(console.error);await db.generationJob.update({where:{id:jobId},data:{meteredTokens:0}});}await log('FAILED',safeJobErrorMessage(error),undefined,'error');throw error; }
  finally { await rm(dir,{recursive:true,force:true}); }
}
const pendingTakeTtlMs = 24 * 60 * 60 * 1000;
async function cleanPendingTakes() {
  const cutoff = new Date(Date.now() - pendingTakeTtlMs);
  for (;;) {
    const stale = await db.videoTake.findMany({ where: { status: 'PENDING', createdAt: { lt: cutoff } }, select: { id: true }, take: 100 });
    if (!stale.length) break;
    for (const take of stale) await db.videoTake.updateMany({ where: { id: take.id, status: 'PENDING', createdAt: { lt: cutoff } }, data: { status: 'REJECTED' } });
  }
  for (;;) {
    const rejected = await db.videoTake.findMany({ where: { status: 'REJECTED', storageKey: { not: '' } }, select: { id: true, storageKey: true }, take: 100 });
    if (!rejected.length) break;
    for (const take of rejected) {
      const shared = await db.videoTake.findFirst({ where: { storageKey: take.storageKey, id: { not: take.id }, status: { in: ['APPROVED', 'PENDING'] } }, select: { id: true } });
      if (!shared) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: take.storageKey }));
      await db.videoTake.updateMany({ where: { id: take.id, status: 'REJECTED', storageKey: take.storageKey }, data: { storageKey: '' } });
    }
  }
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: 'pending-takes/', ContinuationToken: token }));
    for (const object of page.Contents || []) {
      if (!object.Key || !object.LastModified || object.LastModified >= cutoff) continue;
      const inUse = await db.videoTake.findFirst({ where: { storageKey: object.Key, status: 'PENDING' }, select: { id: true } });
      if (!inUse) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
    }
    token = page.NextContinuationToken;
  } while (token);
}
async function extractLast(takeId: string) {
  const take=await db.videoTake.findUnique({where:{id:takeId},include:{shot:{include:{scene:{include:{episode:true}}}}}});if(!take||take.status!=='APPROVED'||take.shot.approvedVideoTakeId!==takeId)return;
  const projectId=take.shot.scene.episode.projectId;
  const log=(stage:string,message:string,progress?:number,level:'info'|'error'='info')=>jobTelemetry.append(projectId,'extract',takeId,stage,message,progress,level);
  await log('PROCESSING','Đang trích ảnh cuối từ video đã duyệt',5);
  const dir=await mkdtemp(join(tmpdir(),'film-frame-'));
  try {
    const video=join(dir,'take.mp4'),image=join(dir,'last.png');await writeFile(video,await download(take.storageKey));
    await log('EXTRACTING','Đang lấy frame cuối',40);
    await exec(ffmpeg,['-hide_banner','-loglevel','error','-sseof','-0.1','-i',video,'-frames:v','1','-update','1','-y',image],{timeout:30000});
    const bytes=await readFile(image),checksum=sha(bytes),key=`frames/${projectId}/${take.shotId}/${checksum}.png`;
    await log('UPLOADING','Đang lưu frame và cập nhật shot',75);
    await storeProjectObject(projectId, key, bytes, 'image/png', checksum);
    const logicalId=`SHOT_${take.shotId}_ACTUAL_LAST`;
    let asset=await db.asset.findUnique({where:{projectId_logicalId:{projectId,logicalId}},include:{versions:{orderBy:{versionNo:'desc'},take:1}}});
    if(!asset)asset=await db.asset.create({data:{projectId,logicalId,type:'IMAGE',name:`Last frame ${take.shot.stableId}`},include:{versions:{orderBy:{versionNo:'desc'},take:1}}});
    const last=asset.versions[0];let version=last;
    if(!last||last.sha256!==checksum)version=await db.assetVersion.create({data:{assetId:asset.id,versionNo:(last?.versionNo||0)+1,metadata:{takeId} as Prisma.InputJsonValue,storageKey:key,sha256:checksum,sourceKind:'video-extract'}});
    await db.asset.update({where:{id:asset.id},data:{masterVersionId:version!.id}});
    await db.shotFrame.upsert({where:{shotId_role:{shotId:take.shotId,role:'actual_last'}},update:{assetVersionId:version!.id,status:'READY'},create:{shotId:take.shotId,role:'actual_last',assetVersionId:version!.id}});
    await db.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } });
    const edges=await db.frameDependency.findMany({where:{fromShotId:take.shotId}});for(const edge of edges)await db.shot.update({where:{id:edge.toShotId},data:{status:'STALE'}});
    await log('READY','Frame cuối đã sẵn sàng',100);
  } catch(error) { await log('FAILED','Không trích được frame cuối',undefined,'error');throw error; }
  finally { await rm(dir,{recursive:true,force:true}); }
}
type TranscriptionClip = { takeId: string; trimStartSec: number; durationSec: number; volume?: number; muted?: boolean };
async function transcribeTimeline(jobId: string) {
  const job = await db.generationJob.findUnique({ where: { id: jobId } });
  if (!job || job.workflow !== 'timeline_transcription' || job.status === 'READY') return;
  const clips = (job.input as { clips: TranscriptionClip[] }).clips;
  const log = (stage: string, message: string, progress?: number, level: 'info' | 'error' = 'info') => jobTelemetry.append(job.projectId, 'generation', jobId, stage, message, progress, level);
  await db.generationJob.update({ where: { id: jobId }, data: { status: 'PROCESSING', error: null } });
  await log('PROCESSING', `Đang nhận dạng âm thanh của ${clips.length} clip`, 2);
  const takes = await db.videoTake.findMany({ where: { id: { in: [...new Set(clips.map(clip => clip.takeId))] }, status: 'APPROVED', shot: { scene: { episode: { projectId: job.projectId } } } }, select: { id: true, storageKey: true, shot: { select: { content: true, scene: { select: { content: true, _count: { select: { shots: true } } } } } } } });
  const byId = new Map(takes.map(take => {
    const shotContent = take.shot.content && typeof take.shot.content === 'object' && !Array.isArray(take.shot.content) ? take.shot.content as Record<string, unknown> : {};
    const sceneContent = take.shot.scene.content && typeof take.shot.scene.content === 'object' && !Array.isArray(take.shot.scene.content) ? take.shot.scene.content as Record<string, unknown> : {};
    const dialogue = [shotContent.dialogue, shotContent.spokenLines, take.shot.scene._count.shots === 1 ? sceneContent.dialogue : null].find(value => typeof value === 'string' && value.trim());
    return [take.id, { storageKey: take.storageKey, scriptDialogue: typeof dialogue === 'string' ? dialogue.slice(0, 1200) : '' }] as const;
  }));
  const dir = await mkdtemp(join(tmpdir(), 'film-transcribe-'));
  const subtitles: ReturnType<typeof subtitlesFromWords> = [];
  let offset = 0, silentClips = 0;
  try {
    for (let index = 0; index < clips.length; index++) {
      const clip = clips[index]!;
      const source = byId.get(clip.takeId);
      if (!source) throw new Error('Take đã duyệt không còn trong dự án');
      if (clip.muted || clip.volume === 0) { offset += clip.durationSec; silentClips++; continue; }
      const video = join(dir, `clip-${index}.mp4`), audio = join(dir, `clip-${index}.wav`);
      await writeFile(video, await download(source.storageKey));
      const audioStreams = JSON.parse((await exec(ffprobe, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'json', video], { timeout: 30000 })).stdout) as { streams?: unknown[] };
      if (!audioStreams.streams?.length) { silentClips++; offset += clip.durationSec; await rm(video, { force: true }); continue; }
      await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(clip.trimStartSec), '-i', video, '-t', String(clip.durationSec), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-y', audio], { timeout: 120000 });
      await log('TRANSCRIBING', `Clip ${index + 1}/${clips.length}: nhận dạng lời thoại`, 5 + Math.round(85 * index / clips.length));
      const endpoint = new URL('/transcribe', process.env.WHISPER_URL || 'http://localhost:9000');
      const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audioBase64: (await readFile(audio)).toString('base64'), scriptDialogue: source.scriptDialogue }), signal: AbortSignal.timeout(10 * 60 * 1000) });
      if (!response.ok) throw new Error(`Whisper HTTP ${response.status}`);
      const transcript = await response.json() as { words?: SpeechWord[] };
      if (!Array.isArray(transcript.words)) throw new Error('Whisper trả về dữ liệu không hợp lệ');
      const words = transcript.words;
      if (words.length) subtitles.push(...subtitlesFromWords(words, offset, clip.durationSec, source.scriptDialogue)); else silentClips++;
      if (subtitles.length > 200) throw new Error('Phụ đề vượt giới hạn 200 đoạn; hãy chia timeline thành nhiều bản ngắn hơn');
      offset += clip.durationSec;
      await Promise.all([rm(video, { force: true }), rm(audio, { force: true })]);
    }
    await db.generationJob.update({ where: { id: jobId }, data: { status: 'READY', result: { subtitles, silentClips } } });
    await log('READY', `Đã nhận dạng ${subtitles.length} đoạn phụ đề; ${silentClips} clip không có lời thoại hoặc bị tắt tiếng`, 100);
  } catch (error) {
    const message = safeJobErrorMessage(error);
    await db.generationJob.update({ where: { id: jobId }, data: { status: 'FAILED', error: message } });
    await log('FAILED', message, undefined, 'error');
    throw error;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const worker=new Worker('film-video',async job=>{if(job.name==='generate')return generate(job.data.jobId);if(job.name==='extract-last')return extractLast(job.data.takeId);},{connection:{host:u.hostname,port:Number(u.port||6379)},concurrency:2});
const transcriptionWorker = new Worker('film-transcriptions', async job => transcribeTimeline(job.data.jobId), { connection: { host: u.hostname, port: Number(u.port || 6379) }, concurrency: 1 });
transcriptionWorker.on('failed', (job, error) => {
  console.error(`Transcription ${job?.id} failed: ${error.message}`);
  if (job && job.attemptsMade < (job.opts.attempts || 1)) void (async () => {
    const row = await db.generationJob.findUnique({ where: { id: job.data.jobId }, select: { projectId: true } });
    if (row) {
      await db.generationJob.update({ where: { id: job.data.jobId }, data: { status: 'QUEUED' } });
      await jobTelemetry.append(row.projectId, 'generation', job.data.jobId, 'RETRY', `Thử nhận dạng lại lần ${job.attemptsMade + 1}/${job.opts.attempts}`, 0, 'warn');
    }
  })().catch(console.error);
});
worker.on('failed',(job,error)=>{
  console.error(`Media ${job?.id} failed: ${error.message}`);
  if(job && job.attemptsMade<(job.opts.attempts||1)) void (async()=>{
    if(job.name==='generate'){
      const row=await db.generationJob.findUnique({where:{id:job.data.jobId},select:{projectId:true}});
      if(row){await db.generationJob.updateMany({where:{id:job.data.jobId,status:'FAILED'},data:{status:'QUEUED'}});await jobTelemetry.append(row.projectId,'generation',job.data.jobId,'RETRY',`Thử lại lần ${job.attemptsMade+1}/${job.opts.attempts}`,0,'warn');}
    }else if(job.name==='extract-last'){
      const take=await db.videoTake.findUnique({where:{id:job.data.takeId},include:{shot:{include:{scene:{include:{episode:true}}}}}});
      if(take)await jobTelemetry.append(take.shot.scene.episode.projectId,'extract',take.id,'RETRY',`Thử lại lần ${job.attemptsMade+1}/${job.opts.attempts}`,0,'warn');
    }
  })().catch(console.error);
});console.log('Media worker ready');
void cleanPendingTakes().catch(error => console.error('Pending take cleanup failed:', error));
const cleanupTimer = setInterval(() => { void cleanPendingTakes().catch(error => console.error('Pending take cleanup failed:', error)); }, 60 * 60 * 1000);
process.on('SIGINT',async()=>{clearInterval(cleanupTimer);await Promise.all([worker.close(), transcriptionWorker.close()]);await db.$disconnect();process.exit(0);});
