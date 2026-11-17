import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { decryptProviderCredential, encryptProviderCredential } from '@film/schemas';
import { wanVideoCapabilities } from '@film/schemas';
import { Db } from './db';
import { ProjectOverviewService } from './project-overview.service';
import { resolveWanVideoSettings } from './wan-video-settings';

const providers = ['bytedance', 'byteplus', 'viggle', 'kling', 'wan', 'firebase'] as const;
export type UserProvider = typeof providers[number];

@Injectable()
export class AccountSettingsService {
  constructor(@Inject(Db) private db: Db, @Inject(ProjectOverviewService) private overview: ProjectOverviewService) {}
  private async admin(userId: string) {
    const user = await this.db.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (user?.role !== 'ADMIN') throw new ForbiddenException('Chỉ admin được thay đổi giới hạn');
  }
  async keys(userId: string) {
    const rows = await this.db.userProviderKey.findMany({ where: { userId }, select: { provider: true, updatedAt: true } });
    return providers.map(provider => ({ provider, configured: rows.some(row => row.provider === provider), updatedAt: rows.find(row => row.provider === provider)?.updatedAt || null }));
  }
  async wanSettings(userId: string) { return resolveWanVideoSettings(this.db, userId); }
  async saveWanSettings(userId: string, body: { model?: string; region?: string; keySource?: string }) {
    if (!body || !wanVideoCapabilities(body.model || '') || !['intl', 'china'].includes(body.region || '') || !['personal', 'system'].includes(body.keySource || '')) throw new BadRequestException('Chọn model Wan, khu vực và nguồn API key hợp lệ');
    if (body.keySource === 'system') await this.admin(userId);
    await this.db.wanVideoPreference.upsert({ where: { userId }, create: { userId, model: body.model!, region: body.region!, keySource: body.keySource! }, update: { model: body.model!, region: body.region!, keySource: body.keySource! } });
    return this.wanSettings(userId);
  }
  async saveKey(userId: string, provider: string, value: string) {
    if (!providers.includes(provider as UserProvider)) throw new BadRequestException('Provider không hỗ trợ');
    if (typeof value !== 'string' || value.length < 8 || value.length > 12000) throw new BadRequestException('Credential cần 8–12000 ký tự');
    if (provider === 'firebase') {
      let config: Record<string, unknown>;
      try { config = JSON.parse(value); } catch { throw new BadRequestException('Firebase credential phải là JSON service account'); }
      if (typeof config.project_id !== 'string' || typeof config.client_email !== 'string' || typeof config.private_key !== 'string' || !config.private_key.includes('PRIVATE KEY')) throw new BadRequestException('Firebase JSON thiếu project_id, client_email hoặc private_key');
      const nextBucket = config.storageBucket || config.firebaseStorageBucket || `${config.project_id}.firebasestorage.app`;
      if (typeof nextBucket !== 'string') throw new BadRequestException('Firebase bucket không hợp lệ');
      const pinned = await this.db.project.findFirst({ where: { firebaseKeyOwnerUserId: userId, firebaseBucket: { not: nextBucket } }, select: { id: true } });
      if (pinned) throw new ConflictException('Đã có dự án dùng Firebase bucket cũ; giữ credential cùng bucket hoặc chuyển dữ liệu trước');
    }
    const encryptedValue = encryptProviderCredential(value.trim());
    await this.db.userProviderKey.upsert({ where: { userId_provider: { userId, provider } }, create: { userId, provider, encryptedValue }, update: { encryptedValue } });
    return { provider, configured: true };
  }
  async deleteKey(userId: string, provider: string) {
    if (!providers.includes(provider as UserProvider)) throw new BadRequestException('Provider không hỗ trợ');
    if (provider === 'firebase' && await this.db.project.findFirst({ where: { firebaseKeyOwnerUserId: userId }, select: { id: true } })) throw new ConflictException('Đang có dự án lưu ảnh trong Firebase này; chỉ xóa key sau khi xóa hoặc chuyển dữ liệu dự án');
    await this.db.userProviderKey.deleteMany({ where: { userId, provider } });
    return { provider, configured: false };
  }
  async resolveKey(userId: string | null | undefined, provider: string) {
    if (!userId) return null;
    const row = await this.db.userProviderKey.findUnique({ where: { userId_provider: { userId, provider } } });
    return row ? decryptProviderCredential(row.encryptedValue) : null;
  }
  async quota(userId: string) {
    const row = await this.db.userQuota.findUnique({ where: { userId } });
    return row ? { ...row, maxProjectBytes: row.maxProjectBytes === null ? null : Number(row.maxProjectBytes) } : { userId, maxProjects: null, maxProjectBytes: null, maxTokenCalls: null, maxVideoSeconds: null, usedTokenCalls: 0, usedVideoSeconds: 0 };
  }
  async adminQuota(actorId: string, userId: string) { await this.admin(actorId); return this.quota(userId); }
  async setQuota(actorId: string, userId: string, body: { maxProjects?: number | null; maxProjectBytes?: number | null; maxTokenCalls?: number | null; maxVideoSeconds?: number | null }) {
    await this.admin(actorId);
    if (!await this.db.user.findUnique({ where: { id: userId }, select: { id: true } })) throw new NotFoundException('Không tìm thấy user');
    const fields = ['maxProjects', 'maxProjectBytes', 'maxTokenCalls', 'maxVideoSeconds'] as const;
    const update: Record<string, number | bigint | null> = {};
    for (const field of fields) if (Object.prototype.hasOwnProperty.call(body, field)) {
      const value = body[field];
      if (value !== null && (!Number.isSafeInteger(value) || value! < 0)) throw new BadRequestException(`${field} phải là số nguyên dương hoặc null`);
      update[field] = field === 'maxProjectBytes' && value !== null ? BigInt(value!) : value!;
    }
    if (!Object.keys(update).length) throw new BadRequestException('Chưa có giới hạn nào để cập nhật');
    if ('maxProjectBytes' in update) {
      const projects = await this.db.project.findMany({ where: { createdByUserId: userId }, select: { id: true } });
      for (const project of projects) await this.overview.refresh(project.id);
    }
    await this.db.userQuota.upsert({ where: { userId }, create: { userId, ...update }, update });
    return this.quota(userId);
  }
  async reserveProject(userId: string) {
    const quota = await this.db.userQuota.findUnique({ where: { userId } });
    if (quota?.maxProjects !== null && quota?.maxProjects !== undefined) {
      const count = await this.db.project.count({ where: { createdByUserId: userId } });
      if (count >= quota.maxProjects) throw new ConflictException(`Đã đạt giới hạn ${quota.maxProjects} dự án`);
    }
  }
  async reserveVideoSeconds(userId: string, seconds: number) {
    if ((await this.db.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role === 'ADMIN') return;
    const quota = await this.db.userQuota.findUnique({ where: { userId } });
    if (quota?.maxVideoSeconds === null || quota?.maxVideoSeconds === undefined) return;
    const result = await this.db.userQuota.updateMany({ where: { userId, usedVideoSeconds: { lte: quota.maxVideoSeconds - seconds } }, data: { usedVideoSeconds: { increment: seconds } } });
    if (!result.count) throw new ConflictException('Đã hết hạn mức giây tạo video');
  }
  async releaseVideoSeconds(userId: string, seconds: number) { await this.db.userQuota.updateMany({ where: { userId, usedVideoSeconds: { gte: seconds } }, data: { usedVideoSeconds: { decrement: seconds } } }); }
  async reserveTokenCall(userId: string) {
    if ((await this.db.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role === 'ADMIN') return;
    const quota = await this.db.userQuota.findUnique({ where: { userId } });
    if (quota?.maxTokenCalls === null || quota?.maxTokenCalls === undefined) return;
    const result = await this.db.userQuota.updateMany({ where: { userId, usedTokenCalls: { lt: quota.maxTokenCalls } }, data: { usedTokenCalls: { increment: 1 } } });
    if (!result.count) throw new ConflictException('Đã hết hạn mức gọi model văn bản/ảnh');
  }
  async releaseTokenCall(userId: string) { await this.db.userQuota.updateMany({ where: { userId, usedTokenCalls: { gt: 0 } }, data: { usedTokenCalls: { decrement: 1 } } }); }
}
