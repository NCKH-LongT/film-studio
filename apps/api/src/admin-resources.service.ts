import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Db } from './db';
import { ProjectOverviewService } from './project-overview.service';
import { FirebaseStorageService } from './firebase-storage.service';

const mediaPrefixes = ['imports/', 'ai-candidates/', 'pending-takes/', 'takes/', 'frames/', 'renders/', 'audio/'];

@Injectable()
export class AdminResourcesService {
  private s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  constructor(@Inject(Db) private db: Db, @Inject(ProjectOverviewService) private overview: ProjectOverviewService, @Inject(FirebaseStorageService) private firebase: FirebaseStorageService) {}
  private async admin(userId: string) { const user = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } }); if (user?.role !== 'ADMIN') throw new ForbiddenException('Chỉ admin được xem tài nguyên toàn hệ thống'); }
  async summary(userId: string) {
    await this.admin(userId);
    const [users, projects, scan] = await Promise.all([
      this.db.user.findMany({ select: { id: true, email: true, role: true, quota: true, memberships: { select: { workspaceId: true, role: true } } }, orderBy: { createdAt: 'asc' } }),
      this.db.project.findMany({ select: { id: true, name: true, workspaceId: true, createdByUserId: true, deletingAt: true, workspace: { select: { name: true } }, statsSnapshot: { select: { data: true, storageBytes: true, updatedAt: true } } }, orderBy: { updatedAt: 'desc' } }),
      this.db.systemResourceScan.findUnique({ where: { id: 'latest' } }),
    ]);
    const projectRows = projects.map(project => ({ id: project.id, name: project.name, workspaceId: project.workspaceId, workspaceName: project.workspace.name, createdByUserId: project.createdByUserId, deletingAt: project.deletingAt, stats: project.statsSnapshot?.data || null, storageBytes: Number(project.statsSnapshot?.storageBytes || 0), statsUpdatedAt: project.statsSnapshot?.updatedAt || null }));
    return { users: users.map(user => ({ ...user, quota: user.quota ? { ...user.quota, maxProjectBytes: user.quota.maxProjectBytes === null ? null : Number(user.quota.maxProjectBytes) } : null })), projects: projectRows, totals: { users: users.length, projects: projects.length, storageBytes: projectRows.reduce((sum, project) => sum + project.storageBytes, 0), assets: projectRows.reduce((sum, project) => sum + Number((project.stats as { assets?: number } | null)?.assets || 0), 0), videos: projectRows.reduce((sum, project) => sum + Number((project.stats as { videos?: number } | null)?.videos || 0), 0) }, lastScan: scan ? { ...scan.data as object, updatedAt: scan.updatedAt } : null };
  }
  async reconcile(userId: string) {
    await this.admin(userId);
    const projects = await this.db.project.findMany({ select: { id: true } });
    for (const project of projects) await this.overview.refresh(project.id);
    const [items, versions, takes, renders, jobs, timelines] = await Promise.all([
      this.db.importItem.findMany({ select: { id: true, storageKey: true, normalizedData: true, batch: { select: { projectId: true } } } }),
      this.db.assetVersion.findMany({ where: { storageKey: { not: null } }, select: { storageKey: true } }),
      this.db.videoTake.findMany({ where: { storageKey: { not: '' } }, select: { storageKey: true } }),
      this.db.renderJob.findMany({ select: { storageKey: true, subtitleKey: true } }),
      this.db.generationJob.findMany({ select: { id: true, projectId: true, result: true } }),
      this.db.timelineVersion.findMany({ select: { tracks: true } }),
    ]);
    const mapped = new Set<string>();
    for (const row of items) if (row.storageKey) mapped.add(row.storageKey);
    for (const row of versions) if (row.storageKey) mapped.add(row.storageKey);
    for (const row of takes) if (row.storageKey) mapped.add(row.storageKey);
    for (const row of renders) { if (row.storageKey) mapped.add(row.storageKey); if (row.subtitleKey) mapped.add(row.subtitleKey); }
    for (const row of jobs) { const result = row.result as { storageKey?: string } | null; if (result?.storageKey) mapped.add(result.storageKey); }
    for (const row of timelines) { const tracks = row.tracks as { music?: { storageKey?: string } } | null; if (tracks?.music?.storageKey) mapped.add(tracks.music.storageKey); }
    let scannedObjects = 0, scannedBytes = 0, orphanObjects = 0, orphanBytes = 0;
    const examples: { key: string; bytes: number }[] = [];
    const firebaseMapped = new Map<string, Set<string>>();
    for (const item of items) {
      const path = (item.normalizedData as { firebasePath?: unknown } | null)?.firebasePath;
      if (typeof path !== 'string' || !path.startsWith(`projects/${item.batch.projectId}/`)) continue;
      const expected = firebaseMapped.get(item.batch.projectId) || new Set<string>();
      expected.add(path);
      expected.add(`projects/${item.batch.projectId}/asset-${item.id}.json`);
      expected.add(`projects/${item.batch.projectId}/prompt-${item.id}.md`);
      expected.add(`projects/${item.batch.projectId}/image-prompt-catalog.txt`);
      firebaseMapped.set(item.batch.projectId, expected);
    }
    for (const job of jobs) {
      const path = (job.result as { firebasePath?: unknown } | null)?.firebasePath;
      if (typeof path !== 'string' || !path.startsWith(`projects/${job.projectId}/`)) continue;
      const expected = firebaseMapped.get(job.projectId) || new Set<string>();
      expected.add(path);
      expected.add(`projects/${job.projectId}/asset-job-${job.id}.json`);
      expected.add(`projects/${job.projectId}/prompt-job-${job.id}.md`);
      firebaseMapped.set(job.projectId, expected);
    }
    for (const prefix of mediaPrefixes) {
      let token: string | undefined;
      do {
        const page = await this.s3.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET || 'film-studio', Prefix: prefix, ContinuationToken: token }));
        for (const object of page.Contents || []) {
          if (!object.Key) continue;
          scannedObjects++; scannedBytes += object.Size || 0;
          if (!mapped.has(object.Key)) { orphanObjects++; orphanBytes += object.Size || 0; if (examples.length < 200) examples.push({ key: object.Key, bytes: object.Size || 0 }); }
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    }
    const s3Objects = scannedObjects, s3Orphans = orphanObjects;
    const scanErrors: { projectId: string; message: string }[] = [];
    for (const project of projects) {
      try {
        const listing = await this.firebase.projectObjects(project.id);
        if (!listing) continue;
        const expected = firebaseMapped.get(project.id) || new Set<string>();
        expected.add(`projects/${project.id}/image-prompt-catalog.txt`);
        for (const file of listing.files) {
          scannedObjects++; scannedBytes += file.bytes;
          if (!expected.has(file.key)) {
            orphanObjects++; orphanBytes += file.bytes;
            if (examples.length < 200) examples.push({ key: `firebase://${listing.bucket}/${file.key}`, bytes: file.bytes });
          }
        }
      } catch (error) { scanErrors.push({ projectId: project.id, message: error instanceof Error ? error.message : String(error) }); }
    }
    const data = { scannedObjects, scannedBytes, orphanObjects, orphanBytes, s3Objects, s3Orphans, firebaseObjects: scannedObjects - s3Objects, firebaseOrphans: orphanObjects - s3Orphans, scanErrors, examples, mappedObjects: mapped.size };
    await this.db.systemResourceScan.upsert({ where: { id: 'latest' }, create: { id: 'latest', data }, update: { data } });
    return data;
  }
}
