import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Queue } from 'bullmq';
import { Db } from './db';
import { StudioService } from './studio.service';
import { ProductionVideoService } from './production-video.service';
import { jobTelemetry } from '@film/job-telemetry';
import { bytePlusVideoCapabilities, bytePlusVideoModels, wanVideoCapabilities, wanVideoDurationSupported, paidVideoOptionsSchema, videoPromptCharacterLimit } from '@film/schemas';
import { TokenBillingService } from './token-billing.service';

@Injectable()
export class VideoService {
  private queue: Queue; private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ProductionVideoService) private production: ProductionVideoService, @Inject(TokenBillingService) private billing: TokenBillingService) { const u=new URL(process.env.REDIS_URL || 'redis://localhost:43183'); this.queue=new Queue('film-video',{connection:{host:u.hostname,port:Number(u.port||6379)}}); }
  private async shot(userId: string, id: string, min: 'VIEWER'|'EDITOR'|'REVIEWER'='VIEWER') { const shot=await this.db.shot.findUnique({where:{id},include:{scene:{include:{episode:true}}}});if(!shot)throw new NotFoundException();await this.studio.project(userId,shot.scene.episode.projectId,min);return shot; }
  async generate(userId: string, shotId: string, b: { provider: string; model?: string; prompt?: string; durationSec?: number; options?: unknown; imageVersionIds?: string[]; idempotencyKey: string; confirmPaid?: boolean }) {
    const shot=await this.shot(userId,shotId,'EDITOR');
    if(typeof b.idempotencyKey!=='string'||b.idempotencyKey.length<8||b.idempotencyKey.length>128)throw new BadRequestException('Invalid idempotency key');
    const paid = ['viggle','kling','seedance','wan'].includes(b.provider);
    if(!paid && (b.provider!=='mock'||b.model!=='mock-video'||!b.prompt?.trim()||!Number.isInteger(b.durationSec)||b.durationSec!<1||b.durationSec!>10))throw new BadRequestException('Invalid mock video request');
    if(paid && (process.env.ENABLE_PAID_PROVIDERS!=='true'||b.confirmPaid!==true))throw new BadRequestException('Paid provider disabled or not confirmed');
    const parsedOptions = paid ? paidVideoOptionsSchema.safeParse(b.options) : null;
    if(paid && (!parsedOptions?.success || parsedOptions.data.provider!==b.provider))throw new BadRequestException('Tùy chọn video không hợp lệ hoặc không khớp provider');
    const options = parsedOptions?.success ? parsedOptions.data : null;
    const bytePlusModel = b.provider==='seedance' ? b.model || process.env.BYTEPLUS_MODEL || process.env.SEEDANCE_MODEL || bytePlusVideoModels[0].id : '';
    const bytePlusCapabilities = bytePlusVideoCapabilities(bytePlusModel);
    const wanModel = b.provider === 'wan' ? b.model || '' : '';
    const wanCapabilities = wanModel ? wanVideoCapabilities(wanModel) : null;
    if(options?.provider==='seedance' && (!bytePlusCapabilities || options.durationSec>bytePlusCapabilities.maxDurationSec || !bytePlusCapabilities.resolutions.some(resolution=>resolution===options.resolution)))throw new BadRequestException('Model BytePlus không hỗ trợ thời lượng hoặc độ phân giải đã chọn');
    if(options?.provider==='seedance' && options.seed!==undefined && !bytePlusCapabilities?.supportsSeed)throw new BadRequestException('Seed chỉ hỗ trợ Seedance 2.5 trong luồng này');
    if (options?.provider === 'wan' && wanModel && (!wanCapabilities || !wanVideoDurationSupported(wanModel, options.durationSec) || !(wanCapabilities.resolutions as readonly string[]).includes(options.resolution) || wanCapabilities.audio === 'silent' && options.generateAudio || wanCapabilities.audio === 'automatic' && !options.generateAudio)) throw new BadRequestException('Model Wan không hỗ trợ thời lượng, độ phân giải hoặc âm thanh đã chọn');
    const pack = paid ? await this.production.compose(userId,shotId,b.provider,{durationSec:options!.durationSec,aspectRatio:'aspectRatio' in options! ? options.aspectRatio : undefined},b.provider==='seedance' ? bytePlusModel : b.provider === 'wan' ? b.model : undefined) : null;
    if (pack?.provider === 'wan') {
      const cap = wanVideoCapabilities(pack.providerModel);
      if (!cap || options?.provider !== 'wan' || !wanVideoDurationSupported(pack.providerModel, options.durationSec) || !(cap.resolutions as readonly string[]).includes(options.resolution) || cap.audio === 'silent' && options.generateAudio || cap.audio === 'automatic' && !options.generateAudio) throw new BadRequestException('Model Wan không hỗ trợ thông số đã chọn');
    }
    if(pack && (!pack.providerConfigured || pack.missingPrerequisites.length))throw new BadRequestException(!pack.providerConfigured ? 'Provider API key/model chưa cấu hình' : `Thiếu điều kiện: ${pack.missingPrerequisites.join(', ')}`);
    const selectedImages = pack ? b.imageVersionIds ?? pack.submissionImageIds : [];
    if(pack) {
      const mode = options?.provider === 'viggle' ? options.imageMode : options?.provider === 'kling' || options?.provider === 'wan' || options?.provider === 'seedance' && bytePlusCapabilities?.imageMode === 'first_frame' ? 'first_frame' : 'references';
      const allowed = pack.availableImageIds;
      const maximum = options?.provider === 'viggle' ? mode === 'references' ? 4 : 1 : pack.maxReferenceImages;
      if(!Array.isArray(selectedImages)||!selectedImages.length||selectedImages.length>maximum||new Set(selectedImages).size!==selectedImages.length||selectedImages.some(id=>typeof id!=='string'||!allowed.includes(id)))throw new BadRequestException(`Chọn 1–${maximum} ảnh đã ghim cho shot và đúng chế độ provider`);
      const maxPromptChars = b.provider === 'wan' ? wanVideoCapabilities(pack.providerModel)?.maxPromptChars || 1500 : videoPromptCharacterLimit(b.provider);
      if(typeof b.prompt!=='string'||!b.prompt.trim()||b.prompt.length>maxPromptChars)throw new BadRequestException(`Prompt video ${b.provider} phải có 1–${maxPromptChars} ký tự`);
    }
    const durationSec = options?.durationSec ?? b.durationSec!;
    const approved=await this.db.scriptVersion.findFirst({where:{episodeId:shot.scene.episodeId,status:'APPROVED'},orderBy:{versionNo:'desc'}});if(!approved)throw new BadRequestException('Approve script before video generation');
    const sceneRevision = await this.db.scene.findUnique({ where: { id: shot.sceneId }, select: { updatedAt: true } });
    if (sceneRevision && sceneRevision.updatedAt > approved.createdAt) throw new ConflictException('Cảnh hoặc shot đã thay đổi; duyệt lại kịch bản trước khi tạo video');
    const first=await this.db.shotFrame.findUnique({where:{shotId_role:{shotId,role:'first'}}});if(!paid&&(!first||first.status!=='READY'))throw new BadRequestException('First frame required');
    const last=await this.db.shotFrame.findUnique({where:{shotId_role:{shotId,role:'last'}}});
    const projectId=shot.scene.episode.projectId;
    const model=pack ? pack.providerModel : b.model!;
    const mappedImages = pack ? selectedImages.map((id,index) => { const ref=pack.attachments.find(item=>item.assetVersionId===id);const choice=pack.imageChoices.find(item=>item.id===id);return `[Image ${index+1}] ${ref ? `${ref.role} ${ref.name}, ${ref.variant}, file ${ref.fileName}`.slice(0, 150) : choice ? `${choice.type} ${choice.assetName}, file ${choice.fileName}`.slice(0, 150) : 'approved project image'}`; }).join('\n') : '';
    const annotatedPrompt = pack ? `Uploaded images in order:\n${mappedImages}\n\n${b.prompt!.trim()}` : '';
    const providerPromptLimit = b.provider === 'wan' && pack ? wanVideoCapabilities(pack.providerModel)?.maxPromptChars || 1500 : videoPromptCharacterLimit(b.provider);
    const paidPrompt = pack ? annotatedPrompt.length <= providerPromptLimit ? annotatedPrompt : b.prompt!.trim() : '';
    const lastFrameVersionId = pack && (options?.provider==='kling'||options?.provider==='wan' && wanVideoCapabilities(pack.providerModel)?.lastFrame || options?.provider==='viggle'&&options.imageMode==='first_frame') && selectedImages[0]===pack.firstFrameAssetVersionId ? pack.lastFrameAssetVersionId : null;
    const input=pack ? {prompt:paidPrompt,durationSec,aspectRatio:pack.aspectRatio,options,firstFrameVersionId:options?.provider==='seedance'&&bytePlusCapabilities?.imageMode!=='first_frame'||options?.provider==='viggle'&&options.imageMode==='references'?null:selectedImages[0],lastFrameVersionId:options?.provider==='seedance'?null:lastFrameVersionId,imageVersionIds:selectedImages,scriptVersionId:approved.id,...(b.provider === 'wan' ? { wanRegion: pack.wanRegion, credentialSource: pack.credentialSource } : {})} : {prompt:b.prompt,durationSec,firstFrameVersionId:first!.assetVersionId,lastFrameVersionId:last?.assetVersionId,scriptVersionId:approved.id};
    const viggleRate=options?.provider==='viggle'?({ '480p':1,'768p':1,'1080p':2,'2k':3,'4k':5 } as const)[options.resolution]:0;
    const tokenCost=b.provider==='seedance'?await this.billing.quote('seedance',durationSec):0;
    const job=await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':' + b.idempotencyKey}))`;
      const existing = await tx.generationJob.findUnique({ where: { projectId_idempotencyKey: { projectId, idempotencyKey: b.idempotencyKey } } });
      if (existing) return existing;
      if (paid) {
        const quota = await tx.userQuota.findUnique({ where: { userId } });
        const actor = await tx.user.findUnique({ where: { id: userId }, select: { role: true } });
        if (actor?.role !== 'ADMIN' && quota?.maxVideoSeconds !== null && quota?.maxVideoSeconds !== undefined) {
          const claimed = await tx.userQuota.updateMany({ where: { userId, usedVideoSeconds: { lte: quota.maxVideoSeconds - durationSec } }, data: { usedVideoSeconds: { increment: durationSec } } });
          if (!claimed.count) throw new ConflictException('Đã hết hạn mức giây tạo video');
        }
      }
      const created=await tx.generationJob.create({data:{projectId,targetType:'video',targetId:shotId,provider:b.provider,model,workflow:pack ? 'provider_image_to_video':'first_last_frame',input:input as Prisma.InputJsonValue,idempotencyKey:b.idempotencyKey,actorUserId:userId,meteredTokens:tokenCost,...(options?.provider==='viggle'?{estimatedCost:(durationSec*viggleRate+Number(options.enhance))*0.01}:paid?{}:{estimatedCost:0})}});
      const billedTokens=await this.billing.reserve(tx,userId,created.id,tokenCost);
      return billedTokens?tx.generationJob.update({where:{id:created.id},data:{billedTokens}}):created;
    });
    if(job.targetId!==shotId||job.provider!==b.provider||job.model!==model)throw new ConflictException('Idempotency key belongs to another video request');
    if(job.status==='FAILED')throw new ConflictException('Job video đã lỗi; dùng chức năng tiếp tục task ID hoặc idempotency key mới');
    if(job.status==='QUEUED') await jobTelemetry.append(projectId,'generation',job.id,'QUEUED','Đã xếp hàng tạo video shot',0);
    if(job.status==='QUEUED') await this.queue.add('generate',{jobId:job.id},{jobId:job.id,attempts:paid?1:2,backoff:{type:'exponential',delay:2000},removeOnComplete:100,removeOnFail:100});
    return job;
  }
  async takes(userId: string, shotId: string) { await this.shot(userId,shotId);return this.db.videoTake.findMany({where:{shotId},orderBy:{createdAt:'desc'}}); }
  async context(userId: string, takeId: string) {
    const take = await this.db.videoTake.findUnique({ where: { id: takeId }, include: { shot: { include: { scene: { include: { episode: true } } } } } });
    if (!take) throw new NotFoundException('Take không tồn tại');
    await this.studio.project(userId, take.shot.scene.episode.projectId);
    const job = await this.db.generationJob.findFirst({ where: { projectId: take.shot.scene.episode.projectId, targetId: take.shotId, result: { path: ['takeId'], equals: takeId } }, orderBy: { createdAt: 'desc' } });
    const input = job?.input as { prompt?: string; options?: unknown; imageVersionIds?: string[] } | undefined;
    return { takeId, shotId: take.shotId, sceneId: take.shot.sceneId, stableId: take.shot.stableId, takeStatus: take.status, durationSec: take.durationSec, provider: job?.provider || null, model: job?.model || null, prompt: input?.prompt || '', options: input?.options || null, imageVersionIds: input?.imageVersionIds || [], generationJobId: job?.id || null };
  }
  async resume(userId: string, jobId: string) {
    const job=await this.db.generationJob.findUnique({where:{id:jobId}});
    if(!job||job.targetType!=='video')throw new NotFoundException('Video job not found');
    await this.shot(userId,job.targetId,'EDITOR');
    if(!job.providerJobId||job.status!=='FAILED')throw new ConflictException('Only failed provider jobs with a saved task ID can be resumed safely');
    if(process.env.ENABLE_PAID_PROVIDERS!=='true')throw new BadRequestException('Paid providers disabled');
    const duration = Number((job.input as { durationSec?: number })?.durationSec || 0);
    if (job.actorUserId && duration) {
      const quota = await this.db.userQuota.findUnique({ where: { userId: job.actorUserId } });
      const actor = await this.db.user.findUnique({ where: { id: job.actorUserId }, select: { role: true } });
      if (actor?.role !== 'ADMIN' && quota?.maxVideoSeconds !== null && quota?.maxVideoSeconds !== undefined) {
        const claimed = await this.db.userQuota.updateMany({ where: { userId: job.actorUserId, usedVideoSeconds: { lte: quota.maxVideoSeconds - duration } }, data: { usedVideoSeconds: { increment: duration } } });
        if (!claimed.count) throw new ConflictException('Đã hết hạn mức giây tạo video');
      }
    }
    const changed=await this.db.generationJob.updateMany({where:{id:jobId,status:'FAILED',providerJobId:{not:null}},data:{status:'QUEUED',error:null}});
    if(!changed.count)throw new ConflictException('Job was already resumed');
    await jobTelemetry.append(job.projectId,'generation',jobId,'RETRY','Tiếp tục theo dõi task ID đã gửi; không tạo yêu cầu tính phí mới',0);
    await this.queue.add('generate',{jobId},{jobId:`resume-${jobId}-${Date.now()}`,attempts:1,removeOnComplete:100,removeOnFail:100});
    return this.db.generationJob.findUnique({where:{id:jobId}});
  }
  async takeMedia(userId: string, takeId: string, range?: string) { const take=await this.db.videoTake.findUnique({where:{id:takeId}});if(!take||take.status==='REJECTED')throw new NotFoundException();await this.shot(userId,take.shotId);if(take.status==='PENDING'&&Date.now()-take.createdAt.getTime()>24*60*60*1000)throw new NotFoundException('Video xem trước đã hết hạn');return this.s3.send(new GetObjectCommand({Bucket:this.bucket,Key:take.storageKey,...(range&&/^bytes=\d*-\d*$/.test(range)?{Range:range}:{})})); }
  async deleteRejected(userId: string, takeId: string) {
    const take = await this.db.videoTake.findUnique({ where: { id: takeId } });
    if (!take) throw new NotFoundException('Take không tồn tại');
    await this.shot(userId, take.shotId, 'REVIEWER');
    const projectId = (await this.db.shot.findUnique({ where: { id: take.shotId }, select: { scene: { select: { episode: { select: { projectId: true } } } } } }))!.scene.episode.projectId;
    const versions = await this.db.timelineVersion.findMany({ where: { projectId }, select: { id: true, tracks: true } });
    if (versions.some(version => ((version.tracks as { clips?: { takeId?: string }[] })?.clips || []).some(clip => clip.takeId === takeId))) throw new ConflictException('Take đang được dùng trong timeline đã lưu; xóa hoặc thay phiên bản timeline trước');
    return this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${takeId + ':review'}))`;
      const current = await tx.videoTake.findUnique({ where: { id: takeId } });
      if (!current) throw new NotFoundException('Take không tồn tại');
      if (current.status === 'PENDING') throw new ConflictException('Take đang chờ duyệt; hãy duyệt hoặc từ chối trước');
      let deletedMedia = false;
      if (current.storageKey) {
        const shared = await tx.videoTake.findFirst({ where: { storageKey: current.storageKey, id: { not: takeId } }, select: { id: true } });
        if (!shared) {
          await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: current.storageKey }));
          deletedMedia = true;
        }
      }
      await tx.videoTake.delete({ where: { id: takeId } });
      const shot = await tx.shot.findUnique({ where: { id: take.shotId }, select: { approvedVideoTakeId: true } });
      if (shot?.approvedVideoTakeId === takeId) {
        const replacement = await tx.videoTake.findFirst({ where: { shotId: take.shotId, status: 'APPROVED' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
        await tx.shot.update({ where: { id: take.shotId }, data: { approvedVideoTakeId: replacement?.id || null, status: replacement ? 'READY' : 'STALE' } });
      }
      return { deleted: true, deletedMedia };
    }, { timeout: 30000 });
  }
  async deleteMany(userId: string, projectId: string, ids: string[]) {
    await this.studio.project(userId, projectId, 'REVIEWER');
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string')) throw new BadRequestException('Chọn 1–50 take');
    const unique = [...new Set(ids)];
    const takes = await this.db.videoTake.findMany({ where: { id: { in: unique }, shot: { scene: { episode: { projectId } } } }, select: { id: true } });
    if (takes.length !== unique.length) throw new NotFoundException('Có take không thuộc dự án');
    const deleted: string[] = [], failed: { id: string; message: string }[] = [];
    for (const id of unique) {
      try { await this.deleteRejected(userId, id); deleted.push(id); }
      catch (error) { failed.push({ id, message: error instanceof Error ? error.message : 'Không xóa được take' }); }
    }
    return { deleted, failed };
  }
  async review(userId: string, takeId: string, action:'approve'|'reject') {
    if(action!=='approve'&&action!=='reject')throw new BadRequestException('Invalid review action');
    const take=await this.db.videoTake.findUnique({where:{id:takeId}});if(!take)throw new NotFoundException();const shot=await this.shot(userId,take.shotId,'REVIEWER');
    const oldKey=take.storageKey;
    const reviewed=await this.db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${takeId + ':review'}))`;
      const current=await tx.videoTake.findUnique({where:{id:takeId}});
      if(!current||current.status!=='PENDING')throw new ConflictException('Take already reviewed');
      if(Date.now()-current.createdAt.getTime()>24*60*60*1000)throw new ConflictException('Video xem trước đã hết hạn');
      if(action==='reject')return tx.videoTake.update({where:{id:takeId},data:{status:'REJECTED'}});
      let storageKey=current.storageKey;
      if(storageKey.startsWith('pending-takes/')){
        storageKey=`takes/${shot.scene.episode.projectId}/${take.shotId}/${takeId}.mp4`;
        await this.s3.send(new CopyObjectCommand({Bucket:this.bucket,CopySource:`${this.bucket}/${current.storageKey.split('/').map(encodeURIComponent).join('/')}`,Key:storageKey,MetadataDirective:'COPY'}));
      }
      const approved=await tx.videoTake.update({where:{id:takeId},data:{status:'APPROVED',storageKey}});
      await tx.shot.update({where:{id:take.shotId},data:{approvedVideoTakeId:takeId,status:'READY'}});
      return approved;
    },{timeout:30000});
    if(action==='approve'&&oldKey.startsWith('pending-takes/')) await this.s3.send(new DeleteObjectCommand({Bucket:this.bucket,Key:oldKey})).catch(error=>console.error('Pending take cleanup failed',takeId,error));
    if(action==='reject'){
      try {
        const shared=await this.db.videoTake.findFirst({where:{storageKey:oldKey,id:{not:takeId},status:{in:['APPROVED','PENDING']}},select:{id:true}});
        if(!shared)await this.s3.send(new DeleteObjectCommand({Bucket:this.bucket,Key:oldKey}));
        await this.db.videoTake.updateMany({where:{id:takeId,status:'REJECTED',storageKey:oldKey},data:{storageKey:''}});
      } catch(error) { console.error('Rejected take cleanup deferred',takeId,error); }
    }
    if(action==='approve'){
      await jobTelemetry.append(shot.scene.episode.projectId,'extract',takeId,'QUEUED','Đã xếp hàng trích frame cuối',0);
      await this.queue.add('extract-last',{takeId},{jobId:`extract-${takeId}`,attempts:3,backoff:{type:'exponential',delay:2000},removeOnComplete:100,removeOnFail:100});
    }
    return action==='reject'?this.db.videoTake.findUnique({where:{id:takeId}}):reviewed;
  }
}
