import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AssetType, Prisma } from '@prisma/client';
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';
import { Db } from './db';
import { StudioService } from './studio.service';
import { StorageQuotaService } from './storage-quota.service';

type LibraryFile = { key: string; sha256: string; size: number; mime: string; metadata: Record<string, unknown>; markdown?: string | null; durationSec?: number };
const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex');
const currentSlot = (version: { versionNo: number; metadata: Prisma.JsonValue }) => {
  const data = version.metadata && typeof version.metadata === 'object' && !Array.isArray(version.metadata) ? version.metadata as Record<string, unknown> : {};
  return typeof data.fileName === 'string' ? data.fileName : typeof data.imageName === 'string' ? data.imageName : `image-${version.versionNo}`;
};

@Injectable()
export class SharedLibraryService {
  private readonly bucket = process.env.S3_BUCKET || 'film-studio';
  private readonly s3 = new S3Client({ region: 'us-east-1', endpoint: process.env.S3_ENDPOINT || 'http://localhost:43190', forcePathStyle: true, credentials: { accessKeyId: process.env.S3_ACCESS_KEY || 'filmdev', secretAccessKey: process.env.S3_SECRET_KEY || 'filmdevpassword' } });
  constructor(@Inject(Db) private db: Db, @Inject(StudioService) private studio: StudioService, @Inject(StorageQuotaService) private quota: StorageQuotaService) {}
  private files(value: Prisma.JsonValue): LibraryFile[] {
    if (!Array.isArray(value)) throw new BadRequestException('Bộ thư viện không hợp lệ');
    return value as unknown as LibraryFile[];
  }
  private async copy(source: string, destination: string) {
    const encoded = source.split('/').map(encodeURIComponent).join('/');
    try { await this.s3.send(new CopyObjectCommand({ Bucket: this.bucket, Key: destination, CopySource: `${this.bucket}/${encoded}` })); }
    catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) throw new ConflictException('Tệp nguồn đã bị xóa trong lúc sao chép; hãy khôi phục rồi thử lại');
      throw error;
    }
  }
  private async exists(key: string) {
    try { return await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key })); }
    catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      throw error;
    }
  }
  private async requireFile(key: string, label: string) {
    const head = await this.exists(key);
    if (!head) throw new ConflictException(`${label} đã bị xóa khỏi kho lưu trữ; hãy khôi phục tệp trước khi chia sẻ hoặc nhập lại`);
    return head;
  }
  async list(userId: string, kind?: string, query?: string) {
    if (!await this.db.user.findUnique({ where: { id: userId }, select: { id: true } })) throw new ForbiddenException();
    const rows = await this.db.sharedLibraryItem.findMany({ where: { ...(kind && Object.values(AssetType).includes(kind as AssetType) ? { kind: kind as AssetType } : {}), ...(query?.trim() ? { name: { contains: query.trim().slice(0, 80), mode: 'insensitive' as const } } : {}) }, orderBy: { createdAt: 'desc' }, take: 100, include: { owner: { select: { email: true } } } });
    return rows.map(row => ({ id: row.id, kind: row.kind, name: row.name, description: row.description, owner: row.owner.email, mine: row.ownerUserId === userId, createdAt: row.createdAt, fileCount: this.files(row.files).length, durationSec: this.files(row.files)[0]?.durationSec || null }));
  }
  async publishAsset(userId: string, projectId: string, assetId: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const asset = await this.db.asset.findFirst({ where: { id: assetId, projectId }, include: { versions: { orderBy: { versionNo: 'desc' } } } });
    if (!asset || !['CHARACTER', 'PROP', 'LOCATION'].includes(asset.type)) throw new BadRequestException('Chỉ chia sẻ bộ nhân vật, props hoặc bối cảnh đã duyệt');
    const slots = new Set<string>();
    const versions = asset.versions.filter(version => {
      if (!version.storageKey) return false;
      const slot = currentSlot(version);
      if (slots.has(slot)) return false;
      slots.add(slot);
      return true;
    }).reverse();
    if (!versions.length || versions.length > 100) throw new BadRequestException('Bộ ảnh phải có 1–100 ảnh đã duyệt');
    const sourceFingerprint = fingerprint(`asset:${asset.id}:${versions.map(version => version.id).join(',')}`);
    const existing = await this.db.sharedLibraryItem.findUnique({ where: { ownerUserId_sourceFingerprint: { ownerUserId: userId, sourceFingerprint } } });
    if (existing) {
      const sharedFiles = this.files(existing.files);
      if (sharedFiles.length !== versions.length) throw new ConflictException('Bộ ảnh đã chia sẻ không khớp phiên bản hiện tại; hãy kiểm tra thư viện');
      for (const [index, file] of sharedFiles.entries()) {
        if (!file.key.startsWith(`shared-library/${existing.id}/`)) throw new ConflictException('Đường dẫn ảnh trong thư viện không hợp lệ');
        if (!await this.exists(file.key)) {
          const source = versions[index]!.storageKey!;
          await this.requireFile(source, 'Ảnh nguồn');
          await this.copy(source, file.key);
        }
      }
      return { id: existing.id, fileCount: sharedFiles.length, alreadyPublished: true };
    }
    const id = randomUUID(), files: LibraryFile[] = [], copied: string[] = [];
    try {
      for (const version of versions) {
        const source = version.storageKey!;
        if (!source.startsWith(`imports/${projectId}/`) && !source.startsWith(`ai-candidates/${projectId}/`)) throw new BadRequestException('Ảnh nguồn không thuộc dự án');
        const head = await this.requireFile(source, 'Ảnh nguồn');
        const key = `shared-library/${id}/${randomUUID()}`;
        await this.copy(source, key); copied.push(key);
        files.push({ key, sha256: version.sha256, size: Number(head.ContentLength || 0), mime: head.ContentType || 'image/png', metadata: version.metadata as Record<string, unknown>, markdown: version.markdown });
      }
      const row = await this.db.sharedLibraryItem.create({ data: { id, ownerUserId: userId, kind: asset.type, name: asset.name, description: asset.description, sourceFingerprint, files: files as unknown as Prisma.InputJsonValue } });
      return { id: row.id, fileCount: files.length, alreadyPublished: false };
    } catch (error) {
      await Promise.all(copied.map(key => this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })).catch(() => undefined)));
      throw error;
    }
  }
  async publishAudio(userId: string, projectId: string, raw: { storageKey?: string; name?: string; durationSec?: number }) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const key = raw?.storageKey || '';
    if (!/^audio\/[A-Za-z0-9_-]+\/[A-Za-z0-9-]+\.(mp3|wav|m4a|aac)$/.test(key) || !key.startsWith(`audio/${projectId}/`) || !Number.isFinite(raw.durationSec) || raw.durationSec! <= 0 || raw.durationSec! > 3600) throw new BadRequestException('Tệp nhạc phải thuộc dự án và có thời lượng hợp lệ');
    const sourceFingerprint = fingerprint(`audio:${key}`);
    const existing = await this.db.sharedLibraryItem.findUnique({ where: { ownerUserId_sourceFingerprint: { ownerUserId: userId, sourceFingerprint } } });
    if (existing) return { id: existing.id, alreadyPublished: true };
    const head = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!head.ContentLength || head.ContentLength > 30 * 1048576 || !head.ContentType?.startsWith('audio/')) throw new BadRequestException('Tệp nhạc không hợp lệ');
    const id = randomUUID(), destination = `shared-library/${id}/${randomUUID()}`;
    try {
      await this.copy(key, destination);
      const files: LibraryFile[] = [{ key: destination, sha256: fingerprint(key), size: head.ContentLength, mime: head.ContentType, metadata: {}, durationSec: raw.durationSec }];
      await this.db.sharedLibraryItem.create({ data: { id, ownerUserId: userId, kind: 'AUDIO', name: String(raw.name || 'Nhạc nền').slice(0, 120), sourceFingerprint, files: files as unknown as Prisma.InputJsonValue } });
      return { id, alreadyPublished: false };
    } catch (error) { await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: destination })).catch(() => undefined); throw error; }
  }
  async importItem(userId: string, projectId: string, itemId: string) {
    await this.studio.project(userId, projectId, 'EDITOR');
    const item = await this.db.sharedLibraryItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Bộ thư viện không tồn tại');
    const files = this.files(item.files);
    if (!files.length) throw new ConflictException('Bộ thư viện trống');
    for (const file of files) {
      if (!file.key.startsWith(`shared-library/${item.id}/`)) throw new ConflictException('Đường dẫn ảnh trong thư viện không hợp lệ');
      await this.requireFile(file.key, item.kind === 'AUDIO' ? 'Âm thanh trong thư viện' : 'Ảnh trong thư viện');
    }
    const audioFile = item.kind === 'AUDIO' ? files[0] : null;
    if (audioFile && (!Number.isFinite(audioFile.durationSec) || !audioFile.durationSec || audioFile.durationSec <= 0)) throw new ConflictException('Âm thanh thư viện chưa có thời lượng hợp lệ');
    const audioExt = audioFile ? (audioFile.mime.includes('wav') ? 'wav' : audioFile.mime.includes('mp4') ? 'm4a' : audioFile.mime.includes('aac') ? 'aac' : 'mp3') : '';
    const existingAudioKey = audioFile ? `audio/${projectId}/${item.id}.${audioExt}` : '';
    if (audioFile) {
      const existing = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: existingAudioKey })).catch(error => {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw error;
      });
      if (existing) return { kind: 'AUDIO', storageKey: existingAudioKey, name: item.name, volume: 0.35, sourceDurationSec: audioFile.durationSec, alreadyImported: true };
    }
    if (item.kind !== 'AUDIO') {
      const existing = await this.db.asset.findUnique({ where: { projectId_logicalId: { projectId, logicalId: `LIB_${item.id}` } }, include: { versions: { where: { sourceKind: 'library', sourceItemId: item.id }, orderBy: { versionNo: 'asc' } } } });
      if (existing) {
        if (existing.versions.length !== files.length) throw new ConflictException('Bộ ảnh trong dự án đích đã bị xóa một phần; cần khôi phục trước khi nhập lại');
        let repaired = false;
        for (const [index, version] of existing.versions.entries()) {
          if (!version.storageKey?.startsWith(`imports/${projectId}/library/${item.id}/`)) throw new ConflictException('Đường dẫn ảnh đã nhập không hợp lệ');
          if (!await this.exists(version.storageKey)) { await this.copy(files[index]!.key, version.storageKey); repaired = true; }
        }
        if (repaired) await this.db.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } });
        return { kind: item.kind, assetId: existing.id, alreadyImported: true };
      }
    }
    const size = files.reduce((sum, file) => sum + file.size, 0);
    const reserved = await this.quota.reserve(projectId, size);
    const copied: string[] = [];
    try {
      for (const file of files) {
        const ext = item.kind === 'AUDIO' ? (file.mime.includes('wav') ? 'wav' : file.mime.includes('mp4') ? 'm4a' : file.mime.includes('aac') ? 'aac' : 'mp3') : (file.mime.includes('jpeg') ? 'jpg' : file.mime.includes('webp') ? 'webp' : 'png');
        const key = item.kind === 'AUDIO' ? existingAudioKey : `imports/${projectId}/library/${item.id}/${randomUUID()}.${ext}`;
        await this.copy(file.key, key); copied.push(key);
      }
      if (item.kind === 'AUDIO') { await this.db.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } }); return { kind: 'AUDIO', storageKey: copied[0], name: item.name, volume: 0.35, sourceDurationSec: files[0]?.durationSec, alreadyImported: false }; }
      const asset = await this.db.$transaction(async tx => {
        const created = await tx.asset.create({ data: { projectId, logicalId: `LIB_${item.id}`, type: item.kind, name: item.name, description: item.description, versions: { create: files.map((file, index) => ({ versionNo: index + 1, metadata: { ...file.metadata, sharedLibraryId: item.id } as Prisma.InputJsonValue, markdown: file.markdown, storageKey: copied[index], sha256: file.sha256, sourceKind: 'library', sourceItemId: item.id })) } }, include: { versions: true } });
        await tx.asset.update({ where: { id: created.id }, data: { masterVersionId: created.versions.at(-1)?.id } });
        return created;
      });
      await this.db.projectStatsSnapshot.updateMany({ where: { projectId }, data: { updatedAt: new Date(0) } });
      return { kind: item.kind, assetId: asset.id, fileCount: files.length, alreadyImported: false };
    } catch (error) {
      await Promise.all(copied.map(key => this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })).catch(() => undefined)));
      if (reserved) await this.quota.release(projectId, size);
      throw error;
    }
  }
  async media(userId: string, itemId: string, index: number, range?: string) {
    if (!await this.db.user.findUnique({ where: { id: userId }, select: { id: true } })) throw new ForbiddenException();
    const item = await this.db.sharedLibraryItem.findUnique({ where: { id: itemId } });
    const file = item && this.files(item.files)[index];
    if (!file || !file.key.startsWith(`shared-library/${itemId}/`)) throw new NotFoundException();
    try { return await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: file.key, ...(range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : {}) })); }
    catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) throw new NotFoundException('Ảnh trong thư viện đã bị xóa');
      throw error;
    }
  }
  async unpublish(userId: string, itemId: string) {
    const item = await this.db.sharedLibraryItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException();
    if (item.ownerUserId !== userId) throw new ForbiddenException('Chỉ người chia sẻ được gỡ bộ thư viện');
    const files = this.files(item.files);
    for (const file of files) if (file.key.startsWith(`shared-library/${itemId}/`)) await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: file.key }));
    await this.db.sharedLibraryItem.delete({ where: { id: itemId } });
    return { removed: true };
  }
}
