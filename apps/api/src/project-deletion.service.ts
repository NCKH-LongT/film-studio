import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Db } from './db';
import { StudioService } from './studio.service';
import { jobTelemetry } from '@film/job-telemetry';
import { FirebaseStorageService } from './firebase-storage.service';

const mediaPrefixes = ['imports', 'ai-candidates', 'pending-takes', 'takes', 'frames', 'renders', 'audio'];

@Injectable()
export class ProjectDeletionService {
  private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  private bucket = process.env.S3_BUCKET || 'film-studio';
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(FirebaseStorageService) private firebase: FirebaseStorageService) {}

  private async clearMedia(projectId: string) {
    let deleted = 0;
    for (const name of mediaPrefixes) {
      const prefix = `${name}/${projectId}/`;
      for (;;) {
        let page;
        try { page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, MaxKeys: 1000 })); }
        catch (error) {
          const code = (error as { name?: string; $metadata?: { httpStatusCode?: number } }).name;
          if (code === 'NoSuchBucket' || (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return deleted;
          throw error;
        }
        const objects = (page.Contents || []).flatMap(object => object.Key ? [{ Key: object.Key }] : []);
        if (!objects.length) break;
        const result = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: objects, Quiet: true } }));
        if (result.Errors?.length) throw new Error(`Không xóa được ${result.Errors.length} tệp media trong ${prefix}`);
        deleted += objects.length;
      }
    }
    return deleted;
  }

  async deleteProject(userId: string, projectId: string, confirmation: string) {
    const project = await this.db.project.findUnique({ where: { id: projectId } });
    if (!project) throw new NotFoundException('Không tìm thấy dự án');
    const member = await this.studio.member(userId, project.workspaceId, 'OWNER');
    if (member.role !== 'OWNER') throw new ForbiddenException();
    if (confirmation !== project.name) throw new BadRequestException('Nhập đúng tên phim để xác nhận xóa');
    await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':delete'}))`;
      const [drive, generation, render] = await Promise.all([
        tx.importBatch.count({ where: { projectId, sourceType: 'drive', status: { in: ['QUEUED', 'PROCESSING'] } } }),
        tx.generationJob.count({ where: { projectId, status: { in: ['QUEUED', 'PROCESSING'] } } }),
        tx.renderJob.count({ where: { projectId, status: { in: ['QUEUED', 'PROCESSING'] } } })
      ]);
      if (drive + generation + render) throw new ConflictException('Dự án còn tác vụ đang chạy; đợi tác vụ kết thúc rồi xóa lại');
      await tx.project.update({ where: { id: projectId }, data: { deletingAt: new Date() } });
    });
    const deletedMedia = await this.clearMedia(projectId);
    await this.firebase.deleteProject(projectId);
    await jobTelemetry.purgeProject(projectId);
    await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${projectId + ':delete'}))`;
      await tx.scriptChangeProposal.deleteMany({ where: { workSession: { projectId } } });
      await tx.workSession.deleteMany({ where: { projectId } });
      await tx.frameDependency.deleteMany({ where: { fromShot: { scene: { episode: { projectId } } } } });
      await tx.shotFrame.deleteMany({ where: { shot: { scene: { episode: { projectId } } } } });
      await tx.storyAssetLink.deleteMany({ where: { asset: { projectId } } });
      await tx.videoTake.deleteMany({ where: { shot: { scene: { episode: { projectId } } } } });
      await tx.shot.deleteMany({ where: { scene: { episode: { projectId } } } });
      await tx.sceneReference.deleteMany({ where: { scene: { episode: { projectId } } } });
      await tx.scene.deleteMany({ where: { episode: { projectId } } });
      await tx.scriptVersion.deleteMany({ where: { episode: { projectId } } });
      await tx.episode.deleteMany({ where: { projectId } });
      await tx.assetVersion.deleteMany({ where: { asset: { projectId } } });
      await tx.asset.deleteMany({ where: { projectId } });
      await tx.importItem.deleteMany({ where: { batch: { projectId } } });
      await tx.importBatch.deleteMany({ where: { projectId } });
      await tx.renderJob.deleteMany({ where: { projectId } });
      await tx.timelineVersion.deleteMany({ where: { projectId } });
      await tx.generationJob.deleteMany({ where: { projectId } });
      await tx.referenceDesign.deleteMany({ where: { projectId } });
      await tx.productionSource.deleteMany({ where: { projectId } });
      await tx.auditLog.deleteMany({ where: { workspaceId: project.workspaceId, targetId: projectId } });
      await tx.project.delete({ where: { id: projectId } });
    }, { timeout: 120000 });
    return { deleted: true, deletedMedia };
  }
}
