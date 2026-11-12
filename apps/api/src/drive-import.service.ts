import { ConflictException, Inject, Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { ImportBatch, Prisma } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import { driveImportInput, parseImagePromptCatalog, sha256 } from '@film/schemas';
import { jobTelemetry } from '@film/job-telemetry';
import { Db } from './db';
import { StudioService } from './studio.service';
import { ProjectOverviewService } from './project-overview.service';
import { collectDriveImages, DriveAccessBlockedError, driveLogicalIds, episodeHint, parseDriveFolderLink, PublicDriveClient, sceneHint } from './drive-import.helpers';

type DriveJob = { batchId: string; userId: string; rootId: string; resourceKey?: string };

@Injectable()
export class DriveImportService implements OnModuleDestroy {
  private queue: Queue<DriveJob>;
  private worker: Worker<DriveJob>;
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(ProjectOverviewService) private overview: ProjectOverviewService) {
    const redis = new URL(process.env.REDIS_URL || 'redis://localhost:43183');
    const connection = { host: redis.hostname, port: Number(redis.port || 6379), username: redis.username || undefined, password: redis.password || undefined };
    this.queue = new Queue<DriveJob>('film-drive-imports', { connection });
    this.worker = new Worker<DriveJob>('film-drive-imports', job => this.process(job.data), { connection, concurrency: 1 });
    this.worker.on('error', error => console.error('Drive import worker:', error.message));
    this.worker.on('failed', job => {
      if (job && job.attemptsMade < (job.opts.attempts || 1)) void (async () => {
        const row = await this.db.importBatch.findUnique({ where: { id: job.data.batchId }, select: { projectId: true } });
        if (!row) return;
        await this.db.importBatch.updateMany({ where: { id: job.data.batchId, status: 'FAILED' }, data: { status: 'QUEUED' } });
        await jobTelemetry.append(row.projectId, 'drive', job.data.batchId, 'RETRY', `Thử lại lần ${job.attemptsMade + 1}/${job.opts.attempts}`, 0, 'warn');
      })().catch(error => console.error('Drive retry:', error));
    });
  }
  async onModuleDestroy() { await this.worker.close(); await this.queue.close(); }

  private async enqueue(batch: ImportBatch, userId: string, folderUrl: string, allowedStatuses: string[], retry: boolean) {
    const folder = parseDriveFolderLink(folderUrl);
    const existing = await this.queue.getJob(batch.id);
    if (existing && ['waiting', 'active', 'delayed', 'waiting-children'].includes(await existing.getState())) {
      if (retry) throw new ConflictException('Batch đang được xử lý; không thể thử lại lúc này');
      return this.db.importBatch.findUnique({ where: { id: batch.id }, include: { items: true } });
    }
    const claimed = await this.db.importBatch.updateMany({
      where: { id: batch.id, status: { in: allowedStatuses } },
      data: { status: 'QUEUED', sourceUrl: folderUrl.trim(), error: null },
    });
    if (!claimed.count) {
      if (retry) throw new ConflictException('Batch đã thay đổi trạng thái; hãy tải lại trang');
      return this.db.importBatch.findUnique({ where: { id: batch.id }, include: { items: true } });
    }
    try {
      if (existing) await existing.remove();
      await jobTelemetry.append(batch.projectId, 'drive', batch.id, 'QUEUED', retry ? 'Thử lại batch: quét lại Drive và chỉ tải ảnh còn thiếu' : 'Đã xếp hàng nhập thư mục Drive', 0);
      await this.queue.add('scan-folder', { batchId: batch.id, userId, rootId: folder.id, resourceKey: folder.resourceKey }, { jobId: batch.id, attempts: 2, backoff: { type: 'exponential', delay: 3000 }, removeOnComplete: true, removeOnFail: true });
    } catch (error) {
      await this.db.importBatch.update({ where: { id: batch.id }, data: { status: 'FAILED', error: 'Không thể đưa tác vụ vào hàng đợi Redis' } });
      throw error;
    }
    return this.db.importBatch.findUnique({ where: { id: batch.id }, include: { items: true } });
  }

  async start(userId: string, projectId: string, folderUrl: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    folderUrl = driveImportInput.parse({ folderUrl }).folderUrl;
    const key = process.env.GOOGLE_DRIVE_API_KEY?.trim();
    if (!key) throw new ServiceUnavailableException('Chưa cấu hình GOOGLE_DRIVE_API_KEY trên API server');
    const folder = parseDriveFolderLink(folderUrl);
    const batch = await this.studio.createBatch(userId, projectId, 'drive', sha256(folder.id));
    return this.enqueue(batch, userId, folderUrl, ['OPEN', 'READY', 'PARTIAL', 'FAILED'], false);
  }

  async retry(userId: string, batchId: string) {
    const batch = await this.db.importBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.sourceType !== 'drive' || !batch.sourceUrl) throw new NotFoundException('Không tìm thấy batch nhập Drive');
    await this.studio.project(userId, batch.projectId, 'EDITOR');
    if (!['FAILED', 'PARTIAL'].includes(batch.status)) throw new ConflictException('Chỉ thử lại batch Drive tải lỗi hoặc tải một phần');
    if (!process.env.GOOGLE_DRIVE_API_KEY?.trim()) throw new ServiceUnavailableException('Chưa cấu hình GOOGLE_DRIVE_API_KEY trên API server');
    return this.enqueue(batch, userId, batch.sourceUrl, ['FAILED', 'PARTIAL'], true);
  }

  private async process(job: DriveJob) {
    const apiKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
    if (!apiKey) throw new Error('GOOGLE_DRIVE_API_KEY chưa được cấu hình');
    await this.db.importBatch.update({ where: { id: job.batchId }, data: { status: 'PROCESSING', error: null } });
    const batch = await this.db.importBatch.findUniqueOrThrow({ where: { id: job.batchId }, select: { projectId: true } });
    const log = (stage: string, message: string, progress?: number, level: 'info' | 'warn' | 'error' = 'info') => jobTelemetry.append(batch.projectId, 'drive', job.batchId, stage, message, progress, level);
    await log('SCANNING', 'Đang quét thư mục và đối chiếu bộ prompt ảnh', 2);
    try {
      const client = new PublicDriveClient(apiKey, job.resourceKey ? { id: job.rootId, key: job.resourceKey } : undefined);
      const project = await this.db.importBatch.findUnique({ where: { id: job.batchId }, include: { project: true } });
      const bible = project?.project.bible;
      const stored = bible && typeof bible === 'object' && !Array.isArray(bible) ? (bible as Record<string, unknown>).imagePromptCatalog : null;
      const sourceText = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>).sourceText : null;
      const entries = typeof sourceText === 'string' ? parseImagePromptCatalog(sourceText).entries : [];
      const images = await collectDriveImages(client, job.rootId, job.resourceKey, entries);
      await log('DOWNLOADING', `Tìm thấy ${images.length} ảnh trong Drive`, 5);
      const failures: string[] = [];
      let downloaded = 0;
      let skipped = 0;
      const maxBytes = Number(process.env.MAX_UPLOAD_MB || 50) * 1048576;
      let processed = 0;
      for (const image of images) {
        const ids = driveLogicalIds(image);
        const metadata = {
          groupLogicalId: image.catalogCode || ids.groupLogicalId,
          groupName: image.groupName,
          imageName: image.file.name.replace(/\.(png|jpe?g|webp)$/i, ''),
          fileName: image.file.name,
          driveFileId: image.file.id,
          drivePath: image.path.join('/'),
          description: image.file.description || '',
          episodeHint: episodeHint(image.path),
          sceneHint: sceneHint(image.path),
          fileSize: Number(image.file.size || 0),
          ...(image.catalogCode ? { catalogCode: image.catalogCode, ...(image.variant ? { variant: image.variant } : {}), ...(image.versionTag ? { versionTag: image.versionTag } : {}) } : {}),
        };
        const previous = await this.db.importItem.findFirst({ where: { batchId: job.batchId, logicalId: ids.itemLogicalId } });
        const item = previous?.reviewStatus === 'PENDING' && previous.name === metadata.imageName
          ? await this.db.importItem.update({ where: { id: previous.id }, data: { type: image.type, normalizedData: metadata as Prisma.InputJsonValue } })
          : await this.studio.addItem(job.userId, job.batchId, { logicalId: ids.itemLogicalId, type: image.type, name: metadata.imageName, metadata, requiresBinary: true });
        if (item.storageKey || item.reviewStatus !== 'PENDING') {
          if (item.storageKey) {
            skipped++;
            if (item.error) await this.db.importItem.update({ where: { id: item.id }, data: { error: null } });
          }
          processed++;
          if (processed % 10 === 0 || processed === images.length) await log('DOWNLOADING', `Đã xử lý ${processed}/${images.length} ảnh; mới tải ${downloaded}, đã có ${skipped}`, 5 + 90 * processed / Math.max(1, images.length));
          continue;
        }
        try {
          const bytes = await client.image(image.file, maxBytes);
          await this.studio.uploadItem(job.userId, item.id, { buffer: bytes, size: bytes.length, originalname: image.file.name } as Express.Multer.File);
          await this.db.importItem.update({ where: { id: item.id }, data: { error: null } });
          downloaded++;
        } catch (error) {
          if (error instanceof DriveAccessBlockedError) throw error;
          const message = error instanceof Error ? error.message : String(error);
          await this.db.importItem.update({ where: { id: item.id }, data: { error: message.slice(0, 300) } });
          failures.push(`${image.file.name}: ${message}`);
        }
        processed++;
        if (processed === 1 || processed % 10 === 0 || processed === images.length) await log('DOWNLOADING', `Đã xử lý ${processed}/${images.length} ảnh; mới tải ${downloaded}, đã có ${skipped}`, 5 + 90 * processed / Math.max(1, images.length));
      }
      await this.db.importBatch.update({ where: { id: job.batchId }, data: { status: failures.length ? 'PARTIAL' : 'READY', error: failures.length ? `${failures.length} ảnh tải lỗi. ${failures.slice(0, 3).join('; ')}`.slice(0, 500) : null } });
      await log(failures.length ? 'PARTIAL' : 'READY', `Hoàn tất: mới tải ${downloaded}, đã có ${skipped}, lỗi ${failures.length}`, 100, failures.length ? 'warn' : 'info');
      return { images: images.length, downloaded, skipped, failed: failures.length };
    } catch (error) {
      await this.db.importBatch.update({ where: { id: job.batchId }, data: { status: 'FAILED', error: (error instanceof Error ? error.message : String(error)).slice(0, 500) } });
      await log('FAILED', error instanceof DriveAccessBlockedError ? 'Google từ chối tải ảnh; kiểm tra quyền hoặc giới hạn truy cập Drive' : 'Lượt nhập thất bại; xem lỗi trong chi tiết job', undefined, 'error');
      if (error instanceof DriveAccessBlockedError) return { images: 0, downloaded: 0, failed: 1 };
      throw error;
    } finally {
      this.overview.scheduleRefresh(batch.projectId);
    }
  }
}
