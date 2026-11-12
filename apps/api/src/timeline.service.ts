import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Queue } from 'bullmq';
import { Db } from './db';
import { StudioService } from './studio.service';
import { jobTelemetry } from '@film/job-telemetry';

type Clip={takeId:string;trimStartSec:number;durationSec:number};
type Timeline={clips:Clip[];subtitles?:{startSec:number;endSec:number;text:string}[]};
@Injectable()
export class TimelineService {
  private queue:Queue;private s3=new S3Client({region:'us-east-1',endpoint:process.env.S3_ENDPOINT||'http://localhost:43190',forcePathStyle:true,credentials:{accessKeyId:process.env.S3_ACCESS_KEY||'filmdev',secretAccessKey:process.env.S3_SECRET_KEY||'filmdevpassword'}});
  constructor(@Inject(Db) private db:Db,@Inject(StudioService) private studio:StudioService){const u=new URL(process.env.REDIS_URL||'redis://localhost:43183');this.queue=new Queue('film-renders',{connection:{host:u.hostname,port:Number(u.port||6379)}});}
  async takes(userId:string,projectId:string){await this.studio.project(userId,projectId);return this.db.videoTake.findMany({where:{status:'APPROVED',shot:{scene:{episode:{projectId}}}},include:{shot:{select:{id:true,stableId:true}}},orderBy:{createdAt:'desc'}});}
  async get(userId:string,projectId:string){await this.studio.project(userId,projectId);return this.db.timelineVersion.findFirst({where:{projectId},orderBy:{versionNo:'desc'}});}
  async save(userId:string,projectId:string,b:{tracks:Timeline;fps:number;aspectRatio:string}){
    await this.studio.project(userId,projectId,'EDITOR');
    if(!b.tracks||!Array.isArray(b.tracks.clips)||!b.tracks.clips.length||b.tracks.clips.length>100||![24,30].includes(b.fps)||!['16:9','9:16'].includes(b.aspectRatio))throw new BadRequestException('Invalid timeline');
    let total=0;
    for(const clip of b.tracks.clips){const take=await this.db.videoTake.findUnique({where:{id:clip.takeId},include:{shot:{include:{scene:{include:{episode:true}}}}}});if(!take||take.status!=='APPROVED'||take.shot.scene.episode.projectId!==projectId||!Number.isFinite(clip.trimStartSec)||clip.trimStartSec<0||!Number.isFinite(clip.durationSec)||clip.durationSec<=0||take.durationSec===null||clip.trimStartSec+clip.durationSec>take.durationSec+0.05)throw new BadRequestException('Invalid or unapproved timeline clip');total+=clip.durationSec;}
    if(total>300)throw new BadRequestException('Timeline exceeds 300 seconds');
    const subtitles=b.tracks.subtitles||[];if(subtitles.length>200||subtitles.some(s=>!Number.isFinite(s.startSec)||!Number.isFinite(s.endSec)||s.startSec<0||s.endSec<=s.startSec||s.endSec>total||s.text.length>500))throw new BadRequestException('Invalid subtitles');
    const latest=await this.db.timelineVersion.findFirst({where:{projectId},orderBy:{versionNo:'desc'}});
    return this.db.timelineVersion.create({data:{projectId,versionNo:(latest?.versionNo||0)+1,fps:b.fps,aspectRatio:b.aspectRatio,tracks:b.tracks as Prisma.InputJsonValue,status:'APPROVED'}});
  }
  async render(userId:string,projectId:string,b:{timelineVersionId:string;idempotencyKey:string}){
    await this.studio.project(userId,projectId,'EDITOR');const timeline=await this.db.timelineVersion.findUnique({where:{id:b.timelineVersionId}});if(!timeline||timeline.projectId!==projectId||timeline.status!=='APPROVED'||!b.idempotencyKey||b.idempotencyKey.length<8)throw new BadRequestException('Invalid render request');
    const job=await this.db.renderJob.upsert({where:{projectId_idempotencyKey:{projectId,idempotencyKey:b.idempotencyKey}},update:{},create:{projectId,timelineVersionId:timeline.id,idempotencyKey:b.idempotencyKey}});
    if(job.status==='QUEUED') await jobTelemetry.append(projectId,'render',job.id,'QUEUED','Đã xếp hàng render phim',0);
    await this.queue.add('render',{renderJobId:job.id},{jobId:job.id,attempts:2,backoff:{type:'exponential',delay:3000},removeOnComplete:100,removeOnFail:100});
    return job;
  }
  async renders(userId:string,projectId:string){await this.studio.project(userId,projectId);return this.db.renderJob.findMany({where:{projectId},orderBy:{createdAt:'desc'},take:20});}
  async media(userId:string,renderId:string){const job=await this.db.renderJob.findUnique({where:{id:renderId}});if(!job?.storageKey)throw new NotFoundException();await this.studio.project(userId,job.projectId);return this.s3.send(new GetObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:job.storageKey}));}
  async subtitles(userId:string,renderId:string){const job=await this.db.renderJob.findUnique({where:{id:renderId}});if(!job?.subtitleKey)throw new NotFoundException();await this.studio.project(userId,job.projectId);return this.s3.send(new GetObjectCommand({Bucket:process.env.S3_BUCKET||'film-studio',Key:job.subtitleKey}));}
}
