import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Queue } from 'bullmq';
import { Db } from './db';
import { StudioService } from './studio.service';
import { jobTelemetry } from '@film/job-telemetry';

@Injectable()
export class VideoService {
  private queue: Queue; private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService) { const u=new URL(process.env.REDIS_URL || 'redis://localhost:43183'); this.queue=new Queue('film-video',{connection:{host:u.hostname,port:Number(u.port||6379)}}); }
  private async shot(userId: string, id: string, min: 'VIEWER'|'EDITOR'|'REVIEWER'='VIEWER') { const shot=await this.db.shot.findUnique({where:{id},include:{scene:{include:{episode:true}}}});if(!shot)throw new NotFoundException();await this.studio.project(userId,shot.scene.episode.projectId,min);return shot; }
  async generate(userId: string, shotId: string, b: { provider: string; model: string; prompt: string; durationSec: number; idempotencyKey: string }) {
    const shot=await this.shot(userId,shotId,'EDITOR');
    if(b.provider!=='mock'||b.model!=='mock-video'||!b.prompt?.trim()||!Number.isInteger(b.durationSec)||b.durationSec<1||b.durationSec>10||!b.idempotencyKey||b.idempotencyKey.length<8)throw new BadRequestException('Only 1–10 second mock video is enabled');
    const approved=await this.db.scriptVersion.findFirst({where:{episodeId:shot.scene.episodeId,status:'APPROVED'},orderBy:{versionNo:'desc'}});if(!approved)throw new BadRequestException('Approve script before video generation');
    const first=await this.db.shotFrame.findUnique({where:{shotId_role:{shotId,role:'first'}}});if(!first||first.status!=='READY')throw new BadRequestException('First frame required');
    const last=await this.db.shotFrame.findUnique({where:{shotId_role:{shotId,role:'last'}}});
    const projectId=shot.scene.episode.projectId;
    const job=await this.db.generationJob.upsert({where:{projectId_idempotencyKey:{projectId,idempotencyKey:b.idempotencyKey}},update:{},create:{projectId,targetType:'video',targetId:shotId,provider:'mock',model:b.model,workflow:'first_last_frame',input:{prompt:b.prompt,durationSec:b.durationSec,firstFrameVersionId:first.assetVersionId,lastFrameVersionId:last?.assetVersionId,scriptVersionId:approved.id} as Prisma.InputJsonValue,idempotencyKey:b.idempotencyKey,estimatedCost:0}});
    if(job.status==='QUEUED') await jobTelemetry.append(projectId,'generation',job.id,'QUEUED','Đã xếp hàng tạo video shot',0);
    await this.queue.add('generate',{jobId:job.id},{jobId:job.id,attempts:2,backoff:{type:'exponential',delay:2000},removeOnComplete:100,removeOnFail:100});
    return job;
  }
  async takes(userId: string, shotId: string) { await this.shot(userId,shotId);return this.db.videoTake.findMany({where:{shotId},orderBy:{createdAt:'desc'}}); }
  async takeMedia(userId: string, takeId: string) { const take=await this.db.videoTake.findUnique({where:{id:takeId}});if(!take)throw new NotFoundException();await this.shot(userId,take.shotId);return this.s3.send(new GetObjectCommand({Bucket:this.bucket,Key:take.storageKey})); }
  async review(userId: string, takeId: string, action:'approve'|'reject') {
    if(action!=='approve'&&action!=='reject')throw new BadRequestException('Invalid review action');
    const take=await this.db.videoTake.findUnique({where:{id:takeId}});if(!take)throw new NotFoundException();const shot=await this.shot(userId,take.shotId,'REVIEWER');
    if(take.status!=='PENDING')throw new ConflictException('Take already reviewed');
    if(action==='reject')return this.db.videoTake.update({where:{id:takeId},data:{status:'REJECTED'}});
    await this.db.$transaction([this.db.videoTake.update({where:{id:takeId},data:{status:'APPROVED'}}),this.db.shot.update({where:{id:take.shotId},data:{approvedVideoTakeId:takeId,status:'READY'}})]);
    await jobTelemetry.append(shot.scene.episode.projectId,'extract',takeId,'QUEUED','Đã xếp hàng trích frame cuối',0);
    await this.queue.add('extract-last',{takeId},{jobId:`extract-${takeId}`,attempts:3,backoff:{type:'exponential',delay:2000},removeOnComplete:100,removeOnFail:100});
    return this.db.videoTake.findUnique({where:{id:takeId}});
  }
}
